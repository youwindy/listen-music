import type { Track } from '../src/types';

const mockStorageGet = jest.fn<Promise<unknown>, [string]>();
const mockStorageSet = jest.fn<Promise<void>, [string, unknown]>();

jest.mock('../src/services/storage', () => ({
  storageGet: mockStorageGet,
  storageSet: mockStorageSet,
}));

const LIBRARY_KEY = 'listenmusic.library.v1';

type LibraryModule = typeof import('../src/store/libraryStore');

function loadLibrary(): LibraryModule {
  jest.resetModules();
  return require('../src/store/libraryStore') as LibraryModule;
}

function track(id: string): Track {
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
  };
}

beforeEach(() => {
  mockStorageGet.mockReset().mockResolvedValue(null);
  mockStorageSet.mockReset().mockResolvedValue(undefined);
});

describe('libraryStore.removeFavorites', () => {
  test('批量取消收藏：保留未选中曲目与原有顺序，仅写回一次存储', async () => {
    const { useLibraryStore } = loadLibrary();
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(track);
    mockStorageGet.mockResolvedValueOnce({
      favorites: [a, b, c, d],
      recent: [d],
      searchHistory: ['晴天'],
      playlists: [],
    });
    await useLibraryStore.getState().hydrate();
    mockStorageSet.mockClear();

    useLibraryStore.getState().removeFavorites(['qq:a', 'qq:c']);
    const state = useLibraryStore.getState();
    expect(state.favorites.map(t => t.id)).toEqual(['b', 'd']);
    expect(state.recent.map(t => t.id)).toEqual(['d']);
    expect(state.searchHistory).toEqual(['晴天']);
    expect(mockStorageSet).toHaveBeenCalledTimes(1);
    expect(mockStorageSet).toHaveBeenCalledWith(LIBRARY_KEY, {
      favorites: [b, d],
      recent: [d],
      searchHistory: ['晴天'],
      playlists: [],
      lyricOffsets: {},
    });
  });

  test('重复 key 只处理一次；不存在的 key 被忽略', async () => {
    const { useLibraryStore } = loadLibrary();
    const [a, b] = ['a', 'b'].map(track);
    mockStorageGet.mockResolvedValueOnce({ favorites: [a, b] });
    await useLibraryStore.getState().hydrate();
    mockStorageSet.mockClear();

    useLibraryStore
      .getState()
      .removeFavorites(['qq:a', 'qq:a', 'qq:missing']);
    expect(useLibraryStore.getState().favorites.map(t => t.id)).toEqual(['b']);
    expect(mockStorageSet).toHaveBeenCalledTimes(1);
    expect(mockStorageSet).toHaveBeenCalledWith(
      LIBRARY_KEY,
      expect.objectContaining({ favorites: [b] }),
    );
  });

  test('空数组或全部 key 不匹配时不写存储、不替换状态', async () => {
    const { useLibraryStore } = loadLibrary();
    const [a, b] = ['a', 'b'].map(track);
    mockStorageGet.mockResolvedValueOnce({ favorites: [a, b] });
    await useLibraryStore.getState().hydrate();
    mockStorageSet.mockClear();

    const before = useLibraryStore.getState().favorites;
    useLibraryStore.getState().removeFavorites([]);
    useLibraryStore.getState().removeFavorites(['qq:x', 'qq:y']);

    expect(useLibraryStore.getState().favorites).toBe(before);
    expect(mockStorageSet).not.toHaveBeenCalled();
  });
});

describe('libraryStore lyricOffsets', () => {
  test('默认空表；旧数据缺少 lyricOffsets 字段时回落空对象', async () => {
    const { useLibraryStore } = loadLibrary();
    expect(useLibraryStore.getState().lyricOffsets).toEqual({});

    mockStorageGet.mockResolvedValueOnce({
      favorites: [],
      recent: [],
      searchHistory: [],
      playlists: [],
    });
    await useLibraryStore.getState().hydrate();
    expect(useLibraryStore.getState().lyricOffsets).toEqual({});
  });

  test('hydrate 时过滤非法 key / 数值，并按 ±5s、0.5s 步进归一同时丢弃 0 值', async () => {
    const { useLibraryStore } = loadLibrary();
    mockStorageGet.mockResolvedValueOnce({
      lyricOffsets: {
        'qq:a': 1.2,
        'qq:b': -9,
        'qq:c': 0,
        'qq:d': '0.5',
        'qq:e': NaN,
        '': 1,
        'qq:f': 0.2,
        'qq:g': 0.3,
      },
    });
    await useLibraryStore.getState().hydrate();
    expect(useLibraryStore.getState().lyricOffsets).toEqual({
      'qq:a': 1,
      'qq:b': -5,
      'qq:g': 0.5,
    });

    mockStorageGet.mockResolvedValueOnce({ lyricOffsets: ['qq:a'] });
    const second = loadLibrary();
    await second.useLibraryStore.getState().hydrate();
    expect(second.useLibraryStore.getState().lyricOffsets).toEqual({});
  });

  test('超过 200 条时保留最近 200 条（靠后的记录更新）', async () => {
    const { useLibraryStore } = loadLibrary();
    const saved: Record<string, number> = {};
    for (let i = 0; i < 202; i += 1) {
      saved[`qq:${i}`] = 1;
    }
    mockStorageGet.mockResolvedValueOnce({ lyricOffsets: saved });
    await useLibraryStore.getState().hydrate();
    const offsets = useLibraryStore.getState().lyricOffsets;
    const keys = Object.keys(offsets);
    expect(keys).toHaveLength(200);
    expect(offsets['qq:0']).toBeUndefined();
    expect(offsets['qq:1']).toBeUndefined();
    expect(offsets['qq:2']).toBe(1);
    expect(offsets['qq:201']).toBe(1);
  });

  test('setLyricOffset 新增 / 更新 / 归零删除，每次变化写回完整快照一次', async () => {
    const { useLibraryStore } = loadLibrary();
    const [a] = ['a'].map(track);
    mockStorageGet.mockResolvedValueOnce({
      favorites: [a],
      recent: [],
      searchHistory: ['晴天'],
      playlists: [],
      lyricOffsets: {},
    });
    await useLibraryStore.getState().hydrate();
    mockStorageSet.mockClear();

    useLibraryStore.getState().setLyricOffset('qq:a', 1.2);
    expect(useLibraryStore.getState().lyricOffsets).toEqual({ 'qq:a': 1 });
    expect(mockStorageSet).toHaveBeenCalledTimes(1);
    expect(mockStorageSet).toHaveBeenLastCalledWith(LIBRARY_KEY, {
      favorites: [a],
      recent: [],
      searchHistory: ['晴天'],
      playlists: [],
      lyricOffsets: { 'qq:a': 1 },
    });

    // 归一后与原值相同：不写存储也不替换对象
    const before = useLibraryStore.getState().lyricOffsets;
    useLibraryStore.getState().setLyricOffset('qq:a', 1.1);
    expect(useLibraryStore.getState().lyricOffsets).toBe(before);
    expect(mockStorageSet).toHaveBeenCalledTimes(1);

    // 超出范围会被夹取到 +5s
    useLibraryStore.getState().setLyricOffset('qq:a', 999);
    expect(useLibraryStore.getState().lyricOffsets).toEqual({ 'qq:a': 5 });
    expect(mockStorageSet).toHaveBeenCalledTimes(2);

    // 归零 / 非法值归一为 0 时删除该曲记录
    useLibraryStore.getState().setLyricOffset('qq:a', 0);
    expect(useLibraryStore.getState().lyricOffsets).toEqual({});
    expect(mockStorageSet).toHaveBeenCalledTimes(3);
    expect(mockStorageSet).toHaveBeenLastCalledWith(
      LIBRARY_KEY,
      expect.objectContaining({ lyricOffsets: {} }),
    );

    // 已不存在时再次归零、空 key、非字符串 key 均忽略且不写存储
    useLibraryStore.getState().setLyricOffset('qq:a', NaN);
    useLibraryStore.getState().setLyricOffset('', 1);
    useLibraryStore.getState().setLyricOffset(123 as unknown as string, 1);
    expect(useLibraryStore.getState().lyricOffsets).toEqual({});
    expect(mockStorageSet).toHaveBeenCalledTimes(3);
  });

  test('已满 200 条时更新旧记录会刷新其位置，新增第 201 条淘汰最久未调整的曲目', async () => {
    const { useLibraryStore } = loadLibrary();
    const saved: Record<string, number> = {};
    for (let i = 0; i < 200; i += 1) {
      saved[`qq:${i}`] = 1;
    }
    mockStorageGet.mockResolvedValueOnce({ lyricOffsets: saved });
    await useLibraryStore.getState().hydrate();
    mockStorageSet.mockClear();

    // 更新最旧的 qq:0，使其成为最近调整的一项
    useLibraryStore.getState().setLyricOffset('qq:0', 2);
    // 新增第 201 条，淘汰最旧的 qq:1
    useLibraryStore.getState().setLyricOffset('qq:200', -1);

    const offsets = useLibraryStore.getState().lyricOffsets;
    const keys = Object.keys(offsets);
    expect(keys).toHaveLength(200);
    expect(offsets['qq:0']).toBe(2);
    expect(offsets['qq:1']).toBeUndefined();
    expect(offsets['qq:200']).toBe(-1);
    expect(keys[keys.length - 1]).toBe('qq:200');
    expect(mockStorageSet).toHaveBeenCalledTimes(2);
    const lastPayload = mockStorageSet.mock.calls[1][1] as {
      lyricOffsets: Record<string, number>;
    };
    expect(Object.keys(lastPayload.lyricOffsets)).toHaveLength(200);
  });
});

describe('libraryStore 已保存歌单来源（meting / bilibili）', () => {
  test('hydrate 保留 meting / bilibili 来源与 metingServer，缺失时回落 netease', async () => {
    const metingTrack: Track = {
      key: 'meting:netease:1',
      id: 'netease:1',
      urlId: '1',
      lyricId: '1',
      picId: '',
      source: 'meting',
      name: '歌曲一',
      artists: ['歌手'],
      album: '',
      duration: 0,
      metingServer: 'netease',
    };
    const biliTrack: Track = {
      key: 'bilibili:BV1',
      id: 'BV1',
      urlId: 'BV1',
      lyricId: 'BV1',
      picId: '',
      source: 'bilibili',
      name: '视频歌',
      artists: ['UP'],
      album: '',
      duration: 0,
    };
    mockStorageGet.mockResolvedValueOnce({
      playlists: [
        {
          id: '3778678',
          source: 'meting',
          name: '网易云歌单 3778678',
          trackCount: 1,
          tracks: [metingTrack],
          savedAt: 2000,
        },
        {
          id: 'BV1',
          source: 'bilibili',
          name: 'B 站歌单',
          tracks: [biliTrack],
          savedAt: 1000,
        },
        {
          id: 'legacy',
          source: 'unknown',
          name: '旧来源',
          tracks: [],
          savedAt: 500,
        },
      ],
    });
    const { useLibraryStore } = loadLibrary();
    await useLibraryStore.getState().hydrate();
    const playlists = useLibraryStore.getState().playlists;
    expect(playlists.map(p => `${p.source}:${p.key}`)).toEqual([
      'meting:meting:3778678',
      'bilibili:bilibili:BV1',
      'netease:netease:legacy',
    ]);
    expect(playlists[0].tracks[0]).toEqual(metingTrack);
    expect(playlists[1].tracks[0]).toEqual(biliTrack);
  });

  test('缺少 metingServer 的 meting 曲目补齐为 netease；savePlaylist 保存 meting 歌单键为 meting:<id>', async () => {
    mockStorageGet.mockResolvedValueOnce({
      playlists: [
        {
          id: '888',
          source: 'meting',
          name: '旧 Meting 歌单',
          tracks: [
            {
              key: 'meting:netease:2',
              id: 'netease:2',
              urlId: '2',
              lyricId: '2',
              picId: '',
              source: 'meting',
              name: '歌曲二',
              artists: [],
              album: '',
              duration: 0,
            },
          ],
          savedAt: 1000,
        },
      ],
    });
    const { useLibraryStore, playlistKey } = loadLibrary();
    await useLibraryStore.getState().hydrate();
    expect(
      useLibraryStore.getState().playlists[0].tracks[0].metingServer,
    ).toBe('netease');

    const key = playlistKey({ source: 'meting', id: '999' });
    expect(key).toBe('meting:999');
    useLibraryStore.getState().savePlaylist({
      id: '999',
      source: 'meting',
      name: 'Meting 歌单',
      trackCount: 0,
      tracks: [],
    });
    expect(useLibraryStore.getState().playlists[0].key).toBe('meting:999');
    expect(useLibraryStore.getState().playlists[0].trackCount).toBe(0);
  });
});
