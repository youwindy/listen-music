const mockStorageGet = jest.fn<Promise<unknown>, [string]>();
const mockStorageSet = jest.fn<Promise<void>, [string, unknown]>();

jest.mock('../src/services/storage', () => ({
  storageGet: (...args: [string]) => mockStorageGet(...args),
  storageSet: (...args: [string, unknown]) => mockStorageSet(...args),
}));

const SETTINGS_KEY = 'listenmusic.settings.v1';

type SettingsModule = typeof import('../src/store/settingsStore');

function loadSettings(): SettingsModule {
  jest.resetModules();
  return require('../src/store/settingsStore') as SettingsModule;
}

beforeEach(() => {
  mockStorageGet.mockReset().mockResolvedValue(null);
  mockStorageSet.mockReset().mockResolvedValue(undefined);
});

describe('歌词设置', () => {
  test('默认字号 standard、译文开启；无存储数据 hydrate 后保持默认', async () => {
    const { useSettingsStore } = loadSettings();
    const initial = useSettingsStore.getState();
    expect(initial.lyricFontSize).toBe('normal');
    expect(initial.lyricTranslation).toBe(true);
    expect(initial.hydrated).toBe(false);

    await useSettingsStore.getState().hydrate();
    const state = useSettingsStore.getState();
    expect(state.hydrated).toBe(true);
    expect(state.lyricFontSize).toBe('normal');
    expect(state.lyricTranslation).toBe(true);
  });

  test('旧版本设置 JSON 缺少歌词字段时回落到默认值，其余设置照常恢复', async () => {
    mockStorageGet.mockResolvedValueOnce({
      provider: 'qq',
      updateSource: 'official',
      customMirror: '',
    });
    const { useSettingsStore } = loadSettings();
    await useSettingsStore.getState().hydrate();
    const state = useSettingsStore.getState();
    expect(state.provider).toBe('qq');
    expect(state.updateSource).toBe('official');
    expect(state.lyricFontSize).toBe('normal');
    expect(state.lyricTranslation).toBe(true);
  });

  test('恢复已保存的字号与翻译开关；非法值回落默认', async () => {
    mockStorageGet.mockResolvedValueOnce({
      provider: 'netease',
      lyricFontSize: 'large',
      lyricTranslation: false,
    });
    const { useSettingsStore } = loadSettings();
    await useSettingsStore.getState().hydrate();
    expect(useSettingsStore.getState().lyricFontSize).toBe('large');
    expect(useSettingsStore.getState().lyricTranslation).toBe(false);

    mockStorageGet.mockResolvedValueOnce({
      lyricFontSize: 'huge',
      lyricTranslation: 'no',
    });
    const second = loadSettings();
    await second.useSettingsStore.getState().hydrate();
    expect(second.useSettingsStore.getState().lyricFontSize).toBe('normal');
    expect(second.useSettingsStore.getState().lyricTranslation).toBe(true);
  });

  test('修改字号与翻译开关会写回完整设置快照，非法字号归一为 normal', async () => {
    mockStorageGet.mockResolvedValueOnce({
      provider: 'netease',
      updateSource: 'official',
      customMirror: 'https://mirror.example/',
    });
    const { useSettingsStore } = loadSettings();
    await useSettingsStore.getState().hydrate();
    mockStorageSet.mockClear();

    useSettingsStore.getState().setLyricFontSize('xlarge');
    expect(useSettingsStore.getState().lyricFontSize).toBe('xlarge');
    expect(mockStorageSet).toHaveBeenLastCalledWith(SETTINGS_KEY, {
      provider: 'netease',
      updateSource: 'official',
      customMirror: 'https://mirror.example/',
      lyricFontSize: 'xlarge',
      lyricTranslation: true,
      favoriteSort: 'recent',
    });

    useSettingsStore.getState().setLyricTranslation(false);
    expect(useSettingsStore.getState().lyricTranslation).toBe(false);
    expect(mockStorageSet).toHaveBeenLastCalledWith(SETTINGS_KEY, {
      provider: 'netease',
      updateSource: 'official',
      customMirror: 'https://mirror.example/',
      lyricFontSize: 'xlarge',
      lyricTranslation: false,
      favoriteSort: 'recent',
    });

    useSettingsStore
      .getState()
      .setLyricFontSize('bogus' as 'normal');
    expect(useSettingsStore.getState().lyricFontSize).toBe('normal');
    expect(mockStorageSet).toHaveBeenLastCalledWith(
      SETTINGS_KEY,
      expect.objectContaining({ lyricFontSize: 'normal' }),
    );
  });
});

describe('收藏排序设置', () => {
  test('默认最近收藏；无存储数据 hydrate 后保持默认', async () => {
    const { useSettingsStore } = loadSettings();
    expect(useSettingsStore.getState().favoriteSort).toBe('recent');

    await useSettingsStore.getState().hydrate();
    expect(useSettingsStore.getState().favoriteSort).toBe('recent');
  });

  test('旧设置缺少 favoriteSort 或为非法值时回落 recent，合法值正常恢复', async () => {
    mockStorageGet.mockResolvedValueOnce({
      provider: 'qq',
      lyricFontSize: 'large',
    });
    const first = loadSettings();
    await first.useSettingsStore.getState().hydrate();
    expect(first.useSettingsStore.getState().favoriteSort).toBe('recent');
    expect(first.useSettingsStore.getState().lyricFontSize).toBe('large');

    mockStorageGet.mockResolvedValueOnce({ favoriteSort: 'bogus' });
    const second = loadSettings();
    await second.useSettingsStore.getState().hydrate();
    expect(second.useSettingsStore.getState().favoriteSort).toBe('recent');

    mockStorageGet.mockResolvedValueOnce({ favoriteSort: 'artist' });
    const third = loadSettings();
    await third.useSettingsStore.getState().hydrate();
    expect(third.useSettingsStore.getState().favoriteSort).toBe('artist');
  });

  test('修改排序方式会写回完整设置快照，非法值归一为 recent', async () => {
    mockStorageGet.mockResolvedValueOnce({
      provider: 'netease',
      updateSource: 'official',
      customMirror: '',
      lyricFontSize: 'large',
      lyricTranslation: false,
    });
    const { useSettingsStore } = loadSettings();
    await useSettingsStore.getState().hydrate();
    mockStorageSet.mockClear();

    useSettingsStore.getState().setFavoriteSort('title');
    expect(useSettingsStore.getState().favoriteSort).toBe('title');
    expect(mockStorageSet).toHaveBeenLastCalledWith(SETTINGS_KEY, {
      provider: 'netease',
      updateSource: 'official',
      customMirror: '',
      lyricFontSize: 'large',
      lyricTranslation: false,
      favoriteSort: 'title',
    });

    useSettingsStore
      .getState()
      .setFavoriteSort('unknown' as 'recent');
    expect(useSettingsStore.getState().favoriteSort).toBe('recent');
    expect(mockStorageSet).toHaveBeenLastCalledWith(
      SETTINGS_KEY,
      expect.objectContaining({ favoriteSort: 'recent' }),
    );
  });
});
