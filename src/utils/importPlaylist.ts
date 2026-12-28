import type { PlaylistInfo, Track } from '../types';

/**
 * 歌单导入预解析：对每首曲目调用统一解析器（Meting → 原平台直连 → B 站同名兜底等，
 * 由调用方传入的 resolveUrl 决定），成功保留、返回 null 或抛错则跳过并生成失败明细。
 * 纯逻辑（不依赖 React / 网络），便于单元测试；并发数受限并支持进度回调与取消。
 */

export interface PlaylistImportFailure {
  track: Track;
  reason: string;
}

export interface PlaylistImportSummary {
  /** 原歌单曲目总数 */
  total: number;
  /** 成功保留的曲目数 */
  kept: number;
  /** 跳过（无法解析）的曲目数 */
  skipped: number;
}

export interface PlaylistImportResult {
  /** 仅包含成功保留曲目的歌单快照（曲目顺序与原歌单一致，trackCount 已更新） */
  playlist: PlaylistInfo;
  failures: PlaylistImportFailure[];
  summary: PlaylistImportSummary;
}

export interface ResolvePlaylistOptions {
  /** 并发解析数，默认 4，限制在 1–8 */
  concurrency?: number;
  /** 每完成一首回调（含失败），已取消时不再回调 */
  onProgress?: (done: number, total: number) => void;
  /** 取消检查：返回 true 后不再开始新曲目，最终返回 null */
  isCancelled?: () => boolean;
}

type Outcome =
  | { ok: true; track: Track }
  | { ok: false; track: Track; reason: string };

function reasonOf(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  return '解析失败';
}

/**
 * 逐首解析歌单曲目；被取消时返回 null（不产生部分结果）。
 * resolver 返回 falsy（null / 空字符串）视为“暂无可用音源”，抛错时使用错误信息作为原因。
 */
export async function resolvePlaylistTracks(
  playlist: PlaylistInfo,
  resolveUrl: (track: Track) => Promise<string | null>,
  options: ResolvePlaylistOptions = {},
): Promise<PlaylistImportResult | null> {
  const tracks = Array.isArray(playlist.tracks) ? playlist.tracks : [];
  const total = tracks.length;
  const requested = Math.floor(options.concurrency ?? 4);
  const concurrency = Math.max(1, Math.min(8, Number.isFinite(requested) ? requested : 4));
  const isCancelled = () => !!options.isCancelled?.();

  if (total === 0) {
    return {
      playlist: { ...playlist, tracks: [], trackCount: 0 },
      failures: [],
      summary: { total: 0, kept: 0, skipped: 0 },
    };
  }
  if (isCancelled()) {
    return null;
  }

  const outcomes: Array<Outcome | undefined> = new Array(total);
  let next = 0;
  let done = 0;
  let cancelled = false;

  const resolveOne = async (track: Track): Promise<Outcome> => {
    try {
      const url = await resolveUrl(track);
      if (typeof url === 'string' && url.trim()) {
        return { ok: true, track };
      }
      return { ok: false, track, reason: '暂无可用音源' };
    } catch (e) {
      return { ok: false, track, reason: reasonOf(e) };
    }
  };

  const worker = async (): Promise<void> => {
    for (;;) {
      if (cancelled || isCancelled()) {
        cancelled = true;
        return;
      }
      const index = next;
      next += 1;
      if (index >= total) {
        return;
      }
      const outcome = await resolveOne(tracks[index]);
      if (cancelled) {
        return;
      }
      outcomes[index] = outcome;
      done += 1;
      options.onProgress?.(done, total);
    }
  };

  const workerCount = Math.min(concurrency, total);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  if (cancelled || isCancelled()) {
    return null;
  }

  const kept: Track[] = [];
  const failures: PlaylistImportFailure[] = [];
  for (let i = 0; i < total; i += 1) {
    const outcome = outcomes[i];
    if (!outcome) {
      failures.push({ track: tracks[i], reason: '解析失败' });
    } else if (outcome.ok) {
      kept.push(outcome.track);
    } else {
      failures.push({ track: outcome.track, reason: outcome.reason });
    }
  }

  return {
    playlist: { ...playlist, tracks: kept, trackCount: kept.length },
    failures,
    summary: { total, kept: kept.length, skipped: failures.length },
  };
}
