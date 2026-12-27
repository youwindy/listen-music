import { QQ_HOT_CHART_ID, type ProviderMode } from '../config';
import { useSettingsStore } from '../store/settingsStore';
import type {
  LyricResult,
  PlaylistInfo,
  Track,
  TrackSource,
  TrackUrlInput,
} from '../types';
import * as bb from './bilibili';
import * as nt from './netease';
import * as qq from './qq';

export { SEARCH_PAGE_SIZE } from './netease';
export {
  extractPlaylistIdFromText,
  resolvePlaylistInput,
  type ResolvedPlaylist,
} from './playlist';
export { ApiError } from './http';

/**
 * 统一接口门面：
 * - auto（默认）：搜索优先 QQ 音乐接口；失败后 5 分钟内直接走网易云公开接口直连，
 *   冷却结束后再尝试 QQ；QQ 返回空结果时用网易云再确认一次。
 *   QQ 歌曲播放：先试 QQ 官方匿名 vkey（免费曲目），再按搜索结果 / 网易云同名歌曲 / cyapi 详情依次兜底；
 *   如果 QQ / 网易云最终仍拿不到可用地址（VIP / 无版权 / 超时等），自动用 B 站同名音频兜底播放。
 * - qq：仅使用 QQ 音乐接口（搜索 / 歌单 / 播放 / 歌词 / 热歌榜）。
 * - netease：仅使用网易云公开接口直连。
 * - bilibili：仅使用 B 站公开接口（视频搜索 / 音频流 / 同名歌词匹配）。
 *
 * 播放地址 / 歌词 / 封面按歌曲自身的 source 路由，与当前通道无关，
 * 因此同一队列中可以混合 QQ 音乐、网易云与 B 站来源的歌曲。
 */

const QQ_COOLDOWN_MS = 5 * 60 * 1000;
const QQ_QUICK = { timeoutMs: 6000, retries: 0 };

let qqDownUntil = 0;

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
  if (qqInCooldown()) {
    return nt.searchSongs(keyword, page, count);
  }
  try {
    const list = await qq.searchSongs(keyword, page, count, QQ_QUICK);
    if (list.length > 0 || page > 1) {
      markQqUp();
      return list;
    }
    // 首页返回空结果：用网易云再确认一次（不标记 QQ 故障）
    return await nt.searchSongs(keyword, page, count);
  } catch (e) {
    // 翻页失败时不要把网易云的结果混进已展示的 QQ 列表
    if (page > 1) {
      throw e;
    }
    markQqDown();
    return nt.searchSongs(keyword, page, count);
  }
}

/* ---------------------------- 歌单 / 榜单 ---------------------------- */

export async function getPlaylist(
  id: string,
  source?: TrackSource,
): Promise<PlaylistInfo> {
  if (id === QQ_HOT_CHART_ID) {
    return qq.getPlaylist(id);
  }
  const mode = currentMode();
  // 未显式指定来源时：仅 QQ 音乐模式走 QQ，其余（含自动）按旧行为走网易云
  const target: TrackSource = source ?? (mode === 'qq' ? 'qq' : 'netease');
  if (target === 'qq') {
    return qq.getPlaylist(id);
  }
  return nt.getPlaylist(id);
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

/** 自动通道下 QQ 歌曲的解析流程（vkey → 网易云同名 / cyapi 详情 → B 站同名兜底） */
export async function getSongUrl(
  track: TrackUrlInput,
  br = 320,
  force = false,
): Promise<string | null> {
  if (track.source === 'bilibili') {
    return bb.getSongUrl(track, br, force);
  }
  const mode = currentMode();
  if (track.source === 'qq') {
    if (mode !== 'auto') {
      return qq.getSongUrl(track, br, force);
    }
    let lastErr: unknown;
    // 1. 优先 QQ 官方匿名 vkey（免费曲目，速度快）
    try {
      const freeUrl = await qq.getFreeSongUrl(track, force);
      if (freeUrl) {
        return freeUrl;
      }
    } catch {
      // 忽略，继续后续回退
    }
    if (track.qqQuery && track.qqIndex) {
      // 2a. QQ 搜索结果：cyapi 详情 → 网易云同名 → B 站同名音频兜底
      try {
        const url = await qq.getSongUrl(track, br, force);
        if (url) {
          return url;
        }
      } catch (e) {
        lastErr = e;
      }
      try {
        const url = await neteaseFallbackUrl(track, br, force);
        if (url) {
          return url;
        }
      } catch (e) {
        lastErr = e;
      }
      const fb = await tryBilibiliFallback(track, force);
      if (fb) {
        return fb;
      }
    } else {
      // 2b. 歌单 / 榜单曲目：网易云同名 → B 站同名 → cyapi 详情（较慢）
      try {
        const url = await neteaseFallbackUrl(track, br, force);
        if (url) {
          return url;
        }
      } catch (e) {
        lastErr = e;
      }
      const fb = await tryBilibiliFallback(track, force);
      if (fb) {
        return fb;
      }
      try {
        const url = await qq.getSongUrl(track, br, force);
        if (url) {
          return url;
        }
      } catch (e) {
        lastErr = e;
      }
    }
    if (lastErr) {
      throw lastErr;
    }
    return null;
  }
  if (track.source === 'netease') {
    if (mode !== 'auto') {
      return nt.getSongUrl(track, br, force);
    }
    let err: unknown;
    let url: string | null = null;
    try {
      url = await nt.getSongUrl(track, br, force);
    } catch (e) {
      err = e;
    }
    if (url) {
      return url;
    }
    const fb = await tryBilibiliFallback(track, force);
    if (fb) {
      return fb;
    }
    if (err) {
      throw err;
    }
    return null;
  }
  return null;
}

/* ------------------------------ 歌词 ------------------------------ */

export async function getLyric(
  track: Pick<Track, 'source' | 'lyricId'> &
    Partial<Pick<Track, 'name' | 'artists'>>,
): Promise<LyricResult> {
  if (track.source === 'qq') {
    return qq.getLyric(track);
  }
  if (track.source === 'netease') {
    return nt.getLyric(track);
  }
  if (track.source === 'bilibili') {
    return bb.getLyric(track);
  }
  return { lrc: '', translation: '' };
}

/* ------------------------------ 封面 ------------------------------ */

export async function getPicUrl(
  track: Pick<Track, 'source' | 'picId'>,
): Promise<string | null> {
  if (track.source === 'qq') {
    return qq.getPicUrl(track);
  }
  if (track.source === 'netease') {
    return nt.getPicUrl(track);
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
  const q = await qq.ping();
  if (q.ok) {
    markQqUp();
    return { ok: true, message: `QQ 音乐接口：${q.message}` };
  }
  markQqDown();
  const n = await nt.ping();
  if (n.ok) {
    return {
      ok: true,
      message: `QQ 音乐接口暂不可用（${q.message}），已自动切换到网易云公开接口（${n.message}）`,
    };
  }
  return {
    ok: false,
    message: `QQ 音乐接口：${q.message}；网易云公开接口：${n.message}`,
  };
}
