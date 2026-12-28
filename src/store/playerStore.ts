import { create } from 'zustand';
import type { Track } from '../types';
import { storageGet, storageSet } from '../services/storage';
import { useLibraryStore } from './libraryStore';

export type RepeatMode = 'off' | 'all' | 'one';
export type SleepTimerMode = 'duration' | 'track-end';

export const MIN_PLAYBACK_RATE = 0.5;
export const MAX_PLAYBACK_RATE = 2.0;

const STORAGE_KEY = 'listenmusic.player.v1';
/** 播放进度节流保存间隔（毫秒） */
const PROGRESS_SAVE_INTERVAL_MS = 3000;
/** 队列 / 模式 / 暂停 / seek 等变化后的合并写入延迟（毫秒） */
const STRUCT_SAVE_DEBOUNCE_MS = 150;

interface PersistedSession {
  queue: Track[];
  index: number;
  progress: number;
  duration: number;
  repeat: RepeatMode;
  shuffle: boolean;
}

interface PlayerState {
  queue: Track[];
  /** 当前曲目下标，-1 表示未播放 */
  index: number;
  isPlaying: boolean;
  isLoading: boolean;
  repeat: RepeatMode;
  shuffle: boolean;
  /** 当前播放进度（秒） */
  progress: number;
  /** 当前曲目总时长（秒） */
  duration: number;
  /** 已解析的播放地址 */
  sourceUrl: string | null;
  /** 当前曲目的错误信息（如暂无可用音源） */
  error: string | null;
  /** 短暂提示（如自动跳过） */
  notice: string | null;
  /** 睡眠定时模式（仅本次运行有效，不写入会话） */
  sleepTimerMode: SleepTimerMode | null;
  /** 定时模式到期时间戳（毫秒） */
  sleepTimerEndsAt: number | null;
  /** 定时模式选中的分钟数（用于弹层回显） */
  sleepTimerMinutes: number | null;
  /** 播放倍速（仅本次运行有效，默认 1.0） */
  playbackRate: number;
  /** 每次请求播放新曲目时递增，PlayerHost 据此重新解析地址 */
  requestSeq: number;
  /** 每次 seek 请求递增 */
  seekSeq: number;
  seekTime: number;
  /** 是否已从本地恢复上次的播放会话 */
  hydrated: boolean;

  hydrate: () => Promise<void>;
  playQueue: (tracks: Track[], startIndex?: number) => void;
  /** 保留现有播放列表，把单曲插到当前曲目之后并立即播放（已在列表中则直接切过去） */
  playTrack: (track: Track) => void;
  playAt: (index: number) => void;
  toggle: () => void;
  pause: () => void;
  next: (auto?: boolean) => void;
  prev: () => void;
  cycleMode: () => void;
  setProgress: (sec: number) => void;
  setDuration: (sec: number) => void;
  setSourceUrl: (url: string | null) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  setNotice: (notice: string | null) => void;
  setPlaying: (playing: boolean) => void;
  /** 开启按分钟倒计时的睡眠定时 */
  setSleepTimer: (minutes: number) => void;
  /** 开启「播完当前曲」睡眠定时 */
  setSleepTimerTrackEnd: () => void;
  clearSleepTimer: () => void;
  setPlaybackRate: (rate: number) => void;
  seekTo: (sec: number) => void;
  /** 重新解析当前曲并从当前进度继续播放（冷启动恢复 / 失败重试） */
  retry: () => void;
  /** 停止播放（保留队列，下次按播放键可从当前进度继续） */
  stop: () => void;
  /** 从播放队列移除某一项 */
  removeFromQueue: (index: number) => void;
  /** 调整播放队列顺序（保持当前播放曲目不变） */
  moveQueueItem: (from: number, to: number) => void;
  /** 把指定曲目移到当前曲目之后（列表循环时末曲后回绕到队首） */
  playNext: (index: number) => void;
  /** 清空播放队列并停止播放 */
  clearQueue: () => void;
}

function pickRandomIndex(length: number, exclude: number): number {
  if (length <= 1) {
    return exclude;
  }
  let i = exclude;
  while (i === exclude) {
    i = Math.floor(Math.random() * length);
  }
  return i;
}

function isRepeatMode(value: unknown): value is RepeatMode {
  return value === 'off' || value === 'all' || value === 'one';
}

function isValidTrack(value: unknown): value is Track {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const t = value as Partial<Track>;
  return (
    typeof t.key === 'string' &&
    typeof t.id === 'string' &&
    typeof t.urlId === 'string' &&
    typeof t.lyricId === 'string' &&
    typeof t.name === 'string' &&
    (t.source === 'qq' ||
      t.source === 'netease' ||
      t.source === 'bilibili' ||
      t.source === 'meting') &&
    Array.isArray(t.artists)
  );
}

/* ------------------------------ 会话持久化 ------------------------------ */

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let lastProgressSaveAt = 0;

function clearSaveTimer(): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
}

function writeSession(): void {
  const s = usePlayerStore.getState();
  if (!s.hydrated) {
    return;
  }
  clearSaveTimer();
  lastProgressSaveAt = Date.now();
  if (s.queue.length === 0 || s.index < 0) {
    // 队列已清空：删除上次会话
    storageSet(STORAGE_KEY, null);
    return;
  }
  const data: PersistedSession = {
    queue: s.queue,
    index: s.index,
    progress: Math.round(Math.max(0, s.progress) * 10) / 10,
    duration: Math.round(Math.max(0, s.duration) * 10) / 10,
    repeat: s.repeat,
    shuffle: s.shuffle,
  };
  storageSet(STORAGE_KEY, data);
}

/** 立即保存当前播放会话（App 切后台等场景调用） */
export function persistPlayerSessionNow(): void {
  writeSession();
}

function scheduleSessionSave(): void {
  clearSaveTimer();
  saveTimer = setTimeout(() => {
    saveTimer = null;
    writeSession();
  }, STRUCT_SAVE_DEBOUNCE_MS);
}

function structureChanged(prev: PlayerState, next: PlayerState): boolean {
  return (
    prev.queue !== next.queue ||
    prev.index !== next.index ||
    prev.repeat !== next.repeat ||
    prev.shuffle !== next.shuffle ||
    prev.isPlaying !== next.isPlaying ||
    prev.seekSeq !== next.seekSeq
  );
}

export const usePlayerStore = create<PlayerState>()((set, get) => ({
  queue: [],
  index: -1,
  isPlaying: false,
  isLoading: false,
  repeat: 'all',
  shuffle: false,
  progress: 0,
  duration: 0,
  sourceUrl: null,
  error: null,
  notice: null,
  sleepTimerMode: null,
  sleepTimerEndsAt: null,
  sleepTimerMinutes: null,
  playbackRate: 1,
  requestSeq: 0,
  seekSeq: 0,
  seekTime: 0,
  hydrated: false,

  hydrate: async () => {
    if (get().hydrated) {
      return;
    }
    // 启动后用户已经点过歌：不再用旧会话覆盖
    if (get().queue.length > 0 || get().requestSeq > 0) {
      set({ hydrated: true });
      return;
    }
    const saved = await storageGet<Partial<PersistedSession>>(STORAGE_KEY);
    // 异步读取期间用户可能已开始播放
    if (get().queue.length > 0 || get().requestSeq > 0) {
      set({ hydrated: true });
      return;
    }
    const rawQueue = Array.isArray(saved?.queue) ? saved!.queue : [];
    const queue = rawQueue.filter(isValidTrack);
    if (queue.length === 0) {
      set({ hydrated: true });
      return;
    }
    let index = Number(saved?.index);
    if (!Number.isFinite(index) || index < 0 || index >= queue.length) {
      index = 0;
    } else {
      index = Math.floor(index);
    }
    let duration = Number(saved?.duration);
    duration = Number.isFinite(duration) && duration > 0 ? duration : 0;
    let progress = Number(saved?.progress);
    progress = Number.isFinite(progress) && progress > 0 ? progress : 0;
    if (duration > 0) {
      if (progress >= duration - 1) {
        // 已接近播完：从头开始
        progress = 0;
      } else if (progress > duration) {
        progress = duration;
      }
    }
    const repeat: RepeatMode = isRepeatMode(saved?.repeat) ? saved!.repeat! : 'all';
    const shuffle = !!saved?.shuffle;
    set({
      queue,
      index,
      progress,
      duration,
      repeat,
      shuffle,
      isPlaying: false,
      isLoading: false,
      sourceUrl: null,
      error: null,
      notice: null,
      requestSeq: 0,
      seekSeq: 0,
      seekTime: progress,
      hydrated: true,
    });
  },

  playQueue: (tracks, startIndex = 0) => {
    if (!tracks.length) {
      return;
    }
    const safeIndex = Math.min(Math.max(startIndex, 0), tracks.length - 1);
    const track = tracks[safeIndex];
    set(state => ({
      queue: tracks,
      index: safeIndex,
      isPlaying: true,
      isLoading: true,
      progress: 0,
      duration: track.duration > 0 ? track.duration / 1000 : 0,
      sourceUrl: null,
      error: null,
      notice: null,
      requestSeq: state.requestSeq + 1,
    }));
    useLibraryStore.getState().addRecent(track);
  },

  playTrack: track => {
    const { queue, index } = get();
    if (queue.length === 0 || index < 0 || index >= queue.length) {
      get().playQueue([track], 0);
      return;
    }
    const existing = queue.findIndex(t => t.key === track.key);
    if (existing >= 0) {
      get().playAt(existing);
      return;
    }
    const insertAt = index + 1;
    const nextQueue = [
      ...queue.slice(0, insertAt),
      track,
      ...queue.slice(insertAt),
    ];
    set(state => ({
      queue: nextQueue,
      index: insertAt,
      isPlaying: true,
      isLoading: true,
      progress: 0,
      duration: track.duration > 0 ? track.duration / 1000 : 0,
      sourceUrl: null,
      error: null,
      notice: null,
      requestSeq: state.requestSeq + 1,
    }));
    useLibraryStore.getState().addRecent(track);
  },

  playAt: index => {
    const { queue } = get();
    if (index < 0 || index >= queue.length) {
      return;
    }
    const track = queue[index];
    // 注意：这里不清空 notice，保证自动跳过时的提示能继续显示给用户
    // （手动切歌 / playQueue 时会清空）。
    set(state => ({
      index,
      isPlaying: true,
      isLoading: true,
      progress: 0,
      duration: track.duration > 0 ? track.duration / 1000 : 0,
      sourceUrl: null,
      error: null,
      requestSeq: state.requestSeq + 1,
    }));
    useLibraryStore.getState().addRecent(track);
  },

  toggle: () => {
    const { queue, index, isPlaying, sourceUrl, isLoading } = get();
    if (index < 0 || !queue[index]) {
      return;
    }
    if (!sourceUrl && !isLoading) {
      // 冷启动恢复的会话 / 上次解析失败 / 已停止：重新解析地址并从当前进度继续播放
      get().retry();
      return;
    }
    set({ isPlaying: !isPlaying });
  },

  pause: () => set({ isPlaying: false }),

  next: (auto = false) => {
    const { queue, index, repeat, shuffle } = get();
    if (!queue.length || index < 0) {
      return;
    }
    let nextIndex: number;
    if (shuffle) {
      nextIndex = pickRandomIndex(queue.length, index);
    } else {
      nextIndex = index + 1;
    }
    if (nextIndex >= queue.length) {
      if (repeat === 'all') {
        nextIndex = 0;
      } else {
        // 顺序播放到底：停在最后一首
        set({ isPlaying: false, progress: get().duration });
        return;
      }
    }
    if (!auto) {
      set({ notice: null });
    }
    get().playAt(nextIndex);
  },

  prev: () => {
    const { queue, index, progress, repeat, shuffle } = get();
    if (!queue.length || index < 0) {
      return;
    }
    if (progress > 3) {
      get().seekTo(0);
      return;
    }
    let prevIndex: number;
    if (shuffle) {
      prevIndex = pickRandomIndex(queue.length, index);
    } else {
      prevIndex = index - 1;
      if (prevIndex < 0) {
        prevIndex = repeat === 'all' ? queue.length - 1 : 0;
      }
    }
    if (prevIndex === index) {
      get().seekTo(0);
      return;
    }
    set({ notice: null });
    get().playAt(prevIndex);
  },

  cycleMode: () => {
    const { repeat, shuffle } = get();
    if (shuffle) {
      set({ shuffle: false, repeat: 'off' });
    } else if (repeat === 'off') {
      set({ repeat: 'all' });
    } else if (repeat === 'all') {
      set({ repeat: 'one' });
    } else {
      set({ shuffle: true, repeat: 'all' });
    }
  },

  setProgress: sec => set({ progress: sec }),
  setDuration: sec => set({ duration: sec }),
  setSourceUrl: url => set({ sourceUrl: url }),
  setLoading: loading => set({ isLoading: loading }),
  setError: error => set({ error }),
  setNotice: notice => set({ notice }),
  setPlaying: playing => set({ isPlaying: playing }),

  setSleepTimer: minutes => {
    if (!Number.isFinite(minutes) || minutes <= 0) {
      return;
    }
    const safeMinutes = Math.max(1, Math.round(minutes));
    set({
      sleepTimerMode: 'duration',
      sleepTimerMinutes: safeMinutes,
      sleepTimerEndsAt: Date.now() + safeMinutes * 60 * 1000,
    });
  },

  setSleepTimerTrackEnd: () =>
    set({
      sleepTimerMode: 'track-end',
      sleepTimerMinutes: null,
      sleepTimerEndsAt: null,
    }),

  clearSleepTimer: () =>
    set({
      sleepTimerMode: null,
      sleepTimerMinutes: null,
      sleepTimerEndsAt: null,
    }),

  setPlaybackRate: rate => {
    if (!Number.isFinite(rate)) {
      return;
    }
    const clamped = Math.max(
      MIN_PLAYBACK_RATE,
      Math.min(MAX_PLAYBACK_RATE, rate),
    );
    set({ playbackRate: Math.round(clamped * 100) / 100 });
  },

  seekTo: sec => {
    const { duration } = get();
    const target = Math.max(0, Math.min(sec, duration > 0 ? duration : sec));
    set(state => ({
      progress: target,
      seekTime: target,
      seekSeq: state.seekSeq + 1,
    }));
  },

  retry: () => {
    const { queue, index } = get();
    if (index < 0 || !queue[index]) {
      return;
    }
    // 保留当前进度与时长：失败重试 / 冷启动续播都从上次进度继续
    set(state => ({
      isPlaying: true,
      isLoading: true,
      error: null,
      notice: null,
      sourceUrl: null,
      requestSeq: state.requestSeq + 1,
    }));
  },

  stop: () =>
    set({
      isPlaying: false,
      isLoading: false,
      sourceUrl: null,
      sleepTimerMode: null,
      sleepTimerMinutes: null,
      sleepTimerEndsAt: null,
    }),

  removeFromQueue: index => {
    const state = get();
    const { queue } = state;
    if (index < 0 || index >= queue.length) {
      return;
    }
    if (queue.length <= 1) {
      get().clearQueue();
      return;
    }
    const cur = state.index;
    const nextQueue = queue.filter((_, i) => i !== index);
    if (cur < 0) {
      set({ queue: nextQueue });
      return;
    }
    if (index < cur) {
      set({ queue: nextQueue, index: cur - 1 });
      return;
    }
    if (index > cur) {
      set({ queue: nextQueue });
      return;
    }
    // 移除的是当前曲目：继续播放下一首（最后一首被移除则播放上一首）
    const nextIndex = Math.min(cur, nextQueue.length - 1);
    const track = nextQueue[nextIndex];
    set(s => ({
      queue: nextQueue,
      index: nextIndex,
      isPlaying: true,
      isLoading: true,
      progress: 0,
      duration: track.duration > 0 ? track.duration / 1000 : 0,
      sourceUrl: null,
      error: null,
      notice: null,
      requestSeq: s.requestSeq + 1,
    }));
    useLibraryStore.getState().addRecent(track);
  },

  moveQueueItem: (from, to) => {
    const { queue, index } = get();
    if (
      !Number.isInteger(from) ||
      !Number.isInteger(to) ||
      from < 0 ||
      from >= queue.length ||
      to < 0 ||
      to >= queue.length ||
      from === to
    ) {
      return;
    }
    const nextQueue = queue.slice();
    const [moved] = nextQueue.splice(from, 1);
    nextQueue.splice(to, 0, moved);
    let nextIndex = index;
    if (index >= 0 && index < queue.length) {
      if (from === index) {
        nextIndex = to;
      } else if (from < index && to >= index) {
        nextIndex = index - 1;
      } else if (from > index && to <= index) {
        nextIndex = index + 1;
      }
    }
    set({ queue: nextQueue, index: nextIndex });
  },

  playNext: targetIndex => {
    const { queue, index, repeat, shuffle } = get();
    const length = queue.length;
    if (
      shuffle ||
      length <= 1 ||
      !Number.isInteger(targetIndex) ||
      targetIndex < 0 ||
      targetIndex >= length ||
      index < 0 ||
      index >= length ||
      targetIndex === index
    ) {
      return;
    }
    const isCurrentLast = index === length - 1;
    if (isCurrentLast && repeat !== 'all') {
      return;
    }
    const item = queue[targetIndex];
    const rest = queue.filter((_, i) => i !== targetIndex);
    const currentAfterRemove = targetIndex < index ? index - 1 : index;
    let insertAt: number;
    let nextIndex: number;
    if (isCurrentLast) {
      // 当前曲在末尾且列表循环：放到队首，播完后回绕到它
      insertAt = 0;
      nextIndex = length - 1;
    } else {
      insertAt = currentAfterRemove + 1;
      nextIndex = currentAfterRemove;
    }
    rest.splice(insertAt, 0, item);
    set({ queue: rest, index: nextIndex });
  },

  clearQueue: () => {
    clearSaveTimer();
    set({
      queue: [],
      index: -1,
      isPlaying: false,
      isLoading: false,
      progress: 0,
      duration: 0,
      sourceUrl: null,
      error: null,
      notice: null,
      sleepTimerMode: null,
      sleepTimerMinutes: null,
      sleepTimerEndsAt: null,
    });
  },
}));

/** 播放会话自动持久化：结构 / 模式 / 暂停 / seek 变化合并写入，进度变化节流写入 */
usePlayerStore.subscribe((state, prev) => {
  if (!state.hydrated) {
    return;
  }
  if (structureChanged(prev, state)) {
    if (state.queue.length === 0 || state.index < 0) {
      // 队列清空（或未选中曲目）时立即删除持久化会话，避免 150ms 内杀进程又恢复旧队列
      writeSession();
    } else {
      scheduleSessionSave();
    }
    return;
  }
  if (
    (state.progress !== prev.progress || state.duration !== prev.duration) &&
    !saveTimer &&
    Date.now() - lastProgressSaveAt >= PROGRESS_SAVE_INTERVAL_MS
  ) {
    writeSession();
  }
});

/** 获取当前曲目。 */
export function getCurrentTrack(state: PlayerState): Track | undefined {
  return state.index >= 0 && state.index < state.queue.length
    ? state.queue[state.index]
    : undefined;
}
