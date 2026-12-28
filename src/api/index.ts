import { QQ_HOT_CHART_ID, type ProviderMode } from '../config';
import { useSettingsStore } from '../store/settingsStore';
import type {
  LyricResult,
  MetingServer,
  PlaylistInfo,
  Track,
  TrackSource,
  TrackUrlInput,
} from '../types';
import type { LyricTrackInput } from '../utils/lyric';
import * as bb from './bilibili';
import * as meting from './meting';
import * as nt from './netease';
import * as qq from './qq';

export { SEARCH_PAGE_SIZE } from './netease';
export {
  extractPlaylistIdFromText,
  resolvePlaylistInput,
  type ResolvedPlaylist,
} from './playlist';
export { ApiError } from './http';
export type { MetingInvalidItem } from './meting';

/**
 * 统一接口门面：
 * - auto（默认）：
 *   · 搜索：优先 QQ 音乐接口；失败后 5 分钟内直接走网易云公开接口直连，冷却结束后再尝试 QQ；
 *     QQ 返回空结果时用网易云再确认；QQ / 网易云都失败或为空时最终用 B 站搜索兜底。
 *   · 歌单 / 榜单：优先 Meting API（netease=网易云，tencent=QQ），失败冷却后回退平台直连接口。
 *   · 播放地址：先试 Meting type=url（按歌曲平台与 id；失败平台短冷却）；再按原平台流程解析
 *     （QQ：vkey → cyapi 详情 / 网易云同名 → …）；最终拿不到可用地址时用 B 站同名音频兜底。
 *     Meting 返回的网易云试听片段（jd-musicrep-ts）仅记录为最后保底，继续寻找完整音源，
 *     全部失败时才回退返回试听地址。
 * - meting：与 auto 相同的 Meting 优先与 B 站保底策略（搜索同样走 QQ → 网易云 → B 站兜底，
 *   Meting 实例不提供搜索能力）；显式通道 qq / netease / bilibili 保持原有行为不变。
 * - qq：仅使用 QQ 音乐接口（搜索 / 歌单 / 播放 / 歌词 / 热歌榜）。
 * - netease：仅使用网易云公开接口直连。
 * - bilibili：仅使用 B 站公开接口（视频搜索 / 音频流 / 同名歌词匹配）。
 *
 * 播放地址 / 歌词 / 封面按歌曲自身的 source 路由，与当前通道无关，
 * 因此同一队列中可以混合 QQ 音乐、网易云、B 站与 Meting 来源的歌曲。
 */

const QQ_COOLDOWN_MS = 5 * 60 * 1000;
const METING_PLAYLIST_COOLDOWN_MS = 5 * 60 * 1000;
const QQ_QUICK = { timeoutMs: 6000, retries: 0 };

let qqDownUntil = 0;
let metingPlaylistDownUntil = 0;

function currentMode(): ProviderMode {
  return useSettingsStore.getState().provider;
}

function markQqDown() {
  qqDownUntil = Date.now() + QQ_COOLDOWN_MS;
}

function markQqUp() {
  qqDownUntil = 0;
}

function qqInCooldown(): boolean {
  return Date.now() < qqDownUntil;
}

/* ------------------------------ 搜索 ------------------------------ */

/** 首页搜索兜底：网易云公开接口 → 失败或首页为空时用 B 站搜索；翻页失败不混列表。 */
async function neteaseThenBilibili(
  keyword: string,
  page: number,
  count: number,
): Promise<Track[]> {
  let ntErr: unknown;
  try {
    const list = await nt.searchSongs(keyword, page, count);
    if (list.length > 0 || page > 1) {
      return list;
    }
  } catch (e) {
    if (page > 1) {
      throw e;
    }
    ntErr = e;
  }
  try {
    return await bb.searchSongs(keyword, page, count);
  } catch (e) {
    throw ntErr ?? e;
  }
}

export async function searchSongs(
  keyword: string,
  page = 1,
  count = nt.SEARCH_PAGE_SIZE,
): Promise<Track[]> {
  const mode = currentMode();
  if (mode === 'netease') {
    return nt.searchSongs(keyword, page, count);
  }
  if (mode === 'qq') {
    return qq.searchSongs(keyword, page, count);
  }
  if (mode === 'bilibili') {
    return bb.searchSongs(keyword, page, count);
  }
  // auto / meting：搜索不经过 Meting（实例不提供一致可用的搜索能力）
  if (qqInCooldown()) {
    return neteaseThenBilibili(keyword, page, count);
  }
  try {
    const list = await qq.searchSongs(keyword, page, count, QQ_QUICK);
    if (list.length > 0 || page > 1) {
      markQqUp();
      return list;
    }
    // 首页返回空结果：用网易云再确认一次（不标记 QQ 故障），仍为空则 B 站兜底
    return await neteaseThenBilibili(keyword, page, count);
  } catch (e) {
    // 翻页失败时不要把其它来源的结果混进已展示的 QQ 列表
    if (page > 1) {
      throw e;
    }
    markQqDown();
    return neteaseThenBilibili(keyword, page, count);
  }
}

/* ---------------------------- 歌单 / 榜单 ---------------------------- */

export interface PlaylistImportLoad {
  playlist: PlaylistInfo;
  /** Meting 歌单中缺少名称 / 歌曲 ID 等无法解析的条目（导入时跳过并记录） */
  invalid: meting.MetingInvalidItem[];
}

function metingServerFor(source: TrackSource): MetingServer {
  return source === 'qq' ? 'tencent' : 'netease';
}

async function loadPlaylistInternal(
  id: string,
  source?: TrackSource,
): Promise<PlaylistImportLoad> {
  if (id === QQ_HOT_CHART_ID) {
    return { playlist: await qq.getHotChart(), invalid: [] };
  }
  const mode = currentMode();
  // 未显式指定来源时：仅 QQ 音乐模式走 QQ，其余（含自动 / Meting）按旧行为走网易云
  const target: TrackSource = source ?? (mode === 'qq' ? 'qq' : 'netease');
  const preferMeting =
    target !== 'bilibili' &&
    (mode === 'auto' || mode === 'meting' || target === 'meting');
  if (preferMeting && Date.now() >= metingPlaylistDownUntil) {
    const server: MetingServer =
      target === 'meting' ? 'netease' : metingServerFor(target);
    try {
      const r = await meting.loadPlaylist(id, server);
      metingPlaylistDownUntil = 0;
      return { playlist: r.info, invalid: r.invalid };
    } catch {
      // Meting 歌单失败：冷却 5 分钟并回退平台直连
      metingPlaylistDownUntil = Date.now() + METING_PLAYLIST_COOLDOWN_MS;
    }
  }
  if (target === 'qq') {
    return { playlist: await qq.getPlaylist(id), invalid: [] };
  }
  return { playlist: await nt.getPlaylist(id), invalid: [] };
}

export async function getPlaylist(
  id: string,
  source?: TrackSource,
): Promise<PlaylistInfo> {
  return (await loadPlaylistInternal(id, source)).playlist;
}

/** 歌单导入用：除歌单外还返回 Meting 中无效的条目，供导入流程统一跳过并记录。 */
export async function getPlaylistForImport(
  id: string,
  source?: TrackSource,
): Promise<PlaylistImportLoad> {
  return loadPlaylistInternal(id, source);
}

/* ---------------------------- 播放地址 ---------------------------- */

function normalizeName(s: string): string {
  return (s || '').toLowerCase().replace(/[\s\u3000]+/g, '');
}

function artistOverlap(a: string[], b: string[]): boolean {
  if (!a.length || !b.length) {
    return true;
  }
  return a.some(x => {
    const nx = normalizeName(x);
    return (
      !!nx &&
      b.some(y => {
        const ny = normalizeName(y);
        return !!ny && (nx.includes(ny) || ny.includes(nx));
      })
    );
  });
}

const fbTrackCache = new Map<string, { track: Track | null; at: number }>();
const FB_TRACK_TTL = 30 * 60 * 1000;

/** 自动通道：QQ 歌曲无可用 QQ 地址时，用网易云同名（歌名 + 歌手匹配）歌曲兜底。 */
async function neteaseFallbackUrl(
  track: TrackUrlInput,
  br: number,
  force: boolean,
): Promise<string | null> {
  const name = (track.name || '').trim();
  if (!name) {
    return null;
  }
  const artists = track.artists || [];
  const key = `${normalizeName(name)}|${artists.map(normalizeName).join('/')}`;
  const cached = fbTrackCache.get(key);
  let match: Track | null = null;
  if (!force && cached && Date.now() - cached.at < FB_TRACK_TTL) {
    match = cached.track;
  } else {
    const kw = `${name} ${artists[0] || ''}`.trim();
    const list = await nt.searchSongs(kw, 1, 10);
    const target = normalizeName(name);
    match =
      list.find(
        t =>
          normalizeName(t.name) === target &&
          artistOverlap(t.artists, artists),
      ) ?? null;
    fbTrackCache.set(key, { track: match, at: Date.now() });
  }
  if (!match) {
    return null;
  }
  return nt.getSongUrl(match, br, force);
}

/* ---------------------- 自动通道：B 站同名音频兜底 ---------------------- */

const bbFallbackCache = new Map<string, { bvid: string | null; at: number }>();
const BB_FALLBACK_TTL = 30 * 60 * 1000;

/** 给 B 站候选视频打分：标题需包含歌名，优先歌手 / UP 主匹配、时长接近、非教程翻唱类 */
function scoreBiliCandidate(candidate: Track, track: TrackUrlInput): number {
  const targetName = normalizeName(track.name || '');
  const candName = normalizeName(candidate.name || '');
  if (!targetName || !candName) {
    return -1;
  }
  let score = 0;
  if (candName === targetName) {
    score += 6;
  } else if (candName.includes(targetName) || targetName.includes(candName)) {
    score += 4;
  } else {
    return -1;
  }
  const artists = track.artists || [];
  const candAuthor = normalizeName(candidate.artists[0] || '');
  if (
    artists.length &&
    candAuthor &&
    artists.some(a => {
      const na = normalizeName(a);
      return !!na && (candAuthor.includes(na) || na.includes(candAuthor));
    })
  ) {
    score += 3;
  }
  const candText = `${candidate.name} ${candidate.artists.join(' ')}`.toLowerCase();
  if (artists.some(a => a && candText.includes(a.toLowerCase()))) {
    score += 2;
  }
  if (track.duration && track.duration > 0 && candidate.duration > 0) {
    const diff = Math.abs(candidate.duration - track.duration) / track.duration;
    if (diff <= 0.15) {
      score += 2;
    } else if (diff <= 0.3) {
      score += 1;
    }
  }
  if (
    /翻唱|钢琴|教程|教学|伴奏|纯音乐|吉他|演奏|remix|鬼畜|reaction|翻弹|指弹/i.test(
      candidate.name,
    )
  ) {
    score -= 3;
  }
  if (/官方|mv|无损|hi-?res|动态歌词|完整版|现场|live/i.test(candidate.name)) {
    score += 1;
  }
  return score;
}

async function bilibiliFallbackUrl(
  track: TrackUrlInput,
  force: boolean,
): Promise<string | null> {
  const name = (track.name || '').trim();
  if (!name) {
    return null;
  }
  const artists = track.artists || [];
  const cacheKey = `${normalizeName(name)}|${artists.map(normalizeName).join('/')}`;
  const cached = bbFallbackCache.get(cacheKey);
  const cacheValid = !!cached && Date.now() - cached.at < BB_FALLBACK_TTL;
  let bvid: string | null = null;
  if (cacheValid && (cached!.bvid || !force)) {
    bvid = cached!.bvid;
  } else {
    const kw = `${name} ${artists[0] || ''}`.trim();
    // 搜索异常直接抛出（不缓存 null），保证重试时会重新搜索
    const list = await bb.searchSongs(kw, 1, 20);
    let best: Track | null = null;
    let bestScore = 0;
    for (const cand of list) {
      // 过滤掉过短 / 过长的视频（教程、合集等）
      if (cand.duration < 30 * 1000 || cand.duration > 15 * 60 * 1000) {
        continue;
      }
      const s = scoreBiliCandidate(cand, track);
      if (s > bestScore) {
        bestScore = s;
        best = cand;
      }
    }
    bvid = best ? best.urlId : null;
    bbFallbackCache.set(cacheKey, { bvid, at: Date.now() });
  }
  if (!bvid) {
    return null;
  }
  return bb.getSongUrl({ urlId: bvid }, 320, force);
}

async function tryBilibiliFallback(
  track: TrackUrlInput,
  force: boolean,
): Promise<string | null> {
  try {
    return await bilibiliFallbackUrl(track, force);
  } catch {
    return null;
  }
}

/* ---------------------- Meting 优先：type=url ---------------------- */

/**
 * 是否为仅可试听（如 30 秒片段）的地址：
 * 网易云 VIP / 无版权曲目经 Meting 透传的试听音频路径包含 `/jd-musicrep-ts/`，
 * 这类地址只作为所有完整音源都失败后的最后保底，不能直接当作正常播放地址返回。
 */
export function isPreviewAudioUrl(url: string | null | undefined): boolean {
  const text = String(url || '').trim();
  if (!text) {
    return false;
  }
  return /(?:^|\/)jd-musicrep-ts(?:\/|$)/i.test(text);
}

/**
 * 记录试听地址并返回可用的完整音频地址：
 * 完整地址直接返回；试听地址保存在 holder 中并返回 null，由调用方继续尝试其他通道。
 */
function acceptAudioUrl(
  url: string | null | undefined,
  preview: { url: string | null },
): string | null {
  if (!url) {
    return null;
  }
  if (isPreviewAudioUrl(url)) {
    if (!preview.url) {
      preview.url = url;
    }
    return null;
  }
  return url;
}

/** 尝试用 Meting 解析播放地址；失败 / 冷却中直接返回 null（由调用方继续回退）。 */
async function tryMetingUrl(
  track: TrackUrlInput,
  server: MetingServer,
  force: boolean,
  timeoutMs: number,
): Promise<string | null> {
  const id = String(track.urlId || '').trim();
  if (!id) {
    return null;
  }
  try {
    return await meting.getSongUrl(
      { urlId: id, metingServer: server },
      320,
      force,
      { timeoutMs },
    );
  } catch {
    return null;
  }
}

/** 自动 / Meting 通道下 QQ 歌曲的解析流程（Meting → vkey → cyapi / 网易云同名 → B 站兜底）。 */
async function resolveQqSongUrl(
  track: TrackUrlInput,
  br: number,
  force: boolean,
  timeoutMs: number,
): Promise<string | null> {
  const preview: { url: string | null } = { url: null };
  const metingUrl = acceptAudioUrl(
    await tryMetingUrl(track, 'tencent', force, timeoutMs),
    preview,
  );
  if (metingUrl) {
    return metingUrl;
  }
  let lastErr: unknown;
  // 1. 优先 QQ 官方匿名 vkey（免费曲目，速度快）
  try {
    const freeUrl = acceptAudioUrl(
      await qq.getFreeSongUrl(track, force),
      preview,
    );
    if (freeUrl) {
      return freeUrl;
    }
  } catch {
    // 忽略，继续后续回退
  }
  if (track.qqQuery && track.qqIndex) {
    // 2a. QQ 搜索结果：cyapi 详情 → 网易云同名 → B 站同名音频兜底
    try {
      const url = acceptAudioUrl(
        await qq.getSongUrl(track, br, force),
        preview,
      );
      if (url) {
        return url;
      }
    } catch (e) {
      lastErr = e;
    }
    try {
      const url = acceptAudioUrl(
        await neteaseFallbackUrl(track, br, force),
        preview,
      );
      if (url) {
        return url;
      }
    } catch (e) {
      lastErr = e;
    }
    const fb = acceptAudioUrl(
      await tryBilibiliFallback(track, force),
      preview,
    );
    if (fb) {
      return fb;
    }
  } else {
    // 2b. 歌单 / 榜单曲目：网易云同名 → B 站同名 → cyapi 详情（较慢）
    try {
      const url = acceptAudioUrl(
        await neteaseFallbackUrl(track, br, force),
        preview,
      );
      if (url) {
        return url;
      }
    } catch (e) {
      lastErr = e;
    }
    const fb = acceptAudioUrl(
      await tryBilibiliFallback(track, force),
      preview,
    );
    if (fb) {
      return fb;
    }
    try {
      const url = acceptAudioUrl(
        await qq.getSongUrl(track, br, force),
        preview,
      );
      if (url) {
        return url;
      }
    } catch (e) {
      lastErr = e;
    }
  }
  if (preview.url) {
    return preview.url;
  }
  if (lastErr) {
    throw lastErr;
  }
  return null;
}

/** 自动 / Meting 通道下网易云歌曲的解析流程（Meting → 网易云直连 → B 站同名兜底）。 */
async function resolveNeteaseSongUrl(
  track: TrackUrlInput,
  br: number,
  force: boolean,
  timeoutMs: number,
): Promise<string | null> {
  const preview: { url: string | null } = { url: null };
  const metingUrl = acceptAudioUrl(
    await tryMetingUrl(track, 'netease', force, timeoutMs),
    preview,
  );
  if (metingUrl) {
    return metingUrl;
  }
  let err: unknown;
  let url: string | null = null;
  try {
    url = acceptAudioUrl(await nt.getSongUrl(track, br, force), preview);
  } catch (e) {
    err = e;
  }
  if (url) {
    return url;
  }
  const fb = acceptAudioUrl(
    await tryBilibiliFallback(track, force),
    preview,
  );
  if (fb) {
    return fb;
  }
  if (preview.url) {
    return preview.url;
  }
  if (err) {
    throw err;
  }
  return null;
}

/** Meting 歌单曲目：Meting type=url → 原平台直连（按 server）→ B 站同名兜底。 */
async function resolveMetingSongUrl(
  track: TrackUrlInput,
  br: number,
  force: boolean,
  timeoutMs: number,
): Promise<string | null> {
  const preview: { url: string | null } = { url: null };
  const server: MetingServer =
    track.metingServer === 'tencent' ? 'tencent' : 'netease';
  const metingUrl = acceptAudioUrl(
    await tryMetingUrl(track, server, force, timeoutMs),
    preview,
  );
  if (metingUrl) {
    return metingUrl;
  }
  let lastErr: unknown;
  try {
    const direct =
      server === 'tencent'
        ? await qq.getSongUrl({ ...track, source: 'qq' }, br, force)
        : await nt.getSongUrl({ urlId: track.urlId }, br, force);
    const usable = acceptAudioUrl(direct, preview);
    if (usable) {
      return usable;
    }
  } catch (e) {
    lastErr = e;
  }
  const fb = acceptAudioUrl(
    await tryBilibiliFallback(track, force),
    preview,
  );
  if (fb) {
    return fb;
  }
  if (preview.url) {
    return preview.url;
  }
  if (lastErr) {
    throw lastErr;
  }
  return null;
}

async function resolveSongUrl(
  track: TrackUrlInput,
  br: number,
  force: boolean,
): Promise<string | null> {
  if (track.source === 'bilibili') {
    return bb.getSongUrl(track, br, force);
  }
  const mode = currentMode();
  // 显式单源通道（qq / netease / bilibili）保持原有行为；auto 与 meting 走 Meting 优先 + B 站保底
  const preferMeting = mode === 'auto' || mode === 'meting';
  const timeoutMs = mode === 'meting' ? 12000 : 6000;

  if (track.source === 'meting') {
    if (preferMeting) {
      return resolveMetingSongUrl(track, br, force, timeoutMs);
    }
    // 其它显式通道下播放 Meting 来源歌曲（如已保存歌单）：按平台直连 → B 站兜底；试听地址仅作最后保底
    const preview: { url: string | null } = { url: null };
    const server: MetingServer =
      track.metingServer === 'tencent' ? 'tencent' : 'netease';
    try {
      const direct =
        server === 'tencent'
          ? await qq.getSongUrl({ ...track, source: 'qq' }, br, force)
          : await nt.getSongUrl({ urlId: track.urlId }, br, force);
      const usable = acceptAudioUrl(direct, preview);
      if (usable) {
        return usable;
      }
    } catch {
      // 继续 B 站兜底
    }
    const fb = acceptAudioUrl(
      await tryBilibiliFallback(track, force),
      preview,
    );
    if (fb) {
      return fb;
    }
    return preview.url;
  }
  if (track.source === 'qq') {
    if (preferMeting) {
      return resolveQqSongUrl(track, br, force, timeoutMs);
    }
    return qq.getSongUrl(track, br, force);
  }
  if (track.source === 'netease') {
    if (preferMeting) {
      return resolveNeteaseSongUrl(track, br, force, timeoutMs);
    }
    return nt.getSongUrl(track, br, force);
  }
  return null;
}

/**
 * 非 force 请求的在途去重：后台预取下一首与真正切歌解析同一首歌时复用同一个 Promise，
 * 避免重复走完整回退链路；force（报错重试）始终重新解析。
 */
const songUrlInflight = new Map<string, Promise<string | null>>();

function songUrlInflightKey(
  track: TrackUrlInput,
  br: number,
  mode: ProviderMode,
): string {
  return [
    mode,
    br,
    track.source,
    track.urlId,
    track.metingServer ?? '',
    track.qqQuery ?? '',
    track.qqIndex ?? '',
    track.qqNum ?? '',
  ].join('|');
}

export async function getSongUrl(
  track: TrackUrlInput,
  br = 320,
  force = false,
): Promise<string | null> {
  if (force) {
    return resolveSongUrl(track, br, true);
  }
  const key = songUrlInflightKey(track, br, currentMode());
  const inflight = songUrlInflight.get(key);
  if (inflight) {
    return inflight;
  }
  const task = resolveSongUrl(track, br, false);
  songUrlInflight.set(key, task);
  try {
    return await task;
  } finally {
    if (songUrlInflight.get(key) === task) {
      songUrlInflight.delete(key);
    }
  }
}

/**
 * 后台预取下一首的播放地址（写入各接口 4 分钟缓存，供切歌直接命中）。
 * 预取失败不记录解析失败、不弹提示；真正切换时仍会按正常流程重新解析并处理失败。
 */
export async function prefetchSongUrl(
  track: TrackUrlInput,
  br = 320,
): Promise<void> {
  try {
    await getSongUrl(track, br, false);
  } catch {
    // 忽略预取失败
  }
}

/* ------------------------------ 歌词 ------------------------------ */

const EMPTY_LYRIC: LyricResult = { lrc: '', translation: '' };

function hasLyricText(result: LyricResult | null | undefined): boolean {
  return !!result && typeof result.lrc === 'string' && !!result.lrc.trim();
}

async function tryLyric(fetchLyric: () => Promise<LyricResult>): Promise<LyricResult> {
  try {
    return await fetchLyric();
  } catch {
    return EMPTY_LYRIC;
  }
}

/** 通过 Meting type=lrc 取歌词；指定 server，避免把 QQ songmid 误按网易云 ID 请求。 */
async function fetchMetingLyric(
  server: MetingServer,
  track: LyricTrackInput,
): Promise<LyricResult> {
  const lyricId = String(track.lyricId || '').trim();
  if (!lyricId) {
    return EMPTY_LYRIC;
  }
  const urlId = String(track.urlId || '').trim();
  return tryLyric(() =>
    meting.getLyric({
      lyricId,
      ...(urlId ? { urlId } : {}),
      metingServer: server,
    }),
  );
}

/** 原平台直连歌词：tencent 走 QQ oiapi，netease 走网易云公开接口。 */
async function fetchPlatformLyric(
  server: MetingServer,
  lyricId: string,
): Promise<LyricResult> {
  const id = String(lyricId || '').trim();
  if (!id) {
    return EMPTY_LYRIC;
  }
  return tryLyric(() =>
    server === 'tencent'
      ? qq.getLyric({ lyricId: id })
      : nt.getLyric({ lyricId: id }),
  );
}

export async function getLyric(track: LyricTrackInput): Promise<LyricResult> {
  if (track.source === 'bilibili') {
    return tryLyric(() => bb.getLyric(track));
  }
  const lyricId = String(track.lyricId || '').trim();
  if (!lyricId) {
    return EMPTY_LYRIC;
  }
  if (track.source === 'qq') {
    // 1. QQ 直连（oiapi；自带详情缓存回退）
    const direct = await fetchPlatformLyric('tencent', lyricId);
    if (hasLyricText(direct)) {
      return direct;
    }
    // 2. Meting server=tencent 兜底（不把空结果直接当最终结果）
    const fallback = await fetchMetingLyric('tencent', track);
    return hasLyricText(fallback) ? fallback : EMPTY_LYRIC;
  }
  if (track.source === 'netease') {
    // 1. 网易云公开接口直连（带翻译）
    const direct = await fetchPlatformLyric('netease', lyricId);
    if (hasLyricText(direct)) {
      return direct;
    }
    // 2. Meting server=netease 兜底
    const fallback = await fetchMetingLyric('netease', track);
    return hasLyricText(fallback) ? fallback : EMPTY_LYRIC;
  }
  if (track.source === 'meting') {
    // 歌单经 Meting 导入：严格按曲目自己的 metingServer 走 Meting → 对应平台直连
    const server: MetingServer =
      track.metingServer === 'tencent' ? 'tencent' : 'netease';
    const viaMeting = await fetchMetingLyric(server, track);
    if (hasLyricText(viaMeting)) {
      return viaMeting;
    }
    const direct = await fetchPlatformLyric(server, lyricId);
    return hasLyricText(direct) ? direct : EMPTY_LYRIC;
  }
  return EMPTY_LYRIC;
}

/* ------------------------------ 封面 ------------------------------ */

export async function getPicUrl(
  track: Pick<Track, 'source' | 'picId'> &
    Partial<Pick<Track, 'metingServer'>>,
): Promise<string | null> {
  if (track.source === 'qq') {
    return qq.getPicUrl(track);
  }
  if (track.source === 'netease') {
    return nt.getPicUrl(track);
  }
  if (track.source === 'meting') {
    try {
      return await meting.getPicUrl({
        picId: track.picId,
        metingServer: track.metingServer,
      });
    } catch {
      return null;
    }
  }
  return null;
}

/* ---------------------------- 连通性测试 ---------------------------- */

export async function pingProvider(
  mode: ProviderMode,
): Promise<{ ok: boolean; message: string }> {
  if (mode === 'netease') {
    const r = await nt.ping();
    return { ok: r.ok, message: `网易云公开接口：${r.message}` };
  }
  if (mode === 'qq') {
    const r = await qq.ping();
    return { ok: r.ok, message: `QQ 音乐接口：${r.message}` };
  }
  if (mode === 'bilibili') {
    const r = await bb.ping();
    return { ok: r.ok, message: `B 站接口：${r.message}` };
  }
  if (mode === 'meting') {
    const r = await meting.ping();
    return { ok: r.ok, message: `Meting API：${r.message}` };
  }
  // auto：优先测试 Meting，不可用时继续测试 QQ → 网易云，保证与播放回退顺序一致
  const m = await meting.ping();
  if (m.ok) {
    return { ok: true, message: `Meting API：${m.message}（已优先使用）` };
  }
  const q = await qq.ping();
  if (q.ok) {
    markQqUp();
    return {
      ok: true,
      message: `Meting API 暂不可用（${m.message}），已回退 QQ 音乐接口：${q.message}`,
    };
  }
  markQqDown();
  const n = await nt.ping();
  if (n.ok) {
    return {
      ok: true,
      message: `Meting API 暂不可用（${m.message}）；QQ 音乐接口暂不可用（${q.message}），已自动切换到网易云公开接口（${n.message}）`,
    };
  }
  return {
    ok: false,
    message: `Meting API：${m.message}；QQ 音乐接口：${q.message}；网易云公开接口：${n.message}`,
  };
}
