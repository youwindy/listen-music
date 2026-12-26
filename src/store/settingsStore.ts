import { create } from 'zustand';
import {
  DEFAULT_PROVIDER,
  DEFAULT_UPDATE_SOURCE,
  type ProviderMode,
  type UpdateSourceMode,
} from '../config';
import { normalizeMirrorPrefix } from '../api/update';
import { storageGet, storageSet } from '../services/storage';

const STORAGE_KEY = 'listenmusic.settings.v1';

interface SettingsState {
  provider: ProviderMode;
  /** 应用更新源：镜像优先 / 自动 / 仅官方 */
  updateSource: UpdateSourceMode;
  /** 自定义镜像前缀（已规范化，如 https://gh-proxy.org/；空字符串表示未设置） */
  customMirror: string;
  hydrated: boolean;
  setProvider: (value: ProviderMode) => void;
  setUpdateSource: (value: UpdateSourceMode) => void;
  setCustomMirror: (value: string) => void;
  hydrate: () => Promise<void>;
}

interface PersistedSettings {
  provider: ProviderMode;
  updateSource: UpdateSourceMode;
  customMirror: string;
}

function snapshot(state: PersistedSettings): PersistedSettings {
  return {
    provider: state.provider,
    updateSource: state.updateSource,
    customMirror: state.customMirror,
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
    value === 'bilibili'
  ) {
    return value;
  }
  // 兼容旧版本存储的 gdstudio（GD 音乐台已移除）→ 回到自动（QQ 优先）
  return DEFAULT_PROVIDER;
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

export const useSettingsStore = create<SettingsState>()((set, get) => ({
  provider: DEFAULT_PROVIDER,
  updateSource: DEFAULT_UPDATE_SOURCE,
  customMirror: '',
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
  hydrate: async () => {
    if (get().hydrated) {
      return;
    }
    const saved = await storageGet<{
      provider?: string;
      updateSource?: string;
      customMirror?: string;
    }>(STORAGE_KEY);
    set({
      provider: normalizeProvider(saved?.provider),
      updateSource: normalizeUpdateSource(saved?.updateSource),
      customMirror: normalizeCustomMirror(saved?.customMirror),
      hydrated: true,
    });
  },
}));
