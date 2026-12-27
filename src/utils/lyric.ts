import type { LyricLine } from '../types';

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
