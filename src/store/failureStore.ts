import { create } from 'zustand';
import type {
  ParseFailure,
  ParseFailureStage,
  Track,
  TrackSource,
} from '../types';
import { storageGet, storageSet } from '../services/storage';

/**
 * 解析失败记录（歌单检测 / 导入无效条目 + 播放地址解析共用）：
 * - 同一曲目同一阶段（key + stage）只保留最新一条，并置顶；
 * - 最多保留 MAX_PARSE_FAILURES 条；
 * - 持久化在 listenmusic.failures.v1，设置页可查看、单条移除与清空。
 */
const STORAGE_KEY = 'listenmusic.failures.v1';
export const MAX_PARSE_FAILURES = 200;
const MAX_REASON_LENGTH = 200;

interface FailureState {
  records: ParseFailure[];
  hydrated: boolean;
  hydrate: () => Promise<void>;
  record: (input: Omit<ParseFailure, 'at'> & { at?: number }) => void;
  remove: (key: string, stage: ParseFailureStage) => void;
  clear: () => void;
}

const VALID_SOURCES: TrackSource[] = ['qq', 'netease', 'bilibili', 'meting'];

function isTrackSource(value: unknown): value is TrackSource {
  return typeof value === 'string' && VALID_SOURCES.includes(value as TrackSource);
}

function isStage(value: unknown): value is ParseFailureStage {
  return value === 'import' || value === 'playback';
}

function normalizeArtists(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map(item => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean);
}

function normalizeItem(value: unknown): ParseFailure | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const raw = value as Partial<ParseFailure>;
  const key = typeof raw.key === 'string' ? raw.key.trim() : '';
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!key || !name || !isTrackSource(raw.source) || !isStage(raw.stage)) {
    return null;
  }
  const at = Number(raw.at);
  const reason =
    typeof raw.reason === 'string' && raw.reason.trim()
      ? raw.reason.trim().slice(0, MAX_REASON_LENGTH)
      : '解析失败';
  return {
    key,
    name,
    artists: normalizeArtists(raw.artists),
    source: raw.source,
    stage: raw.stage,
    reason,
    at: Number.isFinite(at) && at > 0 ? at : Date.now(),
  };
}

/** 规范化持久化列表：过滤非法项、按时间倒序、同曲同阶段去重并截断到上限。 */
function normalizeRecords(value: unknown): ParseFailure[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const items = value
    .map(normalizeItem)
    .filter((item): item is ParseFailure => !!item)
    .sort((a, b) => b.at - a.at);
  const seen = new Set<string>();
  const out: ParseFailure[] = [];
  for (const item of items) {
    const id = `${item.stage}|${item.key}`;
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    out.push(item);
    if (out.length >= MAX_PARSE_FAILURES) {
      break;
    }
  }
  return out;
}

function persist(records: ParseFailure[]) {
  storageSet(STORAGE_KEY, { records });
}

export const useFailureStore = create<FailureState>()((set, get) => ({
  records: [],
  hydrated: false,

  hydrate: async () => {
    if (get().hydrated) {
      return;
    }
    const saved = await storageGet<{ records?: unknown }>(STORAGE_KEY);
    set({ records: normalizeRecords(saved?.records), hydrated: true });
  },

  record: input => {
    const key = typeof input.key === 'string' ? input.key.trim() : '';
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!key || !name) {
      return;
    }
    const reason =
      typeof input.reason === 'string' && input.reason.trim()
        ? input.reason.trim().slice(0, MAX_REASON_LENGTH)
        : '解析失败';
    const at =
      typeof input.at === 'number' && Number.isFinite(input.at) && input.at > 0
        ? input.at
        : Date.now();
    const item: ParseFailure = {
      key,
      name,
      artists: normalizeArtists(input.artists),
      source: input.source,
      stage: input.stage,
      reason,
      at,
    };
    const next = [
      item,
      ...get().records.filter(
        r => !(r.key === item.key && r.stage === item.stage),
      ),
    ].slice(0, MAX_PARSE_FAILURES);
    set({ records: next });
    persist(next);
  },

  remove: (key, stage) => {
    const current = get().records;
    const next = current.filter(r => !(r.key === key && r.stage === stage));
    if (next.length === current.length) {
      return;
    }
    set({ records: next });
    persist(next);
  },

  clear: () => {
    if (get().records.length === 0) {
      return;
    }
    set({ records: [] });
    persist([]);
  },
}));

/** 播放阶段记录解析失败（PlayerHost 使用）：自动跳过与终止失败都写入同一份记录。 */
export function recordPlaybackFailure(
  track: Pick<Track, 'key' | 'name' | 'artists' | 'source'>,
  reason: string,
): void {
  useFailureStore.getState().record({
    key: track.key,
    name: track.name || '未知歌曲',
    artists: track.artists || [],
    source: track.source,
    stage: 'playback',
    reason,
  });
}
