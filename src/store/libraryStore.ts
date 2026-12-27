import { create } from 'zustand';
import type { PlaylistInfo, SavedPlaylist, Track } from '../types';
import { storageGet, storageSet } from '../services/storage';

const STORAGE_KEY = 'listenmusic.library.v1';
const MAX_RECENT = 100;
const MAX_HISTORY = 15;
const MAX_SAVED_PLAYLISTS = 50;

interface Persisted {
  favorites: Track[];
  recent: Track[];
  searchHistory: string[];
  playlists: SavedPlaylist[];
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
  });
}

function normalizePlaylist(value: unknown): SavedPlaylist | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const p = value as Partial<SavedPlaylist>;
  if (!p.id || !p.name) {
    return null;
  }
  const source = p.source === 'qq' ? 'qq' : 'netease';
  const tracks = Array.isArray(p.tracks) ? p.tracks : [];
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
}));
