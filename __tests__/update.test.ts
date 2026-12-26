import {
  checkForUpdate,
  compareVersions,
  isNewerVersion,
  parseLatestRelease,
} from '../src/api/update';
import { formatBytes, formatDate } from '../src/utils/format';

describe('版本号比较', () => {
  test.each([
    ['1.1.0', '1.0.0', 1],
    ['v1.1.0', '1.1.0', 0],
    ['1.10.0', '1.9.0', 1],
    ['1.9.0', '1.10.0', -1],
    ['1.2', '1.2.0', 0],
    ['2.0.0', '1.99.99', 1],
    ['1.1.0-beta.1', '1.1.0', -1],
    ['1.1.0', '1.1.0-beta.1', 1],
    ['1.1.0-beta.2', '1.1.0-beta.1', 1],
    ['1.1.0-beta.10', '1.1.0-beta.2', 1],
    ['1.1.0+build.5', '1.1.0', 0],
    ['garbage', '0.0.1', -1],
  ])('compareVersions(%s, %s) === %i', (a, b, expected) => {
    expect(compareVersions(a, b)).toBe(expected);
  });

  test('isNewerVersion 判断是否有新版本', () => {
    expect(isNewerVersion('1.1.0', '1.0.0')).toBe(true);
    expect(isNewerVersion('v1.2.0', '1.2.0')).toBe(false);
    expect(isNewerVersion('1.1.0', '1.2.0')).toBe(false);
  });
});

describe('解析 GitHub Release', () => {
  const sample = {
    tag_name: 'v1.2.0',
    name: '听歌 v1.2.0',
    body: '## 更新内容\n- 修复若干问题',
    html_url: 'https://github.com/youwindy/listen-music/releases/tag/v1.2.0',
    published_at: '2026-12-26T10:00:00Z',
    assets: [
      {
        name: 'checksums.txt',
        browser_download_url: 'https://example.com/checksums.txt',
        size: 12,
      },
      {
        name: 'listen-music-v1.2.0.apk',
        browser_download_url: 'https://github.com/youwindy/listen-music/releases/download/v1.2.0/listen-music-v1.2.0.apk',
        size: 11151315,
      },
    ],
  };

  test('提取版本号、说明与 APK 附件', () => {
    const release = parseLatestRelease(sample);
    expect(release.tagName).toBe('v1.2.0');
    expect(release.version).toBe('1.2.0');
    expect(release.name).toBe('听歌 v1.2.0');
    expect(release.notes).toContain('修复若干问题');
    expect(release.publishedAt).toBe('2026-12-26T10:00:00Z');
    expect(release.apk).toEqual({
      name: 'listen-music-v1.2.0.apk',
      downloadUrl:
        'https://github.com/youwindy/listen-music/releases/download/v1.2.0/listen-music-v1.2.0.apk',
      size: 11151315,
    });
  });

  test('没有 APK 附件时 apk 为 null', () => {
    const release = parseLatestRelease({ ...sample, assets: [] });
    expect(release.apk).toBeNull();
  });

  test('缺少版本号或数据非法时抛错', () => {
    expect(() => parseLatestRelease(null)).toThrow('GitHub 返回数据格式异常');
    expect(() => parseLatestRelease({ assets: [] })).toThrow('缺少版本号');
  });
});

describe('checkForUpdate 请求 GitHub 最新 Release', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  function mockResponse(status: number, body: unknown) {
    const fn = jest.fn().mockResolvedValue({
      ok: status >= 200 && status < 300,
      status,
      text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    });
    globalThis.fetch = fn as unknown as typeof fetch;
    return fn;
  }

  test('远端版本更高且带 APK 时需要更新', async () => {
    const fn = mockResponse(200, {
      tag_name: 'v1.2.0',
      name: 'v1.2.0',
      body: '更新说明',
      html_url: 'https://github.com/youwindy/listen-music/releases/tag/v1.2.0',
      published_at: '2026-12-26T10:00:00Z',
      assets: [
        {
          name: 'listen-music-v1.2.0.apk',
          browser_download_url: 'https://github.com/youwindy/listen-music/releases/download/v1.2.0/listen-music-v1.2.0.apk',
          size: 1000,
        },
      ],
    });

    const result = await checkForUpdate('1.1.0');
    expect(result.currentVersion).toBe('1.1.0');
    expect(result.latest.version).toBe('1.2.0');
    expect(result.newer).toBe(true);
    expect(result.hasUpdate).toBe(true);

    expect(fn).toHaveBeenCalledTimes(1);
    const [url, init] = fn.mock.calls[0];
    expect(url).toBe(
      'https://api.github.com/repos/youwindy/listen-music/releases/latest',
    );
    expect(init.headers['Accept']).toBe('application/vnd.github+json');
    expect(init.headers['User-Agent']).toBe('listen-music-android');
  });

  test('版本相同 / 更低时无需更新', async () => {
    mockResponse(200, {
      tag_name: 'v1.1.0',
      assets: [
        {
          name: 'listen-music-v1.1.0.apk',
          browser_download_url: 'https://example.com/a.apk',
          size: 1000,
        },
      ],
    });
    const result = await checkForUpdate('1.1.0');
    expect(result.newer).toBe(false);
    expect(result.hasUpdate).toBe(false);
  });

  test('版本更高但没有 APK 附件时 newer=true, hasUpdate=false', async () => {
    mockResponse(200, { tag_name: 'v1.3.0', assets: [] });
    const result = await checkForUpdate('1.1.0');
    expect(result.newer).toBe(true);
    expect(result.hasUpdate).toBe(false);
  });

  test('404（尚无 Release）给出友好提示', async () => {
    mockResponse(404, { message: 'Not Found' });
    await expect(checkForUpdate('1.1.0')).rejects.toThrow('尚未发布可用版本');
  });

  test('403（触发限流）给出友好提示', async () => {
    mockResponse(403, { message: 'API rate limit exceeded' });
    await expect(checkForUpdate('1.1.0')).rejects.toThrow(
      'GitHub 接口请求过于频繁，请稍后重试',
    );
  });
});

describe('格式化工具', () => {
  test('formatBytes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(11151315)).toBe('10.63 MB');
  });

  test('formatDate', () => {
    expect(formatDate('')).toBe('');
    expect(formatDate('not-a-date')).toBe('');
    expect(formatDate('2026-12-26T10:00:00Z')).toMatch(/^2026-12-2[56]$/);
  });
});
