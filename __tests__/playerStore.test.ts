import type { Track } from '../src/types';

const mockStorageGet = jest.fn<Promise<unknown>, [string]>();
const mockStorageSet = jest.fn<Promise<void>, [string, unknown]>();

jest.mock('../src/services/storage', () => ({
  storageGet: mockStorageGet,
  storageSet: mockStorageSet,
}));

const PLAYER_KEY = 'listenmusic.player.v1';
const BASE_TIME = new Date('2026-01-01T00:00:00.000Z').getTime();

type PlayerStore = typeof import('../src/store/playerStore')['usePlayerStore'];
type LibraryStore = typeof import('../src/store/libraryStore')['useLibraryStore'];

let usePlayerStore: PlayerStore;
let useLibraryStore: LibraryStore;

function track(id: string, overrides: Partial<Track> = {}): Track {
  return {
    key: `qq:${id}`,
    id,
    urlId: id,
    lyricId: id,
    picId: id,
    source: 'qq',
    name: `歌曲${id}`,
    artists: ['歌手'],
    album: '专辑',
    duration: 180_000,
    ...overrides,
  };
}

function makeTracks(ids: string[]): Track[] {
  return ids.map(id => track(id));
}

/** 重新加载 store 模块（同时重置模块级定时器 / 冷却时间等状态） */
function loadStores() {
  jest.resetModules();
  const playerMod = require('../src/store/playerStore');
  const libraryMod = require('../src/store/libraryStore');
  usePlayerStore = playerMod.usePlayerStore;
  useLibraryStore = libraryMod.useLibraryStore;
}

async function hydrateWith(
  saved: unknown,
  options: { otherStorage?: (key: string) => unknown } = {},
) {
  mockStorageGet.mockImplementation(async (key: string) =>
    key === PLAYER_KEY ? saved : options.otherStorage?.(key) ?? null,
  );
  await usePlayerStore.getState().hydrate();
}

function player() {
  return usePlayerStore.getState();
}

/** mockStorageSet 中属于播放会话的写入（libraryStore 也会写入最近播放） */
function playerStorageCalls() {
  return mockStorageSet.mock.calls.filter(call => call[0] === PLAYER_KEY);
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(BASE_TIME);
  mockStorageGet.mockReset().mockResolvedValue(null);
  mockStorageSet.mockReset().mockResolvedValue(undefined);
  loadStores();
});

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});

describe('播放队列与切歌', () => {
  test('playQueue 替换队列并播放指定曲目，写入最近播放', () => {
    const [a, b, c] = makeTracks(['a', 'b', 'c']);
    player().playQueue([a, b, c], 1);

    expect(player().queue.map(t => t.key)).toEqual(['qq:a', 'qq:b', 'qq:c']);
    expect(player().index).toBe(1);
    expect(player().isPlaying).toBe(true);
    expect(player().isLoading).toBe(true);
    expect(player().progress).toBe(0);
    expect(player().duration).toBe(180);
    expect(player().sourceUrl).toBeNull();
    expect(player().error).toBeNull();
    expect(player().notice).toBeNull();
    expect(player().requestSeq).toBe(1);
    expect(useLibraryStore.getState().recent[0].key).toBe('qq:b');
  });

  test('playQueue 起始下标越界时夹取，空列表忽略，时长为 0 时归零', () => {
    const [a, b] = [track('a', { duration: 0 }), track('b')];
    player().playQueue([], 0);
    expect(player().queue).toEqual([]);
    expect(player().requestSeq).toBe(0);

    player().playQueue([a, b], 99);
    expect(player().index).toBe(1);
    expect(player().duration).toBe(180);

    player().playQueue([a, b], -5);
    expect(player().index).toBe(0);
    expect(player().duration).toBe(0);
  });

  test('playTrack 队列为空时新建单曲队列并播放', () => {
    const a = track('a');
    player().playTrack(a);
    expect(player().queue).toEqual([a]);
    expect(player().index).toBe(0);
    expect(player().isPlaying).toBe(true);
    expect(player().requestSeq).toBe(1);
  });

  test('playTrack 新歌插入当前曲目之后并立即播放', () => {
    const [a, b, c, d] = makeTracks(['a', 'b', 'c', 'd']);
    player().playQueue([a, b, c], 1);
    player().playTrack(d);

    expect(player().queue.map(t => t.id)).toEqual(['a', 'b', 'd', 'c']);
    expect(player().index).toBe(2);
    expect(player().isPlaying).toBe(true);
    expect(player().progress).toBe(0);
    expect(player().requestSeq).toBe(2);
    expect(useLibraryStore.getState().recent[0].id).toBe('d');
  });

  test('playTrack 已存在队列中时直接切过去，不重复插入', () => {
    const [a, b, c] = makeTracks(['a', 'b', 'c']);
    player().playQueue([a, b, c], 0);
    player().playTrack(c);

    expect(player().queue.map(t => t.id)).toEqual(['a', 'b', 'c']);
    expect(player().index).toBe(2);
    expect(player().requestSeq).toBe(2);
    expect(player().isPlaying).toBe(true);
  });

  test('playAt 非法下标忽略，合法切换重置进度但保留自动跳过提示', () => {
    const [a, b] = makeTracks(['a', 'b']);
    player().playQueue([a, b], 0);
    player().setNotice('已自动跳过');
    player().setSourceUrl('https://example.com/a.mp3');
    player().setProgress(30);

    player().playAt(-1);
    player().playAt(2);
    expect(player().index).toBe(0);
    expect(player().progress).toBe(30);

    player().playAt(1);
    expect(player().index).toBe(1);
    expect(player().progress).toBe(0);
    expect(player().sourceUrl).toBeNull();
    expect(player().notice).toBe('已自动跳过');
    expect(player().requestSeq).toBe(2);
    expect(useLibraryStore.getState().recent[0].id).toBe('b');
  });

  test('toggle：无来源时重新解析当前曲并保留进度，有来源时仅切换播放状态', () => {
    const [a] = makeTracks(['a']);
    player().playQueue([a], 0);
    player().setProgress(42);
    player().setSourceUrl(null);
    player().setLoading(false);
    player().setPlaying(false);
    const seqBefore = player().requestSeq;

    player().toggle();
    expect(player().isPlaying).toBe(true);
    expect(player().isLoading).toBe(true);
    expect(player().requestSeq).toBe(seqBefore + 1);
    expect(player().progress).toBe(42);

    player().setSourceUrl('https://example.com/a.mp3');
    player().setLoading(false);
    player().pause();
    player().toggle();
    expect(player().isPlaying).toBe(true);
    expect(player().requestSeq).toBe(seqBefore + 1);
  });

  test('toggle：空队列忽略，解析地址期间可先暂停', () => {
    player().toggle();
    expect(player().isPlaying).toBe(false);

    const [a] = makeTracks(['a']);
    player().playQueue([a], 0);
    expect(player().isLoading).toBe(true);
    player().toggle();
    expect(player().isPlaying).toBe(false);
    expect(player().requestSeq).toBe(1);
  });
});

describe('上一首 / 下一首与播放模式', () => {
  test('顺序播放下一首，手动切歌清空提示', () => {
    const [a, b, c] = makeTracks(['a', 'b', 'c']);
    player().setNotice('自动跳过');
    player().playQueue([a, b, c], 0);
    player().setNotice('自动跳过');

    player().next();
    expect(player().index).toBe(1);
    expect(player().requestSeq).toBe(2);
    expect(player().notice).toBeNull();
  });

  test('列表循环末尾回到第一首，顺序播放末尾停在最后一首', () => {
    const [a, b] = makeTracks(['a', 'b']);
    player().playQueue([a, b], 1);
    player().setProgress(180);
    player().next();
    expect(player().index).toBe(0);
    expect(player().isPlaying).toBe(true);

    player().cycleMode();
    player().cycleMode();
    player().cycleMode();
    expect(player().shuffle).toBe(false);
    expect(player().repeat).toBe('off');
    player().playAt(1);
    player().setNotice('自动跳过');
    const seq = player().requestSeq;
    player().next();
    expect(player().index).toBe(1);
    expect(player().isPlaying).toBe(false);
    expect(player().progress).toBe(180);
    expect(player().requestSeq).toBe(seq);
    expect(player().notice).toBe('自动跳过');
  });

  test('单曲循环下手动下一首仍切到下一首，末尾按当前模式处理', () => {
    const [a, b] = makeTracks(['a', 'b']);
    player().cycleMode(); // all -> one
    expect(player().repeat).toBe('one');
    player().playQueue([a, b], 0);
    player().next();
    expect(player().index).toBe(1);
    player().next();
    expect(player().index).toBe(1);
    expect(player().isPlaying).toBe(false);
  });

  test('自动切歌保留自动跳过提示，手动下一首清除', () => {
    const [a, b, c] = makeTracks(['a', 'b', 'c']);
    player().playQueue([a, b, c], 0);
    player().setNotice('自动跳过');
    player().next(true);
    expect(player().index).toBe(1);
    expect(player().notice).toBe('自动跳过');
    player().next();
    expect(player().notice).toBeNull();
  });

  test('随机播放下一首选到不同曲目', () => {
    const [a, b, c, d] = makeTracks(['a', 'b', 'c', 'd']);
    player().playQueue([a, b, c, d], 1);
    player().cycleMode();
    player().cycleMode();
    expect(player().shuffle).toBe(true);

    const random = jest.spyOn(Math, 'random');
    random.mockReturnValueOnce(0.3); // 0.3*4=1，与当前下标相同，继续取随机
    random.mockReturnValueOnce(0.9); // 3
    player().next();
    expect(player().index).toBe(3);
    random.mockRestore();
  });

  test('prev：已播放超过 3 秒先回到本曲开头', () => {
    const [a, b] = makeTracks(['a', 'b']);
    player().playQueue([a, b], 1);
    player().setDuration(180);
    player().setProgress(4);
    const seq = player().requestSeq;

    player().prev();
    expect(player().index).toBe(1);
    expect(player().requestSeq).toBe(1);
    expect(player().seekSeq).toBe(1);
    expect(player().seekTime).toBe(0);
    expect(player().progress).toBe(0);
    expect(seq).toBe(1);
  });

  test('prev：3 秒内切到上一首，列表循环首曲回尾，顺序播放停在首曲开头', () => {
    const [a, b, c] = makeTracks(['a', 'b', 'c']);
    player().playQueue([a, b, c], 2);
    player().setProgress(1);
    player().prev();
    expect(player().index).toBe(1);
    expect(player().requestSeq).toBe(2);

    player().playAt(0);
    player().setProgress(1);
    player().prev();
    expect(player().index).toBe(2);
    expect(player().requestSeq).toBe(4);

    player().cycleMode();
    player().cycleMode();
    player().cycleMode(); // off
    player().playAt(0);
    player().setProgress(1);
    const seq = player().requestSeq;
    player().prev();
    expect(player().index).toBe(0);
    expect(player().requestSeq).toBe(seq);
    expect(player().seekSeq).toBeGreaterThan(0);
  });

  test('prev：单曲循环在首曲不会跳走，随机选到不同曲目', () => {
    const [a, b, c] = makeTracks(['a', 'b', 'c']);
    player().cycleMode(); // all -> one
    player().playQueue([a, b, c], 0);
    player().setProgress(1);
    player().prev();
    expect(player().index).toBe(0);

    player().cycleMode(); // one -> shuffle
    expect(player().shuffle).toBe(true);
    player().playAt(1);
    player().setProgress(1);
    const random = jest.spyOn(Math, 'random').mockReturnValueOnce(0.05);
    player().prev();
    expect(player().index).toBe(0);
    random.mockRestore();
  });

  test('cycleMode 按「列表循环 → 单曲循环 → 随机 → 顺序」循环', () => {
    expect([player().repeat, player().shuffle]).toEqual(['all', false]);
    player().cycleMode();
    expect([player().repeat, player().shuffle]).toEqual(['one', false]);
    player().cycleMode();
    expect([player().repeat, player().shuffle]).toEqual(['all', true]);
    player().cycleMode();
    expect([player().repeat, player().shuffle]).toEqual(['off', false]);
    player().cycleMode();
    expect([player().repeat, player().shuffle]).toEqual(['all', false]);
  });
});

describe('seek / 重试 / 停止 / 移除与清空', () => {
  test('seekTo 限制在 0 到总时长之间并递增 seekSeq', () => {
    const [a] = makeTracks(['a']);
    player().playQueue([a], 0);
    player().setDuration(100);

    player().seekTo(-5);
    expect(player().progress).toBe(0);
    expect(player().seekTime).toBe(0);
    expect(player().seekSeq).toBe(1);

    player().seekTo(200);
    expect(player().progress).toBe(100);
    expect(player().seekTime).toBe(100);

    player().seekTo(30);
    expect(player().progress).toBe(30);
    expect(player().seekTime).toBe(30);
    expect(player().seekSeq).toBe(3);
  });

  test('retry 保留进度与时长，清空错误并请求重新解析', () => {
    const [a] = makeTracks(['a']);
    player().playQueue([a], 0);
    player().setDuration(180);
    player().setProgress(42);
    player().setSourceUrl('https://example.com/old.mp3');
    player().setError('播放失败');
    player().setNotice('提示');
    player().setLoading(false);
    player().setPlaying(false);

    player().retry();
    expect(player().isPlaying).toBe(true);
    expect(player().isLoading).toBe(true);
    expect(player().error).toBeNull();
    expect(player().notice).toBeNull();
    expect(player().sourceUrl).toBeNull();
    expect(player().requestSeq).toBe(2);
    expect(player().progress).toBe(42);
    expect(player().duration).toBe(180);
  });

  test('retry 无曲目时忽略', () => {
    player().retry();
    expect(player().requestSeq).toBe(0);
    expect(player().isPlaying).toBe(false);
  });

  test('stop 停止播放并清除来源，保留队列与进度供下次续播', () => {
    const [a, b] = makeTracks(['a', 'b']);
    player().playQueue([a, b], 1);
    player().setDuration(180);
    player().setProgress(30);
    player().setSourceUrl('https://example.com/b.mp3');

    player().stop();
    expect(player().isPlaying).toBe(false);
    expect(player().isLoading).toBe(false);
    expect(player().sourceUrl).toBeNull();
    expect(player().queue.map(t => t.id)).toEqual(['a', 'b']);
    expect(player().index).toBe(1);
    expect(player().progress).toBe(30);

    player().toggle();
    expect(player().isPlaying).toBe(true);
    expect(player().isLoading).toBe(true);
    expect(player().progress).toBe(30);
  });

  test('removeFromQueue：移除当前曲目之前 / 之后的下标修正', () => {
    const [a, b, c, d] = makeTracks(['a', 'b', 'c', 'd']);
    player().playQueue([a, b, c, d], 2);
    player().setProgress(50);
    const seq = player().requestSeq;

    player().removeFromQueue(0);
    expect(player().queue.map(t => t.id)).toEqual(['b', 'c', 'd']);
    expect(player().index).toBe(1);
    expect(player().progress).toBe(50);
    expect(player().requestSeq).toBe(seq);

    player().removeFromQueue(2);
    expect(player().queue.map(t => t.id)).toEqual(['b', 'c']);
    expect(player().index).toBe(1);
    expect(player().progress).toBe(50);
    expect(player().requestSeq).toBe(seq);
  });

  test('removeFromQueue：移除当前曲目自动接着播下一首，末尾则播上一首', () => {
    const [a, b, c] = makeTracks(['a', 'b', 'c']);
    player().playQueue([a, b, c], 1);
    player().setProgress(40);
    player().setPlaying(false);
    player().removeFromQueue(1);
    expect(player().queue.map(t => t.id)).toEqual(['a', 'c']);
    expect(player().index).toBe(1);
    expect(player().isPlaying).toBe(true);
    expect(player().isLoading).toBe(true);
    expect(player().progress).toBe(0);
    expect(player().requestSeq).toBe(2);
    expect(useLibraryStore.getState().recent[0].id).toBe('c');

    player().removeFromQueue(1);
    expect(player().queue.map(t => t.id)).toEqual(['a']);
    expect(player().index).toBe(0);
    expect(player().isPlaying).toBe(true);
    expect(player().requestSeq).toBe(3);
  });

  test('removeFromQueue：非法下标忽略，最后一项被移除时清空队列', () => {
    const [a] = makeTracks(['a']);
    player().removeFromQueue(0);
    expect(player().queue).toEqual([]);

    player().playQueue([a], 0);
    player().removeFromQueue(3);
    expect(player().queue).toEqual([a]);
    player().removeFromQueue(0);
    expect(player().queue).toEqual([]);
    expect(player().index).toBe(-1);
    expect(player().isPlaying).toBe(false);
    expect(player().sourceUrl).toBeNull();
  });

  test('clearQueue 清空队列与播放状态', () => {
    const [a, b] = makeTracks(['a', 'b']);
    player().playQueue([a, b], 0);
    player().setDuration(180);
    player().setProgress(20);
    player().setSourceUrl('https://example.com/a.mp3');
    player().setError('错误');
    player().setNotice('提示');
    const seq = player().requestSeq;

    player().clearQueue();
    expect(player().queue).toEqual([]);
    expect(player().index).toBe(-1);
    expect(player().isPlaying).toBe(false);
    expect(player().isLoading).toBe(false);
    expect(player().progress).toBe(0);
    expect(player().duration).toBe(0);
    expect(player().sourceUrl).toBeNull();
    expect(player().error).toBeNull();
    expect(player().notice).toBeNull();
    expect(player().requestSeq).toBe(seq);
  });
});

describe('会话恢复 hydrate', () => {
  test('无持久化数据时完成恢复，保持空队列', async () => {
    await hydrateWith(null);
    expect(player().hydrated).toBe(true);
    expect(player().queue).toEqual([]);
    expect(player().index).toBe(-1);
    expect(player().isPlaying).toBe(false);
  });

  test('恢复队列 / 下标 / 进度 / 模式为暂停态，不自动解析', async () => {
    const [a, b, c] = makeTracks(['a', 'b', 'c']);
    await hydrateWith({
      queue: [a, b, c],
      index: 1,
      progress: 42.5,
      duration: 180,
      repeat: 'one',
      shuffle: true,
    });
    expect(player().hydrated).toBe(true);
    expect(player().queue.map(t => t.id)).toEqual(['a', 'b', 'c']);
    expect(player().index).toBe(1);
    expect(player().progress).toBe(42.5);
    expect(player().duration).toBe(180);
    expect(player().seekTime).toBe(42.5);
    expect(player().repeat).toBe('one');
    expect(player().shuffle).toBe(true);
    expect(player().isPlaying).toBe(false);
    expect(player().isLoading).toBe(false);
    expect(player().sourceUrl).toBeNull();
    expect(player().requestSeq).toBe(0);
    expect(player().seekSeq).toBe(0);
  });

  test('过滤非法曲目并修正越界下标', async () => {
    const a = track('a');
    await hydrateWith({
      queue: [null, { id: 'bad' }, a, { ...track('b'), source: 'unknown' }],
      index: 99,
      progress: -8,
      duration: 'abc',
      repeat: 'bogus',
      shuffle: 0,
    });
    expect(player().queue.map(t => t.id)).toEqual(['a']);
    expect(player().index).toBe(0);
    expect(player().progress).toBe(0);
    expect(player().duration).toBe(0);
    expect(player().repeat).toBe('all');
    expect(player().shuffle).toBe(false);
  });

  test('会话恢复保留 Meting 来源曲目与 metingServer 字段', async () => {
    const metingTrack = {
      ...track('m1'),
      key: 'meting:netease:m1',
      id: 'netease:m1',
      source: 'meting' as const,
      metingServer: 'netease' as const,
    };
    await hydrateWith({ queue: [metingTrack], index: 0 });
    expect(player().queue).toEqual([metingTrack]);
    expect(player().queue[0].metingServer).toBe('netease');
    expect(player().index).toBe(0);
  });

  test('下标为负数 / NaN 时回退到第一首', async () => {
    const [a, b] = makeTracks(['a', 'b']);
    await hydrateWith({
      queue: [a, b],
      index: -1,
      progress: 10,
      duration: 180,
    });
    expect(player().index).toBe(0);
    await loadSecondHydrate({ queue: [a, b], index: 'x', progress: 10, duration: 180 });
    expect(player().index).toBe(0);
  });

  test('进度接近或超过总时长时归零，正常范围保留', async () => {
    const [a, b] = makeTracks(['a', 'b']);
    await hydrateWith({ queue: [a, b], index: 0, progress: 179, duration: 180 });
    expect(player().progress).toBe(0);

    // 进度 >= 总时长 - 1 一律视为已播完，从头开始
    await loadSecondHydrate({ queue: [a, b], index: 0, progress: 150, duration: 100 });
    expect(player().progress).toBe(0);

    await loadSecondHydrate({ queue: [a, b], index: 0, progress: 170, duration: 180 });
    expect(player().progress).toBe(170);
  });

  test('启动后用户已开始播放时，不用旧会话覆盖', async () => {
    const [a, b, c] = makeTracks(['a', 'b', 'c']);
    player().playQueue([c], 0);
    await hydrateWith({
      queue: [a, b],
      index: 1,
      progress: 50,
      duration: 180,
      repeat: 'off',
      shuffle: true,
    });
    expect(player().hydrated).toBe(true);
    expect(player().queue.map(t => t.id)).toEqual(['c']);
    expect(player().index).toBe(0);
    expect(player().requestSeq).toBe(1);
    expect(player().repeat).toBe('all');
  });

  test('重复调用 hydrate 不会覆盖后续操作', async () => {
    const [a, b] = makeTracks(['a', 'b']);
    await hydrateWith({ queue: [a, b], index: 0, progress: 10, duration: 180 });
    player().playAt(1);
    await usePlayerStore.getState().hydrate();
    expect(player().index).toBe(1);
    expect(player().requestSeq).toBe(1);
  });
});

/** 重新加载模块后再 hydrate，用于同一用例内验证多组恢复数据 */
async function loadSecondHydrate(saved: unknown) {
  jest.resetModules();
  const playerMod = require('../src/store/playerStore');
  require('../src/store/libraryStore');
  usePlayerStore = playerMod.usePlayerStore;
  mockStorageGet.mockImplementation(async (key: string) =>
    key === PLAYER_KEY ? saved : null,
  );
  await usePlayerStore.getState().hydrate();
}

describe('会话持久化', () => {
  const [a, b, c] = makeTracks(['a', 'b', 'c']);

  test('恢复后的结构变化延迟 150ms 合并写入，并写入取整后的字段', async () => {
    await hydrateWith({
      queue: [a, b, c],
      index: 0,
      progress: 12.34,
      duration: 180,
      repeat: 'all',
      shuffle: false,
    });
    await jest.advanceTimersByTimeAsync(150);
    mockStorageSet.mockClear();

    player().setProgress(42.56);
    player().setDuration(180.04);
    player().setPlaying(true);

    expect(playerStorageCalls()).toHaveLength(0);
    await jest.advanceTimersByTimeAsync(149);
    expect(playerStorageCalls()).toHaveLength(0);
    await jest.advanceTimersByTimeAsync(1);
    expect(playerStorageCalls()).toHaveLength(1);
    expect(playerStorageCalls()[0][1]).toEqual({
      queue: [a, b, c],
      index: 0,
      progress: 42.6,
      duration: 180,
      repeat: 'all',
      shuffle: false,
    });
  });

  test('进度变化按 3 秒节流写入，未满间隔不写入', async () => {
    await hydrateWith({ queue: [a], index: 0, progress: 0, duration: 180 });
    await jest.advanceTimersByTimeAsync(150);
    mockStorageSet.mockClear();

    player().setProgress(1);
    await jest.advanceTimersByTimeAsync(500);
    expect(mockStorageSet).not.toHaveBeenCalled();

    player().setProgress(2);
    await jest.advanceTimersByTimeAsync(2000);
    expect(mockStorageSet).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(500); // 距上次保存已 3000ms
    player().setProgress(3);
    expect(mockStorageSet).toHaveBeenCalledTimes(1);
    expect(mockStorageSet.mock.calls[0][1]).toMatchObject({ progress: 3 });

    player().setProgress(4);
    await jest.advanceTimersByTimeAsync(500);
    expect(mockStorageSet).toHaveBeenCalledTimes(1);
  });

  test('persistPlayerSessionNow 立即写入并取消待执行的合并定时器', async () => {
    await hydrateWith({ queue: [a, b, c], index: 0, progress: 10, duration: 180 });
    await jest.advanceTimersByTimeAsync(150);
    mockStorageSet.mockClear();

    player().playAt(2);
    expect(playerStorageCalls()).toHaveLength(0);
    player().setProgress(55.55);
    require('../src/store/playerStore').persistPlayerSessionNow();
    expect(playerStorageCalls()).toHaveLength(1);
    expect(playerStorageCalls()[0][1]).toMatchObject({
      index: 2,
      progress: 55.6,
    });

    await jest.advanceTimersByTimeAsync(500);
    expect(playerStorageCalls()).toHaveLength(1);
  });

  test('清空队列立即写入 null 删除会话，不等 150ms 防抖', async () => {
    await hydrateWith({ queue: [a, b], index: 1, progress: 30, duration: 180 });
    await jest.advanceTimersByTimeAsync(150);
    mockStorageSet.mockClear();

    player().clearQueue();
    expect(playerStorageCalls()).toEqual([[PLAYER_KEY, null]]);
    await jest.advanceTimersByTimeAsync(1000);
    expect(playerStorageCalls()).toEqual([[PLAYER_KEY, null]]);
  });

  test('移除最后一项导致队列清空时同样立即删除会话', async () => {
    await hydrateWith({ queue: [a], index: 0, progress: 30, duration: 180 });
    await jest.advanceTimersByTimeAsync(150);
    mockStorageSet.mockClear();

    player().removeFromQueue(0);
    expect(playerStorageCalls()).toEqual([[PLAYER_KEY, null]]);
  });

  test('未完成 hydrate 前不写入会话', () => {
    const [x] = makeTracks(['x']);
    player().playQueue([x], 0);
    require('../src/store/playerStore').persistPlayerSessionNow();
    expect(playerStorageCalls()).toHaveLength(0);
  });
});

describe('睡眠定时与播放倍速', () => {
  test('默认无定时、1.0x；设置倒计时按当前时间计算到期时间', () => {
    expect(player().sleepTimerMode).toBeNull();
    expect(player().sleepTimerEndsAt).toBeNull();
    expect(player().sleepTimerMinutes).toBeNull();
    expect(player().playbackRate).toBe(1);

    player().setSleepTimer(30);
    expect(player().sleepTimerMode).toBe('duration');
    expect(player().sleepTimerMinutes).toBe(30);
    expect(player().sleepTimerEndsAt).toBe(BASE_TIME + 30 * 60 * 1000);

    player().setSleepTimerTrackEnd();
    expect(player().sleepTimerMode).toBe('track-end');
    expect(player().sleepTimerMinutes).toBeNull();
    expect(player().sleepTimerEndsAt).toBeNull();

    player().clearSleepTimer();
    expect(player().sleepTimerMode).toBeNull();
    expect(player().sleepTimerMinutes).toBeNull();
    expect(player().sleepTimerEndsAt).toBeNull();
  });

  test('非法定时分钟数忽略，不覆盖现有定时', () => {
    player().setSleepTimer(0);
    player().setSleepTimer(-5);
    expect(player().sleepTimerMode).toBeNull();

    player().setSleepTimer(15);
    const endsAt = player().sleepTimerEndsAt;
    player().setSleepTimer(NaN);
    player().setSleepTimer(0);
    expect(player().sleepTimerMode).toBe('duration');
    expect(player().sleepTimerMinutes).toBe(15);
    expect(player().sleepTimerEndsAt).toBe(endsAt);
  });

  test('手动暂停、切歌、开始新队列保留定时；停止、清空队列或移除最后一项取消定时', () => {
    const [a, b] = makeTracks(['a', 'b']);
    player().playQueue([a, b], 0);
    player().setSleepTimer(20);

    player().pause();
    expect(player().sleepTimerMode).toBe('duration');
    player().playAt(1);
    expect(player().sleepTimerMode).toBe('duration');
    player().playQueue([a], 0);
    expect(player().sleepTimerMode).toBe('duration');

    player().stop();
    expect(player().sleepTimerMode).toBeNull();
    expect(player().sleepTimerEndsAt).toBeNull();
    expect(player().sleepTimerMinutes).toBeNull();

    player().setSleepTimerTrackEnd();
    player().clearQueue();
    expect(player().sleepTimerMode).toBeNull();
    expect(player().sleepTimerEndsAt).toBeNull();

    player().playQueue([a], 0);
    player().setSleepTimer(15);
    player().removeFromQueue(0);
    expect(player().queue).toEqual([]);
    expect(player().sleepTimerMode).toBeNull();
    expect(player().sleepTimerEndsAt).toBeNull();
  });

  test('setPlaybackRate 限制在 0.5x ~ 2.0x，非法值忽略', () => {
    player().setPlaybackRate(1.25);
    expect(player().playbackRate).toBe(1.25);

    player().setPlaybackRate(9);
    expect(player().playbackRate).toBe(2);

    player().setPlaybackRate(0.1);
    expect(player().playbackRate).toBe(0.5);

    player().setPlaybackRate(1.333);
    expect(player().playbackRate).toBe(1.33);

    player().setPlaybackRate(NaN);
    player().setPlaybackRate(Infinity);
    expect(player().playbackRate).toBe(1.33);
  });

  test('定时与倍速不写入持久化会话，冷启动恢复后仍为默认值', async () => {
    const [a] = makeTracks(['a']);
    await hydrateWith({ queue: [a], index: 0, progress: 10, duration: 180 });
    await jest.advanceTimersByTimeAsync(150);
    mockStorageSet.mockClear();

    player().setPlaybackRate(1.5);
    player().setSleepTimer(15);
    await jest.advanceTimersByTimeAsync(5000);
    expect(playerStorageCalls()).toHaveLength(0);

    // 模拟冷启动：重新加载 store 模块后从持久化会话恢复
    await loadSecondHydrate({
      queue: [a],
      index: 0,
      progress: 10,
      duration: 180,
      playbackRate: 1.5,
      sleepTimerMode: 'duration',
      sleepTimerEndsAt: BASE_TIME + 60_000,
      sleepTimerMinutes: 15,
    });
    expect(player().playbackRate).toBe(1);
    expect(player().sleepTimerMode).toBeNull();
    expect(player().sleepTimerEndsAt).toBeNull();
    expect(player().sleepTimerMinutes).toBeNull();
  });
});

describe('播放队列整理', () => {
  test('moveQueueItem 调整顺序时保持当前曲目、进度、来源与运行期状态不变，并防抖保存会话', async () => {
    const [a, b, c, d] = makeTracks(['a', 'b', 'c', 'd']);
    await hydrateWith({ queue: [a, b, c, d], index: 2, progress: 42, duration: 180 });
    await jest.advanceTimersByTimeAsync(200);
    player().setSourceUrl('https://example.com/c.mp3');
    player().setPlaying(true);
    player().setPlaybackRate(1.5);
    player().setSleepTimer(20);
    const seq = player().requestSeq;
    mockStorageSet.mockClear();

    player().moveQueueItem(3, 1);
    const state = player();
    expect(state.queue.map(t => t.id)).toEqual(['a', 'd', 'b', 'c']);
    expect(state.index).toBe(3);
    expect(state.queue[state.index]).toBe(c);
    expect(state.requestSeq).toBe(seq);
    expect(state.progress).toBe(42);
    expect(state.sourceUrl).toBe('https://example.com/c.mp3');
    expect(state.isPlaying).toBe(true);
    expect(state.playbackRate).toBe(1.5);
    expect(state.sleepTimerMode).toBe('duration');

    expect(playerStorageCalls()).toHaveLength(0);
    await jest.advanceTimersByTimeAsync(150);
    expect(playerStorageCalls()).toHaveLength(1);
    expect(playerStorageCalls()[0][1]).toEqual({
      queue: [a, d, b, c],
      index: 3,
      progress: 42,
      duration: 180,
      repeat: 'all',
      shuffle: false,
    });
  });

  test('moveQueueItem 移动当前曲目本身 / 向前向后跨过当前曲目时索引跟随', () => {
    const [a, b, c, d] = makeTracks(['a', 'b', 'c', 'd']);
    player().playQueue([a, b, c, d], 1);
    const current = player().queue[1];

    // 把后面的 d 移到当前曲之前：当前曲下标 +1
    player().moveQueueItem(3, 0);
    expect(player().queue.map(t => t.id)).toEqual(['d', 'a', 'b', 'c']);
    expect(player().index).toBe(2);
    expect(player().queue[2]).toBe(current);

    // 把 a 移到当前曲之后：当前曲下标 -1
    player().moveQueueItem(1, 3);
    expect(player().queue.map(t => t.id)).toEqual(['d', 'b', 'c', 'a']);
    expect(player().index).toBe(1);
    expect(player().queue[1]).toBe(current);

    // 直接移动当前曲目：索引改到目标位置
    player().moveQueueItem(1, 3);
    expect(player().queue.map(t => t.id)).toEqual(['d', 'c', 'a', 'b']);
    expect(player().index).toBe(3);
    expect(player().queue[3]).toBe(current);
  });

  test('moveQueueItem 非法下标、非整数或原地下标直接忽略且不写存储', async () => {
    const [a, b, c] = makeTracks(['a', 'b', 'c']);
    await hydrateWith({ queue: [a, b, c], index: 1, progress: 10, duration: 180 });
    await jest.advanceTimersByTimeAsync(200);
    const before = player().queue;
    mockStorageSet.mockClear();

    player().moveQueueItem(-1, 0);
    player().moveQueueItem(0, 3);
    player().moveQueueItem(0, 0);
    player().moveQueueItem(1.5, 2);
    player().moveQueueItem(0, NaN);
    await jest.advanceTimersByTimeAsync(500);

    expect(player().queue).toBe(before);
    expect(player().index).toBe(1);
    expect(playerStorageCalls()).toHaveLength(0);
  });

  test('playNext 把目标曲移到当前曲之后，不打断当前播放且在列表循环中回绕队首', () => {
    const [a, b, c, d] = makeTracks(['a', 'b', 'c', 'd']);
    player().playQueue([a, b, c, d], 1);
    player().setProgress(30);
    player().setSourceUrl('https://example.com/b.mp3');
    const seq = player().requestSeq;

    player().playNext(3);
    const state = player();
    expect(state.queue.map(t => t.id)).toEqual(['a', 'b', 'd', 'c']);
    expect(state.index).toBe(1);
    expect(state.queue[1]).toBe(b);
    expect(state.requestSeq).toBe(seq);
    expect(state.progress).toBe(30);
    expect(state.sourceUrl).toBe('https://example.com/b.mp3');
    expect(state.isPlaying).toBe(true);

    player().next();
    expect(player().queue[player().index].id).toBe('d');
  });

  test('playNext 当前曲为最后一首时：列表循环排到队首并回绕，顺序 / 单曲循环忽略', () => {
    const [a, b, c] = makeTracks(['a', 'b', 'c']);
    player().playQueue([a, b, c], 2);
    player().setProgress(15);
    const seq = player().requestSeq;

    player().playNext(1);
    expect(player().queue.map(t => t.id)).toEqual(['b', 'a', 'c']);
    expect(player().index).toBe(2);
    expect(player().queue[2]).toBe(c);
    expect(player().requestSeq).toBe(seq);
    expect(player().progress).toBe(15);

    player().next();
    expect(player().index).toBe(0);
    expect(player().queue[0].id).toBe('b');

    // 单曲循环：当前在末尾，下一首播放忽略
    player().playQueue([a, b, c], 2);
    player().cycleMode(); // all -> one
    const beforeOne = player().queue;
    player().playNext(1);
    expect(player().queue).toBe(beforeOne);
    expect(player().index).toBe(2);

    // 顺序播放：当前在末尾，下一首播放忽略
    player().cycleMode(); // one -> all + shuffle
    player().cycleMode(); // all + shuffle -> off
    expect(player().repeat).toBe('off');
    const beforeOff = player().queue;
    player().playNext(1);
    expect(player().queue).toBe(beforeOff);
  });

  test('playNext 在随机播放 / 仅一首 / 当前曲 / 已是下一首 / 非法下标时的行为', () => {
    const [a, b, c] = makeTracks(['a', 'b', 'c']);
    player().playQueue([a, b, c], 0);

    // 已是下一首：顺序不变，但不触发重新解析
    const seq = player().requestSeq;
    player().playNext(1);
    expect(player().queue.map(t => t.id)).toEqual(['a', 'b', 'c']);
    expect(player().index).toBe(0);
    expect(player().requestSeq).toBe(seq);

    // 当前曲 / 非法下标直接忽略
    const beforeCurrent = player().queue;
    player().playNext(0);
    player().playNext(-1);
    player().playNext(3);
    player().playNext(1.5);
    expect(player().queue).toBe(beforeCurrent);

    // 随机播放：禁用
    player().cycleMode(); // all -> one
    player().cycleMode(); // one -> all + shuffle
    expect(player().shuffle).toBe(true);
    const beforeShuffle = player().queue;
    player().playNext(2);
    expect(player().queue).toBe(beforeShuffle);
    expect(player().index).toBe(0);

    // 仅一首：禁用
    player().playQueue([a], 0);
    const beforeSingle = player().queue;
    const singleSeq = player().requestSeq;
    player().playNext(0);
    expect(player().queue).toBe(beforeSingle);
    expect(player().requestSeq).toBe(singleSeq);
  });

  test('队列整理后切歌顺序随新队列生效，并保存更新后的会话', async () => {
    const [a, b, c] = makeTracks(['a', 'b', 'c']);
    await hydrateWith({ queue: [a, b, c], index: 0, progress: 5, duration: 180 });
    await jest.advanceTimersByTimeAsync(200);
    mockStorageSet.mockClear();

    player().playNext(2);
    expect(player().queue.map(t => t.id)).toEqual(['a', 'c', 'b']);
    player().moveQueueItem(2, 1);
    expect(player().queue.map(t => t.id)).toEqual(['a', 'b', 'c']);
    expect(player().index).toBe(0);
    expect(player().requestSeq).toBe(0);

    await jest.advanceTimersByTimeAsync(150);
    expect(playerStorageCalls()).toHaveLength(1);
    expect(playerStorageCalls()[0][1]).toEqual(
      expect.objectContaining({
        queue: [a, b, c],
        index: 0,
        progress: 5,
      }),
    );
  });
});
