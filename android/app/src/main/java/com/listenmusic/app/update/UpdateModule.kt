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
import com.facebook.react.bridge.ReadableMap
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
  fun downloadApk(url: String, fileName: String, options: ReadableMap?, promise: Promise) {
    val trimmed = url.trim()
    if (!trimmed.startsWith("https://")) {
      promise.reject("DOWNLOAD_FAILED", "更新地址无效，仅支持 HTTPS 下载")
      return
    }
    val safeName = sanitizeFileName(fileName)
    val resume = try {
      options != null && options.hasKey("resume") && !options.isNull("resume") && options.getBoolean("resume")
    } catch (_: Throwable) {
      false
    }
    val expectedVersionName = try {
      if (options != null && options.hasKey("expectedVersionName") && !options.isNull("expectedVersionName")) {
        options.getString("expectedVersionName")?.trim().orEmpty()
      } else {
        ""
      }
    } catch (_: Throwable) {
      ""
    }
    val downloadOptions = DownloadOptions(resume, expectedVersionName)
    val myGen = generation.incrementAndGet()
    currentGen = myGen
    ioExecutor.execute {
      try {
        val result = doDownload(trimmed, safeName, myGen, downloadOptions)
        promise.resolve(result)
      } catch (e: Throwable) {
        if (currentGen != myGen || e is DownloadCancelledException) {
          promise.reject("DOWNLOAD_CANCELLED", "已取消下载")
        } else {
          val code = when (e) {
            is ArchiveValidationException -> "DOWNLOAD_INVALID_ARCHIVE"
            is HttpStatusException -> "DOWNLOAD_HTTP_FAILED"
            is IOException -> "DOWNLOAD_NETWORK_FAILED"
            else -> "DOWNLOAD_FAILED"
          }
          promise.reject(code, friendlyDownloadError(e), e)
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
    // 清理放到同一 IO 线程末尾：若下载线程仍在收尾，会在其退出后删除 .part 与半成品
    ioExecutor.execute {
      clearUpdateFiles()
    }
    promise.resolve(true)
  }

  /**
   * 清理 updatesDir 下除指定安装包的 .part 之外的全部文件（旧安装包 / 过期残片）。
   * 与下载共享同一 IO 线程，调用方应仅在空闲阶段触发。
   */
  @ReactMethod
  fun pruneUpdateFiles(keepPartFileName: String?, promise: Promise) {
    val keepName = if (keepPartFileName.isNullOrBlank()) {
      ""
    } else {
      sanitizeFileName(keepPartFileName) + ".part"
    }
    ioExecutor.execute {
      var cleaned = false
      try {
        updatesDir().listFiles()?.forEach { f ->
          if (f.isFile && f.name != keepName) {
            f.delete()
          }
        }
        cleaned = true
      } catch (_: Throwable) {
        // 清理失败不影响主流程
      }
      promise.resolve(cleaned)
    }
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
   * 3. 签名证书必须与当前应用一致（镜像可能被篡改）；
   * 4. 若提供 expectedVersionName，versionName 必须与 Release 版本一致。
   */
  private fun validateArchive(file: File, expectedVersionName: String = ""): ArchiveCheck {
    val archive = archivePackageInfo(file.absolutePath, withSignatures = true)
        ?: throw ArchiveValidationException("下载的文件不是有效的安装包")
    if (archive.packageName != reactContext.packageName) {
      throw ArchiveValidationException("下载的文件不是有效的「听歌」安装包")
    }
    val archiveVersionCode = versionCodeOf(archive)
    val currentVersionCode = versionCodeOf(readPackageInfo())
    if (archiveVersionCode <= currentVersionCode) {
      throw ArchiveValidationException("安装包版本不高于当前版本，已中止更新")
    }
    val archiveDigests = signatureDigests(archive)
    val currentDigests = signatureDigests(installedPackageInfo(withSignatures = true))
    if (archiveDigests.isEmpty() ||
        currentDigests.isEmpty() ||
        archiveDigests.none { it in currentDigests }) {
      throw ArchiveValidationException("安装包签名与当前应用不一致，已拒绝安装")
    }
    val versionName = (archive.versionName ?: "").trim()
    if (expectedVersionName.isNotEmpty() && versionName != expectedVersionName) {
      val shown = versionName.ifEmpty { "未知" }
      throw ArchiveValidationException(
          "安装包版本 v$shown 与发布版本 v$expectedVersionName 不一致，已拒绝安装")
    }
    return ArchiveCheck(versionName, archiveVersionCode)
  }

  private fun updatesDir(): File = File(reactContext.filesDir, "updates").apply { mkdirs() }

  /** 删除 updatesDir 下的全部文件（安装包、.part 与残留）；调用方需在 IO 线程执行。 */
  private fun clearUpdateFiles() {
    try {
      updatesDir().listFiles()?.forEach { f -> if (f.isFile) f.delete() }
    } catch (_: Throwable) {
      // ignore
    }
  }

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

  private fun openFollowingRedirects(
      rawUrl: String,
      myGen: Long,
      rangeStart: Long = 0L,
  ): HttpURLConnection {
    var currentUrl = rawUrl
    var redirects = 0
    while (true) {
      checkNotCancelled(myGen)
      val connection = (URL(currentUrl).openConnection() as? HttpURLConnection)
          ?: throw IOException("无效的下载地址")
      connection.instanceFollowRedirects = false
      connection.connectTimeout = CONNECT_TIMEOUT_MS
      connection.readTimeout = READ_TIMEOUT_MS
      connection.requestMethod = "GET"
      connection.setRequestProperty("User-Agent", "listen-music-android")
      connection.setRequestProperty("Accept", "application/octet-stream")
      // 关闭透明压缩，保证 Range 偏移与实际写入字节一致
      connection.setRequestProperty("Accept-Encoding", "identity")
      if (rangeStart > 0L) {
        connection.setRequestProperty("Range", "bytes=$rangeStart-")
      }
      activeConnection = connection
      val code = try {
        connection.responseCode
      } catch (e: Throwable) {
        try {
          connection.disconnect()
        } catch (_: Throwable) {
          // ignore
        }
        throw e
      }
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
      return connection
    }
  }

  private data class ContentRange(val start: Long, val end: Long, val total: Long?)

  /** 解析 Content-Range：`bytes <start>-<end>/<total|*>`，非法返回 null。 */
  private fun parseContentRange(value: String): ContentRange? {
    val match = Regex("^bytes\\s+(\\d+)-(\\d+)/(\\d+|\\*)$", RegexOption.IGNORE_CASE)
        .find(value.trim()) ?: return null
    val start = match.groupValues[1].toLongOrNull() ?: return null
    val end = match.groupValues[2].toLongOrNull() ?: return null
    val totalText = match.groupValues[3]
    val total = if (totalText == "*") null else (totalText.toLongOrNull() ?: return null)
    if (end < start) {
      return null
    }
    if (total != null && end >= total) {
      return null
    }
    return ContentRange(start, end, total)
  }

  private fun doDownload(
      rawUrl: String,
      fileName: String,
      myGen: Long,
      options: DownloadOptions,
  ): WritableMap {
    val dir = updatesDir()
    val partFile = File(dir, "$fileName.part")
    val targetFile = File(dir, fileName)
    // 仅保留当前版本允许续传的 .part，清理其它版本残留与旧安装包
    dir.listFiles()?.forEach { f ->
      if (f.isFile) {
        val keep = options.resume && f.name == partFile.name
        if (!keep) {
          f.delete()
        }
      }
    }
    if (targetFile.exists()) {
      targetFile.delete()
    }
    val canResume = options.resume && partFile.isFile && partFile.length() > 0L
    return try {
      performDownload(rawUrl, partFile, targetFile, myGen, options, canResume)
    } catch (e: Throwable) {
      if (e is DownloadCancelledException || currentGen != myGen) {
        partFile.delete()
        targetFile.delete()
        throw e
      }
      if (e is ArchiveValidationException && canResume) {
        // 续传片段可能已损坏：删除后对同一来源全量重试一次
        partFile.delete()
        targetFile.delete()
        try {
          return performDownload(rawUrl, partFile, targetFile, myGen, options, false)
        } catch (e2: Throwable) {
          if (e2 is DownloadCancelledException || currentGen != myGen) {
            partFile.delete()
            targetFile.delete()
          }
          throw e2
        }
      }
      throw e
    }
  }

  private fun performDownload(
      rawUrl: String,
      partFile: File,
      targetFile: File,
      myGen: Long,
      options: DownloadOptions,
      useResume: Boolean,
  ): WritableMap {
    val allowResume = useResume && partFile.isFile && partFile.length() > 0L
    var resumedFrom = if (allowResume) partFile.length() else 0L
    if (!allowResume) {
      partFile.delete()
      resumedFrom = 0L
    }
    val connection = openFollowingRedirects(rawUrl, myGen, if (allowResume) resumedFrom else 0L)
    var downloaded = resumedFrom
    var total = -1L
    var append = false
    try {
      val code = connection.responseCode
      if (code == 416 && allowResume) {
        // 片段与服务器不一致：丢弃后全量重下
        connection.disconnect()
        partFile.delete()
        return performDownload(rawUrl, partFile, targetFile, myGen, options, false)
      }
      if (code == 206 && allowResume) {
        val range = parseContentRange(connection.getHeaderField("Content-Range") ?: "")
        if (range == null || range.start != resumedFrom ||
            range.total == null || range.total <= resumedFrom ||
            !partFile.isFile || partFile.length() != resumedFrom) {
          connection.disconnect()
          partFile.delete()
          return performDownload(rawUrl, partFile, targetFile, myGen, options, false)
        }
        total = range.total
        append = true
      } else if (code == 200) {
        // 首次下载或服务端忽略 Range：从 0 开始覆盖写入
        resumedFrom = 0L
        downloaded = 0L
        total = connection.contentLengthLong.takeIf { it > 0 } ?: -1L
        append = false
      } else if (code == 206) {
        connection.disconnect()
        throw IOException("下载服务器响应异常")
      } else {
        connection.disconnect()
        throw HttpStatusException(httpErrorMessage(code), code)
      }

      emitProgress(downloaded, total, percentOf(downloaded, total))
      connection.inputStream.use { input ->
        FileOutputStream(partFile, append).use { output ->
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
            val percent = percentOf(downloaded, total)
            val now = System.currentTimeMillis()
            if (percent != lastPercent || now - lastEmitAt >= 200L) {
              lastEmitAt = now
              lastPercent = percent
              emitProgress(downloaded, total, percent)
            }
          }
          output.flush()
        }
      }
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
      throw ArchiveValidationException("下载的安装包为空")
    }
    if (total > 0 && downloaded != total) {
      // 保留 .part：下次重试可继续续传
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
      validateArchive(targetFile, options.expectedVersionName)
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

  private fun percentOf(downloaded: Long, total: Long): Int {
    return if (total > 0) {
      ((downloaded * 100L) / total).toInt().coerceIn(0, 100)
    } else {
      -1
    }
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

  private data class DownloadOptions(val resume: Boolean, val expectedVersionName: String)

  /** 安装包缺失 / 版本 / 签名等校验失败（文件已删除，不应再续传） */
  private class ArchiveValidationException(message: String) : IOException(message)

  private class HttpStatusException(message: String, val statusCode: Int) : IOException(message)

  private class DownloadCancelledException : Exception("已取消下载")

  companion object {
    const val EVENT = "ListenMusicUpdateEvent"
    private const val CONNECT_TIMEOUT_MS = 8_000
    private const val READ_TIMEOUT_MS = 15_000
  }
}
