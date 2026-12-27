import { DeviceEventEmitter, NativeModules, Platform } from 'react-native';

export interface PreparedTrack {
  title: string;
  artist: string;
  artworkUrl?: string;
  /** 毫秒，未知为 0 */
  durationMs: number;
  hasPrev: boolean;
  hasNext: boolean;
}

export interface MusicPlayerEvent {
  type: 'state' | 'ready' | 'progress' | 'ended' | 'error' | 'action';
  playing?: boolean;
  /** 原生播放器是否被用户 / 系统要求播放（缓冲时仍为 true，仅真正暂停时为 false） */
  playWhenReady?: boolean;
  /** androidx.media3 Player.STATE_ENDED = 4 */
  playbackState?: number;
  positionMs?: number;
  durationMs?: number;
  message?: string;
  action?: 'next' | 'prev' | 'stop' | 'play';
}

interface NativeMusicPlayback {
  prepare: (config: PreparedTrack) => void;
  play: (url: string, startPositionMs: number) => void;
  pause: () => void;
  resume: () => void;
  seekTo: (positionMs: number) => void;
  replay: () => void;
  stop: () => void;
  setStatus: (text: string) => void;
  setRate: (rate: number) => void;
}

const native: NativeMusicPlayback | undefined =
  Platform.OS === 'android' ? NativeModules.MusicPlayback : undefined;

/** 与 MusicPlaybackModule.EVENT 保持一致 */
const EVENT = 'ListenMusicPlayerEvent';

/** 切歌准备：立即停止上一首并把通知切到新歌（暂停 / 加载中状态） */
export function prepareTrack(track: PreparedTrack): void {
  if (!native) {
    return;
  }
  try {
    native.prepare({ ...track, artworkUrl: track.artworkUrl || '' });
  } catch {
    // ignore
  }
}

/** 解析到播放地址后交给原生 ExoPlayer 播放；startPositionMs > 0 时从该位置继续播放 */
export function playUrl(url: string, startPositionMs = 0): void {
  if (!native) {
    return;
  }
  try {
    native.play(url, Math.max(0, Math.round(startPositionMs)));
  } catch {
    // ignore
  }
}

/** App 内播放 / 暂停同步到原生播放器 */
export function setNativePlaying(playing: boolean): void {
  if (!native) {
    return;
  }
  try {
    if (playing) {
      native.resume();
    } else {
      native.pause();
    }
  } catch {
    // ignore
  }
}

export function seekNativeTo(positionMs: number): void {
  if (!native) {
    return;
  }
  try {
    native.seekTo(Math.max(0, positionMs));
  } catch {
    // ignore
  }
}

/** 单曲循环：从头重播当前曲目 */
export function replayNative(): void {
  if (!native) {
    return;
  }
  try {
    native.replay();
  } catch {
    // ignore
  }
}

/** 停止播放并移除通知 */
export function stopNative(): void {
  if (!native) {
    return;
  }
  try {
    native.stop();
  } catch {
    // ignore
  }
}

/** 设置原生播放倍速（0.5 ~ 2.0；服务未运行时原生会记住，下次 play 生效） */
export function setNativeRate(rate: number): void {
  if (!native) {
    return;
  }
  const safe = Number.isFinite(rate)
    ? Math.max(0.5, Math.min(2, rate))
    : 1;
  try {
    native.setRate(safe);
  } catch {
    // ignore
  }
}

/** 更新通知栏副标题状态（如「获取播放地址失败 · 点播放重试」）；传空字符串恢复显示歌手 */
export function setNativeStatus(text: string): void {
  if (!native) {
    return;
  }
  try {
    native.setStatus(text);
  } catch {
    // ignore
  }
}

/** 订阅原生播放事件（状态 / 进度 / 播完 / 出错 / 通知栏操作） */
export function addMusicPlayerListener(
  handler: (event: MusicPlayerEvent) => void,
): { remove: () => void } {
  if (Platform.OS !== 'android') {
    return { remove: () => {} };
  }
  const sub = DeviceEventEmitter.addListener(EVENT, (raw: unknown) => {
    if (raw && typeof raw === 'object' && typeof (raw as MusicPlayerEvent).type === 'string') {
      handler(raw as MusicPlayerEvent);
    }
  });
  return { remove: () => sub.remove() };
}
