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

/** 剩余毫秒 → 向上取整的 mm:ss（用于倒计时显示） */
export function formatCountdown(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) {
    return '00:00';
  }
  return formatTime(Math.ceil(ms / 1000));
}

/** 播放倍速 → 0.75x / 1.0x / 1.25x 等显示文本 */
export function formatPlaybackRate(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) {
    return '1.0x';
  }
  const text = Number.isInteger(rate) ? rate.toFixed(1) : String(rate);
  return `${text}x`;
}

/** 歌词偏移秒数 → +0.5s / 0.0s / -1.0s */
export function formatLyricOffset(sec: number): string {
  if (!Number.isFinite(sec) || sec === 0) {
    return '0.0s';
  }
  const rounded = Math.round(sec * 10) / 10;
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}s`;
}

/** 毫秒时间戳 → YYYY-MM-DD HH:mm（无效时返回空字符串） */
export function formatDateTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) {
    return '';
  }
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) {
    return '';
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}`
  );
}

/** 歌曲来源展示名（QQ 音乐 / 网易云 / B 站 / Meting API）。 */
export function sourceLabel(source: string): string {
  switch (source) {
    case 'qq':
      return 'QQ 音乐';
    case 'netease':
      return '网易云';
    case 'bilibili':
      return 'B 站';
    case 'meting':
      return 'Meting API';
    default:
      return '未知来源';
  }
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
