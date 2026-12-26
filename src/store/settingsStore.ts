import { create } from 'zustand';
import { DEFAULT_PROVIDER, type ProviderMode } from '../config';
import { storageGet, storageSet } from '../services/storage';

const STORAGE_KEY = 'listenmusic.settings.v1';

interface SettingsState {
  provider: ProviderMode;
  hydrated: boolean;
  setProvider: (value: ProviderMode) => void;
  hydrate: () => Promise<void>;
}

function persist(state: { provider: ProviderMode }) {
  storageSet(STORAGE_KEY, { provider: state.provider });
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

export const useSettingsStore = create<SettingsState>()((set, get) => ({
  provider: DEFAULT_PROVIDER,
  hydrated: false,
  setProvider: value => {
    const provider = normalizeProvider(value);
    set({ provider });
    persist({ provider });
  },
  hydrate: async () => {
    if (get().hydrated) {
      return;
    }
    const saved = await storageGet<{ provider?: string }>(STORAGE_KEY);
    set({
      provider: normalizeProvider(saved?.provider),
      hydrated: true,
    });
  },
}));
