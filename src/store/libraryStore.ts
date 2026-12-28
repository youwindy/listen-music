import { create } from 'zustand';
import type {
  PlaylistInfo,
  SavedPlaylist,
  Track,
  TrackSource,
} from '../types';
import { storageGet, storageSet } from '../services/storage';
import { clampLyricOffset } from '../utils/lyric';

const STORAGE_KEY = 'listenmusic.library.v1';
const MAX_RECENT = 100;
const MAX_HISTORY = 15;
const MAX_SAVED_PLAYLISTS = 50;
const MAX_LYRIC_OFFSETS = 200;

interface Persisted {
  favorites: Track[];
  recent: Track[];
  searchHistory: string[];
  playlists: SavedPlaylist[];
  /** 歌词偏移（按曲目 key 保存，仅保留非零值，最多 MAX_LYRIC_OFFSETS 条） */
  lyricOffsets: Record<string, number>;
}

interface LibraryState extends Persisted {
  hydrated: boolean;
  hydrate: () => Promise<void>;
  toggleFavorite: (track: Track) => void;
  /** 批量取消收藏（一次写回存储） */
  removeFavorites: (keys: string[]) => void;
  addRecent: (track: Track) => void;
  addSearchHistory: (keyword: string) => void;
  removeSearchHistory: (keyword: string) => void;
  clearSearchHistory: () => void;
  clearRecent: () => void;
  /** 保存歌单快照到「我的歌单」（已存在则更新并置顶） */
  savePlaylist: (playlist: PlaylistInfo) => void;
  /** 从「我的歌单」移除 */
  removePlaylist: (key: string) => void;
  /** 设置某首曲目的歌词偏移（秒）；传 0 或归一后为 0 时删除记录 */
  setLyricOffset: (trackKey: string, offsetSec: number) => void;
}

/** 歌单唯一键：`${source}:${id}` */
export function playlistKey(playlist: Pick<PlaylistInfo, 'source' | 'id'>): string {
  return `${playlist.source}:${playlist.id}`;
}

function persist(state: Persisted) {
  storageSet(STORAGE_KEY, {
    favorites: state.favorites,
    recent: state.recent,
    searchHistory: state.searchHistory,
    playlists: state.playlists,
    lyricOffsets: state.lyricOffsets,
  });
}

/** 规范化持久化的歌词偏移表：过滤非法 key / 数值，归一到 ±5s、0.5s 步进，丢弃 0 值并限制条数。 */
function normalizeLyricOffsets(value: unknown): Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  const entries: Array<[string, number]> = [];
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!key || typeof raw !== 'number' || !Number.isFinite(raw)) {
      continue;
    }
    const offset = clampLyricOffset(raw);
    if (offset !== 0) {
      entries.push([key, offset]);
    }
  }
  const next: Record<string, number> = {};
  for (const [key, offset] of entries.slice(-MAX_LYRIC_OFFSETS)) {
    next[key] = offset;
  }
  return next;
}

function normalizePlaylistSource(value: unknown): TrackSource {
  return value === 'qq' ||
    value === 'bilibili' ||
    value === 'meting' ||
    value === 'netease'
    ? value
    : 'netease';
}

function normalizePlaylist(value: unknown): SavedPlaylist | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const p = value as Partial<SavedPlaylist>;
  if (!p.id || !p.name) {
    return null;
  }
  const source = normalizePlaylistSource(p.source);
  const tracks = (Array.isArray(p.tracks) ? p.tracks : []).map(t => {
    if (!t || typeof t !== 'object') {
      return t;
    }
    if (
      t.source === 'meting' &&
      t.metingServer !== 'netease' &&
      t.metingServer !== 'tencent'
    ) {
      return { ...t, metingServer: 'netease' as const };
    }
    return t;
  });
  return {
    id: String(p.id),
    source,
    name: String(p.name),
    cover: typeof p.cover === 'string' ? p.cover : undefined,
    description:
      typeof p.description === 'string' ? p.description : undefined,
    creator: typeof p.creator === 'string' ? p.creator : undefined,
    trackCount:
      Number(p.trackCount) > 0 ? Number(p.trackCount) : tracks.length,
    tracks,
    key: `${source}:${String(p.id)}`,
    savedAt: Number(p.savedAt) || Date.now(),
  };
}

export const useLibraryStore = create<LibraryState>()((set, get) => ({
  favorites: [],
  recent: [],
  searchHistory: [],
  playlists: [],
  lyricOffsets: {},
  hydrated: false,

  hydrate: async () => {
    if (get().hydrated) {
      return;
    }
    const saved = await storageGet<Partial<Persisted>>(STORAGE_KEY);
    const rawPlaylists = Array.isArray(saved?.playlists) ? saved!.playlists : [];
    const playlists = rawPlaylists
      .map(normalizePlaylist)
      .filter((p): p is SavedPlaylist => !!p)
      .sort((a, b) => b.savedAt - a.savedAt)
      .slice(0, MAX_SAVED_PLAYLISTS);
    set({
      favorites: Array.isArray(saved?.favorites) ? saved!.favorites : [],
      recent: Array.isArray(saved?.recent) ? saved!.recent : [],
      searchHistory: Array.isArray(saved?.searchHistory)
        ? saved!.searchHistory
        : [],
      playlists,
      lyricOffsets: normalizeLyricOffsets(saved?.lyricOffsets),
      hydrated: true,
    });
  },

  toggleFavorite: track => {
    const { favorites } = get();
    const exists = favorites.some(t => t.key === track.key);
    const next = exists
      ? favorites.filter(t => t.key !== track.key)
      : [track, ...favorites];
    set({ favorites: next });
    persist({ ...get(), favorites: next });
  },

  removeFavorites: keys => {
    if (keys.length === 0) {
      return;
    }
    const removeKeys = new Set(keys);
    const { favorites } = get();
    const next = favorites.filter(t => !removeKeys.has(t.key));
    if (next.length === favorites.length) {
      return;
    }
    set({ favorites: next });
    persist({ ...get(), favorites: next });
  },

  addRecent: track => {
    const { recent } = get();
    const next = [
      track,
      ...recent.filter(t => t.key !== track.key),
    ].slice(0, MAX_RECENT);
    set({ recent: next });
    persist({ ...get(), recent: next });
  },

  addSearchHistory: keyword => {
    const kw = keyword.trim();
    if (!kw) {
      return;
    }
    const { searchHistory } = get();
    const next = [kw, ...searchHistory.filter(k => k !== kw)].slice(
      0,
      MAX_HISTORY,
    );
    set({ searchHistory: next });
    persist({ ...get(), searchHistory: next });
  },

  removeSearchHistory: keyword => {
    const next = get().searchHistory.filter(k => k !== keyword);
    set({ searchHistory: next });
    persist({ ...get(), searchHistory: next });
  },

  clearSearchHistory: () => {
    set({ searchHistory: [] });
    persist({ ...get(), searchHistory: [] });
  },

  clearRecent: () => {
    set({ recent: [] });
    persist({ ...get(), recent: [] });
  },

  savePlaylist: playlist => {
    if (!playlist || !playlist.id) {
      return;
    }
    const key = playlistKey(playlist);
    const item: SavedPlaylist = {
      id: String(playlist.id),
      source: playlist.source,
      name: playlist.name || `歌单 ${playlist.id}`,
      cover: playlist.cover,
      description: playlist.description,
      creator: playlist.creator,
      trackCount:
        playlist.trackCount > 0
          ? playlist.trackCount
          : playlist.tracks.length,
      tracks: playlist.tracks,
      key,
      savedAt: Date.now(),
    };
    const { playlists } = get();
    const next = [item, ...playlists.filter(p => p.key !== key)].slice(
      0,
      MAX_SAVED_PLAYLISTS,
    );
    set({ playlists: next });
    persist({ ...get(), playlists: next });
  },

  removePlaylist: key => {
    const next = get().playlists.filter(p => p.key !== key);
    if (next.length === get().playlists.length) {
      return;
    }
    set({ playlists: next });
    persist({ ...get(), playlists: next });
  },

  setLyricOffset: (trackKey, offsetSec) => {
    if (typeof trackKey !== 'string' || !trackKey) {
      return;
    }
    const normalized = clampLyricOffset(offsetSec);
    const current = get().lyricOffsets;
    const prev = current[trackKey] ?? 0;
    if (normalized === prev) {
      return;
    }
    // 重建对象：更新 / 新增的曲目排到最后，归零时删除该曲目记录
    const next: Record<string, number> = {};
    for (const [key, value] of Object.entries(current)) {
      if (key !== trackKey) {
        next[key] = value;
      }
    }
    if (normalized !== 0) {
      next[trackKey] = normalized;
    }
    const keys = Object.keys(next);
    if (keys.length > MAX_LYRIC_OFFSETS) {
      for (const oldKey of keys.slice(0, keys.length - MAX_LYRIC_OFFSETS)) {
        delete next[oldKey];
      }
    }
    set({ lyricOffsets: next });
    persist({ ...get(), lyricOffsets: next });
  },
}));
