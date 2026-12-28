import { create } from 'zustand';
import {
  DEFAULT_METING_API,
  DEFAULT_PROVIDER,
  DEFAULT_UPDATE_SOURCE,
  type ProviderMode,
  type UpdateSourceMode,
} from '../config';
import { normalizeMetingApiUrl } from '../api/metingUrl';
import { normalizeMirrorPrefix } from '../api/update';
import { storageGet, storageSet } from '../services/storage';
import {
  DEFAULT_FAVORITE_SORT,
  type FavoriteSort,
} from '../utils/library';

const STORAGE_KEY = 'listenmusic.settings.v1';

export type LyricFontSize = 'small' | 'normal' | 'large' | 'xlarge';
export const LYRIC_FONT_SIZES: LyricFontSize[] = [
  'small',
  'normal',
  'large',
  'xlarge',
];
export const DEFAULT_LYRIC_FONT_SIZE: LyricFontSize = 'normal';
export const DEFAULT_LYRIC_TRANSLATION = true;

interface SettingsState {
  provider: ProviderMode;
  /** 应用更新源：镜像优先 / 自动 / 仅官方 */
  updateSource: UpdateSourceMode;
  /** 自定义镜像前缀（已规范化，如 https://gh-proxy.org/；空字符串表示未设置） */
  customMirror: string;
  /** Meting API 服务地址（已规范化；默认使用内置主地址并附带内置备用地址） */
  metingApi: string;
  /** 歌词字号档位 */
  lyricFontSize: LyricFontSize;
  /** 有翻译歌词时是否展示译文 */
  lyricTranslation: boolean;
  /** 收藏列表排序方式 */
  favoriteSort: FavoriteSort;
  hydrated: boolean;
  setProvider: (value: ProviderMode) => void;
  setUpdateSource: (value: UpdateSourceMode) => void;
  setCustomMirror: (value: string) => void;
  setMetingApi: (value: string) => void;
  setLyricFontSize: (value: LyricFontSize) => void;
  setLyricTranslation: (value: boolean) => void;
  setFavoriteSort: (value: FavoriteSort) => void;
  hydrate: () => Promise<void>;
}

interface PersistedSettings {
  provider: ProviderMode;
  updateSource: UpdateSourceMode;
  customMirror: string;
  metingApi: string;
  lyricFontSize: LyricFontSize;
  lyricTranslation: boolean;
  favoriteSort: FavoriteSort;
}

function snapshot(state: PersistedSettings): PersistedSettings {
  return {
    provider: state.provider,
    updateSource: state.updateSource,
    customMirror: state.customMirror,
    metingApi: state.metingApi,
    lyricFontSize: state.lyricFontSize,
    lyricTranslation: state.lyricTranslation,
    favoriteSort: state.favoriteSort,
  };
}

function persist(state: PersistedSettings) {
  storageSet(STORAGE_KEY, snapshot(state));
}

function normalizeProvider(value: unknown): ProviderMode {
  if (
    value === 'qq' ||
    value === 'netease' ||
    value === 'auto' ||
    value === 'bilibili' ||
    value === 'meting'
  ) {
    return value;
  }
  // 兼容旧版本存储的 gdstudio（GD 音乐台已移除）→ 回到自动（QQ 优先）
  return DEFAULT_PROVIDER;
}

function normalizeMetingApi(value: unknown): string {
  if (typeof value !== 'string') {
    return DEFAULT_METING_API;
  }
  return normalizeMetingApiUrl(value) || DEFAULT_METING_API;
}

function normalizeUpdateSource(value: unknown): UpdateSourceMode {
  if (value === 'mirror' || value === 'auto' || value === 'official') {
    return value;
  }
  return DEFAULT_UPDATE_SOURCE;
}

function normalizeCustomMirror(value: unknown): string {
  return typeof value === 'string' ? normalizeMirrorPrefix(value) : '';
}

function normalizeLyricFontSize(value: unknown): LyricFontSize {
  if (
    value === 'small' ||
    value === 'normal' ||
    value === 'large' ||
    value === 'xlarge'
  ) {
    return value;
  }
  return DEFAULT_LYRIC_FONT_SIZE;
}

function normalizeLyricTranslation(value: unknown): boolean {
  return typeof value === 'boolean' ? value : DEFAULT_LYRIC_TRANSLATION;
}

function normalizeFavoriteSort(value: unknown): FavoriteSort {
  if (value === 'recent' || value === 'title' || value === 'artist') {
    return value;
  }
  return DEFAULT_FAVORITE_SORT;
}

export const useSettingsStore = create<SettingsState>()((set, get) => ({
  provider: DEFAULT_PROVIDER,
  updateSource: DEFAULT_UPDATE_SOURCE,
  customMirror: '',
  metingApi: DEFAULT_METING_API,
  lyricFontSize: DEFAULT_LYRIC_FONT_SIZE,
  lyricTranslation: DEFAULT_LYRIC_TRANSLATION,
  favoriteSort: DEFAULT_FAVORITE_SORT,
  hydrated: false,
  setProvider: value => {
    const provider = normalizeProvider(value);
    set({ provider });
    persist(snapshot({ ...get(), provider }));
  },
  setUpdateSource: value => {
    const updateSource = normalizeUpdateSource(value);
    set({ updateSource });
    persist(snapshot({ ...get(), updateSource }));
  },
  setCustomMirror: value => {
    const customMirror = normalizeCustomMirror(value);
    set({ customMirror });
    persist(snapshot({ ...get(), customMirror }));
  },
  setMetingApi: value => {
    const metingApi = normalizeMetingApi(value);
    set({ metingApi });
    persist(snapshot({ ...get(), metingApi }));
  },
  setLyricFontSize: value => {
    const lyricFontSize = normalizeLyricFontSize(value);
    set({ lyricFontSize });
    persist(snapshot({ ...get(), lyricFontSize }));
  },
  setLyricTranslation: value => {
    const lyricTranslation = normalizeLyricTranslation(value);
    set({ lyricTranslation });
    persist(snapshot({ ...get(), lyricTranslation }));
  },
  setFavoriteSort: value => {
    const favoriteSort = normalizeFavoriteSort(value);
    set({ favoriteSort });
    persist(snapshot({ ...get(), favoriteSort }));
  },
  hydrate: async () => {
    if (get().hydrated) {
      return;
    }
    const saved = await storageGet<{
      provider?: string;
      updateSource?: string;
      customMirror?: string;
      metingApi?: string;
      lyricFontSize?: string;
      lyricTranslation?: unknown;
      favoriteSort?: unknown;
    }>(STORAGE_KEY);
    set({
      provider: normalizeProvider(saved?.provider),
      updateSource: normalizeUpdateSource(saved?.updateSource),
      customMirror: normalizeCustomMirror(saved?.customMirror),
      metingApi: normalizeMetingApi(saved?.metingApi),
      lyricFontSize: normalizeLyricFontSize(saved?.lyricFontSize),
      lyricTranslation: normalizeLyricTranslation(saved?.lyricTranslation),
      favoriteSort: normalizeFavoriteSort(saved?.favoriteSort),
      hydrated: true,
    });
  },
}));
