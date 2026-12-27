package com.listenmusic.app.playback

import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.modules.core.DeviceEventManagerModule

/**
 * JS 侧通过 NativeModules.MusicPlayback 控制原生 ExoPlayer 播放服务，
 * 并通过 DeviceEventEmitter 的 ListenMusicPlayerEvent 事件接收播放状态与进度。
 */
class MusicPlaybackModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    init {
        MusicPlaybackState.onEvent = { type, data -> emitEvent(type, data) }
    }

    override fun getName(): String = "MusicPlayback"

    @ReactMethod
    fun prepare(config: ReadableMap) {
        val st = MusicPlaybackState
        st.title = config.stringOrEmpty("title")
        st.artist = config.stringOrEmpty("artist")
        st.artworkUrl = config.stringOrEmpty("artworkUrl")
        st.durationMs = config.longOrZero("durationMs")
        st.hasPrev = config.boolOrFalse("hasPrev")
        st.hasNext = config.boolOrFalse("hasNext")
        if (st.title.isBlank()) {
            stop()
            return
        }
        st.statusText = "正在解析播放地址…"
        val intent = Intent(reactContext.applicationContext, MusicPlaybackService::class.java)
            .setAction(MusicPlaybackService.ACTION_PREPARE)
            .putExtra(MusicPlaybackService.EXTRA_TITLE, st.title)
            .putExtra(MusicPlaybackService.EXTRA_ARTIST, st.artist)
            .putExtra(MusicPlaybackService.EXTRA_ARTWORK, st.artworkUrl)
            .putExtra(MusicPlaybackService.EXTRA_DURATION_MS, st.durationMs)
            .putExtra(MusicPlaybackService.EXTRA_HAS_PREV, st.hasPrev)
            .putExtra(MusicPlaybackService.EXTRA_HAS_NEXT, st.hasNext)
        MusicPlaybackService.start(reactContext, intent)
    }

    @ReactMethod
    fun play(url: String, startPositionMs: Double) {
        if (url.isBlank()) {
            return
        }
        MusicPlaybackState.statusText = ""
        val intent = Intent(reactContext.applicationContext, MusicPlaybackService::class.java)
            .setAction(MusicPlaybackService.ACTION_PLAY_URL)
            .putExtra(MusicPlaybackService.EXTRA_URL, url)
            .putExtra(
                MusicPlaybackService.EXTRA_START_MS,
                startPositionMs.toLong().coerceAtLeast(0L)
            )
        MusicPlaybackService.start(reactContext, intent)
    }

    /** 更新通知栏 / 媒体卡片的副标题状态（失败重试提示）；传空字符串恢复显示歌手 */
    @ReactMethod
    fun setStatus(text: String) {
        MusicPlaybackState.statusText = text
        if (!MusicPlaybackState.serviceRunning) {
            return
        }
        val intent = Intent(reactContext.applicationContext, MusicPlaybackService::class.java)
            .setAction(MusicPlaybackService.ACTION_REFRESH)
        MusicPlaybackService.start(reactContext, intent)
    }

    @ReactMethod
    fun pause() {
        sendSimple(MusicPlaybackService.ACTION_PAUSE)
    }

    @ReactMethod
    fun resume() {
        sendSimple(MusicPlaybackService.ACTION_RESUME)
    }

    @ReactMethod
    fun seekTo(positionMs: Double) {
        if (!MusicPlaybackState.serviceRunning) {
            return
        }
        val intent = Intent(reactContext.applicationContext, MusicPlaybackService::class.java)
            .setAction(MusicPlaybackService.ACTION_SEEK)
            .putExtra(MusicPlaybackService.EXTRA_POSITION_MS, positionMs.toLong().coerceAtLeast(0L))
        MusicPlaybackService.start(reactContext, intent)
    }

    /** 设置播放倍速（0.5x ~ 2.0x）；服务未运行时也记住，下次 play(url) 时生效 */
    @ReactMethod
    fun setRate(rate: Double) {
        val safe = if (rate.isFinite()) rate.coerceIn(0.5, 2.0) else 1.0
        MusicPlaybackState.playbackRate = safe.toFloat()
        if (!MusicPlaybackState.serviceRunning) {
            return
        }
        val intent = Intent(reactContext.applicationContext, MusicPlaybackService::class.java)
            .setAction(MusicPlaybackService.ACTION_SET_RATE)
            .putExtra(MusicPlaybackService.EXTRA_PLAYBACK_RATE, safe.toFloat())
        MusicPlaybackService.start(reactContext, intent)
    }

    @ReactMethod
    fun replay() {
        sendSimple(MusicPlaybackService.ACTION_REPLAY)
    }

    @ReactMethod
    fun stop() {
        MusicPlaybackState.title = ""
        MusicPlaybackState.statusText = ""
        if (!MusicPlaybackState.serviceRunning) {
            return
        }
        try {
            val ctx = reactContext.applicationContext
            ctx.stopService(Intent(ctx, MusicPlaybackService::class.java))
        } catch (_: Throwable) {
            // ignore
        }
    }

    /** 兼容 NativeEventEmitter 的监听器注册（实际事件通过 RCTDeviceEventEmitter 派发） */
    @ReactMethod
    fun addListener(@Suppress("UNUSED_PARAMETER") eventName: String) {
        // no-op
    }

    @ReactMethod
    fun removeListeners(@Suppress("UNUSED_PARAMETER") count: Int) {
        // no-op
    }

    private fun sendSimple(action: String) {
        if (!MusicPlaybackState.serviceRunning) {
            return
        }
        val intent = Intent(reactContext.applicationContext, MusicPlaybackService::class.java)
            .setAction(action)
        MusicPlaybackService.start(reactContext, intent)
    }

    private fun emitEvent(type: String, data: Bundle?) {
        val ctx = reactContext
        Handler(Looper.getMainLooper()).post {
            try {
                val map = Arguments.createMap()
                map.putString("type", type)
                if (data != null) {
                    for (key in data.keySet()) {
                        @Suppress("DEPRECATION")
                        when (val v = data.get(key)) {
                            is Boolean -> map.putBoolean(key, v)
                            is Int -> map.putInt(key, v)
                            is Long -> map.putDouble(key, v.toDouble())
                            is Float -> map.putDouble(key, v.toDouble())
                            is Double -> map.putDouble(key, v)
                            is String -> map.putString(key, v)
                        }
                    }
                }
                ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    .emit(EVENT, map)
            } catch (_: Throwable) {
                // JS 实例不可用时忽略
            }
        }
    }

    private fun ReadableMap.stringOrEmpty(key: String): String =
        if (hasKey(key) && !isNull(key)) (getString(key) ?: "") else ""

    private fun ReadableMap.boolOrFalse(key: String): Boolean =
        hasKey(key) && !isNull(key) && getBoolean(key)

    private fun ReadableMap.longOrZero(key: String): Long =
        if (hasKey(key) && !isNull(key)) {
            try {
                getDouble(key).toLong()
            } catch (_: Throwable) {
                0L
            }
        } else {
            0L
        }

    companion object {
        const val EVENT = "ListenMusicPlayerEvent"
    }
}
