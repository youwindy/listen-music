package com.listenmusic.app.update

import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.net.UnknownHostException
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong

/**
 * 应用内更新原生模块（JS 侧名称 AppUpdate）：
 * - 读取本机 PackageInfo 版本号；
 * - 后台线程 HTTPS 下载 GitHub Release（或镜像）的 APK 到 filesDir/updates（跟随重定向）；
 * - 下载完成与安装前均校验：包名、versionCode 必须高于当前版本、签名证书与当前应用一致；
 * - 通过 FileProvider 调起系统安装器；Android 8+ 先引导用户在系统设置中允许「安装未知应用」；
 * - 下载进度通过 RCTDeviceEventEmitter 的 ListenMusicUpdateEvent 事件上报。
 */
class UpdateModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

  private val ioExecutor = Executors.newSingleThreadExecutor()
  private val mainHandler = Handler(Looper.getMainLooper())
  private val generation = AtomicLong(0L)

  /** 当前下载代号；与某次下载的 myGen 不同即视为取消 / 被新下载取代 */
  @Volatile private var currentGen = 0L
  @Volatile private var activeConnection: HttpURLConnection? = null

  override fun getName(): String = "AppUpdate"

  @ReactMethod
  fun getVersionInfo(promise: Promise) {
    try {
      val info = readPackageInfo()
      val map = Arguments.createMap()
      map.putString("versionName", info.versionName ?: "")
      map.putDouble("versionCode", versionCodeOf(info).toDouble())
      promise.resolve(map)
    } catch (e: Throwable) {
      promise.reject("VERSION_INFO_FAILED", "读取应用版本失败: ${e.message}", e)
    }
  }

  @ReactMethod
  fun canInstallPackages(promise: Promise) {
    val allowed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      reactContext.packageManager.canRequestPackageInstalls()
    } else {
      true
    }
    promise.resolve(allowed)
  }

  @ReactMethod
  fun openInstallPermissionSettings(promise: Promise) {
    val packageUri = Uri.parse("package:${reactContext.packageName}")
    val candidates = mutableListOf<Intent>()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      candidates.add(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, packageUri))
    }
    candidates.add(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri))
    for (intent in candidates) {
      try {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        reactContext.startActivity(intent)
        promise.resolve(true)
        return
      } catch (_: Throwable) {
        // 当前系统没有该设置页时尝试下一个
      }
    }
    promise.resolve(false)
  }

  @ReactMethod
  fun downloadApk(url: String, fileName: String, promise: Promise) {
    val trimmed = url.trim()
    if (!trimmed.startsWith("https://")) {
      promise.reject("DOWNLOAD_FAILED", "更新地址无效，仅支持 HTTPS 下载")
      return
    }
    val safeName = sanitizeFileName(fileName)
    val myGen = generation.incrementAndGet()
    currentGen = myGen
    ioExecutor.execute {
      try {
        val result = doDownload(trimmed, safeName, myGen)
        promise.resolve(result)
      } catch (e: Throwable) {
        if (currentGen != myGen || e is DownloadCancelledException) {
          promise.reject("DOWNLOAD_CANCELLED", "已取消下载")
        } else {
          promise.reject("DOWNLOAD_FAILED", friendlyDownloadError(e), e)
        }
      } finally {
        if (currentGen == myGen) {
          activeConnection = null
        }
      }
    }
  }

  @ReactMethod
  fun cancelDownload(promise: Promise) {
    currentGen = 0L
    val connection = activeConnection
    try {
      connection?.disconnect()
    } catch (_: Throwable) {
      // ignore
    }
    promise.resolve(true)
  }

  @ReactMethod
  fun installApk(path: String, promise: Promise) {
    try {
      val file = resolveUpdateFile(path)
      // 调起安装器前再次校验安装包（版本号与签名必须匹配当前应用）
      validateArchive(file)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
          !reactContext.packageManager.canRequestPackageInstalls()) {
        val res = Arguments.createMap()
        res.putBoolean("needsPermission", true)
        res.putBoolean("started", false)
        promise.resolve(res)
        return
      }
      val uri = FileProvider.getUriForFile(
          reactContext,
          "${reactContext.packageName}.fileprovider",
          file,
      )
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      reactContext.startActivity(intent)
      val res = Arguments.createMap()
      res.putBoolean("needsPermission", false)
      res.putBoolean("started", true)
      promise.resolve(res)
    } catch (e: Throwable) {
      promise.reject("INSTALL_FAILED", e.message ?: "无法调起系统安装器", e)
    }
  }

  private fun versionCodeOf(info: PackageInfo): Long =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        info.longVersionCode
      } else {
        @Suppress("DEPRECATION")
        info.versionCode.toLong()
      }

  private fun signatureFlags(): Int =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        PackageManager.GET_SIGNING_CERTIFICATES
      } else {
        @Suppress("DEPRECATION")
        PackageManager.GET_SIGNATURES
      }

  private fun readPackageInfo(): PackageInfo = installedPackageInfo(withSignatures = false)

  private fun installedPackageInfo(withSignatures: Boolean): PackageInfo {
    val pm = reactContext.packageManager
    val flags = if (withSignatures) signatureFlags() else 0
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      pm.getPackageInfo(reactContext.packageName, PackageManager.PackageInfoFlags.of(flags.toLong()))
    } else {
      @Suppress("DEPRECATION")
      pm.getPackageInfo(reactContext.packageName, flags)
    }
  }

  private fun archivePackageInfo(path: String, withSignatures: Boolean = false): PackageInfo? {
    return try {
      val pm = reactContext.packageManager
      val flags = if (withSignatures) signatureFlags() else 0
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.getPackageArchiveInfo(path, PackageManager.PackageInfoFlags.of(flags.toLong()))
      } else {
        @Suppress("DEPRECATION")
        pm.getPackageArchiveInfo(path, flags)
      }
    } catch (_: Throwable) {
      null
    }
  }

  private fun sha256Hex(data: ByteArray): String {
    val digest = MessageDigest.getInstance("SHA-256").digest(data)
    val hex = "0123456789abcdef"
    val sb = StringBuilder(digest.size * 2)
    for (b in digest) {
      val v = b.toInt() and 0xff
      sb.append(hex[v ushr 4]).append(hex[v and 0x0f])
    }
    return sb.toString()
  }

  /** 提取 PackageInfo 的签名证书 SHA-256 集合（兼容 API 24+）。 */
  private fun signatureDigests(info: PackageInfo?): Set<String> {
    if (info == null) {
      return emptySet()
    }
    val result = mutableSetOf<String>()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      try {
        val signingInfo = info.signingInfo
        if (signingInfo != null) {
          val signers = signingInfo.apkContentsSigners
          if (signers != null) {
            for (signature in signers) {
              result.add(sha256Hex(signature.toByteArray()))
            }
          }
          if (result.isEmpty()) {
            val history = signingInfo.signingCertificateHistory
            if (history != null) {
              for (signature in history) {
                result.add(sha256Hex(signature.toByteArray()))
              }
            }
          }
        }
      } catch (_: Throwable) {
        // 某些 ROM 的 signingInfo 读取异常时回退 signatures
      }
    }
    if (result.isEmpty()) {
      try {
        @Suppress("DEPRECATION")
        val signatures = info.signatures
        if (signatures != null) {
          for (signature in signatures) {
            result.add(sha256Hex(signature.toByteArray()))
          }
        }
      } catch (_: Throwable) {
        // ignore
      }
    }
    return result
  }

  private data class ArchiveCheck(val versionName: String, val versionCode: Long)

  /**
   * 校验下载的安装包：
   * 1. 包名必须是本应用；
   * 2. versionCode 必须高于当前安装版本（否则无法覆盖升级）；
   * 3. 签名证书必须与当前应用一致（镜像可能被篡改）。
   */
  private fun validateArchive(file: File): ArchiveCheck {
    val archive = archivePackageInfo(file.absolutePath, withSignatures = true)
        ?: throw IOException("下载的文件不是有效的安装包")
    if (archive.packageName != reactContext.packageName) {
      throw IOException("下载的文件不是有效的「听歌」安装包")
    }
    val archiveVersionCode = versionCodeOf(archive)
    val currentVersionCode = versionCodeOf(readPackageInfo())
    if (archiveVersionCode <= currentVersionCode) {
      throw IOException("安装包版本不高于当前版本，已中止更新")
    }
    val archiveDigests = signatureDigests(archive)
    val currentDigests = signatureDigests(installedPackageInfo(withSignatures = true))
    if (archiveDigests.isEmpty() ||
        currentDigests.isEmpty() ||
        archiveDigests.none { it in currentDigests }) {
      throw IOException("安装包签名与当前应用不一致，已拒绝安装")
    }
    return ArchiveCheck(archive.versionName ?: "", archiveVersionCode)
  }

  private fun updatesDir(): File = File(reactContext.filesDir, "updates").apply { mkdirs() }

  private fun sanitizeFileName(raw: String): String {
    val base = raw.trim().substringAfterLast('/').substringAfterLast('\\')
    val cleaned = base.replace(Regex("[^A-Za-z0-9._-]"), "_").trim('.', '_')
    val candidate = if (cleaned.length > 4 && cleaned.endsWith(".apk", ignoreCase = true)) {
      cleaned
    } else {
      "listen-music-update.apk"
    }
    return if (candidate.length > 80) candidate.takeLast(80) else candidate
  }

  private fun resolveUpdateFile(path: String): File {
    val dir = updatesDir().canonicalFile
    val file = File(path).canonicalFile
    if (!file.path.startsWith(dir.path + File.separator)) {
      throw IOException("安装包路径无效")
    }
    if (!file.isFile || file.length() <= 0L) {
      throw IOException("安装包不存在，请重新下载")
    }
    if (!file.name.endsWith(".apk", ignoreCase = true)) {
      throw IOException("安装包格式无效")
    }
    return file
  }

  private fun checkNotCancelled(myGen: Long) {
    if (currentGen != myGen) {
      throw DownloadCancelledException()
    }
  }

  private fun openFollowingRedirects(rawUrl: String, myGen: Long): HttpURLConnection {
    var currentUrl = rawUrl
    var redirects = 0
    while (true) {
      checkNotCancelled(myGen)
      val connection = (URL(currentUrl).openConnection() as? HttpURLConnection)
          ?: throw IOException("无效的下载地址")
      connection.instanceFollowRedirects = false
      connection.connectTimeout = 15_000
      connection.readTimeout = 30_000
      connection.requestMethod = "GET"
      connection.setRequestProperty("User-Agent", "listen-music-android")
      connection.setRequestProperty("Accept", "application/octet-stream")
      activeConnection = connection
      val code = connection.responseCode
      if (code == HttpURLConnection.HTTP_MOVED_PERM ||
          code == HttpURLConnection.HTTP_MOVED_TEMP ||
          code == HttpURLConnection.HTTP_SEE_OTHER ||
          code == 307 || code == 308) {
        val location = connection.getHeaderField("Location")
        connection.disconnect()
        activeConnection = null
        if (location.isNullOrBlank()) {
          throw IOException("下载重定向地址缺失")
        }
        val next = URL(URL(currentUrl), location).toString()
        if (!next.startsWith("https://")) {
          throw IOException("下载地址不安全，已中止")
        }
        redirects += 1
        if (redirects > 6) {
          throw IOException("下载重定向次数过多")
        }
        currentUrl = next
        continue
      }
      if (code != HttpURLConnection.HTTP_OK) {
        connection.disconnect()
        activeConnection = null
        throw IOException(httpErrorMessage(code))
      }
      return connection
    }
  }

  private fun doDownload(rawUrl: String, fileName: String, myGen: Long): WritableMap {
    val dir = updatesDir()
    // 清理上一次遗留的安装包 / 半成品
    dir.listFiles()?.forEach { f -> if (f.isFile) f.delete() }
    val partFile = File(dir, "$fileName.part")
    val targetFile = File(dir, fileName)

    val connection = openFollowingRedirects(rawUrl, myGen)
    val total = connection.contentLengthLong.takeIf { it > 0 } ?: -1L
    var downloaded = 0L
    try {
      connection.inputStream.use { input ->
        FileOutputStream(partFile).use { output ->
          val buffer = ByteArray(16 * 1024)
          var lastEmitAt = 0L
          var lastPercent = -2
          while (true) {
            checkNotCancelled(myGen)
            val read = input.read(buffer)
            if (read < 0) {
              break
            }
            output.write(buffer, 0, read)
            downloaded += read
            val now = System.currentTimeMillis()
            val percent = if (total > 0) {
              ((downloaded * 100L) / total).toInt().coerceIn(0, 100)
            } else {
              -1
            }
            if (percent != lastPercent || now - lastEmitAt >= 200L) {
              lastEmitAt = now
              lastPercent = percent
              emitProgress(downloaded, total, percent)
            }
          }
          output.flush()
        }
      }
    } catch (e: Throwable) {
      partFile.delete()
      throw e
    } finally {
      try {
        connection.disconnect()
      } catch (_: Throwable) {
        // ignore
      }
      if (currentGen == myGen) {
        activeConnection = null
      }
    }

    checkNotCancelled(myGen)
    if (downloaded <= 0L) {
      partFile.delete()
      throw IOException("下载的安装包为空")
    }
    if (total > 0 && downloaded != total) {
      partFile.delete()
      throw IOException("安装包下载不完整，请重试")
    }
    if (targetFile.exists()) {
      targetFile.delete()
    }
    if (!partFile.renameTo(targetFile)) {
      partFile.delete()
      throw IOException("保存安装包失败")
    }
    val check = try {
      validateArchive(targetFile)
    } catch (e: Throwable) {
      targetFile.delete()
      throw e
    }
    val result = Arguments.createMap()
    result.putString("path", targetFile.absolutePath)
    result.putDouble("size", downloaded.toDouble())
    result.putString("versionName", check.versionName)
    result.putDouble("versionCode", check.versionCode.toDouble())
    return result
  }

  private fun emitProgress(downloaded: Long, total: Long, percent: Int) {
    mainHandler.post {
      try {
        val map = Arguments.createMap()
        map.putString("type", "progress")
        map.putDouble("downloaded", downloaded.toDouble())
        map.putDouble("total", total.toDouble())
        map.putDouble("percent", percent.toDouble())
        reactContext
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit(EVENT, map)
      } catch (_: Throwable) {
        // JS 实例不可用时忽略
      }
    }
  }

  private fun httpErrorMessage(code: Int): String = when (code) {
    404 -> "更新安装包不存在（404），可能已被移除"
    403 -> "下载请求被拒绝（403），可能链接已过期，请重新检查更新"
    429 -> "下载请求过于频繁（429），请稍后重试"
    in 500..599 -> "下载服务器暂时不可用（$code），请稍后重试"
    else -> "下载服务器返回错误（$code）"
  }

  private fun friendlyDownloadError(e: Throwable): String = when (e) {
    is DownloadCancelledException -> "已取消下载"
    is SocketTimeoutException -> "下载超时，请检查网络后重试"
    is UnknownHostException -> "网络异常，无法连接下载服务器，请检查网络后重试"
    is ConnectException -> "无法连接下载服务器，请检查网络后重试"
    is IOException -> e.message?.takeIf { it.isNotBlank() } ?: "下载失败，请稍后重试"
    else -> "下载失败：${e.message ?: "未知错误"}"
  }

  private class DownloadCancelledException : Exception("已取消下载")

  companion object {
    const val EVENT = "ListenMusicUpdateEvent"
  }
}
