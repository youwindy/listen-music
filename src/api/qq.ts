import { QQ_HOT_CHART_ID } from '../config';
import type { LyricResult, PlaylistInfo, Track, TrackUrlInput } from '../types';
import { ApiError, fetchJson } from './http';

/**
 * QQ 音乐公开接口通道（接口来源见 api.md）：
 * - 搜索 / 播放地址 / 歌曲详情：cyapi.top qq_music.php
 * - 免费曲目播放地址：QQ 官方匿名 vkey（u.y.qq.com musicu.fcg，无需登录）
 * - 歌单详情：oiapi.net QQMusicPlayerListInfo
 * - 歌词：oiapi.net QQMusicLyric
 * - 热歌榜：api.yujn.cn qq_music_hos.php，并用 QQ 公开单曲信息补全歌名 / 歌手 / 专辑
 *
 * 仅使用接口返回的公开播放地址，不涉及账号登录或付费绕过；
 * 无可用地址时返回 null，由播放器提示「暂无可用音源」并自动跳过。
 */

const CYAPI_BASE = 'https://cyapi.top/API/qq_music.php';
const CYAPI_KEY =
  '62ccfd8be755cc5850046044c6348d6cac5ef31bd5874c1352287facc06f94c4';
const OIAPI_PLAYLIST = 'https://oiapi.net/api/QQMusicPlayerListInfo';
const OIAPI_LYRIC = 'https://oiapi.net/api/QQMusicLyric';
const YUJN_HOT = 'https://api.yujn.cn/api/qq_music_hos.php';
const FCG_SINGLE = 'https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg';
const VKEY_API = 'https://u.y.qq.com/cgi-bin/musicu.fcg';
const QQ_HEADERS: Record<string, string> = {
  Referer: 'https://y.qq.com/',
};

const MAX_SEARCH_NUM = 50;
const URL_TTL = 4 * 60 * 1000;
const QQ_SEARCH_PAGE_SIZE = 20;
const HOT_CHART_COUNT = 50;

/* ------------------------------ 工具 ------------------------------ */

function normalizeUrl(url?: string | null): string | undefined {
  if (!url) {
    return undefined;
  }
  let out = url.trim();
  if (!out) {
    return undefined;
  }
  if (out.startsWith('//')) {
    out = `https:${out}`;
  } else if (out.startsWith('http://')) {
    out = `https://${out.slice('http://'.length)}`;
  }
  return out;
}

function gtimgCover(albumMid?: string | null, size = 300): string | undefined {
  const mid = (albumMid || '').trim();
  if (!mid) {
    return undefined;
  }
  return `https://y.gtimg.cn/music/photo_new/T002R${size}x${size}M000${mid}.jpg`;
}

function parseArtists(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map(a =>
        typeof a === 'string' ? a : (a as { name?: string } | null)?.name,
      )
      .filter((n): n is string => typeof n === 'string' && !!n.trim())
      .map(n => n.trim());
  }
  if (typeof value === 'string') {
    return value
      .split(/\s*\/\s*|\s*、\s*/)
      .map(s => s.trim())
      .filter(Boolean);
  }
  return [];
}

function normalizeName(s: string): string {
  return s.toLowerCase().replace(/[\s\u3000]+/g, '');
}

function sameSongInfo(
  track: TrackUrlInput,
  name: string,
  artists: string[],
): boolean {
  const a = normalizeName(track.name || '');
  const b = normalizeName(name || '');
  if (!a || !b || a !== b) {
    return false;
  }
  const ta = track.artists || [];
  if (!ta.length || !artists.length) {
    return true;
  }
  return ta.some(x => {
    const nx = normalizeName(x);
    return (
      !!nx &&
      artists.some(y => {
        const ny = normalizeName(y);
        return !!ny && (nx.includes(ny) || ny.includes(nx));
      })
    );
  });
}

function isSameSong(track: TrackUrlInput, detail: QqDetail): boolean {
  return sameSongInfo(track, detail.name, detail.artists);
}

/* ------------------------------ 搜索 ------------------------------ */

interface CyListItem {
  name?: string;
  artists?: string;
  id?: string;
  cover?: string;
}

interface CyListResponse {
  count?: number;
  list?: CyListItem[];
}

interface CyDetailRaw {
  name?: string;
  id?: string;
  artists?: { name?: string }[] | string;
  album?: { name?: string } | string;
  duration?: number | string;
  cover?: { small?: string; medium?: string; large?: string } | string;
  url?: string;
  lyric?: { text?: string } | string;
}

interface QqDetail {
  id: string;
  name: string;
  artists: string[];
  album: string;
  /** 毫秒 */
  duration: number;
  cover?: string;
  url: string | null;
  lyric: string;
}

interface FetchOpts {
  timeoutMs?: number;
  retries?: number;
}

function fetchCyList(
  keyword: string,
  num: number,
  opts?: FetchOpts,
): Promise<CyListResponse> {
  const url =
    `${CYAPI_BASE}?apikey=${CYAPI_KEY}` +
    `&msg=${encodeURIComponent(keyword)}&num=${num}&type=json`;
  return fetchJson<CyListResponse>(url, {
    timeoutMs: opts?.timeoutMs ?? 20000,
    retries: opts?.retries ?? 0,
  });
}

async function fetchCyDetail(
  keyword: string,
  n: number,
  num: number,
): Promise<QqDetail | null> {
  const url =
    `${CYAPI_BASE}?apikey=${CYAPI_KEY}` +
    `&msg=${encodeURIComponent(keyword)}&num=${num}&type=json&n=${n}`;
  const raw = await fetchJson<CyDetailRaw>(url, {
    timeoutMs: 15000,
    retries: 0,
  });
  return parseDetail(raw);
}

function parseDetail(raw: CyDetailRaw | null | undefined): QqDetail | null {
  if (!raw || raw.id === undefined || raw.id === null || !String(raw.id)) {
    return null;
  }
  const id = String(raw.id);
  const coverRaw = raw.cover;
  const cover =
    typeof coverRaw === 'string'
      ? coverRaw
      : coverRaw?.large || coverRaw?.medium || coverRaw?.small;
  const durSec = Number(raw.duration ?? 0) || 0;
  const lyricRaw = raw.lyric;
  const lyric =
    typeof lyricRaw === 'string'
      ? lyricRaw
      : typeof lyricRaw?.text === 'string'
      ? lyricRaw.text
      : '';
  return {
    id,
    name: String(raw.name ?? ''),
    artists: parseArtists(raw.artists),
    album:
      typeof raw.album === 'string'
        ? raw.album
        : String(raw.album?.name ?? ''),
    duration: durSec > 0 ? Math.round(durSec * 1000) : 0,
    cover: normalizeUrl(cover),
    url: normalizeUrl(raw.url) ?? null,
    lyric,
  };
}

/**
 * 搜索歌曲。
 * cyapi 不支持 offset：按页增大 num 后切片（单次最多 50 条），
 * 并在结果中记录关键词 / 序号，播放时用相同的 msg + num + n 取详情。
 */
export async function searchSongs(
  keyword: string,
  page = 1,
  count = QQ_SEARCH_PAGE_SIZE,
  opts?: FetchOpts,
): Promise<Track[]> {
  const kw = keyword.trim();
  if (!kw) {
    return [];
  }
  const start = Math.max(0, (page - 1) * count);
  const want = Math.min(start + count, MAX_SEARCH_NUM);
  if (start >= want) {
    return [];
  }
  const data = await fetchCyList(kw, want, opts);
  const list = Array.isArray(data?.list) ? data.list : [];
  const out: Track[] = [];
  const seen = new Set<string>();
  list.slice(start, want).forEach((item, i) => {
    const id =
      item?.id !== undefined && item?.id !== null ? String(item.id).trim() : '';
    if (!id || !item?.name || seen.has(id)) {
      return;
    }
    seen.add(id);
    out.push({
      key: `qq:${id}`,
      id,
      urlId: id,
      lyricId: id,
      picId: '',
      source: 'qq',
      name: String(item.name),
      artists: parseArtists(item.artists),
      album: '',
      duration: 0,
      cover: normalizeUrl(item.cover),
      qqQuery: kw,
      qqIndex: start + i + 1,
      qqNum: want,
    });
  });
  return out;
}

/* ---------------------------- 播放地址 / 详情 ---------------------------- */

const detailCache = new Map<string, { detail: QqDetail; at: number }>();
const detailInflight = new Map<string, Promise<QqDetail | null>>();

async function resolveDetail(track: TrackUrlInput): Promise<QqDetail | null> {
  const targetId = String(track.urlId || '').trim();
  if (!targetId) {
    return null;
  }

  // 1. 搜索结果：按相同关键词与序号取详情
  if (track.qqQuery && track.qqIndex && track.qqIndex >= 1) {
    const num = Math.min(
      Math.max(track.qqNum ?? track.qqIndex, track.qqIndex),
      MAX_SEARCH_NUM,
    );
    const d = await fetchCyDetail(track.qqQuery, track.qqIndex, num);
    if (d && d.id === targetId) {
      return d;
    }
  }

  const name = (track.name || '').trim();
  if (!name) {
    return null;
  }
  const artist = (track.artists && track.artists[0]) || '';
  const query = `${name} ${artist}`.trim();

  // 2. 歌单 / 榜单曲目：先按歌名 + 歌手搜索并匹配 songmid，再按对应序号取详情
  const listData = await fetchCyList(query, 10, {
    timeoutMs: 8000,
    retries: 0,
  });
  const list = Array.isArray(listData?.list) ? listData.list : [];
  const idx = list.findIndex(it => it && String(it.id) === targetId);
  if (idx >= 0) {
    const d = await fetchCyDetail(query, idx + 1, 10);
    if (d && d.id === targetId) {
      return d;
    }
  }

  // 3. 搜索首位是同名同歌手的其他版本时，再按 n=1 取详情确认，避免播成别的歌
  const top = list[0];
  if (
    top &&
    sameSongInfo(track, String(top.name || ''), parseArtists(top.artists))
  ) {
    const d = await fetchCyDetail(query, 1, 10);
    if (d && (d.id === targetId || isSameSong(track, d))) {
      return d;
    }
  }
  return null;
}

async function getDetail(
  track: TrackUrlInput,
  force = false,
): Promise<QqDetail | null> {
  const key = String(track.urlId || '').trim();
  if (!key) {
    return null;
  }
  const cached = detailCache.get(key);
  if (!force && cached && Date.now() - cached.at < URL_TTL) {
    return cached.detail;
  }
  const inflight = detailInflight.get(key);
  if (!force && inflight) {
    return inflight;
  }
  const task = (async () => {
    const detail = await resolveDetail(track);
    if (detail) {
      detailCache.set(key, { detail, at: Date.now() });
    } else {
      detailCache.delete(key);
    }
    return detail;
  })();
  detailInflight.set(key, task);
  try {
    return await task;
  } finally {
    if (detailInflight.get(key) === task) {
      detailInflight.delete(key);
    }
  }
}

/* ------------------------- QQ 官方匿名 vkey（免费曲目） ------------------------- */

const vkeyCache = new Map<string, { url: string | null; at: number }>();
const vkeyInflight = new Map<string, Promise<string | null>>();

async function fetchVkeyUrl(songmid: string): Promise<string | null> {
  const payload = {
    req_0: {
      module: 'vkey.GetVkeyServer',
      method: 'CgiGetVkey',
      param: {
        guid: '10000',
        songmid: [songmid],
        songtype: [0],
        uin: '0',
        loginflag: 1,
        platform: '20',
      },
    },
    comm: { uin: 0, format: 'json', ct: 24, cv: 0 },
  };
  const url =
    `${VKEY_API}?format=json&data=` +
    encodeURIComponent(JSON.stringify(payload));
  const resp = await fetchJson<{
    req_0?: {
      data?: {
        sip?: string[];
        midurlinfo?: { songmid?: string; purl?: string }[];
      };
    };
  }>(url, { headers: QQ_HEADERS, timeoutMs: 8000, retries: 1 });
  const data = resp?.req_0?.data;
  const info = data?.midurlinfo?.[0];
  const purl = info?.purl || '';
  if (!purl) {
    return null;
  }
  const sip = (data?.sip ?? []).find(s => !!s) || 'https://ws.stream.qqmusic.qq.com/';
  return normalizeUrl(`${sip}${purl}`) ?? null;
}

/**
 * 仅用 QQ 官方匿名 vkey 取播放地址（免费曲目可直接拿到，速度快；付费 / VIP 曲目返回 null）。
 * 供「自动」通道快速播放免费曲目，失败或返回 null 时由门面回退到网易云同名歌曲。
 */
export async function getFreeSongUrl(
  track: Pick<Track, 'urlId'>,
  force = false,
): Promise<string | null> {
  const key = String(track.urlId || '').trim();
  if (!key) {
    return null;
  }
  const cached = vkeyCache.get(key);
  if (!force && cached && Date.now() - cached.at < URL_TTL) {
    return cached.url;
  }
  const inflight = vkeyInflight.get(key);
  if (!force && inflight) {
    return inflight;
  }
  const task = (async () => {
    const url = await fetchVkeyUrl(key);
    vkeyCache.set(key, { url, at: Date.now() });
    return url;
  })();
  vkeyInflight.set(key, task);
  try {
    return await task;
  } finally {
    if (vkeyInflight.get(key) === task) {
      vkeyInflight.delete(key);
    }
  }
}

export async function getSongUrl(
  track: TrackUrlInput,
  _br = 320,
  force = false,
): Promise<string | null> {
  const key = String(track.urlId || '').trim();
  if (!key) {
    return null;
  }
  // 1. 详情缓存里已有地址（cyapi 之前成功过）
  const cached = detailCache.get(key);
  if (
    !force &&
    cached &&
    Date.now() - cached.at < URL_TTL &&
    cached.detail.url
  ) {
    return cached.detail.url;
  }

  // 2. 先尝试 QQ 官方匿名 vkey（免费曲目，速度快且稳定）
  let vkeyErr: unknown;
  try {
    const freeUrl = await getFreeSongUrl(track, force);
    if (freeUrl) {
      return freeUrl;
    }
  } catch (e) {
    vkeyErr = e;
  }

  // 3. 再尝试 cyapi 详情（第三方接口，较慢；接口返回地址时使用，无地址则视为暂无音源）
  let detailErr: unknown;
  let detail: QqDetail | null = null;
  try {
    detail = await getDetail(track, force);
  } catch (e) {
    detailErr = e;
  }
  if (detail?.url) {
    return detail.url;
  }
  if (detail) {
    return null;
  }
  if (detailErr) {
    throw detailErr;
  }
  if (vkeyErr) {
    throw vkeyErr;
  }
  return null;
}

/* ------------------------------ 歌词 ------------------------------ */

const lyricCache = new Map<string, LyricResult>();

export async function getLyric(
  track: Pick<Track, 'lyricId'>,
): Promise<LyricResult> {
  const id = String(track.lyricId || '').trim();
  if (!id) {
    return { lrc: '', translation: '' };
  }
  const hit = lyricCache.get(id);
  if (hit !== undefined) {
    return hit;
  }
  let text = '';
  try {
    const data = await fetchJson<{
      code?: number;
      message?: string;
      data?: { content?: string };
    }>(OIAPI_LYRIC, {
      method: 'POST',
      body: JSON.stringify({ id, format: 'lrc' }),
      headers: QQ_HEADERS,
      timeoutMs: 10000,
      retries: 1,
    });
    const content =
      typeof data?.data?.content === 'string' ? data.data.content : '';
    if (content.trim()) {
      text = content;
    } else if (
      typeof data?.message === 'string' &&
      data.message.includes('[')
    ) {
      text = data.message;
    }
  } catch {
    // 忽略，尝试使用详情缓存中的歌词
  }
  if (!text) {
    const cached = detailCache.get(id);
    if (cached?.detail.lyric) {
      text = cached.detail.lyric;
    }
  }
  const result: LyricResult = { lrc: text, translation: '' };
  if (text) {
    lyricCache.set(id, result);
  }
  return result;
}

/* ------------------------------ 封面 ------------------------------ */

export async function getPicUrl(
  track: Pick<Track, 'picId'>,
): Promise<string | null> {
  return gtimgCover(track.picId) ?? null;
}

/* ---------------------------- 歌单 / 榜单 ---------------------------- */

interface OiapiPlaylistItem {
  id?: string | number;
  song?: string;
  name?: string;
  title?: string;
  time?: number | string;
  singer?: { name?: string }[];
  album?: { name?: string; mid?: string; title?: string };
  file?: { media_mid?: string };
}

interface OiapiPlaylistData {
  id?: string | number;
  title?: string;
  desc?: string;
  cover?: string;
  like?: number;
  player?: number;
  songNum?: number;
  tags?: { id?: number; name?: string }[];
  author?: { nick?: string };
  list?: OiapiPlaylistItem[];
}

interface OiapiPlaylistResponse {
  code?: number;
  message?: string;
  data?: OiapiPlaylistData;
}

interface FcgSong {
  mid?: string;
  name?: string;
  title?: string;
  interval?: number | string;
  singer?: { name?: string }[];
  album?: { name?: string; mid?: string; title?: string };
}

export async function getHotChart(): Promise<PlaylistInfo> {
  const listResp = await fetchJson<{
    code?: number;
    data?: { songmid?: string }[];
  }>(`${YUJN_HOT}?count=${HOT_CHART_COUNT}`, {
    timeoutMs: 12000,
    retries: 1,
  });
  const mids: string[] = [];
  const seen = new Set<string>();
  for (const item of listResp?.data ?? []) {
    const mid = String(item?.songmid || '').trim();
    if (mid && !seen.has(mid)) {
      seen.add(mid);
      mids.push(mid);
    }
  }
  const wanted = mids.slice(0, HOT_CHART_COUNT);
  if (!wanted.length) {
    throw new ApiError('QQ 热歌榜暂时不可用');
  }

  // yujn 只返回 songmid / 专辑名 / 歌手名，用 QQ 公开单曲信息补全歌名、时长与专辑 mid
  const songMap = new Map<string, FcgSong>();
  for (let i = 0; i < wanted.length; i += 20) {
    const batch = wanted.slice(i, i + 20);
    try {
      const fcg = await fetchJson<{ code?: number; data?: FcgSong[] }>(
        `${FCG_SINGLE}?songmid=${batch.join(',')}&format=json`,
        { headers: QQ_HEADERS, timeoutMs: 12000, retries: 1 },
      );
      for (const s of fcg?.data ?? []) {
        const mid = String(s?.mid || '').trim();
        if (mid) {
          songMap.set(mid, s);
        }
      }
    } catch {
      // 某一批失败时保留已取到的部分
    }
  }

  const tracks: Track[] = [];
  for (const mid of wanted) {
    const s = songMap.get(mid);
    if (!s) {
      continue;
    }
    const name = String(s.name || s.title || '').trim();
    if (!name) {
      continue;
    }
    const albumMid = String(s.album?.mid || '').trim();
    const durSec = Number(s.interval ?? 0) || 0;
    tracks.push({
      key: `qq:${mid}`,
      id: mid,
      urlId: mid,
      lyricId: mid,
      picId: albumMid,
      source: 'qq',
      name,
      artists: (s.singer ?? [])
        .map(x => (x?.name || '').trim())
        .filter(Boolean),
      album: String(s.album?.name || s.album?.title || '').trim(),
      duration: durSec > 0 ? Math.round(durSec * 1000) : 0,
      cover: gtimgCover(albumMid, 300),
    });
  }
  if (!tracks.length) {
    throw new ApiError('QQ 热歌榜暂时不可用');
  }
  return {
    id: QQ_HOT_CHART_ID,
    source: 'qq',
    name: 'QQ 热歌榜',
    cover: tracks[0]?.cover,
    description: 'QQ 音乐最新热歌榜 · 每日更新',
    creator: 'QQ 音乐',
    trackCount: tracks.length,
    tracks,
  };
}

export async function getPlaylist(id: string): Promise<PlaylistInfo> {
  if (id === QQ_HOT_CHART_ID) {
    return getHotChart();
  }
  const clean = String(id || '').trim();
  if (!/^\d+$/.test(clean) || Number(clean) < 200000) {
    throw new ApiError(
      'QQ 音乐歌单 ID 需为不少于 6 位的数字（≥200000），或请粘贴 QQ 音乐歌单链接',
    );
  }
  const resp = await fetchJson<OiapiPlaylistResponse>(OIAPI_PLAYLIST, {
    method: 'POST',
    body: JSON.stringify({ id: clean }),
    headers: QQ_HEADERS,
    timeoutMs: 20000,
    retries: 1,
  });
  const data = resp?.data;
  if (!resp || resp.code !== 1 || !data) {
    throw new ApiError(resp?.message || '歌单不存在或暂无数据');
  }
  const rawList = Array.isArray(data.list) ? data.list : [];
  const tracks: Track[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    if (!item) {
      continue;
    }
    const mid = String(item.file?.media_mid || '').trim();
    const songId =
      item.id !== undefined && item.id !== null ? String(item.id).trim() : '';
    const idKey = mid || songId;
    const name = String(item.song || item.name || item.title || '').trim();
    if (!idKey || !name || seen.has(idKey)) {
      continue;
    }
    seen.add(idKey);
    const albumMid = String(item.album?.mid || '').trim();
    const durSec = Number(item.time ?? 0) || 0;
    tracks.push({
      key: `qq:${idKey}`,
      id: idKey,
      urlId: idKey,
      lyricId: idKey,
      picId: albumMid,
      source: 'qq',
      name,
      artists: (item.singer ?? [])
        .map(x => (x?.name || '').trim())
        .filter(Boolean),
      album: String(item.album?.name || item.album?.title || '').trim(),
      duration: durSec > 0 ? Math.round(durSec * 1000) : 0,
      cover: gtimgCover(albumMid, 300),
    });
  }
  return {
    id: String(data.id ?? clean),
    source: 'qq',
    name: String(data.title || `QQ 歌单 ${clean}`),
    cover: normalizeUrl(data.cover),
    description: data.desc || undefined,
    creator: data.author?.nick || undefined,
    trackCount: Number(data.songNum ?? tracks.length) || tracks.length,
    tracks,
  };
}

/* ---------------------------- 连通性测试 ---------------------------- */

export async function ping(): Promise<{
  ok: boolean;
  ms: number;
  message: string;
}> {
  const started = Date.now();
  try {
    const data = await fetchCyList('hello', 1, {
      timeoutMs: 8000,
      retries: 0,
    });
    const ms = Date.now() - started;
    if (Array.isArray(data?.list)) {
      return { ok: true, ms, message: `连接正常，延迟 ${ms} ms` };
    }
    return { ok: false, ms, message: '返回数据格式不符合预期' };
  } catch (e) {
    const ms = Date.now() - started;
    return {
      ok: false,
      ms,
      message: e instanceof Error ? e.message : '连接失败',
    };
  }
}
