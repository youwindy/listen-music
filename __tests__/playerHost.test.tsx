import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import type { MusicPlayerEvent } from '../src/services/musicPlayer';
import type { Track } from '../src/types';

const mockStorageGet = jest.fn<Promise<unknown>, [string]>();
const mockStorageSet = jest.fn<Promise<void>, [string, unknown]>();
const mockGetSongUrl =
  jest.fn<Promise<string | null>, [unknown, number?, boolean?]>();
const mockPrefetchSongUrl = jest.fn<Promise<void>, [unknown]>();

const mockPrepareTrack = jest.fn();
const mockPlayUrl = jest.fn();
const mockReplayNative = jest.fn();
const mockSeekNativeTo = jest.fn();
const mockSetNativePlaying = jest.fn();
const mockSetNativeRate = jest.fn();
const mockSetNativeStatus = jest.fn();
const mockStopNative = jest.fn();

let mockListeners: Array<(event: MusicPlayerEvent) => void> = [];
const mockAddMusicPlayerListener = jest.fn(
  (handler: (event: MusicPlayerEvent) => void) => {
    mockListeners.push(handler);
    return {
      remove: () => {
        mockListeners = mockListeners.filter(item => item !== handler);
      },
    };
  },
);

jest.mock('../src/services/storage', () => ({
  storageGet: (...args: [string]) => mockStorageGet(...args),
  storageSet: (...args: [string, unknown]) => mockStorageSet(...args),
}));

jest.mock('../src/services/musicPlayer', () => ({
  addMusicPlayerListener: (handler: (event: MusicPlayerEvent) => void) =>
    mockAddMusicPlayerListener(handler),
  prepareTrack: (...args: unknown[]) => mockPrepareTrack(...args),
  playUrl: (...args: unknown[]) => mockPlayUrl(...args),
  replayNative: (...args: unknown[]) => mockReplayNative(...args),
  seekNativeTo: (...args: unknown[]) => mockSeekNativeTo(...args),
  setNativePlaying: (...args: unknown[]) => mockSetNativePlaying(...args),
  setNativeRate: (...args: unknown[]) => mockSetNativeRate(...args),
  setNativeStatus: (...args: unknown[]) => mockSetNativeStatus(...args),
  stopNative: (...args: unknown[]) => mockStopNative(...args),
}));

jest.mock('../src/api', () => ({
  getSongUrl: (...args: [unknown, number?, boolean?]) =>
    mockGetSongUrl(...args),
  prefetchSongUrl: (...args: [unknown]) => mockPrefetchSongUrl(...args),
}));

import PlayerHost from '../src/playback/PlayerHost';
import { useLibraryStore } from '../src/store/libraryStore';
import { useFailureStore } from '../src/store/failureStore';
import { usePlayerStore } from '../src/store/playerStore';
import { resolveLyricSeekTime } from '../src/utils/lyric';

const INITIAL_PLAYER_STATE = usePlayerStore.getState();
const INITIAL_LIBRARY_STATE = useLibraryStore.getState();
const INITIAL_FAILURE_STATE = useFailureStore.getState();

function track(id: string, overrides: Partial<Track> = {}): Track {
  return {
    key: `qq:${id}`,
    id,
    urlId: id,
    lyricId: id,
    picId: id,
    source: 'qq',
    name: `歌曲${id}`,
    artists: ['歌手甲', '歌手乙'],
    album: '专辑',
    duration: 180_000,
    ...overrides,
  };
}

function makeTracks(count: number): Track[] {
  return Array.from({ length: count }, (_, i) => track(`t${i + 1}`));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function player() {
  return usePlayerStore.getState();
}

let renderer: TestRenderer.ReactTestRenderer | undefined;

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function renderHost() {
  await act(async () => {
    renderer = TestRenderer.create(<PlayerHost />);
  });
}

async function emit(event: MusicPlayerEvent) {
  await act(async () => {
    for (const listener of [...mockListeners]) {
      listener(event);
    }
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function playSimple(tracks: Track[], index = 0) {
  mockGetSongUrl.mockImplementation(async (input: unknown) => {
    const t = input as Track;
    return `https://cdn.test/${t.id}.mp3`;
  });
  await act(async () => {
    player().playQueue(tracks, index);
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(async () => {
  mockStorageGet.mockReset().mockResolvedValue(null);
  mockStorageSet.mockReset().mockResolvedValue(undefined);
  mockGetSongUrl.mockReset();
  mockPrefetchSongUrl.mockReset().mockResolvedValue(undefined);
  mockPrepareTrack.mockReset();
  mockPlayUrl.mockReset();
  mockReplayNative.mockReset();
  mockSeekNativeTo.mockReset();
  mockSetNativePlaying.mockReset();
  mockSetNativeRate.mockReset();
  mockSetNativeStatus.mockReset();
  mockStopNative.mockReset();
  mockAddMusicPlayerListener.mockClear();
  mockListeners = [];
  usePlayerStore.setState(INITIAL_PLAYER_STATE, true);
  useLibraryStore.setState(INITIAL_LIBRARY_STATE, true);
  useFailureStore.setState(INITIAL_FAILURE_STATE, true);
  renderer = undefined;
  await renderHost();
});

afterEach(async () => {
  if (renderer) {
    await act(async () => {
      renderer?.unmount();
    });
    renderer = undefined;
  }
});

describe('地址解析与播放同步', () => {
  test('挂载时注册原生监听，空队列停止原生服务，卸载时移除监听', async () => {
    expect(mockAddMusicPlayerListener).toHaveBeenCalledTimes(1);
    expect(mockStopNative).toHaveBeenCalledTimes(1);
    expect(renderer?.toJSON()).toBeNull();
    expect(mockListeners).toHaveLength(1);

    await act(async () => {
      renderer?.unmount();
    });
    renderer = undefined;
    expect(mockListeners).toHaveLength(0);
  });

  test('切歌先 prepare 原生，解析成功后从当前进度交给原生播放并在 ready / progress 同步', async () => {
    const [a, b] = makeTracks(2);
    const pending = deferred<string | null>();
    mockGetSongUrl.mockReturnValueOnce(pending.promise);

    await act(async () => {
      player().playQueue([a, b], 0);
    });
    expect(mockPrepareTrack).toHaveBeenCalledWith({
      title: '歌曲t1',
      artist: '歌手甲 / 歌手乙',
      artworkUrl: '',
      durationMs: 180_000,
      hasPrev: true,
      hasNext: true,
    });
    expect(mockGetSongUrl).toHaveBeenCalledWith(a);
    expect(player().isLoading).toBe(true);
    expect(player().sourceUrl).toBeNull();
    expect(mockPlayUrl).not.toHaveBeenCalled();

    player().setProgress(12);
    await act(async () => {
      pending.resolve('https://cdn.test/t1.mp3');
    });
    await flush();
    expect(mockPlayUrl).toHaveBeenCalledWith('https://cdn.test/t1.mp3', 12_000);
    expect(player().sourceUrl).toBe('https://cdn.test/t1.mp3');
    expect(player().isPlaying).toBe(true);
    expect(player().error).toBeNull();
    expect(mockSetNativePlaying).not.toHaveBeenCalled();

    await emit({ type: 'ready', durationMs: 200_500 });
    expect(player().duration).toBe(200.5);
    expect(player().isLoading).toBe(false);

    await emit({ type: 'progress', positionMs: 65_432 });
    expect(player().progress).toBeCloseTo(65.432, 3);
  });

  test('解析出地址前忽略旧的 progress 事件，解析后正常接收', async () => {
    const [a] = makeTracks(1);
    const pending = deferred<string | null>();
    mockGetSongUrl.mockReturnValueOnce(pending.promise);
    await act(async () => {
      player().playQueue([a], 0);
    });

    await emit({ type: 'progress', positionMs: 99_000 });
    expect(player().progress).toBe(0);

    await act(async () => {
      pending.resolve('https://cdn.test/t1.mp3');
    });
    await flush();
    await emit({ type: 'progress', positionMs: 5_000 });
    expect(player().progress).toBe(5);
  });

  test('解析期间用户先暂停，地址返回后播放并立即同步暂停', async () => {
    const [a] = makeTracks(1);
    const pending = deferred<string | null>();
    mockGetSongUrl.mockReturnValueOnce(pending.promise);
    await act(async () => {
      player().playQueue([a], 0);
    });
    await act(async () => {
      player().toggle();
    });
    expect(player().isPlaying).toBe(false);
    expect(mockSetNativePlaying).not.toHaveBeenCalled();

    await act(async () => {
      pending.resolve('https://cdn.test/t1.mp3');
    });
    await flush();
    expect(mockPlayUrl).toHaveBeenCalledWith('https://cdn.test/t1.mp3', 0);
    expect(mockSetNativePlaying).toHaveBeenCalledWith(false);

    // 解析完成后的 App 内播放 / 暂停直接同步原生
    mockSetNativePlaying.mockClear();
    await act(async () => {
      player().toggle();
    });
    expect(player().isPlaying).toBe(true);
    expect(mockSetNativePlaying).toHaveBeenLastCalledWith(true);
    await act(async () => {
      player().pause();
    });
    expect(mockSetNativePlaying).toHaveBeenLastCalledWith(false);
  });

  test('seek 请求按当前进度同步到原生', async () => {
    const [a] = makeTracks(1);
    await playSimple([a], 0);
    player().setDuration(180);
    expect(mockSeekNativeTo).not.toHaveBeenCalled();

    await act(async () => {
      player().seekTo(65.4);
    });
    expect(mockSeekNativeTo).toHaveBeenLastCalledWith(65_400);

    await act(async () => {
      player().seekTo(-3);
    });
    expect(mockSeekNativeTo).toHaveBeenLastCalledWith(0);
    expect(mockSeekNativeTo).toHaveBeenCalledTimes(2);
  });
});

describe('原生状态事件', () => {
  test('真正暂停才同步为 App 暂停，缓冲与播完状态不误判', async () => {
    const [a] = makeTracks(1);
    await playSimple([a], 0);
    await emit({ type: 'ready', durationMs: 180_000 });

    // 缓冲中（playWhenReady 仍为 true）不暂停
    await emit({ type: 'state', playing: false, playWhenReady: true });
    expect(player().isPlaying).toBe(true);

    // 真正暂停
    await emit({
      type: 'state',
      playing: false,
      playWhenReady: false,
      playbackState: 3,
    });
    expect(player().isPlaying).toBe(false);

    // App 恢复播放
    await emit({ type: 'state', playing: true });
    expect(player().isPlaying).toBe(true);

    // 加载 / 解析中收到暂停事件不误改状态
    player().setLoading(true);
    await emit({
      type: 'state',
      playing: false,
      playWhenReady: false,
      playbackState: 2,
    });
    expect(player().isPlaying).toBe(true);

    // playbackState=4（已播完）交给 ended 处理
    player().setLoading(false);
    await emit({
      type: 'state',
      playing: false,
      playWhenReady: false,
      playbackState: 4,
    });
    expect(player().isPlaying).toBe(true);
  });

  test('单曲循环播完从头重播当前曲，不切歌', async () => {
    const [a, b] = makeTracks(2);
    await playSimple([a, b], 0);
    player().setProgress(180);
    await act(async () => {
      player().cycleMode(); // all -> one
    });
    const seq = player().requestSeq;

    await emit({ type: 'ended' });
    expect(mockReplayNative).toHaveBeenCalledTimes(1);
    expect(player().progress).toBe(0);
    expect(player().isPlaying).toBe(true);
    expect(player().index).toBe(0);
    expect(player().requestSeq).toBe(seq);
  });

  test('自然播完自动切到下一首；顺序播放到底停在最后一首', async () => {
    const [a, b] = makeTracks(2);
    await playSimple([a, b], 0);
    await emit({ type: 'ended' });
    await flush();
    expect(player().index).toBe(1);
    expect(mockPlayUrl).toHaveBeenLastCalledWith(
      'https://cdn.test/t2.mp3',
      0,
    );

    await act(async () => {
      player().cycleMode();
      player().cycleMode();
      player().cycleMode(); // all -> one -> shuffle -> off
    });
    await playSimple([a, b], 1);
    player().setDuration(180);
    mockGetSongUrl.mockClear();
    await emit({ type: 'ended' });
    expect(player().index).toBe(1);
    expect(player().isPlaying).toBe(false);
    expect(player().progress).toBe(180);
    expect(mockGetSongUrl).not.toHaveBeenCalled();
  });

  test('通知栏 / 锁屏按钮：下一首、上一首、停止、播放', async () => {
    const [a, b, c] = makeTracks(3);
    await playSimple([a, b, c], 0);

    await emit({ type: 'action', action: 'next' });
    await flush();
    expect(player().index).toBe(1);
    expect(mockPlayUrl).toHaveBeenLastCalledWith(
      'https://cdn.test/t2.mp3',
      0,
    );

    await emit({ type: 'action', action: 'prev' });
    await flush();
    expect(player().index).toBe(0);
    expect(mockPlayUrl).toHaveBeenLastCalledWith(
      'https://cdn.test/t1.mp3',
      0,
    );

    mockStopNative.mockClear();
    await emit({ type: 'action', action: 'stop' });
    expect(mockStopNative).toHaveBeenCalledTimes(1);
    expect(player().queue.map(t => t.id)).toEqual(['t1', 't2', 't3']);
    expect(player().index).toBe(0);
    expect(player().isPlaying).toBe(false);
    expect(player().sourceUrl).toBeNull();
    expect(player().isLoading).toBe(false);

    await emit({ type: 'action', action: 'play' });
    await flush();
    expect(player().isPlaying).toBe(true);
    expect(mockPlayUrl).toHaveBeenLastCalledWith(
      'https://cdn.test/t1.mp3',
      0,
    );
  });
});

describe('在途请求竞态', () => {
  test('地址解析途中通知栏停止，旧地址返回后不会重新拉起播放', async () => {
    const [a] = makeTracks(1);
    const pending = deferred<string | null>();
    mockGetSongUrl.mockReturnValueOnce(pending.promise);
    await act(async () => {
      player().playQueue([a], 0);
    });

    mockStopNative.mockClear();
    await emit({ type: 'action', action: 'stop' });
    expect(mockStopNative).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve('https://cdn.test/late.mp3');
    });
    await flush();
    expect(mockPlayUrl).not.toHaveBeenCalled();
    expect(player().sourceUrl).toBeNull();
    expect(player().isPlaying).toBe(false);
    expect(player().isLoading).toBe(false);
    expect(player().queue.map(t => t.id)).toEqual(['t1']);
  });

  test('解析途中切换歌曲，上一首的旧地址不会覆盖新歌', async () => {
    const [a, b] = makeTracks(2);
    const oldPending = deferred<string | null>();
    mockGetSongUrl
      .mockReturnValueOnce(oldPending.promise)
      .mockResolvedValueOnce('https://cdn.test/t2.mp3');
    await act(async () => {
      player().playQueue([a, b], 0);
    });

    await act(async () => {
      player().playAt(1);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockPlayUrl).toHaveBeenLastCalledWith(
      'https://cdn.test/t2.mp3',
      0,
    );
    expect(player().sourceUrl).toBe('https://cdn.test/t2.mp3');

    await act(async () => {
      oldPending.resolve('https://cdn.test/t1-old.mp3');
    });
    await flush();
    expect(player().index).toBe(1);
    expect(player().sourceUrl).toBe('https://cdn.test/t2.mp3');
    expect(mockPlayUrl).not.toHaveBeenCalledWith(
      'https://cdn.test/t1-old.mp3',
      expect.anything(),
    );
  });

  test('解析途中清空队列，停止原生并丢弃旧地址', async () => {
    const [a] = makeTracks(1);
    const pending = deferred<string | null>();
    mockGetSongUrl.mockReturnValueOnce(pending.promise);
    await act(async () => {
      player().playQueue([a], 0);
    });

    mockStopNative.mockClear();
    await act(async () => {
      player().clearQueue();
    });
    expect(mockStopNative).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve('https://cdn.test/late.mp3');
    });
    await flush();
    expect(mockPlayUrl).not.toHaveBeenCalled();
    expect(player().queue).toEqual([]);
    expect(player().sourceUrl).toBeNull();
  });

  test('解析途中通知栏点上一首（仅回到本曲开头）不会丢弃当前解析', async () => {
    const [a] = makeTracks(1);
    const pending = deferred<string | null>();
    mockGetSongUrl.mockReturnValueOnce(pending.promise);
    await act(async () => {
      player().playQueue([a], 0);
    });
    const seq = player().requestSeq;
    player().setProgress(20);

    await emit({ type: 'action', action: 'prev' });
    expect(player().seekSeq).toBe(1);
    expect(player().seekTime).toBe(0);
    expect(player().requestSeq).toBe(seq);
    expect(mockGetSongUrl).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve('https://cdn.test/t1.mp3');
    });
    await flush();
    expect(mockPlayUrl).toHaveBeenCalledWith('https://cdn.test/t1.mp3', 0);
    expect(player().sourceUrl).toBe('https://cdn.test/t1.mp3');
  });

  test('原生报错先强制刷新地址重试一次，再报错才自动跳过', async () => {
    const [a, b, c] = makeTracks(3);
    mockGetSongUrl.mockImplementation(async (input: unknown) => {
      const t = input as Track;
      return `https://cdn.test/${t.id}.mp3`;
    });
    await act(async () => {
      player().playQueue([a, b, c], 0);
      await Promise.resolve();
      await Promise.resolve();
    });
    player().setProgress(15);

    // 首次原生报错：带 force=true 重新解析当前曲，并从当前进度重播
    mockGetSongUrl.mockClear();
    mockGetSongUrl.mockResolvedValueOnce('https://cdn.test/t1-fixed.mp3');
    await emit({ type: 'error', message: 'decoder failed' });
    await flush();
    expect(mockGetSongUrl).toHaveBeenCalledWith(a, 320, true);
    expect(mockPlayUrl).toHaveBeenLastCalledWith(
      'https://cdn.test/t1-fixed.mp3',
      15_000,
    );
    expect(player().index).toBe(0);
    expect(player().sourceUrl).toBe('https://cdn.test/t1-fixed.mp3');
    expect(player().error).toBeNull();

    // 重试后仍报错：不再强制刷新，直接计入自动跳过并解析下一首
    mockGetSongUrl.mockClear();
    await emit({ type: 'error', message: 'decoder failed' });
    await flush();
    expect(mockGetSongUrl).toHaveBeenCalledTimes(1);
    expect(mockGetSongUrl).toHaveBeenCalledWith(b);
    expect(player().notice).toBe('《歌曲t1》播放失败，已自动跳过');
    expect(player().index).toBe(1);
    expect(player().sourceUrl).toBe('https://cdn.test/t2.mp3');
  });

  test('报错重试的地址在用户停止播放后才返回，不会重新拉起播放', async () => {
    const [a, b] = makeTracks(2);
    await playSimple([a, b], 0);
    mockPlayUrl.mockClear();
    const refresh = deferred<string | null>();
    mockGetSongUrl.mockReturnValueOnce(refresh.promise);

    await emit({ type: 'error', message: 'io error' });
    expect(mockGetSongUrl).toHaveBeenLastCalledWith(a, 320, true);

    mockStopNative.mockClear();
    await emit({ type: 'action', action: 'stop' });
    expect(mockStopNative).toHaveBeenCalledTimes(1);

    await act(async () => {
      refresh.resolve('https://cdn.test/t1-late-fixed.mp3');
    });
    await flush();
    expect(mockPlayUrl).not.toHaveBeenCalled();
    expect(player().sourceUrl).toBeNull();
    expect(player().isPlaying).toBe(false);
    expect(player().queue.map(t => t.id)).toEqual(['t1', 't2']);
  });

  test('报错重试期间切歌，旧曲的刷新结果不会污染新歌', async () => {
    const [a, b] = makeTracks(2);
    await playSimple([a, b], 0);
    mockPlayUrl.mockClear();
    const refresh = deferred<string | null>();
    mockGetSongUrl.mockReturnValueOnce(refresh.promise);

    await emit({ type: 'error', message: 'io error' });
    expect(mockGetSongUrl).toHaveBeenLastCalledWith(a, 320, true);

    mockGetSongUrl.mockResolvedValueOnce('https://cdn.test/t2.mp3');
    await act(async () => {
      player().playAt(1);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockPlayUrl).toHaveBeenLastCalledWith(
      'https://cdn.test/t2.mp3',
      0,
    );

    await act(async () => {
      refresh.resolve('https://cdn.test/t1-late-fixed.mp3');
    });
    await flush();
    expect(player().index).toBe(1);
    expect(player().sourceUrl).toBe('https://cdn.test/t2.mp3');
    expect(mockPlayUrl).not.toHaveBeenCalledWith(
      'https://cdn.test/t1-late-fixed.mp3',
      expect.anything(),
    );
  });
});

describe('地址不可用与自动跳过', () => {
  test('连续 8 首不可播放后停止，保留错误与通知栏重试提示', async () => {
    const tracks = makeTracks(10);
    mockGetSongUrl.mockResolvedValue(null);
    await act(async () => {
      player().playQueue(tracks, 0);
      for (let i = 0; i < 12; i += 1) {
        await Promise.resolve();
      }
    });
    for (let i = 0; i < 8; i += 1) {
      await flush();
    }

    expect(mockGetSongUrl).toHaveBeenCalledTimes(8);
    expect(player().index).toBe(7);
    expect(player().isPlaying).toBe(false);
    expect(player().isLoading).toBe(false);
    expect(player().error).toBe('《歌曲t8》暂无可用音源');
    expect(player().notice).toBe('《歌曲t7》暂无可用音源，已自动跳过');
    expect(mockSetNativeStatus).toHaveBeenLastCalledWith(
      '暂无可用音源 · 点播放重试',
    );
    expect(mockPlayUrl).not.toHaveBeenCalled();
  });

  test('单曲队列不可播放直接报错并保留通知栏', async () => {
    const [a] = makeTracks(1);
    mockGetSongUrl.mockResolvedValue(null);
    await act(async () => {
      player().playQueue([a], 0);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(player().index).toBe(0);
    expect(player().error).toBe('《歌曲t1》暂无可用音源');
    expect(player().isPlaying).toBe(false);
    expect(mockSetNativeStatus).toHaveBeenLastCalledWith(
      '暂无可用音源 · 点播放重试',
    );
    expect(mockPlayUrl).not.toHaveBeenCalled();
  });

  test('解析异常提示网络错误且不触发自动跳过，重试成功后恢复播放', async () => {
    const [a, b] = makeTracks(2);
    mockGetSongUrl
      .mockRejectedValueOnce(new Error('网络错误'))
      .mockResolvedValueOnce('https://cdn.test/t1.mp3');
    await act(async () => {
      player().playQueue([a, b], 0);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(player().index).toBe(0);
    expect(player().error).toBe('获取播放地址失败：网络错误');
    expect(player().isPlaying).toBe(false);
    expect(player().isLoading).toBe(false);
    expect(player().notice).toBeNull();
    expect(mockSetNativeStatus).toHaveBeenLastCalledWith(
      '获取播放地址失败 · 点播放重试',
    );

    await act(async () => {
      player().retry();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockPlayUrl).toHaveBeenCalledWith('https://cdn.test/t1.mp3', 0);
    expect(player().error).toBeNull();
    expect(player().isPlaying).toBe(true);
    expect(player().index).toBe(0);
  });
});

describe('播放倍速', () => {
  test('挂载同步默认倍速，切换倍速后立即同步原生，切歌解析后再次应用', async () => {
    expect(mockSetNativeRate).toHaveBeenLastCalledWith(1);

    const [a, b] = makeTracks(2);
    await playSimple([a, b], 0);
    expect(player().playbackRate).toBe(1);

    mockSetNativeRate.mockClear();
    await act(async () => {
      player().setPlaybackRate(1.5);
    });
    expect(player().playbackRate).toBe(1.5);
    expect(mockSetNativeRate).toHaveBeenLastCalledWith(1.5);
    expect(mockSetNativeRate).toHaveBeenCalledTimes(1);

    // 切歌解析成功后，在 playUrl 之前再次同步当前倍速
    mockSetNativeRate.mockClear();
    mockPlayUrl.mockClear();
    await act(async () => {
      player().playAt(1);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockPlayUrl).toHaveBeenLastCalledWith(
      'https://cdn.test/t2.mp3',
      0,
    );
    expect(mockSetNativeRate).toHaveBeenLastCalledWith(1.5);
  });
});

describe('睡眠定时', () => {
  test('定时到点：暂停播放、清除定时并提示，下次播放仍沿原进度', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    try {
      const [a, b] = makeTracks(2);
      await playSimple([a, b], 0);
      await emit({ type: 'ready', durationMs: 180_000 });
      mockSetNativePlaying.mockClear();

      await act(async () => {
        player().setSleepTimer(15);
      });
      expect(player().sleepTimerMode).toBe('duration');
      expect(player().sleepTimerMinutes).toBe(15);
      expect(player().sleepTimerEndsAt).toBe(Date.now() + 15 * 60_000);

      await act(async () => {
        await jest.advanceTimersByTimeAsync(15 * 60_000 - 1000);
      });
      expect(player().isPlaying).toBe(true);
      expect(player().sleepTimerMode).toBe('duration');
      expect(mockSetNativePlaying).not.toHaveBeenCalled();

      await act(async () => {
        await jest.advanceTimersByTimeAsync(1000);
      });
      expect(player().sleepTimerMode).toBeNull();
      expect(player().sleepTimerMinutes).toBeNull();
      expect(player().sleepTimerEndsAt).toBeNull();
      expect(player().isPlaying).toBe(false);
      expect(player().isLoading).toBe(false);
      expect(player().notice).toBe('睡眠定时已到，已暂停播放');
      expect(player().sourceUrl).toBe('https://cdn.test/t1.mp3');
      expect(mockSetNativePlaying).toHaveBeenLastCalledWith(false);
    } finally {
      jest.useRealTimers();
    }
  });

  test('加载地址途中定时到点：取消在途解析，旧地址返回后不会拉起播放', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    try {
      const [a] = makeTracks(1);
      const pending = deferred<string | null>();
      mockGetSongUrl.mockReturnValueOnce(pending.promise);
      await act(async () => {
        player().playQueue([a], 0);
        player().setSleepTimer(1);
      });
      expect(player().isLoading).toBe(true);

      await act(async () => {
        await jest.advanceTimersByTimeAsync(60_000);
      });
      expect(player().sleepTimerMode).toBeNull();
      expect(player().isLoading).toBe(false);
      expect(player().isPlaying).toBe(false);
      expect(player().notice).toBe('睡眠定时已到，已暂停播放');
      expect(mockSetNativeStatus).toHaveBeenLastCalledWith(
        '睡眠定时已到 · 点播放继续',
      );

      await act(async () => {
        pending.resolve('https://cdn.test/late.mp3');
      });
      await flush();
      expect(mockPlayUrl).not.toHaveBeenCalled();
      expect(player().sourceUrl).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  test('用户已手动暂停时到点只清除定时，不弹提示', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    try {
      const [a] = makeTracks(1);
      await playSimple([a], 0);
      await emit({ type: 'ready', durationMs: 180_000 });
      await act(async () => {
        player().pause();
        player().setSleepTimer(1);
      });
      expect(player().isPlaying).toBe(false);

      await act(async () => {
        await jest.advanceTimersByTimeAsync(60_000);
      });
      expect(player().sleepTimerMode).toBeNull();
      expect(player().isPlaying).toBe(false);
      expect(player().notice).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  test('播完当前曲优先于单曲循环：不重播不切歌，清除定时并提示', async () => {
    const [a, b] = makeTracks(2);
    await playSimple([a, b], 0);
    await emit({ type: 'ready', durationMs: 180_000 });
    await act(async () => {
      player().cycleMode(); // 列表循环 -> 单曲循环
      player().setSleepTimerTrackEnd();
    });
    expect(player().repeat).toBe('one');
    expect(player().sleepTimerMode).toBe('track-end');

    mockReplayNative.mockClear();
    mockGetSongUrl.mockClear();
    mockPlayUrl.mockClear();
    await emit({ type: 'ended' });

    expect(mockReplayNative).not.toHaveBeenCalled();
    expect(mockGetSongUrl).not.toHaveBeenCalled();
    expect(mockPlayUrl).not.toHaveBeenCalled();
    expect(player().index).toBe(0);
    expect(player().isPlaying).toBe(false);
    expect(player().sleepTimerMode).toBeNull();
    expect(player().progress).toBe(180);
    expect(player().notice).toBe('播完当前曲，睡眠定时结束');
  });
});

describe('队列整理不影响播放', () => {
  test('移动队列项 / 下一首播放不重新解析地址、不切换原生播放状态', async () => {
    const [a, b, c] = makeTracks(3);
    await playSimple([a, b, c], 0);
    await emit({ type: 'ready', durationMs: 180_000 });
    await emit({ type: 'progress', positionMs: 30_000, durationMs: 180_000 });
    expect(player().sourceUrl).toBe('https://cdn.test/t1.mp3');
    expect(player().progress).toBe(30);

    mockGetSongUrl.mockClear();
    mockPrepareTrack.mockClear();
    mockPlayUrl.mockClear();
    mockSetNativePlaying.mockClear();
    mockSetNativeRate.mockClear();
    mockSetNativeStatus.mockClear();
    mockStopNative.mockClear();

    await act(async () => {
      player().moveQueueItem(2, 1);
      player().playNext(2);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(player().queue.map(t => t.id)).toEqual(['t1', 't2', 't3']);
    expect(player().index).toBe(0);
    expect(player().sourceUrl).toBe('https://cdn.test/t1.mp3');
    expect(player().isPlaying).toBe(true);
    expect(player().progress).toBe(30);
    expect(mockGetSongUrl).not.toHaveBeenCalled();
    expect(mockPrepareTrack).not.toHaveBeenCalled();
    expect(mockPlayUrl).not.toHaveBeenCalled();
    expect(mockSetNativePlaying).not.toHaveBeenCalled();
    expect(mockSetNativeRate).not.toHaveBeenCalled();
    expect(mockSetNativeStatus).not.toHaveBeenCalled();
    expect(mockStopNative).not.toHaveBeenCalled();
  });
});

describe('歌词点句跳转', () => {
  test('暂停状态下按歌词行时间与偏移 seek：只同步原生位置，不改变暂停态、不重新解析', async () => {
    const [a, b] = makeTracks(2);
    await playSimple([a, b], 0);
    await emit({ type: 'ready', durationMs: 180_000 });
    await emit({ type: 'progress', positionMs: 10_000, durationMs: 180_000 });
    await act(async () => {
      player().pause();
    });
    await emit({
      type: 'state',
      playing: false,
      playWhenReady: false,
      playbackState: 3,
    });
    expect(player().isPlaying).toBe(false);
    expect(player().duration).toBe(180);

    mockGetSongUrl.mockClear();
    mockPrepareTrack.mockClear();
    mockPlayUrl.mockClear();
    mockSeekNativeTo.mockClear();
    mockSetNativePlaying.mockClear();

    const target = resolveLyricSeekTime(22.5, 0.5, player().duration);
    await act(async () => {
      player().seekTo(target);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(target).toBe(23);
    expect(mockSeekNativeTo).toHaveBeenCalledTimes(1);
    expect(mockSeekNativeTo).toHaveBeenLastCalledWith(23_000);
    expect(player().progress).toBe(23);
    expect(player().isPlaying).toBe(false);
    expect(mockSetNativePlaying).not.toHaveBeenCalled();
    expect(mockGetSongUrl).not.toHaveBeenCalled();
    expect(mockPrepareTrack).not.toHaveBeenCalled();
    expect(mockPlayUrl).not.toHaveBeenCalled();
  });
});

describe('解析失败记录（播放阶段）', () => {
  test('无可用地址终止失败时写入播放失败记录', async () => {
    const [a] = makeTracks(1);
    mockGetSongUrl.mockResolvedValue(null);
    await act(async () => {
      player().playQueue([a], 0);
      await Promise.resolve();
      await Promise.resolve();
    });
    const records = useFailureStore.getState().records;
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      key: 'qq:t1',
      name: '歌曲t1',
      artists: ['歌手甲', '歌手乙'],
      source: 'qq',
      stage: 'playback',
      reason: '暂无可用音源',
    });
  });

  test('自动跳过时记录被跳过曲目；后续曲目正常播放不新增记录', async () => {
    const [a, b] = makeTracks(2);
    mockGetSongUrl.mockImplementation(async (input: unknown) => {
      const t = input as Track;
      return t.id === 't1' ? null : `https://cdn.test/${t.id}.mp3`;
    });
    await act(async () => {
      player().playQueue([a, b], 0);
      for (let i = 0; i < 6; i += 1) {
        await Promise.resolve();
      }
    });
    await flush();
    expect(player().index).toBe(1);
    expect(player().notice).toBe('《歌曲t1》暂无可用音源，已自动跳过');
    const records = useFailureStore.getState().records;
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      key: 'qq:t1',
      stage: 'playback',
      reason: '暂无可用音源',
    });
  });

  test('解析抛错时记录「获取播放地址失败：…」且保持不自动跳过', async () => {
    const [a, b] = makeTracks(2);
    mockGetSongUrl.mockRejectedValueOnce(new Error('Meting 请求超时'));
    await act(async () => {
      player().playQueue([a, b], 0);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(player().index).toBe(0);
    expect(player().error).toBe('获取播放地址失败：Meting 请求超时');
    const records = useFailureStore.getState().records;
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      key: 'qq:t1',
      stage: 'playback',
      reason: '获取播放地址失败：Meting 请求超时',
    });
  });

  test('原生报错重试后仍失败（force 刷新拿不到地址）时记录播放失败', async () => {
    const [a, b] = makeTracks(2);
    await playSimple([a, b], 0);
    mockGetSongUrl.mockResolvedValueOnce(null);
    await emit({ type: 'error', message: 'decoder failed' });
    await flush();
    expect(player().index).toBe(1);
    const records = useFailureStore.getState().records;
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      key: 'qq:t1',
      stage: 'playback',
      reason: '播放失败',
    });
  });
});

describe('后台预取下一首', () => {
  test('当前曲开始播放后只预取队列中的下一首，最后一首不预取', async () => {
    const [a, b, c] = makeTracks(3);
    await playSimple([a, b, c], 0);
    await flush();
    expect(mockPrefetchSongUrl).toHaveBeenCalledTimes(1);
    expect(mockPrefetchSongUrl).toHaveBeenCalledWith(b);

    mockPrefetchSongUrl.mockClear();
    mockGetSongUrl.mockClear();
    await act(async () => {
      player().playQueue([a, b, c], 2);
      await Promise.resolve();
      await Promise.resolve();
    });
    await flush();
    expect(mockGetSongUrl).toHaveBeenCalledWith(c);
    expect(mockPrefetchSongUrl).not.toHaveBeenCalled();
  });

  test('单曲队列不预取', async () => {
    const [a] = makeTracks(1);
    await playSimple([a], 0);
    await flush();
    expect(mockPrefetchSongUrl).not.toHaveBeenCalled();
    expect(mockPlayUrl).toHaveBeenCalledTimes(1);
  });

  test('预取失败不影响当前播放、不切歌、不写解析失败记录', async () => {
    const [a, b] = makeTracks(2);
    mockPrefetchSongUrl.mockRejectedValueOnce(new Error('prefetch down'));
    await playSimple([a, b], 0);
    await flush();
    expect(mockPrefetchSongUrl).toHaveBeenCalledWith(b);
    expect(player().index).toBe(0);
    expect(player().error).toBeNull();
    expect(player().isPlaying).toBe(true);
    expect(mockPlayUrl).toHaveBeenCalledTimes(1);
    expect(useFailureStore.getState().records).toEqual([]);
    expect(mockGetSongUrl).toHaveBeenCalledTimes(1);
  });
});
