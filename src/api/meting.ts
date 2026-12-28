import { BROWSER_UA } from '../config';
import type {
  LyricResult,
  MetingServer,
  PlaylistInfo,
  Track,
} from '../types';
import { useSettingsStore } from '../store/settingsStore';
import { ApiError } from './http';
import {
  buildMetingUrl,
  hostOfUrl,
  metingApiCandidates,
} from './metingUrl';

/**
 * Meting API 适配层（公共 Meting 服务：BASE?server=netease|tencent&type=...&id=...）。
 *
 * 实测兼容两类公共实例：
 * - https://met.liiiu.cn/meting/api：字段 title/author/pic 直链，支持 netease 搜索（本应用未使用）；
 *   type=pic 返回 500（封面已由列表直链提供）；server=tencent 的 type=url 会跳到 CDN 根路径（无效）。
 * - https://api.injahow.cn/meting/：字段 name/artist，type=pic 可用，type=url 对 QQ 返回空响应。
 *
 * 本层只使用公开的 playlist / song / url / lrc / pic 接口，不调用 type=search（实例能力不一致），
 * 不做任何账号 / VIP / 付费绕过；拿不到可用地址时返回 null，由统一门面回退原平台直连与 B 站同名兜底。
 */

const URL_TTL = 4 * 60 * 1000;
const ENDPOINT_COOLDOWN_MS = 5 * 60 * 1000;
const SERVER_URL_COOLDOWN_MS = 5 * 60 * 1000;

/** 请求失败的 Meting 地址短冷却（避免每次请求都等待故障地址）。 */
const endpointCooldown = new Map<string, number>();
/** 各数据源 type=url 的短冷却（如 QQ 平台整体不可用时 5 分钟内直接走原平台流程）。 */
const urlServerCooldown = new Map<MetingServer, number>();

const urlCache = new Map<string, { url: string | null; at: number }>();
const urlInflight = new Map<string, Promise<string | null>>();
const lyricCache = new Map<string, LyricResult>();
const picCache = new Map<string, string | null>();

/** 清空内存冷却 / 缓存（测试用）。 */
export function resetMetingRuntimeState(): void {
  endpointCooldown.clear();
  urlServerCooldown.clear();
  urlCache.clear();
  urlInflight.clear();
  lyricCache.clear();
  picCache.clear();
}

export interface MetingInvalidItem {
  name: string;
  artists: string[];
  reason: string;
}

/* ------------------------------ 请求基础设施 ------------------------------ */

interface HttpResult {
  status: number;
  ok: boolean;
  text: string;
  location: string;
  finalUrl: string;
  contentType: string;
}

function markEndpointDown(base: string): void {
  endpointCooldown.set(base, Date.now() + ENDPOINT_COOLDOWN_MS);
}

/** 正常候选在前、冷却中的候选排在后面（全部冷却时仍会依次尝试，保证冷却结束后自动恢复）。 */
function orderedCandidates(): string[] {
  const now = Date.now();
  const all = metingApiCandidates(useSettingsStore.getState().metingApi);
  const ready = all.filter(base => (endpointCooldown.get(base) ?? 0) <= now);
  const cooling = all.filter(base => (endpointCooldown.get(base) ?? 0) > now);
  return [...ready, ...cooling];
}

async function httpGet(
  url: string,
  opts: { timeoutMs: number; redirect: 'follow' | 'manual'; readBody: boolean },
): Promise<HttpResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
  try {
    const init: RequestInit & { redirect: 'follow' | 'manual' } = {
      method: 'GET',
      headers: { 'User-Agent': BROWSER_UA, Accept: '*/*' },
      redirect: opts.redirect,
      signal: controller.signal,
    };
    const res = await fetch(url, init);
    const status = res.status;
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    let text = '';
    // 手动重定向的 3xx 响应不读取响应体；音频 / 二进制响应也不读取，避免下载整段音频
    if (
      opts.readBody &&
      !(status >= 300 && status < 400) &&
      !/^(audio|video)\//.test(contentType) &&
      !contentType.includes('octet-stream')
    ) {
      text = await res.text();
    }
    const finalUrl = (res as { url?: string }).url || url;
    return {
      status,
      ok: res.ok,
      text,
      location: res.headers.get('location') || '',
      finalUrl,
      contentType,
    };
  } catch (e) {
    if ((e as { name?: string })?.name === 'AbortError') {
      throw new ApiError('Meting 请求超时', { retryable: true });
    }
    if (e instanceof ApiError) {
      throw e;
    }
    throw new ApiError('Meting 网络异常', { retryable: true });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchMetingText(
  base: string,
  server: MetingServer,
  type: 'playlist' | 'song' | 'lrc',
  id: string,
  timeoutMs: number,
): Promise<string> {
  const url = buildMetingUrl(base, server, type, id);
  const res = await httpGet(url, {
    timeoutMs,
    redirect: 'follow',
    readBody: true,
  });
  if (!res.ok) {
    throw new ApiError(`Meting 服务请求失败 (${res.status})`, {
      status: res.status,
    });
  }
  const text = res.text.trim();
  if (!text) {
    throw new ApiError('Meting 服务返回空响应');
  }
  if (text.startsWith('<')) {
    throw new ApiError('Meting 服务返回了网页而不是数据（请检查地址或是否被 WAF 拦截）');
  }
  return text;
}

/** 识别 Meting 的错误对象：`{"error":"unknown type"}` 或 `{"status":400,"message":"..."}`。 */
function extractErrorPayload(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const obj = value as Record<string, unknown>;
  if (typeof obj.error === 'string' && obj.error.trim()) {
    return obj.error.trim();
  }
  const status = Number(obj.status);
  if (Number.isFinite(status) && status >= 400) {
    return typeof obj.message === 'string' && obj.message.trim()
      ? obj.message.trim()
      : `HTTP ${status}`;
  }
  return null;
}

async function requestJson<T>(
  server: MetingServer,
  type: 'playlist' | 'song',
  id: string,
  timeoutMs = 12000,
): Promise<{ data: T; base: string }> {
  const candidates = orderedCandidates();
  if (candidates.length === 0) {
    throw new ApiError('未配置 Meting API 地址');
  }
  let lastErr: unknown;
  for (const base of candidates) {
    try {
      const text = await fetchMetingText(base, server, type, id, timeoutMs);
      let data: unknown;
      try {
        data = JSON.parse(text);
      } catch {
        throw new ApiError('Meting 服务返回数据格式异常');
      }
      const errMsg = extractErrorPayload(data);
      if (errMsg) {
        throw new ApiError(`Meting 服务返回错误：${errMsg}`);
      }
      endpointCooldown.delete(base);
      return { data: data as T, base };
    } catch (e) {
      lastErr = e;
      markEndpointDown(base);
    }
  }
  throw lastErr instanceof Error ? lastErr : new ApiError('Meting 服务请求失败');
}

/* ------------------------------ 数据映射 ------------------------------ */

interface RawMetingItem {
  title?: unknown;
  name?: unknown;
  author?: unknown;
  artist?: unknown;
  url?: unknown;
  pic?: unknown;
  lrc?: unknown;
  songmid?: unknown;
  id?: unknown;
}

function asText(value: unknown): string {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return '';
}

/** 从 Meting 返回的接口地址（url / pic / lrc）的 id 参数中取歌曲或封面 ID。 */
function idFromUrl(url: string): string {
  const m = url.match(/[?&]id=([^&#]+)/i);
  if (!m) {
    return '';
  }
  try {
    return decodeURIComponent(m[1]).trim();
  } catch {
    return m[1].trim();
  }
}

/** 归一为 https 地址（网易云部分 pic 字段为 http://，Release 包禁止明文 HTTP）。 */
function normalizeHttpUrl(raw: unknown): string | undefined {
  const text = asText(raw);
  if (!text) {
    return undefined;
  }
  let out = text;
  if (out.startsWith('//')) {
    out = `https:${out}`;
  } else if (/^http:\/\//i.test(out)) {
    out = `https://${out.slice('http://'.length)}`;
  }
  return /^https?:\/\//i.test(out) ? out : undefined;
}

/** 歌手字段按 " / "、"、"、";" 拆分（不按 & 拆分，避免把 "M&E" 这类名字拆开）。 */
function splitArtists(raw: string): string[] {
  return raw
    .split(/\s*\/\s*|\s*、\s*|;\s*/)
    .map(s => s.trim())
    .filter(Boolean);
}

type ParsedTrack =
  | { ok: true; track: Track }
  | { ok: false; name: string; artists: string[]; reason: string };

function rawToMetingTrack(item: RawMetingItem, server: MetingServer): ParsedTrack {
  const name = asText(item.title) || asText(item.name);
  const artistText = asText(item.author) || asText(item.artist);
  const artists = splitArtists(artistText);
  if (!name) {
    return { ok: false, name: '未知歌曲', artists, reason: '缺少歌曲名称' };
  }
  const url = asText(item.url);
  const lrc = asText(item.lrc);
  const rawId =
    idFromUrl(url) || idFromUrl(lrc) || asText(item.id) || asText(item.songmid);
  if (!rawId) {
    return { ok: false, name, artists, reason: '缺少歌曲 ID' };
  }
  const picText = asText(item.pic);
  const id = `${server}:${rawId}`;
  return {
    ok: true,
    track: {
      key: `meting:${id}`,
      id,
      urlId: rawId,
      lyricId: rawId,
      picId: idFromUrl(picText),
      source: 'meting',
      name,
      artists,
      album: '',
      duration: 0,
      cover: normalizeHttpUrl(picText),
      metingServer: server,
    },
  };
}

/* ------------------------------ 歌单 / 单曲 ------------------------------ */

/**
 * 通过 Meting 加载歌单；无效条目（缺少名称 / 歌曲 ID）不会进入曲目列表，
 * 而是通过 invalid 返回给导入流程跳过并记录。
 */
export async function loadPlaylist(
  id: string,
  server: MetingServer = 'netease',
): Promise<{ info: PlaylistInfo; invalid: MetingInvalidItem[] }> {
  const playlistId = String(id || '').trim();
  if (!playlistId) {
    throw new ApiError('歌单 ID 为空');
  }
  const { data } = await requestJson<unknown>(server, 'playlist', playlistId);
  if (!Array.isArray(data)) {
    throw new ApiError('Meting 歌单返回格式异常');
  }
  const tracks: Track[] = [];
  const invalid: MetingInvalidItem[] = [];
  for (const raw of data as RawMetingItem[]) {
    if (!raw || typeof raw !== 'object') {
      invalid.push({ name: '未知歌曲', artists: [], reason: '歌单条目格式异常' });
      continue;
    }
    const parsed = rawToMetingTrack(raw, server);
    if (parsed.ok) {
      tracks.push(parsed.track);
    } else {
      invalid.push({
        name: parsed.name,
        artists: parsed.artists,
        reason: parsed.reason,
      });
    }
  }
  return {
    info: {
      id: playlistId,
      source: 'meting',
      name: `${server === 'tencent' ? 'QQ 音乐' : '网易云'}歌单 ${playlistId}`,
      trackCount: tracks.length,
      tracks,
    },
    invalid,
  };
}

/* ------------------------------ 播放地址 ------------------------------ */

/**
 * 校验 Meting 302 跳转出来的最终音频地址：
 * - 必须是 https（http 自动升级）；
 * - 空地址或只跳到 CDN 根路径且无任何参数（如 QQ 的 https://aqqmusic.tc.qq.com/）视为无效。
 */
function normalizeAudioUrl(raw: string): string | null {
  const text = String(raw || '').trim();
  if (!text) {
    return null;
  }
  let out = text;
  if (out.startsWith('//')) {
    out = `https:${out}`;
  } else if (/^http:\/\//i.test(out)) {
    out = `https://${out.slice('http://'.length)}`;
  }
  if (!/^https:\/\//i.test(out)) {
    return null;
  }
  const m = out.match(/^https:\/\/([^/?#]+)([^?#]*)(\?[^#]*)?/i);
  if (!m) {
    return null;
  }
  const path = m[2] || '';
  const query = m[3] || '';
  if ((path === '' || path === '/') && !query) {
    return null;
  }
  return out;
}

async function resolveMetingAudioUrl(
  base: string,
  server: MetingServer,
  id: string,
  timeoutMs: number,
): Promise<string | null> {
  const url = buildMetingUrl(base, server, 'url', id);
  const res = await httpGet(url, {
    timeoutMs,
    redirect: 'manual',
    readBody: false,
  });
  if (res.status >= 300 && res.status < 400) {
    const loc = normalizeAudioUrl(res.location);
    if (loc) {
      return loc;
    }
    // 302 指向空 / 根路径（QQ 常见）→ 视为该平台本曲无可用地址
    return null;
  }
  if (res.ok) {
    // 某些运行环境会自动跟随重定向：最终地址与请求地址不同且是音频流时直接使用
    if (
      res.finalUrl &&
      res.finalUrl !== url &&
      /^(audio|video)\//.test(res.contentType)
    ) {
      return normalizeAudioUrl(res.finalUrl);
    }
    return null;
  }
  throw new ApiError(`Meting 服务请求失败 (${res.status})`, {
    status: res.status,
  });
}

/**
 * 取 Meting 曲目播放地址：type=url 跟随 302 读取 Location；拿不到有效地址返回 null。
 * 某个数据源（如 tencent）整体不可用时做 5 分钟冷却，后续同平台曲目直接返回 null（由门面回退）。
 */
export async function getSongUrl(
  track: Pick<Track, 'urlId' | 'metingServer'>,
  _br = 320,
  force = false,
  opts?: { timeoutMs?: number },
): Promise<string | null> {
  const server: MetingServer =
    track.metingServer === 'tencent' ? 'tencent' : 'netease';
  const id = String(track.urlId || '').trim();
  if (!id) {
    return null;
  }
  const cacheKey = `${server}:${id}`;
  const cached = urlCache.get(cacheKey);
  if (!force && cached && Date.now() - cached.at < URL_TTL) {
    return cached.url;
  }
  if (!force && Date.now() < (urlServerCooldown.get(server) ?? 0)) {
    return null;
  }
  if (!force) {
    const inflight = urlInflight.get(cacheKey);
    if (inflight) {
      return inflight;
    }
  }
  const timeoutMs = opts?.timeoutMs ?? 10000;
  const task = (async () => {
    // 播放地址请求只尝试未冷却的地址：全部冷却（Meting 故障中）时立即返回 null 走原平台 / B 站回退，
    // 避免每首歌都等待故障地址超时；冷却到期后自动恢复。
    const now = Date.now();
    const candidates = orderedCandidates().filter(
      base => (endpointCooldown.get(base) ?? 0) <= now,
    );
    for (const base of candidates) {
      try {
        const audioUrl = await resolveMetingAudioUrl(
          base,
          server,
          id,
          timeoutMs,
        );
        if (audioUrl) {
          urlCache.set(cacheKey, { url: audioUrl, at: Date.now() });
          urlServerCooldown.delete(server);
          endpointCooldown.delete(base);
          return audioUrl;
        }
      } catch {
        markEndpointDown(base);
      }
    }
    urlServerCooldown.set(server, Date.now() + SERVER_URL_COOLDOWN_MS);
    urlCache.set(cacheKey, { url: null, at: Date.now() });
    return null;
  })();
  if (!force) {
    urlInflight.set(cacheKey, task);
  }
  try {
    return await task;
  } finally {
    if (urlInflight.get(cacheKey) === task) {
      urlInflight.delete(cacheKey);
    }
  }
}

/* ------------------------------ 歌词 ------------------------------ */

/**
 * 取歌词：type=lrc 返回 text/plain 原文（网易云带时间戳 LRC；QQ 为无时间戳纯文本）。
 * 兼容返回 JSON `{lyric, tlyric}` 的 Meting 实现；失败时抛出错误由门面回退平台直连。
 */
export async function getLyric(
  track: Pick<Track, 'lyricId' | 'metingServer'> &
    Partial<Pick<Track, 'urlId'>>,
): Promise<LyricResult> {
  const server: MetingServer =
    track.metingServer === 'tencent' ? 'tencent' : 'netease';
  const id = String(track.lyricId || track.urlId || '').trim();
  if (!id) {
    return { lrc: '', translation: '' };
  }
  const cacheKey = `${server}:${id}`;
  const hit = lyricCache.get(cacheKey);
  if (hit) {
    return hit;
  }
  let lastErr: unknown;
  for (const base of orderedCandidates()) {
    try {
      const text = await fetchMetingText(base, server, 'lrc', id, 10000);
      let lrc = text;
      if (/^[[{]/.test(text)) {
        try {
          const parsed: unknown = JSON.parse(text);
          const errMsg = extractErrorPayload(parsed);
          if (errMsg) {
            throw new ApiError(`Meting 服务返回错误：${errMsg}`);
          }
          if (parsed && typeof parsed === 'object') {
            const obj = parsed as Record<string, unknown>;
            const lyric = typeof obj.lyric === 'string' ? obj.lyric : '';
            if (!lyric.trim()) {
              throw new ApiError('Meting 歌词为空');
            }
            const result: LyricResult = {
              lrc: lyric,
              translation: typeof obj.tlyric === 'string' ? obj.tlyric : '',
            };
            lyricCache.set(cacheKey, result);
            endpointCooldown.delete(base);
            return result;
          }
        } catch (e) {
          if (e instanceof ApiError) {
            throw e;
          }
          // 以 [ 开头的带时间戳纯文本 LRC 不是 JSON：按原文返回
        }
      }
      const result: LyricResult = { lrc, translation: '' };
      if (lrc.trim()) {
        lyricCache.set(cacheKey, result);
      }
      endpointCooldown.delete(base);
      return result;
    } catch (e) {
      lastErr = e;
      markEndpointDown(base);
    }
  }
  throw lastErr instanceof Error ? lastErr : new ApiError('Meting 歌词获取失败');
}

/* ------------------------------ 封面 ------------------------------ */

/** 网易云封面 URL 的尺寸参数升级（90×90 → 400×400），其它 CDN 原样返回。 */
function upgradePicSize(url: string): string {
  return url.replace(/param=90y90/g, 'param=400y400');
}

/** 通过 type=pic 解析封面跳转地址；列表已直接提供封面时通常不会走到这里。 */
export async function getPicUrl(
  track: Pick<Track, 'picId' | 'metingServer'>,
): Promise<string | null> {
  const server: MetingServer =
    track.metingServer === 'tencent' ? 'tencent' : 'netease';
  const id = String(track.picId || '').trim();
  if (!id) {
    return null;
  }
  const cacheKey = `${server}:${id}`;
  if (picCache.has(cacheKey)) {
    return picCache.get(cacheKey) ?? null;
  }
  for (const base of orderedCandidates()) {
    try {
      const res = await httpGet(buildMetingUrl(base, server, 'pic', id), {
        timeoutMs: 8000,
        redirect: 'manual',
        readBody: false,
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = normalizeAudioUrl(res.location);
        if (loc) {
          const upgraded = upgradePicSize(loc);
          picCache.set(cacheKey, upgraded);
          return upgraded;
        }
        picCache.set(cacheKey, null);
        return null;
      }
      // 部分实例（如 met.liiiu.cn）type=pic 返回 500：不冷却地址，直接尝试下一个候选
    } catch {
      markEndpointDown(base);
    }
  }
  picCache.set(cacheKey, null);
  return null;
}

/* ---------------------------- 连通性测试 ---------------------------- */

export async function ping(): Promise<{
  ok: boolean;
  ms: number;
  message: string;
}> {
  const started = Date.now();
  const configured = useSettingsStore.getState().metingApi;
  const all = metingApiCandidates(configured);
  const candidates = orderedCandidates();
  if (candidates.length === 0) {
    return { ok: false, ms: 0, message: '未配置 Meting API 地址' };
  }
  const errors: string[] = [];
  for (const base of candidates) {
    const t0 = Date.now();
    try {
      const text = await fetchMetingText(
        base,
        'netease',
        'song',
        '3472139655',
        8000,
      );
      let data: unknown;
      try {
        data = JSON.parse(text);
      } catch {
        throw new ApiError('Meting 服务返回数据格式异常');
      }
      const errMsg = extractErrorPayload(data);
      if (errMsg) {
        throw new ApiError(`Meting 服务返回错误：${errMsg}`);
      }
      if (!Array.isArray(data) || data.length === 0) {
        throw new ApiError('Meting 歌曲接口返回空列表');
      }
      endpointCooldown.delete(base);
      const ms = Date.now() - t0;
      const host = hostOfUrl(base) || base;
      const isBackup = all.length > 1 && base !== all[0];
      return {
        ok: true,
        ms,
        message: `连接正常，延迟 ${ms} ms（${host}${
          isBackup ? '，主地址不可用，已切换备用地址' : ''
        }）`,
      };
    } catch (e) {
      markEndpointDown(base);
      errors.push(
        `${hostOfUrl(base) || base}：${e instanceof Error ? e.message : '连接失败'}`,
      );
    }
  }
  return {
    ok: false,
    ms: Date.now() - started,
    message: errors.join('；') || '连接失败',
  };
}
