import type { LyricResult, PlaylistInfo, Track } from '../types';
import { ApiError, fetchJson } from './http';

/**
 * 网易云音乐公开接口直连（零部署备用通道）。
 * 仅使用公开的搜索 / 歌单 / 播放地址 / 歌词接口，不涉及任何账号或付费绕过。
 */

const BASE = 'https://music.163.com';
const NT_HEADERS: Record<string, string> = {
  Referer: 'https://music.163.com/',
};

export const SEARCH_PAGE_SIZE = 20;

function normalizeUrl(url?: string | null): string | undefined {
  if (!url) {
    return undefined;
  }
  let out = url.trim();
  if (out.startsWith('//')) {
    out = `https:${out}`;
  } else if (out.startsWith('http://')) {
    out = `https://${out.slice('http://'.length)}`;
  }
  return out || undefined;
}

function withCoverSize(url?: string | null): string | undefined {
  const normalized = normalizeUrl(url);
  if (!normalized) {
    return undefined;
  }
  if (normalized.includes('music.126.net') && !normalized.includes('param=')) {
    return `${normalized}?param=400y400`;
  }
  return normalized;
}

interface NtSong {
  id: string | number;
  name: string;
  ar?: { name?: string }[];
  artists?: { name?: string }[];
  al?: { name?: string; picUrl?: string };
  album?: { name?: string; picUrl?: string };
  dt?: number;
  duration?: number;
  fee?: number;
}

function rawToTrack(t: NtSong, fallbackCover?: string): Track {
  const id = String(t.id);
  const artistList = t.ar ?? t.artists ?? [];
  const albumInfo = t.al ?? t.album;
  const cover = withCoverSize(albumInfo?.picUrl) ?? fallbackCover;
  return {
    key: `netease:${id}`,
    id,
    urlId: id,
    lyricId: id,
    picId: id,
    source: 'netease',
    name: String(t.name ?? ''),
    artists: artistList.map(a => a?.name).filter((n): n is string => !!n),
    album: albumInfo?.name ? String(albumInfo.name) : '',
    duration: Number(t.dt ?? t.duration ?? 0) || 0,
    fee: typeof t.fee === 'number' ? t.fee : undefined,
    cover,
  };
}

/* ------------------------------ 搜索 ------------------------------ */

export async function searchSongs(
  keyword: string,
  page = 1,
  count = SEARCH_PAGE_SIZE,
): Promise<Track[]> {
  const offset = (page - 1) * count;
  const url =
    `${BASE}/api/cloudsearch/pc?s=${encodeURIComponent(keyword)}` +
    `&type=1&limit=${count}&offset=${offset}`;
  const data = await fetchJson<{
    result?: { songs?: NtSong[]; songCount?: number };
  }>(url, { headers: NT_HEADERS, timeoutMs: 12000, retries: 1 });
  const songs = data?.result?.songs;
  if (!Array.isArray(songs)) {
    return [];
  }
  return songs
    .filter(s => s && s.id !== undefined && s.id !== null && s.name)
    .map(s => rawToTrack(s));
}

/* ---------------------------- 歌单 / 榜单 ---------------------------- */

interface NtPlaylist {
  id?: string | number;
  name?: string;
  coverImgUrl?: string;
  description?: string;
  creator?: { nickname?: string };
  trackCount?: number;
  tracks?: NtSong[];
  trackIds?: { id?: string | number }[];
}

export async function getPlaylist(id: string): Promise<PlaylistInfo> {
  const url = `${BASE}/api/v6/playlist/detail?id=${encodeURIComponent(
    id,
  )}&n=1000`;
  const data = await fetchJson<{ playlist?: NtPlaylist; code?: number }>(url, {
    headers: NT_HEADERS,
    timeoutMs: 20000,
    retries: 1,
  });
  const pl = data?.playlist;
  if (!pl) {
    throw new ApiError('歌单不存在或暂无数据');
  }
  const cover = withCoverSize(pl.coverImgUrl);
  let tracks = (Array.isArray(pl.tracks) ? pl.tracks : [])
    .filter(t => t && t.id !== undefined && t.name)
    .map(t => rawToTrack(t, cover));
  if (!pl.name && tracks.length === 0) {
    throw new ApiError('歌单不存在或暂无数据');
  }

  // 部分歌单（如用户歌单）的 detail 接口只返回前几首，需要按 trackIds 补全
  const trackIds = (Array.isArray(pl.trackIds) ? pl.trackIds : [])
    .map(t => (t?.id !== undefined && t?.id !== null ? String(t.id) : ''))
    .filter(Boolean);
  if (trackIds.length > tracks.length) {
    const have = new Set(tracks.map(t => t.id));
    const missing = trackIds.filter(tid => !have.has(tid));
    const extra: Track[] = [];
    for (let i = 0; i < missing.length; i += 200) {
      const batch = missing.slice(i, i + 200);
      try {
        const payload = encodeURIComponent(
          JSON.stringify(
            batch.map(tid => ({
              id: /^\d+$/.test(tid) ? Number(tid) : tid,
            })),
          ),
        );
        const d = await fetchJson<{ songs?: NtSong[] }>(
          `${BASE}/api/v3/song/detail?c=${payload}`,
          { headers: NT_HEADERS, timeoutMs: 15000, retries: 0 },
        );
        for (const s of d?.songs ?? []) {
          if (s && s.id !== undefined && s.name) {
            extra.push(rawToTrack(s, cover));
          }
        }
      } catch {
        // 某一批失败时保留已取到的部分
      }
    }
    if (extra.length > 0) {
      const byId = new Map<string, Track>();
      for (const t of [...tracks, ...extra]) {
        if (!byId.has(t.id)) {
          byId.set(t.id, t);
        }
      }
      const ordered = trackIds
        .map(tid => byId.get(tid))
        .filter((t): t is Track => !!t);
      if (ordered.length > 0) {
        tracks = ordered;
      }
    }
  }

  return {
    id: String(pl.id ?? id),
    source: 'netease',
    name: String(pl.name ?? `歌单 ${id}`),
    cover,
    description: pl.description || undefined,
    creator: pl.creator?.nickname || undefined,
    trackCount: Number(pl.trackCount ?? tracks.length) || tracks.length,
    tracks,
  };
}

/* ---------------------------- 播放地址 ---------------------------- */

const URL_TTL = 4 * 60 * 1000;
const urlCache = new Map<string, { url: string; at: number }>();

export async function getSongUrl(
  track: Pick<Track, 'urlId'>,
  br = 320,
  force = false,
): Promise<string | null> {
  const cacheKey = `nt:${track.urlId}:${br}`;
  const cached = urlCache.get(cacheKey);
  if (!force && cached && Date.now() - cached.at < URL_TTL) {
    return cached.url;
  }
  const brValue = br >= 320 ? 320000 : 128000;
  const ids = encodeURIComponent(`[${track.urlId}]`);
  const data = await fetchJson<{
    data?: { url?: string | null; code?: number; expi?: number }[];
  }>(`${BASE}/api/song/enhance/player/url?ids=${ids}&br=${brValue}`, {
    headers: NT_HEADERS,
    timeoutMs: 12000,
    retries: 1,
  });
  const url = normalizeUrl(data?.data?.[0]?.url) ?? null;
  if (url) {
    urlCache.set(cacheKey, { url, at: Date.now() });
  } else {
    urlCache.delete(cacheKey);
  }
  return url;
}

/* ------------------------------ 歌词 ------------------------------ */

export async function getLyric(
  track: Pick<Track, 'lyricId'>,
): Promise<LyricResult> {
  const data = await fetchJson<{
    lrc?: { lyric?: string };
    tlyric?: { lyric?: string };
  }>(
    `${BASE}/api/song/lyric?id=${encodeURIComponent(
      track.lyricId,
    )}&lv=1&kv=1&tv=-1`,
    { headers: NT_HEADERS, timeoutMs: 12000, retries: 1 },
  );
  return {
    lrc: data?.lrc?.lyric || '',
    translation: data?.tlyric?.lyric || '',
  };
}

/* ------------------------------ 封面 ------------------------------ */

const picCache = new Map<string, string>();
const picInflight = new Map<string, Promise<string | null>>();

export async function getPicUrl(
  track: Pick<Track, 'picId'>,
): Promise<string | null> {
  if (!track.picId) {
    return null;
  }
  const key = `nt:${track.picId}`;
  const hit = picCache.get(key);
  if (hit) {
    return hit;
  }
  const inflight = picInflight.get(key);
  if (inflight) {
    return inflight;
  }
  const task = (async () => {
    try {
      const payload = encodeURIComponent(
        JSON.stringify([
          { id: /^\d+$/.test(track.picId) ? Number(track.picId) : track.picId },
        ]),
      );
      const data = await fetchJson<{
        songs?: { al?: { picUrl?: string }; album?: { picUrl?: string } }[];
      }>(`${BASE}/api/v3/song/detail?c=${payload}`, {
        headers: NT_HEADERS,
        timeoutMs: 10000,
        retries: 0,
      });
      const url = withCoverSize(
        data?.songs?.[0]?.al?.picUrl || data?.songs?.[0]?.album?.picUrl,
      );
      if (url) {
        picCache.set(key, url);
      }
      return url ?? null;
    } catch {
      return null;
    } finally {
      picInflight.delete(key);
    }
  })();
  picInflight.set(key, task);
  return task;
}

/* ---------------------------- 连通性测试 ---------------------------- */

export async function ping(): Promise<{ ok: boolean; ms: number; message: string }> {
  const started = Date.now();
  try {
    const data = await fetchJson<{ result?: { songs?: NtSong[] } }>(
      `${BASE}/api/cloudsearch/pc?s=hello&type=1&limit=1&offset=0`,
      { headers: NT_HEADERS, timeoutMs: 8000, retries: 0 },
    );
    const ms = Date.now() - started;
    if (Array.isArray(data?.result?.songs)) {
      return { ok: true, ms, message: `连接正常，延迟 ${ms} ms` };
    }
    return { ok: false, ms, message: '返回数据格式不符合预期' };
  } catch (e) {
    const ms = Date.now() - started;
    return { ok: false, ms, message: e instanceof Error ? e.message : '连接失败' };
  }
}
