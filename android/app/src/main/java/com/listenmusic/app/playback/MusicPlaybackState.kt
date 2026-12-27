package com.listenmusic.app.playback

import android.os.Bundle

/**
 * JS 与 MusicPlaybackService 之间共享的播放状态与事件回调（同进程内存单例）。
 */
object MusicPlaybackState {
    @Volatile var title: String = ""
    @Volatile var artist: String = ""
    @Volatile var artworkUrl: String = ""
    @Volatile var durationMs: Long = 0L
    @Volatile var hasPrev: Boolean = true
    @Volatile var hasNext: Boolean = true

    /** 通知栏 / 媒体卡片副标题状态（加载中 / 失败重试提示）；为空时显示歌手名 */
    @Volatile var statusText: String = ""

    /** 期望播放倍速（1.0 为原速；仅本次进程运行内有效，服务重建后仍沿用） */
    @Volatile var playbackRate: Float = 1f

    /** 服务是否已经在运行（用于避免重复 startForegroundService） */
    @Volatile var serviceRunning: Boolean = false

    /** 原生层向 JS 派发播放事件的回调（由 MusicPlaybackModule 注入） */
    @Volatile var onEvent: ((String, Bundle?) -> Unit)? = null
}
