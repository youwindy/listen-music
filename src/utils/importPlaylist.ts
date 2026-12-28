import type { PlaylistInfo, Track } from '../types';

/**
 * 歌单可用性检测（导入时的手动「检测可播放」）：对每首曲目调用统一解析器
 * （Meting → 原平台直连 → B 站同名兜底等，由调用方传入的 resolveUrl 决定），
 * 返回 null 视为确认无可用音源；抛错默认同样跳过，也可选择保留（仅网络异常等无法判断的情况）。
 * 纯逻辑（不依赖 React / 网络），便于单元测试；并发数受限并支持进度回调与取消。
 */

export interface PlaylistImportFailure {
  track: Track;
  reason: string;
}

export interface PlaylistImportSummary {
  /** 原歌单曲目总数 */
  total: number;
  /** 保留的曲目数（含 errorPolicy='keep' 时检测失败但保留的曲目） */
  kept: number;
  /** 跳过（确认无可用音源；默认策略下也包含解析抛错）的曲目数 */
  skipped: number;
  /** 检测失败（网络异常等无法判断）但保留的曲目数 */
  uncertain: number;
}

export interface PlaylistImportResult {
  /** 仅包含保留曲目的歌单快照（曲目顺序与原歌单一致，trackCount 已更新） */
  playlist: PlaylistInfo;
  /** 确认无可用音源（null / 空地址）而被跳过的曲目；默认策略下也包含抛错曲目 */
  failures: PlaylistImportFailure[];
  /** 检测失败但保留的曲目（仅 errorPolicy='keep' 且解析抛错时产生） */
  uncertain: PlaylistImportFailure[];
  summary: PlaylistImportSummary;
}

export interface ResolvePlaylistOptions {
  /** 并发解析数，默认 4，限制在 1–8 */
  concurrency?: number;
  /**
   * 解析抛错（超时 / 网络异常等）时的处理策略：
   * - 'skip'（默认）：视为失败并跳过，与导入预解析的旧行为一致；
   * - 'keep'：无法判断是否可播放，保留该曲目并计入 uncertain。
   */
  errorPolicy?: 'skip' | 'keep';
  /** 每完成一首回调（含失败），已取消时不再回调 */
  onProgress?: (done: number, total: number) => void;
  /** 取消检查：返回 true 后不再开始新曲目，最终返回 null */
  isCancelled?: () => boolean;
}

type Outcome =
  | { ok: true; track: Track; uncertainReason?: string }
  | { ok: false; track: Track; reason: string };

function reasonOf(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  return '解析失败';
}

/**
 * 逐首解析歌单曲目；被取消时返回 null（不产生部分结果）。
 * resolver 返回 falsy（null / 空字符串）视为「暂无可用音源」，抛错时按 errorPolicy 处理。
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
  const errorPolicy = options.errorPolicy === 'keep' ? 'keep' : 'skip';
  const isCancelled = () => !!options.isCancelled?.();

  if (total === 0) {
    return {
      playlist: { ...playlist, tracks: [], trackCount: 0 },
      failures: [],
      uncertain: [],
      summary: { total: 0, kept: 0, skipped: 0, uncertain: 0 },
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
      const reason = reasonOf(e);
      if (errorPolicy === 'keep') {
        return { ok: true, track, uncertainReason: reason };
      }
      return { ok: false, track, reason };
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
  const uncertain: PlaylistImportFailure[] = [];
  for (let i = 0; i < total; i += 1) {
    const outcome = outcomes[i];
    if (!outcome) {
      failures.push({ track: tracks[i], reason: '解析失败' });
    } else if (outcome.ok) {
      kept.push(outcome.track);
      if (outcome.uncertainReason) {
        uncertain.push({ track: outcome.track, reason: outcome.uncertainReason });
      }
    } else {
      failures.push({ track: outcome.track, reason: outcome.reason });
    }
  }

  return {
    playlist: { ...playlist, tracks: kept, trackCount: kept.length },
    failures,
    uncertain,
    summary: {
      total,
      kept: kept.length,
      skipped: failures.length,
      uncertain: uncertain.length,
    },
  };
}
