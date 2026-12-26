import {
  artistsText,
  formatBytes,
  formatDate,
  formatDurationMs,
  formatTime,
} from '../src/utils/format';

describe('formatTime', () => {
  test('秒数向下取整为 mm:ss', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(5.9)).toBe('00:05');
    expect(formatTime(59.99)).toBe('00:59');
    expect(formatTime(60)).toBe('01:00');
    expect(formatTime(3599)).toBe('59:59');
    expect(formatTime(3600)).toBe('60:00');
    expect(formatTime(3661.9)).toBe('61:01');
  });

  test('非法值与负数回退 00:00', () => {
    expect(formatTime(-1)).toBe('00:00');
    expect(formatTime(NaN)).toBe('00:00');
    expect(formatTime(Infinity)).toBe('00:00');
  });
});

describe('formatDurationMs', () => {
  test('空值与负数返回空字符串', () => {
    expect(formatDurationMs(0)).toBe('');
    expect(formatDurationMs(-100)).toBe('');
    expect(formatDurationMs(NaN)).toBe('');
  });

  test('毫秒换算为 mm:ss', () => {
    expect(formatDurationMs(1000)).toBe('00:01');
    expect(formatDurationMs(1500)).toBe('00:01');
    expect(formatDurationMs(59999)).toBe('00:59');
    expect(formatDurationMs(60000)).toBe('01:00');
    expect(formatDurationMs(3600000)).toBe('60:00');
  });
});

describe('artistsText', () => {
  test('多位歌手用斜杠连接，缺失时显示未知歌手', () => {
    expect(artistsText(['周杰伦', '费玉清'])).toBe('周杰伦 / 费玉清');
    expect(artistsText(['A'])).toBe('A');
    expect(artistsText([])).toBe('未知歌手');
    expect(artistsText(undefined)).toBe('未知歌手');
  });
});

describe('formatBytes', () => {
  test('零值与非法值返回 0 B', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(-10)).toBe('0 B');
    expect(formatBytes(NaN)).toBe('0 B');
    expect(formatBytes(Infinity)).toBe('0 B');
  });

  test('B / KB / MB 分界与小数位', () => {
    expect(formatBytes(1)).toBe('1 B');
    expect(formatBytes(1023.4)).toBe('1023 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1024 * 1024 - 1)).toBe('1024.0 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.00 MB');
    expect(formatBytes(2 * 1024 * 1024)).toBe('2.00 MB');
    expect(formatBytes(10427294)).toBe('9.94 MB');
  });
});

describe('formatDate', () => {
  test('空值与无效日期返回空字符串', () => {
    expect(formatDate('')).toBe('');
    expect(formatDate('not-a-date')).toBe('');
  });

  test('ISO 时间格式化为本地 YYYY-MM-DD 并补零', () => {
    expect(formatDate('2026-01-02T12:00:00')).toBe('2026-01-02');
    expect(formatDate('2026-09-08T01:02:03')).toBe('2026-09-08');
    expect(formatDate('2026-12-31T23:59:59.999')).toBe('2026-12-31');
  });
});
