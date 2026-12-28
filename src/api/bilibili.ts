import type { LyricResult, Track } from '../types';
import { ApiError, fetchJson } from './http';
import { md5 } from './md5';
import * as meting from './meting';
import * as nt from './netease';

/**
 * B 站（Bilibili）公开接口音乐来源（实现思路参考 lvyueyang/bb-music）：
 * - 搜索：WBI 签名的视频搜索接口（无需登录）；
 * - 播放：view 接口取 aid/cid，再用 WBI 签名的 playurl 接口取音频流
 *   （优先 DASH 纯音频流，失败回退 durl 渐进式 MP4）；
 * - 歌词：B 站无歌词接口，按视频标题提取歌名后用网易云公开接口匹配同名歌词。
 *
 * 注意：B 站音频 CDN 必须携带 Referer: https://www.bilibili.com/ 与浏览器 UA，
 * 原生 ExoPlayer 已在 MusicPlaybackService 中统一注入这两个请求头。
 */

const NAV_URL = 'https://api.bilibili.com/x/web-interface/nav';
const SEARCH_URL = 'https://api.bilibili.com/x/web-interface/wbi/search/type';
const VIEW_URL = 'https://api.bilibili.com/x/web-interface/view';
const PLAYURL_URL = 'https://api.bilibili.com/x/player/wbi/playurl';
const BILI_HEADERS: Record<string, string> = {
  Referer: 'https://www.bilibili.com/',
};

const WBI_TTL = 6 * 60 * 60 * 1000;
const URL_TTL = 4 * 60 * 1000;
const SEARCH_PAGE_SIZE = 20;

/** WBI 签名用的字符重排表 */
const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
  33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61,
  26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36,
  20, 34, 44, 52,
];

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

function decodeHtml(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/\s+/g, ' ')
    .trim();
}

/** "4:30" / "1:02:03" → 毫秒 */
function parseDurationText(value?: string | null): number {
  if (!value) {
    return 0;
  }
  const parts = String(value)
    .trim()
    .split(':')
    .map(x => Number(x));
  if (
    parts.length === 0 ||
    parts.some(n => !Number.isFinite(n) || n < 0)
  ) {
    return 0;
  }
  let sec = 0;
  for (const p of parts) {
    sec = sec * 60 + p;
  }
  return Math.round(sec * 1000);
}

function normalizeName(s: string): string {
  return s.toLowerCase().replace(/[\s\u3000]+/g, '');
}

/* ------------------------------ WBI 签名 ------------------------------ */

function getMixinKey(orig: string): string {
  return MIXIN_KEY_ENC_TAB.map(n => orig[n] || '')
    .join('')
    .slice(0, 32);
}

function encWbi(
  params: Record<string, string | number>,
  imgKey: string,
  subKey: string,
): string {
  const mixinKey = getMixinKey(imgKey + subKey);
  const all: Record<string, string | number> = {
    ...params,
    wts: Math.round(Date.now() / 1000),
  };
  const query = Object.keys(all)
    .sort()
    .map(key => {
      const value = String(all[key]).replace(/[!'()*]/g, '');
      return `${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
    })
    .join('&');
  return `${query}&w_rid=${md5(query + mixinKey)}`;
}

let wbiKeys: { imgKey: string; subKey: string; at: number } | null = null;
let wbiInflight: Promise<{ imgKey: string; subKey: string }> | null = null;

async function getWbiKeys(
  force = false,
): Promise<{ imgKey: string; subKey: string }> {
  if (!force && wbiKeys && Date.now() - wbiKeys.at < WBI_TTL) {
    return { imgKey: wbiKeys.imgKey, subKey: wbiKeys.subKey };
  }
  if (!force && wbiInflight) {
    return wbiInflight;
  }
  const task = (async () => {
    const data = await fetchJson<{
      code?: number;
      data?: { wbi_img?: { img_url?: string; sub_url?: string } };
    }>(NAV_URL, { headers: BILI_HEADERS, timeoutMs: 10000, retries: 1 });
    const imgUrl = data?.data?.wbi_img?.img_url || '';
    const subUrl = data?.data?.wbi_img?.sub_url || '';
    const pick = (u: string) =>
      u && u.lastIndexOf('.') > 0
        ? u.slice(u.lastIndexOf('/') + 1, u.lastIndexOf('.'))
        : '';
    const imgKey = pick(imgUrl);
    const subKey = pick(subUrl);
    if (!imgKey || !subKey) {
      throw new ApiError('B 站接口返回异常（无法获取签名密钥）');
    }
    wbiKeys = { imgKey, subKey, at: Date.now() };
    return { imgKey, subKey };
  })();
  wbiInflight = task;
  try {
    return await task;
  } finally {
    if (wbiInflight === task) {
      wbiInflight = null;
    }
  }
}

/* ------------------------------ 搜索 ------------------------------ */

interface BiliSearchItem {
  bvid?: string;
  aid?: number | string;
  author?: string;
  title?: string;
  pic?: string;
  duration?: string;
}

interface BiliSearchData {
  result?: BiliSearchItem[] | null;
  numResults?: number;
  numPages?: number;
  page?: number;
}

export async function searchSongs(
  keyword: string,
  page = 1,
  count = SEARCH_PAGE_SIZE,
): Promise<Track[]> {
  const kw = keyword.trim();
  if (!kw) {
    return [];
  }
  const pageNo = Math.max(1, Math.floor(page));
  const keys = await getWbiKeys();
  const query = encWbi(
    { search_type: 'video', keyword: kw, page: pageNo },
    keys.imgKey,
    keys.subKey,
  );
  const resp = await fetchJson<{
    code?: number;
    message?: string;
    data?: BiliSearchData;
  }>(`${SEARCH_URL}?${query}`, {
    headers: BILI_HEADERS,
    timeoutMs: 12000,
    retries: 1,
  });
  if (resp?.code === -412 || resp?.code === -509) {
    throw new ApiError('B 站接口请求过于频繁，请稍后重试');
  }
  if (resp?.code !== 0) {
    throw new ApiError(resp?.message || 'B 站搜索失败');
  }
  const list = Array.isArray(resp.data?.result) ? resp.data!.result! : [];
  const out: Track[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const bvid = String(item?.bvid || '').trim();
    const name = decodeHtml(String(item?.title || ''));
    const duration = parseDurationText(item?.duration);
    if (!bvid || !name || duration <= 0 || seen.has(bvid)) {
      continue;
    }
    seen.add(bvid);
    const author = String(item?.author || '').trim();
    out.push({
      key: `bilibili:${bvid}`,
      id: bvid,
      urlId: bvid,
      lyricId: bvid,
      picId: '',
      source: 'bilibili',
      name,
      artists: author ? [author] : [],
      album: '',
      duration,
      cover: normalizeUrl(item?.pic),
    });
    if (out.length >= Math.max(1, count)) {
      break;
    }
  }
  return out;
}

/* ---------------------------- 播放地址 ---------------------------- */

interface BiliViewData {
  aid?: number;
  cid?: number;
  duration?: number;
}

interface BiliDashAudio {
  id?: number;
  bandwidth?: number;
  baseUrl?: string;
  base_url?: string;
}

interface BiliPlayData {
  durl?: { url?: string }[];
  dash?: { audio?: BiliDashAudio[] | null } | null;
  quality?: number;
}

const urlCache = new Map<string, { url: string; kind: 'dash' | 'durl'; at: number }>();
const urlInflight = new Map<string, Promise<string | null>>();

async function fetchPlayUrl(
  bvid: string,
  aid: number,
  cid: number,
  dash: boolean,
): Promise<string | null> {
  const keys = await getWbiKeys();
  const params: Record<string, string | number> = {
    bvid,
    avid: aid,
    cid,
    qn: 64,
  };
  if (dash) {
    params.fnval = 16;
    params.fourk = 0;
  } else {
    params.fnval = 0;
  }
  const query = encWbi(params, keys.imgKey, keys.subKey);
  const resp = await fetchJson<{
    code?: number;
    message?: string;
    data?: BiliPlayData;
  }>(`${PLAYURL_URL}?${query}`, {
    headers: BILI_HEADERS,
    timeoutMs: 12000,
    retries: 1,
  });
  if (resp?.code !== 0 || !resp.data) {
    return null;
  }
  if (dash) {
    const audios = Array.isArray(resp.data.dash?.audio)
      ? resp.data.dash!.audio!
      : [];
    const best = audios
      .filter(a => a && (a.baseUrl || a.base_url))
      .sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0))[0];
    const url = normalizeUrl(best?.baseUrl || best?.base_url);
    if (url) {
      return url;
    }
    return null;
  }
  return normalizeUrl(resp.data.durl?.[0]?.url) ?? null;
}

async function resolveUrl(
  bvid: string,
  force: boolean,
): Promise<{ url: string; kind: 'dash' | 'durl' } | null> {
  const view = await fetchJson<{
    code?: number;
    message?: string;
    data?: BiliViewData;
  }>(`${VIEW_URL}?bvid=${encodeURIComponent(bvid)}`, {
    headers: BILI_HEADERS,
    timeoutMs: 10000,
    retries: 1,
  });
  if (view?.code !== 0 || !view.data?.cid) {
    return null;
  }
  const aid = Number(view.data.aid) || 0;
  const cid = Number(view.data.cid) || 0;
  if (!cid) {
    return null;
  }

  // 失败重试时优先回退到 durl 渐进式 MP4，避免个别环境下 DASH 音频流不兼容
  if (force) {
    const durl = await fetchPlayUrl(bvid, aid, cid, false).catch(() => null);
    if (durl) {
      return { url: durl, kind: 'durl' };
    }
  }
  // 正常流程：优先纯音频 DASH 流（体积小、解码开销低）
  const dashUrl = await fetchPlayUrl(bvid, aid, cid, true).catch(() => null);
  if (dashUrl) {
    return { url: dashUrl, kind: 'dash' };
  }
  const durl = await fetchPlayUrl(bvid, aid, cid, false);
  if (durl) {
    return { url: durl, kind: 'durl' };
  }
  return null;
}

export async function getSongUrl(
  track: Pick<Track, 'urlId'>,
  _br = 320,
  force = false,
): Promise<string | null> {
  const bvid = String(track.urlId || '').trim();
  if (!bvid) {
    return null;
  }
  const cached = urlCache.get(bvid);
  if (!force && cached && Date.now() - cached.at < URL_TTL) {
    return cached.url;
  }
  if (!force) {
    const inflight = urlInflight.get(bvid);
    if (inflight) {
      return inflight;
    }
  }
  const task = (async () => {
    const resolved = await resolveUrl(bvid, force);
    if (resolved) {
      urlCache.set(bvid, { ...resolved, at: Date.now() });
      return resolved.url;
    }
    if (force) {
      urlCache.delete(bvid);
    }
    return null;
  })();
  if (!force) {
    urlInflight.set(bvid, task);
  }
  try {
    return await task;
  } finally {
    if (!force && urlInflight.get(bvid) === task) {
      urlInflight.delete(bvid);
    }
  }
}

/* ------------------------------ 歌词（同名匹配） ------------------------------ */

const lyricCache = new Map<string, LyricResult>();

function lyricCandidates(rawTitle: string): string[] {
  const title = decodeHtml(rawTitle);
  const out: string[] = [];
  const add = (s: string) => {
    const t = s
      .replace(/^[\s|｜\-—–·:：'"]+|[\s|｜\-—–·:：'"]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (t.length >= 1 && t.length <= 30 && !out.includes(t)) {
      out.push(t);
    }
  };
  const bracket = title.match(/[《〈]([^《》〈〉]{1,40})[》〉]/);
  if (bracket) {
    add(bracket[1]);
  }
  const stripped = title.replace(
    /【[^】]*】|\[[^\]]*\]|（[^）]*）|\([^)]*\)/g,
    ' ',
  );
  for (const part of stripped.split(/\s*[-—–|｜]\s*|\s{2,}/)) {
    add(part);
  }
  add(stripped);
  return out.slice(0, 4);
}

function hasArtistOverlap(
  trackArtists: string[] | undefined,
  candidateArtists: string[],
): boolean {
  const wanted = (trackArtists || []).map(normalizeName).filter(Boolean);
  if (wanted.length === 0) {
    return false;
  }
  return candidateArtists.some(artist => {
    const na = normalizeName(artist);
    return !!na && wanted.some(w => na.includes(w) || w.includes(na));
  });
}

/** 取匹配到的网易云歌曲歌词：直连为空 / 异常时用 Meting server=netease 兜底。 */
async function fetchNeteaseLyric(lyricId: string): Promise<LyricResult> {
  try {
    const direct = await nt.getLyric({ lyricId });
    if (direct.lrc && direct.lrc.trim()) {
      return direct;
    }
  } catch {
    // 直连失败，尝试 Meting
  }
  try {
    const fallback = await meting.getLyric({ lyricId, metingServer: 'netease' });
    if (fallback.lrc && fallback.lrc.trim()) {
      return fallback;
    }
  } catch {
    // 忽略，按无歌词处理
  }
  return { lrc: '', translation: '' };
}

/**
 * 为 B 站视频匹配同名歌词：从标题提取候选歌名 → 网易云搜索同名歌曲 → 取歌词。
 * 同名结果优先歌手匹配的版本，并按序尝试前几条，避免命中无歌词的翻唱 / 伴奏；
 * 直连歌词失败 / 为空时再用 Meting server=netease 兜底。
 * 匹配不到返回空字符串（播放页显示暂无歌词，可手动重新加载）。
 */
export async function getLyric(track: {
  name?: string;
  artists?: string[];
}): Promise<LyricResult> {
  const rawName = (track.name || '').trim();
  if (!rawName) {
    return { lrc: '', translation: '' };
  }
  const cacheKey = `${rawName}|${(track.artists || []).join('/')}`;
  const hit = lyricCache.get(cacheKey);
  if (hit !== undefined) {
    return hit;
  }
  const candidates = lyricCandidates(rawName);
  let result: LyricResult = { lrc: '', translation: '' };
  for (const cand of candidates) {
    const target = normalizeName(cand);
    if (!target) {
      continue;
    }
    try {
      const list = await nt.searchSongs(cand, 1, 5);
      const matches = list
        .map((t, index) => ({ t, index }))
        .filter(({ t }) => {
          const tn = normalizeName(t.name);
          return (
            tn.length >= 1 &&
            (tn === target || tn.includes(target) || target.includes(tn))
          );
        })
        .sort((a, b) => {
          const aScore = hasArtistOverlap(track.artists, a.t.artists) ? 0 : 1;
          const bScore = hasArtistOverlap(track.artists, b.t.artists) ? 0 : 1;
          return aScore - bScore || a.index - b.index;
        })
        .slice(0, 3);
      for (const { t } of matches) {
        const lyric = await fetchNeteaseLyric(t.id);
        if (lyric.lrc && lyric.lrc.trim()) {
          result = lyric;
          break;
        }
      }
      if (result.lrc) {
        break;
      }
    } catch {
      // 忽略当前候选，继续尝试下一个
    }
  }
  if (result.lrc) {
    lyricCache.set(cacheKey, result);
  }
  return result;
}

/* ---------------------------- 连通性测试 ---------------------------- */

export async function ping(): Promise<{
  ok: boolean;
  ms: number;
  message: string;
}> {
  const started = Date.now();
  try {
    await getWbiKeys(true);
    const ms = Date.now() - started;
    return { ok: true, ms, message: `连接正常，延迟 ${ms} ms` };
  } catch (e) {
    const ms = Date.now() - started;
    return {
      ok: false,
      ms,
      message: e instanceof Error ? e.message : '连接失败',
    };
  }
}
