package com.listenmusic.app.playback

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.media.app.NotificationCompat.MediaStyle
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import com.listenmusic.app.R
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * 原生播放服务（前台服务 + ExoPlayer + MediaSessionCompat + 媒体通知）：
 *
 * 播放引擎运行在原生前台服务中，不再依赖 React Native 视图挂载，
 * 因此在后台 / 息屏 / 通知栏切歌时也能立即停掉上一首、解析并播放下一首。
 *
 * 职责划分：
 * - JS（playerStore）维护队列、循环 / 随机逻辑与播放地址解析，通过 MusicPlayback 模块下发 prepare / play(url)；
 * - 原生负责 ExoPlayer 播放、音频焦点、WakeLock、进度上报、媒体会话与通知栏 / 锁屏控制；
 * - 通知栏与锁屏上的 播放/暂停 直接由原生处理并回报 JS；上一首 / 下一首 / 停止 交给 JS 队列逻辑处理。
 */
class MusicPlaybackService : Service() {

    private var player: ExoPlayer? = null
    private var session: MediaSessionCompat? = null
    private var foregroundStarted = false
    private var hasUrl = false

    private val mainHandler = Handler(Looper.getMainLooper())
    private val artworkExecutor = Executors.newSingleThreadExecutor()
    private var requestedArtUrl: String? = null
    private var artwork: Bitmap? = null

    private val progressTicker = object : Runnable {
        override fun run() {
            val p = player ?: return
            if (p.isPlaying) {
                emitProgress(p)
                updateSessionState()
                mainHandler.postDelayed(this, 500L)
            }
        }
    }

    private val playerListener = object : Player.Listener {
        override fun onIsPlayingChanged(isPlaying: Boolean) {
            emitState()
            if (!isPlaying) {
                emitProgress(player)
            }
            syncSessionAndNotification()
            restartTicker()
        }

        override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
            // 缓冲 / 拖动期间 playWhenReady 仍为 true 而 isPlaying 为 false，需与「真正暂停」区分
            emitState()
        }

        override fun onPlaybackStateChanged(playbackState: Int) {
            val p = player ?: return
            when (playbackState) {
                Player.STATE_READY -> {
                    val dur = p.duration
                    if (dur > 0) {
                        MusicPlaybackState.durationMs = dur
                    }
                    emitEvent(
                        "ready",
                        Bundle().apply {
                            putLong("durationMs", if (dur > 0) dur else MusicPlaybackState.durationMs)
                        }
                    )
                    syncSessionAndNotification()
                    restartTicker()
                }
                Player.STATE_ENDED -> {
                    emitEvent("ended", null)
                    syncSessionAndNotification()
                    restartTicker()
                }
                Player.STATE_BUFFERING -> {
                    updateSessionState()
                }
                else -> {}
            }
        }

        override fun onPlayerError(error: PlaybackException) {
            val msg = error.message?.takeIf { it.isNotBlank() } ?: error.errorCodeName
            emitEvent("error", Bundle().apply { putString("message", msg) })
            syncSessionAndNotification()
            restartTicker()
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        MusicPlaybackState.serviceRunning = true
        createChannel()

        val attrs = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()
        // 统一注入浏览器 UA 与 B 站 Referer：B 站音频 CDN 缺少 Referer 会返回 403
        val defaultHeaders = mapOf(
            "User-Agent" to
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            "Referer" to "https://www.bilibili.com/"
        )
        val dataSourceFactory = DefaultHttpDataSource.Factory()
            .setDefaultRequestProperties(defaultHeaders)
            .setAllowCrossProtocolRedirects(true)
        val mediaSourceFactory = DefaultMediaSourceFactory(dataSourceFactory)
        player = ExoPlayer.Builder(this)
            .setMediaSourceFactory(mediaSourceFactory)
            .build()
            .apply {
                // 由 ExoPlayer 统一处理音频焦点（来电 / 其他应用播放时自动暂停 / 恢复）
                setAudioAttributes(attrs, true)
                // 拔出耳机时自动暂停
                setHandleAudioBecomingNoisy(true)
                // 播放期间持有 Partial WakeLock + WifiLock，保证后台 / 息屏不断流
                setWakeMode(C.WAKE_MODE_NETWORK)
                // 沿用当前倍速（保持音调不变）
                setPlaybackParameters(
                    PlaybackParameters(MusicPlaybackState.playbackRate.coerceIn(0.5f, 2.0f))
                )
                addListener(playerListener)
            }
        setupSession()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_PREPARE -> {
                applyPrepare(intent)
                handlePrepare()
            }
            ACTION_PLAY_URL -> {
                val url = intent.getStringExtra(EXTRA_URL) ?: ""
                if (url.isNotBlank()) {
                    handlePlayUrl(
                        url,
                        intent.getLongExtra(EXTRA_START_MS, 0L).coerceAtLeast(0L)
                    )
                } else {
                    refreshNotification()
                }
            }
            ACTION_PAUSE -> player?.pause()
            ACTION_RESUME -> {
                val p = player
                if (hasUrl && p != null) resumeNative() else emitAction("play")
            }
            ACTION_TOGGLE -> {
                val p = player
                if (hasUrl && p != null) {
                    if (p.isPlaying) p.pause() else resumeNative()
                } else {
                    emitAction("play")
                }
            }
            ACTION_SEEK -> {
                val p = player
                if (hasUrl && p != null) {
                    p.seekTo(intent.getLongExtra(EXTRA_POSITION_MS, 0L).coerceAtLeast(0L))
                    updateSessionState()
                    emitProgress(p)
                }
            }
            ACTION_SET_RATE -> {
                val rate = intent.getFloatExtra(
                    EXTRA_PLAYBACK_RATE,
                    MusicPlaybackState.playbackRate
                ).coerceIn(0.5f, 2.0f)
                MusicPlaybackState.playbackRate = rate
                player?.playbackParameters = PlaybackParameters(rate)
            }
            ACTION_REPLAY -> {
                val p = player
                if (hasUrl && p != null) {
                    p.seekTo(0L)
                    p.play()
                }
            }
            ACTION_PREV -> emitAction("prev")
            ACTION_NEXT -> emitAction("next")
            ACTION_REFRESH -> {
                if (MusicPlaybackState.title.isBlank()) {
                    stopPlayback()
                    return START_NOT_STICKY
                }
                syncSessionAndNotification()
            }
            ACTION_STOP -> {
                stopPlayback()
                return START_NOT_STICKY
            }
            else -> {
                if (MusicPlaybackState.title.isBlank()) {
                    stopPlayback()
                    return START_NOT_STICKY
                }
                syncSessionAndNotification()
            }
        }
        return START_NOT_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // 从最近任务划掉应用：停止播放、移除通知，并通知 JS 清理播放状态
        emitAction("stop")
        stopPlayback()
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        MusicPlaybackState.serviceRunning = false
        mainHandler.removeCallbacks(progressTicker)
        if (foregroundStarted) {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            foregroundStarted = false
        }
        NotificationManagerCompat.from(this).cancel(NOTIF_ID)
        session?.let {
            it.isActive = false
            it.release()
        }
        session = null
        player?.let {
            it.removeListener(playerListener)
            it.release()
        }
        player = null
        artworkExecutor.shutdownNow()
        super.onDestroy()
    }

    /* ------------------------------ 播放控制 ------------------------------ */

    private fun applyPrepare(intent: Intent) {
        val st = MusicPlaybackState
        st.title = intent.getStringExtra(EXTRA_TITLE) ?: ""
        st.artist = intent.getStringExtra(EXTRA_ARTIST) ?: ""
        st.artworkUrl = intent.getStringExtra(EXTRA_ARTWORK) ?: ""
        st.durationMs = intent.getLongExtra(EXTRA_DURATION_MS, 0L)
        st.hasPrev = intent.getBooleanExtra(EXTRA_HAS_PREV, true)
        st.hasNext = intent.getBooleanExtra(EXTRA_HAS_NEXT, true)
    }

    /** 切歌开始（地址尚未解析）：立即停掉上一首，并将通知更新为新歌（暂停 / 加载中状态）。 */
    private fun handlePrepare() {
        if (MusicPlaybackState.title.isBlank()) {
            stopPlayback()
            return
        }
        hasUrl = false
        mainHandler.removeCallbacks(progressTicker)
        player?.let {
            it.stop()
            it.clearMediaItems()
        }
        syncSessionAndNotification()
    }

    private fun handlePlayUrl(url: String, startPositionMs: Long = 0L) {
        val st = MusicPlaybackState
        val p = player
        if (p == null || st.title.isBlank()) {
            stopPlayback()
            return
        }
        hasUrl = true
        val meta = MediaMetadata.Builder()
            .setTitle(st.title)
            .setArtist(st.artist)
            .build()
        p.setMediaItem(MediaItem.Builder().setUri(url).setMediaMetadata(meta).build())
        // 切歌 / 重试 / 服务重建后重新应用当前倍速，保证新曲目沿用所选倍速
        p.playbackParameters = PlaybackParameters(
            MusicPlaybackState.playbackRate.coerceIn(0.5f, 2.0f)
        )
        p.prepare()
        if (startPositionMs > 0L) {
            // 冷启动续播 / 重试：从上次保存或当前进度继续
            p.seekTo(startPositionMs)
        }
        p.playWhenReady = true
        syncSessionAndNotification()
    }

    private fun resumeNative() {
        val p = player ?: return
        if (p.playbackState == Player.STATE_ENDED) {
            p.seekTo(0L)
        }
        p.play()
    }

    private fun stopPlayback() {
        hasUrl = false
        mainHandler.removeCallbacks(progressTicker)
        if (foregroundStarted) {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            foregroundStarted = false
        }
        NotificationManagerCompat.from(this).cancel(NOTIF_ID)
        player?.let {
            it.stop()
            it.clearMediaItems()
        }
        session?.isActive = false
        MusicPlaybackState.title = ""
        MusicPlaybackState.statusText = ""
        stopSelf()
    }

    /* ------------------------------ MediaSession ------------------------------ */

    private fun setupSession() {
        val s = MediaSessionCompat(this, "ListenMusic")
        s.setCallback(object : MediaSessionCompat.Callback() {
            override fun onPlay() {
                val p = player
                if (hasUrl && p != null) {
                    resumeNative()
                } else {
                    emitAction("play")
                }
            }

            override fun onPause() {
                player?.pause()
            }

            override fun onStop() {
                emitAction("stop")
            }

            override fun onSkipToNext() = emitAction("next")

            override fun onSkipToPrevious() = emitAction("prev")

            override fun onSeekTo(pos: Long) {
                val p = player
                if (hasUrl && p != null) {
                    p.seekTo(pos.coerceAtLeast(0L))
                    updateSessionState()
                    emitProgress(p)
                }
            }
        })
        s.setSessionActivity(contentPendingIntent())
        s.isActive = true
        session = s
    }

    private fun buildMetadata(): MediaMetadataCompat {
        val st = MusicPlaybackState
        val actualDur = player?.duration?.takeIf { it > 0 } ?: st.durationMs
        // 有状态文案（正在解析 / 失败重试提示）时占用副标题位置，否则显示歌手
        val subtitle = if (st.statusText.isNotBlank()) st.statusText else st.artist
        val builder = MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, st.title)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, subtitle)
            .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, st.artist)
            .putLong(
                MediaMetadataCompat.METADATA_KEY_DURATION,
                if (actualDur > 0) actualDur else -1L
            )
        val art = if (requestedArtUrl == st.artworkUrl) artwork else null
        if (art != null) {
            builder.putBitmap(MediaMetadataCompat.METADATA_KEY_ART, art)
            builder.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, art)
        }
        return builder.build()
    }

    private fun updateSessionState() {
        val s = session ?: return
        val st = MusicPlaybackState
        val p = player
        val playing = p?.isPlaying == true
        var actions = PlaybackStateCompat.ACTION_PLAY or
            PlaybackStateCompat.ACTION_PAUSE or
            PlaybackStateCompat.ACTION_PLAY_PAUSE or
            PlaybackStateCompat.ACTION_STOP or
            PlaybackStateCompat.ACTION_SEEK_TO
        if (st.hasPrev) actions = actions or PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS
        if (st.hasNext) actions = actions or PlaybackStateCompat.ACTION_SKIP_TO_NEXT
        val pos = p?.currentPosition?.coerceAtLeast(0L) ?: 0L
        val buffered = p?.bufferedPosition?.coerceAtLeast(0L) ?: 0L
        val state = PlaybackStateCompat.Builder()
            .setActions(actions)
            .setState(
                if (playing) PlaybackStateCompat.STATE_PLAYING else PlaybackStateCompat.STATE_PAUSED,
                pos,
                if (playing) 1f else 0f,
                SystemClock.elapsedRealtime()
            )
            .setBufferedPosition(buffered)
            .build()
        s.setPlaybackState(state)
    }

    /* ------------------------------ 通知 ------------------------------ */

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    "正在播放",
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    description = "显示正在播放或暂停的歌曲与播放控制"
                    setShowBadge(false)
                    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                    setSound(null, null)
                    enableVibration(false)
                }
                nm.createNotificationChannel(channel)
            }
        }
    }

    private fun syncSessionAndNotification() {
        val st = MusicPlaybackState
        if (st.title.isBlank()) {
            return
        }
        ensureArtwork(st.artworkUrl)
        session?.setMetadata(buildMetadata())
        updateSessionState()
        refreshNotification()
    }

    private fun refreshNotification() {
        val st = MusicPlaybackState
        if (st.title.isBlank()) {
            return
        }
        val playing = player?.isPlaying == true
        val art = if (requestedArtUrl == st.artworkUrl) artwork else null
        val subtitle = if (st.statusText.isNotBlank()) st.statusText else st.artist.ifBlank { "听歌" }

        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.stat_notify_music)
            .setContentTitle(st.title)
            .setContentText(subtitle)
            .setContentIntent(contentPendingIntent())
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setSilent(true)
            .setOngoing(playing)
        if (art != null) {
            builder.setLargeIcon(art)
        }

        val compactIndices = ArrayList<Int>()
        if (st.hasPrev) {
            compactIndices.add(0)
            builder.addAction(
                R.drawable.ic_notif_prev,
                "上一首",
                servicePendingIntent(ACTION_PREV, 1)
            )
        }
        val toggleIndex = if (st.hasPrev) 1 else 0
        compactIndices.add(toggleIndex)
        builder.addAction(
            if (playing) R.drawable.ic_notif_pause else R.drawable.ic_notif_play,
            if (playing) "暂停" else "播放",
            servicePendingIntent(ACTION_TOGGLE, 2)
        )
        if (st.hasNext) {
            compactIndices.add(compactIndices.size)
            builder.addAction(
                R.drawable.ic_notif_next,
                "下一首",
                servicePendingIntent(ACTION_NEXT, 3)
            )
        }
        session?.let { s ->
            val style = MediaStyle()
                .setMediaSession(s.sessionToken)
                .setShowActionsInCompactView(*compactIndices.toIntArray())
            builder.setStyle(style)
        }

        val notification = builder.build()
        if (!foregroundStarted) {
            ServiceCompat.startForeground(
                this,
                NOTIF_ID,
                notification,
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                } else {
                    0
                }
            )
            foregroundStarted = true
        } else {
            NotificationManagerCompat.from(this).notify(NOTIF_ID, notification)
        }
    }

    /* ------------------------------ 封面加载 ------------------------------ */

    private fun ensureArtwork(url: String) {
        if (url == requestedArtUrl) {
            return
        }
        requestedArtUrl = url
        if (url.isBlank()) {
            artwork = null
            return
        }
        artworkExecutor.execute {
            val bmp = loadBitmap(url)
            mainHandler.post {
                if (requestedArtUrl == url) {
                    artwork = bmp
                    if (MusicPlaybackState.title.isNotBlank()) {
                        syncSessionAndNotification()
                    }
                }
            }
        }
    }

    private fun loadBitmap(url: String): Bitmap? {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(url).openConnection() as HttpURLConnection).apply {
                connectTimeout = 6000
                readTimeout = 8000
                instanceFollowRedirects = true
                setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android) ListenMusic")
            }
            if (conn.responseCode !in 200..299) {
                return null
            }
            val bytes = conn.inputStream.use { it.readBytes() }
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            var sample = 1
            val maxSide = 512
            while (
                bounds.outWidth / sample > maxSide * 2 ||
                bounds.outHeight / sample > maxSide * 2
            ) {
                sample *= 2
            }
            val opts = BitmapFactory.Options().apply { inSampleSize = sample }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
        } catch (_: Throwable) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    /* ------------------------------ 工具 ------------------------------ */

    private fun contentPendingIntent(): PendingIntent {
        val launch = packageManager.getLaunchIntentForPackage(packageName)?.apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        } ?: Intent().setClassName(packageName, "$packageName.MainActivity").apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        return PendingIntent.getActivity(
            this,
            0,
            launch,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun servicePendingIntent(action: String, requestCode: Int): PendingIntent {
        val intent = Intent(this, MusicPlaybackService::class.java).setAction(action)
        return PendingIntent.getService(
            this,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun restartTicker() {
        mainHandler.removeCallbacks(progressTicker)
        if (player?.isPlaying == true) {
            mainHandler.postDelayed(progressTicker, 500L)
        }
    }

    private fun emitState() {
        val p = player
        emitEvent(
            "state",
            Bundle().apply {
                putBoolean("playing", p?.isPlaying == true)
                putBoolean("playWhenReady", p?.playWhenReady == true)
                // Player.STATE_ENDED 时由 JS 的 ended 逻辑决定单曲循环 / 下一首，避免误当作普通暂停
                putInt("playbackState", p?.playbackState ?: Player.STATE_IDLE)
            }
        )
    }

    private fun emitProgress(p: Player?) {
        val pos = p?.currentPosition?.coerceAtLeast(0L) ?: 0L
        emitEvent("progress", Bundle().apply { putLong("positionMs", pos) })
    }

    private fun emitAction(action: String) {
        emitEvent("action", Bundle().apply { putString("action", action) })
    }

    private fun emitEvent(type: String, data: Bundle?) {
        MusicPlaybackState.onEvent?.invoke(type, data)
    }

    companion object {
        private const val CHANNEL_ID = "listenmusic_playback"
        private const val NOTIF_ID = 1001

        const val ACTION_PREPARE = "com.listenmusic.app.playback.PREPARE"
        const val ACTION_PLAY_URL = "com.listenmusic.app.playback.PLAY_URL"
        const val ACTION_PAUSE = "com.listenmusic.app.playback.PAUSE"
        const val ACTION_RESUME = "com.listenmusic.app.playback.RESUME"
        const val ACTION_TOGGLE = "com.listenmusic.app.playback.TOGGLE"
        const val ACTION_SEEK = "com.listenmusic.app.playback.SEEK"
        const val ACTION_SET_RATE = "com.listenmusic.app.playback.SET_RATE"
        const val ACTION_REPLAY = "com.listenmusic.app.playback.REPLAY"
        const val ACTION_REFRESH = "com.listenmusic.app.playback.REFRESH"
        const val ACTION_STOP = "com.listenmusic.app.playback.STOP"
        const val ACTION_PREV = "com.listenmusic.app.playback.PREV"
        const val ACTION_NEXT = "com.listenmusic.app.playback.NEXT"

        const val EXTRA_TITLE = "title"
        const val EXTRA_ARTIST = "artist"
        const val EXTRA_ARTWORK = "artworkUrl"
        const val EXTRA_DURATION_MS = "durationMs"
        const val EXTRA_HAS_PREV = "hasPrev"
        const val EXTRA_HAS_NEXT = "hasNext"
        const val EXTRA_URL = "url"
        const val EXTRA_START_MS = "startMs"
        const val EXTRA_POSITION_MS = "positionMs"
        const val EXTRA_PLAYBACK_RATE = "playbackRate"

        /** 启动 / 投递指令：服务已在前台运行时直接 startService，否则 startForegroundService */
        fun start(context: Context, intent: Intent) {
            val ctx = context.applicationContext
            if (MusicPlaybackState.serviceRunning) {
                try {
                    ctx.startService(intent)
                    return
                } catch (_: Throwable) {
                    // 服务刚被销毁时退回 startForegroundService
                }
            }
            ContextCompat.startForegroundService(ctx, intent)
        }
    }
}
