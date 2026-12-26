import {
  appendCacheBuster,
  buildCheckCandidates,
  buildDownloadCandidates,
  checkForUpdate,
  compareVersions,
  getMirrorPrefixes,
  isNewerVersion,
  mirrorUrl,
  normalizeMirrorPrefix,
  parseAtomRelease,
  parseLatestRelease,
} from '../src/api/update';
import { formatBytes, formatDate } from '../src/utils/format';

const API_URL =
  'https://api.github.com/repos/youwindy/listen-music/releases/latest';
const ATOM_URL =
  'https://github.com/youwindy/listen-music/releases.atom';
const DIRECT_APK_URL =
  'https://github.com/youwindy/listen-music/releases/download/v1.2.0/listen-music-v1.2.0.apk';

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
        browser_download_url: DIRECT_APK_URL,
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
      downloadUrl: DIRECT_APK_URL,
      size: 11151315,
    });
  });

  test('没有 APK 附件时 apk 为 null', () => {
    const release = parseLatestRelease({ ...sample, assets: [] });
    expect(release.apk).toBeNull();
  });

  test('忽略非 HTTPS 的附件地址', () => {
    const release = parseLatestRelease({
      ...sample,
      assets: [
        {
          name: 'evil.apk',
          browser_download_url: 'http://example.com/evil.apk',
          size: 100,
        },
      ],
    });
    expect(release.apk).toBeNull();
  });

  test('缺少版本号或数据非法时抛错', () => {
    expect(() => parseLatestRelease(null)).toThrow('GitHub 返回数据格式异常');
    expect(() => parseLatestRelease({ assets: [] })).toThrow('缺少版本号');
  });
});

describe('镜像前缀工具', () => {
  test.each([
    ['https://gh-proxy.org', 'https://gh-proxy.org/'],
    ['gh-proxy.org/', 'https://gh-proxy.org/'],
    ['  HTTPS://GH-PROXY.ORG  ', 'https://gh-proxy.org/'],
    ['https://mirror.example.com:8443/gh/', 'https://mirror.example.com:8443/gh/'],
    ['https://example.com/?a=1#b', 'https://example.com/'],
    ['http://gh-proxy.org/', ''],
    ['ftp://example.com/', ''],
    ['https://', ''],
    ['https://user:pass@example.com/', ''],
    ['https://bad host.com/', ''],
    ['', ''],
    ['   ', ''],
  ])('normalizeMirrorPrefix(%s) === %s', (raw, expected) => {
    expect(normalizeMirrorPrefix(raw)).toBe(expected);
  });

  test('mirrorUrl 使用前缀式拼接', () => {
    expect(mirrorUrl('https://gh-proxy.org/', DIRECT_APK_URL)).toBe(
      `https://gh-proxy.org/${DIRECT_APK_URL}`,
    );
  });

  test('getMirrorPrefixes：自定义优先并去重', () => {
    expect(
      getMirrorPrefixes('https://gh-proxy.org', [
        'https://gh-proxy.org/',
        'https://b.example/',
        'http://invalid.example/',
      ]),
    ).toEqual(['https://gh-proxy.org/', 'https://b.example/']);
  });
});

describe('更新源候选顺序', () => {
  test('镜像优先：自定义镜像 → 内置镜像 → 官方', () => {
    const list = buildCheckCandidates(
      'mirror',
      'https://my.mirror/',
      ['https://gh-proxy.org/'],
      't',
    );
    expect(list.map(c => c.url)).toEqual([
      `https://my.mirror/${API_URL}?_=t`,
      `https://my.mirror/${ATOM_URL}?_=t`,
      `https://gh-proxy.org/${API_URL}?_=t`,
      `https://gh-proxy.org/${ATOM_URL}?_=t`,
      `${API_URL}?_=t`,
      `${ATOM_URL}?_=t`,
    ]);
    expect(list.map(c => c.kind)).toEqual([
      'api',
      'atom',
      'api',
      'atom',
      'api',
      'atom',
    ]);
    expect(list[0].via).toBe('mirror');
    expect(list[0].label).toBe('镜像 my.mirror');
    expect(list[4].via).toBe('official');
    expect(list[4].label).toBe('GitHub 官方');
  });

  test('自动：官方优先 → 镜像兜底', () => {
    const list = buildCheckCandidates(
      'auto',
      'https://my.mirror/',
      ['https://gh-proxy.org/'],
      't',
    );
    expect(list.map(c => c.url)).toEqual([
      `${API_URL}?_=t`,
      `${ATOM_URL}?_=t`,
      `https://my.mirror/${API_URL}?_=t`,
      `https://my.mirror/${ATOM_URL}?_=t`,
      `https://gh-proxy.org/${API_URL}?_=t`,
      `https://gh-proxy.org/${ATOM_URL}?_=t`,
    ]);
  });

  test('仅官方：只有官方 API 与 Atom', () => {
    const list = buildCheckCandidates('official', 'https://my.mirror/', [], 't');
    expect(list.map(c => c.url)).toEqual([
      `${API_URL}?_=t`,
      `${ATOM_URL}?_=t`,
    ]);
  });

  test('无效自定义镜像会被忽略', () => {
    const list = buildCheckCandidates('mirror', 'http://bad/', [], 't');
    expect(list.map(c => c.url)).toEqual([
      `${API_URL}?_=t`,
      `${ATOM_URL}?_=t`,
    ]);
  });

  test('每次检查的防缓存参数不同（避免镜像缓存过期版本）', () => {
    const a = buildCheckCandidates('mirror', '', [], 'nonce-a')[0].url;
    const b = buildCheckCandidates('mirror', '', [], 'nonce-b')[0].url;
    expect(a).not.toBe(b);
    expect(appendCacheBuster('https://example.com/a?x=1', 't')).toBe(
      'https://example.com/a?x=1&_=t',
    );
    expect(appendCacheBuster('https://example.com/a', 't')).toBe(
      'https://example.com/a?_=t',
    );
  });

  test('下载候选：镜像优先 / 自动 / 仅官方', () => {
    const mirrorMode = buildDownloadCandidates(
      DIRECT_APK_URL,
      'mirror',
      'https://my.mirror/',
      ['https://gh-proxy.org/'],
      't',
    );
    expect(mirrorMode.map(c => c.url)).toEqual([
      `https://my.mirror/${DIRECT_APK_URL}?_=t`,
      `https://gh-proxy.org/${DIRECT_APK_URL}?_=t`,
      `${DIRECT_APK_URL}?_=t`,
    ]);
    expect(mirrorMode[0].label).toBe('镜像 my.mirror');
    expect(mirrorMode[2].via).toBe('official');

    const autoMode = buildDownloadCandidates(
      DIRECT_APK_URL,
      'auto',
      'https://my.mirror/',
      ['https://gh-proxy.org/'],
      't',
    );
    expect(autoMode.map(c => c.url)).toEqual([
      `${DIRECT_APK_URL}?_=t`,
      `https://my.mirror/${DIRECT_APK_URL}?_=t`,
      `https://gh-proxy.org/${DIRECT_APK_URL}?_=t`,
    ]);

    const officialMode = buildDownloadCandidates(
      DIRECT_APK_URL,
      'official',
      'https://my.mirror/',
      ['https://gh-proxy.org/'],
      't',
    );
    expect(officialMode.map(c => c.url)).toEqual([`${DIRECT_APK_URL}?_=t`]);
  });

  test('自定义镜像与内置重复时不会重复下载', () => {
    const list = buildDownloadCandidates(
      DIRECT_APK_URL,
      'mirror',
      'https://gh-proxy.org',
      ['https://gh-proxy.org/'],
      't',
    );
    expect(list.map(c => c.url)).toEqual([
      `https://gh-proxy.org/${DIRECT_APK_URL}?_=t`,
      `${DIRECT_APK_URL}?_=t`,
    ]);
  });
});

describe('解析 releases.atom', () => {
  const ATOM_XML = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">
  <title>Release notes from listen-music</title>
  <entry>
    <id>tag:github.com,2008:Repository/1/v1.2.0</id>
    <updated>2026-12-26T12:20:31Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/youwindy/listen-music/releases/tag/v1.2.0"/>
    <title>听歌 v1.2.0</title>
    <content type="html">&lt;h2&gt;听歌 v1.2.0&lt;/h2&gt;
&lt;p&gt;修复 A &amp;amp; B 问题&lt;/p&gt;
&lt;ul&gt;
&lt;li&gt;镜像加速&lt;/li&gt;
&lt;/ul&gt;</content>
    <author><name>youwindy</name></author>
  </entry>
</feed>`;

  test('提取版本、说明与约定命名的 APK 地址', () => {
    const release = parseAtomRelease(ATOM_XML);
    expect(release.tagName).toBe('v1.2.0');
    expect(release.version).toBe('1.2.0');
    expect(release.name).toBe('听歌 v1.2.0');
    expect(release.publishedAt).toBe('2026-12-26T12:20:31Z');
    expect(release.htmlUrl).toBe(
      'https://github.com/youwindy/listen-music/releases/tag/v1.2.0',
    );
    expect(release.notes).toContain('修复 A & B 问题');
    expect(release.notes).toContain('- 镜像加速');
    expect(release.notes).not.toContain('<');
    expect(release.apk).toEqual({
      name: 'listen-music-v1.2.0.apk',
      downloadUrl: DIRECT_APK_URL,
      size: 0,
    });
  });

  test('空 feed 抛「尚未发布可用版本」', () => {
    expect(() =>
      parseAtomRelease('<feed xmlns="http://www.w3.org/2005/Atom"></feed>'),
    ).toThrow('尚未发布可用版本');
  });

  test('非法内容抛数据格式异常', () => {
    expect(() => parseAtomRelease('not xml')).toThrow(
      'GitHub 返回数据格式异常',
    );
    expect(() =>
      parseAtomRelease('<feed><entry><title>没有链接</title></entry></feed>'),
    ).toThrow('缺少版本号');
  });
});

type MockReply = { status?: number; body: string };

function installFetch(
  handler: (url: string, init: Record<string, unknown> | undefined) => MockReply,
) {
  const fn = jest.fn(
    async (input: unknown, init?: Record<string, unknown>) => {
      const url =
        typeof input === 'string' ? input : String((input as { url?: string })?.url ?? input);
      const reply = handler(url, init);
      const status = reply.status ?? 200;
      return {
        ok: status >= 200 && status < 300,
        status,
        text: async () => reply.body,
      };
    },
  );
  globalThis.fetch = fn as unknown as typeof fetch;
  return fn;
}

function apiPayload(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    tag_name: 'v1.2.0',
    name: '听歌 v1.2.0',
    body: '更新说明',
    html_url: 'https://github.com/youwindy/listen-music/releases/tag/v1.2.0',
    published_at: '2026-12-26T10:00:00Z',
    assets: [
      {
        name: 'listen-music-v1.2.0.apk',
        browser_download_url: DIRECT_APK_URL,
        size: 1000,
      },
    ],
    ...overrides,
  });
}

const ATOM_OK = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <updated>2026-12-26T12:20:31Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/youwindy/listen-music/releases/tag/v1.2.0"/>
    <title>听歌 v1.2.0</title>
    <content type="html">&lt;p&gt;更新说明&lt;/p&gt;</content>
  </entry>
</feed>`;

describe('checkForUpdate 请求 GitHub / 镜像', () => {
  const originalFetch = globalThis.fetch;
  const API_T = `${API_URL}?_=t`;
  const ATOM_T = `${ATOM_URL}?_=t`;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  test('仅官方：API 成功时携带正确请求头', async () => {
    const fn = installFetch(url => {
      expect(url).toBe(API_T);
      return { status: 200, body: apiPayload() };
    });
    const result = await checkForUpdate('1.1.0', {
      sourceMode: 'official',
      cacheNonce: 't',
    });
    expect(result.currentVersion).toBe('1.1.0');
    expect(result.latest.version).toBe('1.2.0');
    expect(result.newer).toBe(true);
    expect(result.hasUpdate).toBe(true);
    expect(result.via).toBe('official');
    expect(result.sourceLabel).toBe('GitHub 官方');

    expect(fn).toHaveBeenCalledTimes(1);
    const [url, init] = fn.mock.calls[0];
    expect(url).toBe(API_T);
    const headers = init?.headers as Record<string, string>;
    expect(headers['Accept']).toBe('application/vnd.github+json');
    expect(headers['User-Agent']).toBe('listen-music-android');
    expect(headers['X-GitHub-Api-Version']).toBe('2022-11-28');
  });

  test('仅官方：API 被限流时回退 releases.atom', async () => {
    const fn = installFetch(url => {
      if (url === API_T) {
        return { status: 403, body: '{"message":"API rate limit exceeded"}' };
      }
      if (url === ATOM_T) {
        return { status: 200, body: ATOM_OK };
      }
      return { status: 404, body: 'not found' };
    });
    const result = await checkForUpdate('1.1.0', {
      sourceMode: 'official',
      cacheNonce: 't',
    });
    expect(result.newer).toBe(true);
    expect(result.hasUpdate).toBe(true);
    expect(result.latest.version).toBe('1.2.0');
    expect(result.latest.apk?.downloadUrl).toBe(DIRECT_APK_URL);
    expect(result.via).toBe('official');
    expect(result.sourceLabel).toBe('GitHub 官方');
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn.mock.calls[1][0]).toBe(ATOM_T);
  });

  test('自动：官方 API 失败后先走官方 Atom，不请求镜像', async () => {
    const fn = installFetch(url =>
      url === API_T
        ? { status: 403, body: '' }
        : url === ATOM_T
          ? { status: 200, body: ATOM_OK }
          : { status: 500, body: '' },
    );
    const result = await checkForUpdate('1.1.0', {
      sourceMode: 'auto',
      customMirror: 'https://my.mirror/',
      builtInMirrors: ['https://gh-proxy.org/'],
      cacheNonce: 't',
    });
    expect(result.via).toBe('official');
    expect(fn.mock.calls.map(c => c[0])).toEqual([API_T, ATOM_T]);
  });

  test('官方 API 404（尚未发布）直接抛出且不请求镜像', async () => {
    const fn = installFetch(() => ({
      status: 404,
      body: '{"message":"Not Found"}',
    }));
    await expect(
      checkForUpdate('1.1.0', {
        sourceMode: 'mirror',
        builtInMirrors: [],
        cacheNonce: 't',
      }),
    ).rejects.toThrow('尚未发布可用版本');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  test('仅官方：API 与 Atom 均限流时给出友好提示', async () => {
    installFetch(() => ({ status: 429, body: 'too many requests' }));
    await expect(
      checkForUpdate('1.1.0', { sourceMode: 'official', cacheNonce: 't' }),
    ).rejects.toThrow('GitHub 接口请求过于频繁，请稍后重试');
  });

  test('镜像优先：自定义镜像 API 成功时无需访问官方', async () => {
    const mirrorApi = `https://my.mirror/${API_T}`;
    const fn = installFetch(url => {
      if (url === mirrorApi) {
        return { status: 200, body: apiPayload() };
      }
      return { status: 500, body: '' };
    });
    const result = await checkForUpdate('1.1.0', {
      sourceMode: 'mirror',
      customMirror: 'https://my.mirror/',
      builtInMirrors: [],
      cacheNonce: 't',
    });
    expect(result.via).toBe('mirror');
    expect(result.sourceLabel).toBe('镜像 my.mirror');
    expect(result.latest.version).toBe('1.2.0');
    expect(result.hasUpdate).toBe(true);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn.mock.calls[0][0]).toBe(mirrorApi);
  });

  test('镜像优先：镜像 API 失败后使用镜像 releases.atom', async () => {
    const mirrorApi = `https://my.mirror/${API_T}`;
    const mirrorAtom = `https://my.mirror/${ATOM_T}`;
    const fn = installFetch(url => {
      if (url === mirrorApi) {
        return { status: 403, body: '' };
      }
      if (url === mirrorAtom) {
        return { status: 200, body: ATOM_OK };
      }
      return { status: 500, body: '' };
    });
    const result = await checkForUpdate('1.1.0', {
      sourceMode: 'mirror',
      customMirror: 'https://my.mirror/',
      builtInMirrors: [],
      cacheNonce: 't',
    });
    expect(result.via).toBe('mirror');
    expect(result.sourceLabel).toBe('镜像 my.mirror');
    expect(result.latest.notes).toContain('更新说明');
    expect(fn.mock.calls.map(c => c[0])).toEqual([mirrorApi, mirrorAtom]);
  });

  test('镜像优先：镜像全部失败时回退官方 API', async () => {
    const fn = installFetch(url => {
      if (url.startsWith('https://my.mirror/')) {
        return { status: 500, body: '' };
      }
      if (url === API_T) {
        return { status: 200, body: apiPayload() };
      }
      return { status: 500, body: '' };
    });
    const result = await checkForUpdate('1.1.0', {
      sourceMode: 'mirror',
      customMirror: 'https://my.mirror/',
      builtInMirrors: [],
      cacheNonce: 't',
    });
    expect(result.via).toBe('official');
    expect(result.sourceLabel).toBe('GitHub 官方');
    expect(fn.mock.calls.map(c => c[0])).toEqual([
      `https://my.mirror/${API_T}`,
      `https://my.mirror/${ATOM_T}`,
      API_T,
    ]);
  });

  test('镜像优先：无效自定义镜像被跳过，直接使用内置镜像', async () => {
    const fn = installFetch(url => {
      if (url.startsWith('https://gh-proxy.org/')) {
        return { status: 200, body: apiPayload() };
      }
      return { status: 500, body: '' };
    });
    const result = await checkForUpdate('1.1.0', {
      sourceMode: 'mirror',
      customMirror: 'http://bad-mirror.example/',
      builtInMirrors: ['https://gh-proxy.org/'],
      cacheNonce: 't',
    });
    expect(result.via).toBe('mirror');
    expect(result.sourceLabel).toBe('镜像 gh-proxy.org');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn.mock.calls[0][0]).toBe(`https://gh-proxy.org/${API_T}`);
  });

  test('版本相同 / 更低时无需更新', async () => {
    installFetch(() => ({
      status: 200,
      body: apiPayload({ tag_name: 'v1.1.0' }),
    }));
    const result = await checkForUpdate('1.1.0', {
      sourceMode: 'official',
      cacheNonce: 't',
    });
    expect(result.newer).toBe(false);
    expect(result.hasUpdate).toBe(false);
  });

  test('版本更高但没有 APK 附件时 newer=true, hasUpdate=false', async () => {
    installFetch(() => ({
      status: 200,
      body: apiPayload({ tag_name: 'v1.3.0', assets: [] }),
    }));
    const result = await checkForUpdate('1.1.0', {
      sourceMode: 'official',
      cacheNonce: 't',
    });
    expect(result.newer).toBe(true);
    expect(result.hasUpdate).toBe(false);
    expect(result.latest.apk).toBeNull();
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
