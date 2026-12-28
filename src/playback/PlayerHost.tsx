import { useEffect, useRef } from 'react';
import { PermissionsAndroid, Platform } from 'react-native';
import { getSongUrl, prefetchSongUrl } from '../api';
import {
  addMusicPlayerListener,
  playUrl,
  prepareTrack,
  replayNative,
  seekNativeTo,
  setNativePlaying,
  setNativeRate,
  setNativeStatus,
  stopNative,
  type MusicPlayerEvent,
} from '../services/musicPlayer';
import { usePlayerStore } from '../store/playerStore';
import { recordPlaybackFailure } from '../store/failureStore';

/** 连续自动跳过上限，避免整张不可播放的歌单无限请求。 */
const MAX_AUTO_SKIP = 8;

/**
 * 播放控制器（不渲染任何视图）：
 * - 解析播放地址（支持前台 / 后台），把地址交给原生 ExoPlayer 播放服务；
 * - 监听原生播放事件（进度 / 播放暂停 / 播完 / 出错 / 通知栏操作）并同步到 playerStore；
 * - 播放引擎完全运行在原生前台服务中，后台 / 息屏时通知栏切歌也能立即停掉上一首并播放新歌。
 */
export default function PlayerHost() {
  const track = usePlayerStore(s =>
    s.index >= 0 && s.index < s.queue.length ? s.queue[s.index] : undefined,
  );
  const requestSeq = usePlayerStore(s => s.requestSeq);
  const seekSeq = usePlayerStore(s => s.seekSeq);
  const isPlaying = usePlayerStore(s => s.isPlaying);
  const playbackRate = usePlayerStore(s => s.playbackRate);
  const sleepTimerMode = usePlayerStore(s => s.sleepTimerMode);
  const sleepTimerEndsAt = usePlayerStore(s => s.sleepTimerEndsAt);

  const failCountRef = useRef(0);
  const retriedRef = useRef(false);
  const resolvedSeqRef = useRef(0);
  const hasNativeUrlRef = useRef(false);
  /** 每次开始新解析 / 停止 / 切歌时递增，在途异步结果只在代号一致时生效 */
  const playbackTokenRef = useRef(0);

  /** 交给原生播放前同步当前倍速（原生 handlePlayUrl 也会按共享状态重新应用，双保险） */
  const startNativePlayback = (url: string, startPositionMs: number) => {
    setNativeRate(usePlayerStore.getState().playbackRate);
    playUrl(url, startPositionMs);
  };

  const trackKey = track?.key;
  const trackUrlId = track?.urlId;
  const trackSource = track?.source;

  /* ---------------- 原生事件回调（用 ref 保存最新闭包，监听只注册一次） ---------------- */

  const onEndedRef = useRef<() => void>(() => {});
  const onErrorRef = useRef<(message: string) => void>(() => {});
  const onNativeActionRef = useRef<(action: string) => void>(() => {});

  onEndedRef.current = () => {
    const st = usePlayerStore.getState();
    if (st.sleepTimerMode === 'track-end') {
      // 「播完当前曲」优先于单曲循环 / 列表循环 / 随机：不重播也不切下一首
      if (st.duration > 0) {
        st.setProgress(st.duration);
      }
      st.setLoading(false);
      st.setPlaying(false);
      st.clearSleepTimer();
      st.setNotice('播完当前曲，睡眠定时结束');
      return;
    }
    if (st.repeat === 'one') {
      replayNative();
      st.setProgress(0);
      st.setPlaying(true);
      return;
    }
    // 真正切换曲目（requestSeq 变化）时立即作废上一首可能仍在途的解析结果；
    // 列表到底 / 单曲队列的「停住 / 从头播」不切换曲目，不能作废当前解析
    const seqBefore = st.requestSeq;
    st.next(true);
    if (usePlayerStore.getState().requestSeq !== seqBefore) {
      playbackTokenRef.current += 1;
    }
  };

  onNativeActionRef.current = (action: string) => {
    const st = usePlayerStore.getState();
    if (action === 'next') {
      const seqBefore = st.requestSeq;
      st.next();
      if (usePlayerStore.getState().requestSeq !== seqBefore) {
        playbackTokenRef.current += 1;
      }
    } else if (action === 'prev') {
      const seqBefore = st.requestSeq;
      st.prev();
      if (usePlayerStore.getState().requestSeq !== seqBefore) {
        playbackTokenRef.current += 1;
      }
    } else if (action === 'stop') {
      // 停止播放时同时作废在途的地址解析 / 报错重试，避免返回后又把歌播起来
      playbackTokenRef.current += 1;
      hasNativeUrlRef.current = false;
      retriedRef.current = false;
      stopNative();
      st.stop();
    } else if (action === 'play') {
      if (!st.isPlaying) {
        st.toggle();
      }
    }
  };

  onErrorRef.current = (_message: string) => {
    const st = usePlayerStore.getState();
    const cur = st.index >= 0 ? st.queue[st.index] : undefined;
    if (!cur) {
      return;
    }
    const token = playbackTokenRef.current;
    const seq = st.requestSeq;
    const key = cur.key;
    const isStale = () => {
      if (token !== playbackTokenRef.current) {
        return true;
      }
      const now = usePlayerStore.getState();
      return now.requestSeq !== seq || now.queue[now.index]?.key !== key;
    };
    const skip = (reason: string) => {
      if (isStale()) {
        return;
      }
      // 播放阶段解析 / 重试仍失败：写入与导入阶段共用的解析失败记录
      recordPlaybackFailure(cur, reason);
      const now = usePlayerStore.getState();
      failCountRef.current += 1;
      if (
        now.queue.length > 1 &&
        failCountRef.current < Math.min(now.queue.length, MAX_AUTO_SKIP)
      ) {
        now.setNotice(`《${cur.name}》${reason}，已自动跳过`);
        now.setLoading(false);
        now.setPlaying(false);
        now.next(true);
      } else {
        now.setError(`《${cur.name}》${reason}`);
        now.setLoading(false);
        now.setPlaying(false);
        failCountRef.current = 0;
        hasNativeUrlRef.current = false;
        // 保留通知栏（暂停态 + 重试提示），点播放键会重新走解析 / 重试
        setNativeStatus('播放失败 · 点播放重试');
      }
    };

    if (!retriedRef.current) {
      retriedRef.current = true;
      (async () => {
        try {
          const url = await getSongUrl(cur, 320, true);
          // 等待期间可能已切歌 / 停止 / 清空队列：丢弃旧请求的结果
          if (isStale()) {
            return;
          }
          if (url) {
            const curState = usePlayerStore.getState();
            const startMs = Math.max(0, Math.round(curState.progress * 1000));
            hasNativeUrlRef.current = true;
            curState.setSourceUrl(url);
            curState.setError(null);
            curState.setLoading(true);
            startNativePlayback(url, startMs);
            if (!usePlayerStore.getState().isPlaying) {
              setNativePlaying(false);
            }
            const nextTrack = curState.queue[curState.index + 1];
            if (nextTrack && nextTrack.key !== cur.key) {
              prefetchSongUrl(nextTrack).catch(() => {});
            }
          } else {
            skip('播放失败');
          }
        } catch {
          skip('播放失败');
        }
      })();
    } else {
      skip('播放失败');
    }
  };

  useEffect(() => {
    const sub = addMusicPlayerListener((ev: MusicPlayerEvent) => {
      const st = usePlayerStore.getState();
      switch (ev.type) {
        case 'state': {
          const playing = !!ev.playing;
          if (playing) {
            st.setPlaying(true);
            st.setLoading(false);
          } else if (
            ev.playWhenReady === false &&
            st.isPlaying &&
            !st.isLoading &&
            ev.playbackState !== 4
          ) {
            // 仅「真正暂停」（通知栏 / 耳机 / 音频焦点导致 playWhenReady=false）才同步暂停；
            // 缓冲 / 拖动进度时 playWhenReady 仍为 true，不应把 App 内状态改成暂停；
            // playbackState === 4（自然播完）由 ended 事件处理单曲循环 / 下一首。
            st.pause();
          }
          break;
        }
        case 'ready': {
          if (typeof ev.durationMs === 'number' && ev.durationMs > 0) {
            st.setDuration(ev.durationMs / 1000);
          }
          st.setLoading(false);
          break;
        }
        case 'progress': {
          // 只接受已解析出播放地址的当前曲目上报的进度：
          // 切歌瞬间旧曲可能还会上报一次进度，若接受会污染新歌的进度（导致新歌不是从 0 开始）
          if (!st.sourceUrl) {
            break;
          }
          const pos = typeof ev.positionMs === 'number' ? ev.positionMs : 0;
          st.setProgress(Math.max(0, pos / 1000));
          break;
        }
        case 'ended': {
          onEndedRef.current();
          break;
        }
        case 'error': {
          onErrorRef.current(ev.message || '播放失败');
          break;
        }
        case 'action': {
          if (ev.action) {
            onNativeActionRef.current(ev.action);
          }
          break;
        }
      }
    });
    return () => sub.remove();
  }, []);

  /* ---------------- 解析播放地址并交给原生播放 ---------------- */

  // 队列被清空 / 停止（track 不存在）时停止原生服务并移除通知
  useEffect(() => {
    if (!trackKey) {
      // 作废可能仍在途的地址解析 / 报错重试
      playbackTokenRef.current += 1;
      hasNativeUrlRef.current = false;
      stopNative();
    }
  }, [trackKey]);

  useEffect(() => {
    if (!track || requestSeq === 0) {
      return;
    }
    if (resolvedSeqRef.current === requestSeq) {
      return;
    }
    resolvedSeqRef.current = requestSeq;
    const token = ++playbackTokenRef.current;
    const seq = requestSeq;
    const key = track.key;

    let cancelled = false;
    const isStale = () => {
      if (cancelled || token !== playbackTokenRef.current) {
        return true;
      }
      const now = usePlayerStore.getState();
      return now.requestSeq !== seq || now.queue[now.index]?.key !== key;
    };
    const st = usePlayerStore.getState();
    hasNativeUrlRef.current = false;
    st.setLoading(true);
    st.setError(null);
    st.setSourceUrl(null);
    // 注意：这里不清空 progress —— 冷启动续播 / 失败重试时会保留上次进度，
    // 正常切歌（playQueue / playAt）已经将 progress 重置为 0。
    retriedRef.current = false;

    const queueSize = st.queue.length;
    // 先让原生停掉上一首并把通知切到新歌（加载中 / 暂停态），避免切歌时上一首继续播放
    prepareTrack({
      title: track.name || '听歌',
      artist: track.artists.join(' / ') || '未知歌手',
      artworkUrl: track.cover || '',
      durationMs: track.duration > 0 ? track.duration : 0,
      hasPrev: queueSize > 1,
      hasNext: queueSize > 1,
    });

    const handleUnavailable = (reason: string) => {
      if (isStale()) {
        return;
      }
      // 无可用播放地址（自动跳过或终止失败都记录）
      recordPlaybackFailure(track, reason);
      const cur = usePlayerStore.getState();
      failCountRef.current += 1;
      if (
        cur.queue.length > 1 &&
        failCountRef.current < Math.min(cur.queue.length, MAX_AUTO_SKIP)
      ) {
        cur.setNotice(`《${track.name}》${reason}，已自动跳过`);
        cur.setLoading(false);
        cur.setPlaying(false);
        cur.next(true);
      } else {
        cur.setError(`《${track.name}》${reason}`);
        cur.setLoading(false);
        cur.setPlaying(false);
        failCountRef.current = 0;
        // 保留通知栏（暂停态 + 重试提示），点播放键会重新解析当前曲
        setNativeStatus(`${reason} · 点播放重试`);
      }
    };

    (async () => {
      try {
        const url = await getSongUrl(track);
        if (isStale()) {
          return;
        }
        if (url) {
          failCountRef.current = 0;
          hasNativeUrlRef.current = true;
          const cur = usePlayerStore.getState();
          const startMs = Math.max(0, Math.round(cur.progress * 1000));
          cur.setSourceUrl(url);
          // 新歌 progress 为 0；恢复会话 / 失败重试时从当前进度继续播放
          startNativePlayback(url, startMs);
          // 解析期间用户若在 App 内暂停，则保持暂停
          if (!usePlayerStore.getState().isPlaying) {
            setNativePlaying(false);
          }
          // 当前曲已开始播放：后台预取下一首地址，预取失败不影响播放 / 不写失败记录
          const nextTrack = cur.queue[cur.index + 1];
          if (nextTrack && nextTrack.key !== key) {
            prefetchSongUrl(nextTrack).catch(() => {});
          }
        } else {
          handleUnavailable('暂无可用音源');
        }
      } catch (e) {
        if (isStale()) {
          return;
        }
        const cur = usePlayerStore.getState();
        const msg = e instanceof Error ? e.message : '网络异常';
        recordPlaybackFailure(track, `获取播放地址失败：${msg}`);
        cur.setError(`获取播放地址失败：${msg}`);
        cur.setLoading(false);
        cur.setPlaying(false);
        // 保留通知栏（暂停态 + 重试提示），点播放键会重新解析当前曲
        setNativeStatus('获取播放地址失败 · 点播放重试');
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackKey, trackUrlId, trackSource, requestSeq]);

  /* ---------------- 播放倍速 / 睡眠定时 ---------------- */

  useEffect(() => {
    setNativeRate(playbackRate);
  }, [playbackRate]);

  useEffect(() => {
    if (sleepTimerMode !== 'duration' || sleepTimerEndsAt == null) {
      return;
    }
    const check = () => {
      if (Date.now() < sleepTimerEndsAt) {
        return;
      }
      const st = usePlayerStore.getState();
      if (st.sleepTimerMode !== 'duration' || st.sleepTimerEndsAt !== sleepTimerEndsAt) {
        return;
      }
      const active = st.isPlaying || st.isLoading;
      st.clearSleepTimer();
      if (!active) {
        // 用户此前已手动暂停：只清除到期的定时，不改变播放状态也不弹提示
        return;
      }
      // 作废在途的地址解析 / 报错重试，避免到点后晚到的地址又把歌播起来
      playbackTokenRef.current += 1;
      retriedRef.current = false;
      const hadSource = !!st.sourceUrl;
      st.setLoading(false);
      st.setPlaying(false);
      st.setNotice('睡眠定时已到，已暂停播放');
      if (!hadSource) {
        // 加载中到点：原生通知仍处于解析提示，改为可点击继续播放的暂停态提示
        setNativeStatus('睡眠定时已到 · 点播放继续');
      }
    };
    check();
    const timer = setInterval(check, 1000);
    return () => clearInterval(timer);
  }, [sleepTimerMode, sleepTimerEndsAt]);

  /* ---------------- App 内播放 / 暂停 → 原生 ---------------- */
  useEffect(() => {
    if (!hasNativeUrlRef.current) {
      return;
    }
    setNativePlaying(isPlaying);
  }, [isPlaying]);

  /* ---------------- 处理 seek 请求 ---------------- */
  useEffect(() => {
    if (seekSeq === 0) {
      return;
    }
    const { seekTime } = usePlayerStore.getState();
    seekNativeTo(Math.round(seekTime * 1000));
  }, [seekSeq]);

  /* ---------------- 申请通知权限（Android 13+） ---------------- */
  useEffect(() => {
    if (Platform.OS === 'android' && Number(Platform.Version) >= 33) {
      PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
      ).catch(() => {});
    }
  }, []);

  return null;
}
