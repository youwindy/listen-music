import type { LyricLine, Track } from '../types';

/** 歌词请求所需字段：meting 曲目必须带上 metingServer / urlId。 */
export type LyricTrackInput = Pick<Track, 'source' | 'lyricId'> &
  Partial<Pick<Track, 'name' | 'artists' | 'urlId' | 'metingServer'>>;

/** 从播放页曲目构造歌词请求，保留 metingServer / urlId，避免 Meting 来源被误按默认平台请求。 */
export function buildLyricRequest(track: LyricTrackInput): LyricTrackInput {
  const request: LyricTrackInput = {
    source: track.source,
    lyricId: track.lyricId,
  };
  if (track.urlId) {
    request.urlId = track.urlId;
  }
  if (track.metingServer) {
    request.metingServer = track.metingServer;
  }
  if (track.name) {
    request.name = track.name;
  }
  if (track.artists && track.artists.length > 0) {
    request.artists = track.artists;
  }
  return request;
}

/**
 * 解析 LRC 歌词文本。支持一行多个时间标签、[mm:ss] / [mm:ss.xx] / [mm:ss.xxx]。
 */
export function parseLrc(lrc: string): LyricLine[] {
  if (!lrc) {
    return [];
  }
  const lines: LyricLine[] = [];
  const timeRe = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;

  for (const raw of lrc.split(/\r?\n/)) {
    // 去掉所有方括号标签（时间标签 [mm:ss.xx] 与 [ti:xxx] 等元信息标签）
    const text = raw.replace(/\[[^\]]*\]/g, '').trim();
    if (!text) {
      continue;
    }
    const times: number[] = [];
    timeRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = timeRe.exec(raw)) !== null) {
      const min = parseInt(m[1], 10);
      const sec = parseInt(m[2], 10);
      const fracStr = m[3] ?? '0';
      const frac = parseInt(fracStr, 10) / Math.pow(10, fracStr.length);
      times.push(min * 60 + sec + frac);
    }
    for (const t of times) {
      lines.push({ time: t, text });
    }
  }
  lines.sort((a, b) => a.time - b.time);
  return lines;
}

/** 根据当前播放时间找到高亮的歌词行下标（-1 表示还没到第一句）。 */
export function findActiveLyricIndex(lines: LyricLine[], time: number): number {
  if (lines.length === 0) {
    return -1;
  }
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (lines[mid].time <= time + 0.15) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

/** 原文行与译文行匹配的时间容差（秒） */
export const LYRIC_TRANSLATION_TOLERANCE_SEC = 0.2;
/** 歌词偏移步进与最大绝对值（秒） */
export const LYRIC_OFFSET_STEP = 0.5;
export const LYRIC_OFFSET_MAX = 5;

/** 翻译 LRC 是否包含可展示的时间轴歌词。 */
export function hasLyricTranslation(translation: string): boolean {
  return parseLrc(translation).length > 0;
}

/**
 * 把翻译 LRC 按时间戳合并到原文歌词行：取容差内时间最近的一条译文，
 * 没有匹配译文时保持原行不变。
 */
export function mergeLyrics(
  lines: LyricLine[],
  translation: string,
  tolerance = LYRIC_TRANSLATION_TOLERANCE_SEC,
): LyricLine[] {
  if (lines.length === 0 || !translation.trim()) {
    return lines;
  }
  const transLines = parseLrc(translation);
  if (transLines.length === 0) {
    return lines;
  }
  return lines.map(line => {
    let best: LyricLine | null = null;
    let bestDiff = Infinity;
    for (const candidate of transLines) {
      const diff = Math.abs(candidate.time - line.time);
      if (diff <= tolerance + 1e-9 && diff < bestDiff) {
        best = candidate;
        bestDiff = diff;
      }
    }
    return best ? { ...line, translation: best.text } : line;
  });
}

/** 规范化歌词偏移：限制在 ±5s 内并吸附到 0.5s 步进。 */
export function clampLyricOffset(sec: number): number {
  if (!Number.isFinite(sec)) {
    return 0;
  }
  const clamped = Math.max(-LYRIC_OFFSET_MAX, Math.min(LYRIC_OFFSET_MAX, sec));
  const snapped = Math.round(clamped / LYRIC_OFFSET_STEP) * LYRIC_OFFSET_STEP;
  return snapped === 0 ? 0 : snapped;
}

/**
 * 把歌词行时间换算成实际播放跳转时间。
 * 正偏移表示歌词延后出现，因此跳转时间同样加上偏移；结果限制在 [0, duration]。
 */
export function resolveLyricSeekTime(
  lineTime: number,
  offsetSec = 0,
  duration = 0,
): number {
  if (!Number.isFinite(lineTime)) {
    return 0;
  }
  const safeOffset = Number.isFinite(offsetSec) ? offsetSec : 0;
  const target = lineTime + safeOffset;
  if (!Number.isFinite(target) || target <= 0) {
    return 0;
  }
  if (Number.isFinite(duration) && duration > 0) {
    return Math.min(target, duration);
  }
  return target;
}
