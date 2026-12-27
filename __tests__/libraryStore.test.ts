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
