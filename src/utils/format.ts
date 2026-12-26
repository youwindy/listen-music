/** 秒 → mm:ss */
export function formatTime(sec: number): string {
  if (!isFinite(sec) || sec < 0) {
    return '00:00';
  }
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** 毫秒 → mm:ss */
export function formatDurationMs(ms: number): string {
  if (!ms || ms <= 0) {
    return '';
  }
  return formatTime(ms / 1000);
}

export function artistsText(artists: string[] | undefined): string {
  return artists && artists.length > 0 ? artists.join(' / ') : '未知歌手';
}

/** 字节数 → 人类可读大小（B / KB / MB） */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** ISO 时间字符串 → YYYY-MM-DD（无效时返回空字符串） */
export function formatDate(iso: string): string {
  if (!iso) {
    return '';
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return '';
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
