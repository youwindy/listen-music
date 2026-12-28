import { DEFAULT_METING_API } from '../src/config';
import {
  buildMetingUrl,
  metingApiCandidates,
  normalizeMetingApiUrl,
} from '../src/api/metingUrl';
import * as meting from '../src/api/meting';

let mockMetingApi = DEFAULT_METING_API;

jest.mock('../src/store/settingsStore', () => ({
  useSettingsStore: {
    getState: () => ({ metingApi: mockMetingApi, provider: 'auto' }),
  },
}));

const BACKUP = 'https://api.injahow.cn/meting';

function setMetingApi(value: string) {
  mockMetingApi = value;
}

type MockResponse = {
  status: number;
  text?: string;
  location?: string;
  url?: string;
  contentType?: string;
};

const mockFetch = jest.fn<Promise<unknown>, [string, RequestInit?]>();

function makeResponse(spec: MockResponse) {
  const headers = new Map<string, string>();
  if (spec.contentType) {
    headers.set('content-type', spec.contentType);
  }
  if (spec.location) {
    headers.set('location', spec.location);
  }
  return {
    status: spec.status,
    ok: spec.status >= 200 && spec.status < 300,
    headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
    text: async () => spec.text ?? '',
    url: spec.url ?? '',
  };
}

function mockUrls(): string[] {
  return mockFetch.mock.calls.map(call => call[0]);
}

const realFetch = globalThis.fetch;

beforeAll(() => {
  (globalThis as unknown as { fetch: typeof fetch }).fetch =
    mockFetch as unknown as typeof fetch;
});

afterAll(() => {
  (globalThis as unknown as { fetch: typeof fetch }).fetch = realFetch;
});

beforeEach(() => {
  mockFetch.mockReset();
  meting.resetMetingRuntimeState();
  mockMetingApi = DEFAULT_METING_API;
});

describe('Meting 地址与候选', () => {
  test('normalizeMetingApiUrl：http 升级 https、去末尾斜杠、主机转小写，非法值回落空串', () => {
    expect(normalizeMetingApiUrl('http://Music.Example.com/meting/api///')).toBe(
      'https://music.example.com/meting/api',
    );
    expect(normalizeMetingApiUrl(' https://met.liiiu.cn/meting/api/ ')).toBe(
      'https://met.liiiu.cn/meting/api',
    );
    expect(normalizeMetingApiUrl('https://example.com:8443/api')).toBe(
      'https://example.com:8443/api',
    );
    expect(normalizeMetingApiUrl('')).toBe('');
    expect(normalizeMetingApiUrl('ftp://example.com/api')).toBe('');
    expect(normalizeMetingApiUrl('https://example.com/has space/api')).toBe('');
    expect(normalizeMetingApiUrl('https://example.com/api?x=1')).toBe('');
    expect(normalizeMetingApiUrl('not a url')).toBe('');
  });

  test('metingApiCandidates：默认地址附带内置备用；自定义地址只用自己的地址', () => {
    expect(metingApiCandidates(DEFAULT_METING_API)).toEqual([
      DEFAULT_METING_API,
      BACKUP,
    ]);
    expect(metingApiCandidates('')).toEqual([DEFAULT_METING_API, BACKUP]);
    expect(metingApiCandidates('http://api.injahow.cn/meting/')).toEqual([
      BACKUP,
    ]);
    expect(metingApiCandidates('https://custom.example/api/')).toEqual([
      'https://custom.example/api',
    ]);
  });

  test('buildMetingUrl：拼接 server / type / id 并正确编码，兼容已有查询参数', () => {
    expect(
      buildMetingUrl('https://x.example/api', 'netease', 'url', 'a b&c'),
    ).toBe('https://x.example/api?server=netease&type=url&id=a%20b%26c');
    expect(
      buildMetingUrl('https://x.example/api?token=1', 'tencent', 'playlist', '123'),
    ).toBe(
      'https://x.example/api?token=1&server=tencent&type=playlist&id=123',
    );
  });
});

describe('loadPlaylist', () => {
  test('映射 title/author 字段、从 url 解析 ID、封面 http 升级 https，并跳过无效条目', async () => {
    mockFetch.mockResolvedValueOnce(
      makeResponse({
        status: 200,
        contentType: 'application/json; charset=UTF-8',
        text: JSON.stringify([
          {
            title: '屋顶',
            author: '周杰伦 / 温岚 / 吴宗宪',
            pic: 'http://p2.music.126.net/abc.jpg',
            url: 'https://met.liiiu.cn:443/meting/api?server=netease&type=url&id=5257138',
            lrc: 'https://met.liiiu.cn:443/meting/api?server=netease&type=lrc&id=5257138',
          },
          { title: 'M&E', author: 'M&E' },
          { author: '只有歌手', url: 'https://x/api?type=url&id=9' },
          {
            title: '无 ID 歌',
            author: '某歌手',
            url: 'https://x/api?type=url',
          },
        ]),
      }),
    );

    const result = await meting.loadPlaylist('3778678', 'netease');
    expect(result.info.id).toBe('3778678');
    expect(result.info.source).toBe('meting');
    expect(result.info.name).toBe('网易云歌单 3778678');
    expect(result.info.trackCount).toBe(1);
    expect(result.info.tracks).toEqual([
      {
        key: 'meting:netease:5257138',
        id: 'netease:5257138',
        urlId: '5257138',
        lyricId: '5257138',
        picId: '',
        source: 'meting',
        name: '屋顶',
        artists: ['周杰伦', '温岚', '吴宗宪'],
        album: '',
        duration: 0,
        cover: 'https://p2.music.126.net/abc.jpg',
        metingServer: 'netease',
      },
    ]);
    expect(result.invalid).toEqual([
      { name: 'M&E', artists: ['M&E'], reason: '缺少歌曲 ID' },
      { name: '未知歌曲', artists: ['只有歌手'], reason: '缺少歌曲名称' },
      { name: '无 ID 歌', artists: ['某歌手'], reason: '缺少歌曲 ID' },
    ]);
    expect(mockUrls()[0]).toBe(
      `${DEFAULT_METING_API}?server=netease&type=playlist&id=3778678`,
    );
  });

  test('兼容 name/artist + songmid（QQ）字段并保留 picId', async () => {
    mockFetch.mockResolvedValueOnce(
      makeResponse({
        status: 200,
        text: JSON.stringify([
          {
            name: '雾雨一夜',
            artist: 'MISFITS文咏曜/法宝',
            pic: 'https://y.gtimg.cn/music/photo_new/T002R300x300M000002MWx8X1YOeA0.jpg',
            url: 'https://api.injahow.cn/meting/?server=tencent&type=url&id=004EALe94Pdesa',
            lrc: 'https://api.injahow.cn/meting/?server=tencent&type=lrc&id=004EALe94Pdesa',
            songmid: '004EALe94Pdesa',
          },
        ]),
      }),
    );
    const result = await meting.loadPlaylist('7011264340', 'tencent');
    expect(result.invalid).toEqual([]);
    expect(result.info.name).toBe('QQ 音乐歌单 7011264340');
    expect(result.info.tracks[0]).toMatchObject({
      key: 'meting:tencent:004EALe94Pdesa',
      id: 'tencent:004EALe94Pdesa',
      urlId: '004EALe94Pdesa',
      source: 'meting',
      metingServer: 'tencent',
      artists: ['MISFITS文咏曜', '法宝'],
      cover:
        'https://y.gtimg.cn/music/photo_new/T002R300x300M000002MWx8X1YOeA0.jpg',
    });
    expect(mockUrls()[0]).toBe(
      `${DEFAULT_METING_API}?server=tencent&type=playlist&id=7011264340`,
    );
  });

  test('默认主地址失败时自动切换到内置备用地址；冷却后优先使用备用地址', async () => {
    const playlist = JSON.stringify([{ name: 'A', artist: 'B', url: '?id=1' }]);
    mockFetch
      .mockResolvedValueOnce(makeResponse({ status: 500, text: 'error' }))
      .mockResolvedValueOnce(makeResponse({ status: 200, text: playlist }));

    const first = await meting.loadPlaylist('42', 'netease');
    expect(first.info.tracks).toHaveLength(1);
    expect(mockUrls()).toEqual([
      `${DEFAULT_METING_API}?server=netease&type=playlist&id=42`,
      `${BACKUP}?server=netease&type=playlist&id=42`,
    ]);

    // 主地址进入 5 分钟冷却：下一次直接请求备用地址（只发一次请求）
    mockFetch.mockReset();
    mockFetch.mockResolvedValueOnce(makeResponse({ status: 200, text: playlist }));
    await meting.loadPlaylist('43', 'netease');
    expect(mockUrls()).toEqual([
      `${BACKUP}?server=netease&type=playlist&id=43`,
    ]);
  });

  test('Meting 返回错误对象（HTTP 200）时切换候选，最终抛出可读错误', async () => {
    setMetingApi('https://only.example/api');
    mockFetch.mockResolvedValueOnce(
      makeResponse({
        status: 200,
        text: JSON.stringify({
          status: 400,
          message: 'server 参数不合法',
          param: { server: 'tencent', type: 'search', id: 'x' },
        }),
      }),
    );
    await expect(meting.loadPlaylist('1', 'tencent')).rejects.toThrow(
      'server 参数不合法',
    );

    mockFetch.mockReset();
    mockFetch.mockResolvedValueOnce(
      makeResponse({ status: 200, text: JSON.stringify({ error: 'unknown type' }) }),
    );
    await expect(meting.loadPlaylist('1', 'netease')).rejects.toThrow(
      'unknown type',
    );
  });

  test('HTML 拦截页（WAF）与 468 状态给出明确提示；所有候选失败时汇总抛出', async () => {
    setMetingApi('https://waf.example/api');
    mockFetch.mockResolvedValueOnce(
      makeResponse({ status: 200, text: '<!DOCTYPE html><html>challenge</html>' }),
    );
    await expect(meting.loadPlaylist('1', 'netease')).rejects.toThrow(
      '网页而不是数据',
    );

    mockFetch.mockReset();
    mockFetch.mockResolvedValueOnce(makeResponse({ status: 468, text: '' }));
    await expect(meting.loadPlaylist('1', 'netease')).rejects.toThrow(
      '请求失败 (468)',
    );
  });

  test('歌单返回非数组或空响应时报错', async () => {
    setMetingApi('https://only.example/api');
    mockFetch.mockResolvedValueOnce(
      makeResponse({ status: 200, text: JSON.stringify({ ok: true }) }),
    );
    await expect(meting.loadPlaylist('1', 'netease')).rejects.toThrow(
      '格式异常',
    );

    mockFetch.mockReset();
    mockFetch.mockResolvedValueOnce(makeResponse({ status: 200, text: '   ' }));
    await expect(meting.loadPlaylist('1', 'netease')).rejects.toThrow(
      '空响应',
    );
  });
});

describe('getSongUrl（type=url）', () => {
  test('网易云 302 Location 直接使用并缓存；请求使用手动重定向', async () => {
    const audio =
      'https://m801.music.126.net/20261229/abc.mp3?vuutv=xyz';
    mockFetch.mockResolvedValueOnce(
      makeResponse({ status: 302, location: audio }),
    );

    const url = await meting.getSongUrl({
      urlId: '5257138',
      metingServer: 'netease',
    });
    expect(url).toBe(audio);
    expect(mockUrls()[0]).toBe(
      `${DEFAULT_METING_API}?server=netease&type=url&id=5257138`,
    );
    expect(
      (mockFetch.mock.calls[0][1] as { redirect?: string } | undefined)
        ?.redirect,
    ).toBe('manual');

    // 4 分钟缓存命中：不再请求
    mockFetch.mockClear();
    const again = await meting.getSongUrl({
      urlId: '5257138',
      metingServer: 'netease',
    });
    expect(again).toBe(audio);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  test('QQ 空响应或跳到 CDN 根路径都视为无可用地址，并对该平台冷却', async () => {
    mockFetch
      .mockResolvedValueOnce(makeResponse({ status: 200, text: '', contentType: 'text/html; charset=UTF-8' }))
      .mockResolvedValueOnce(makeResponse({ status: 200, text: '', contentType: 'text/html; charset=UTF-8' }));
    const first = await meting.getSongUrl({
      urlId: '004EALe94Pdesa',
      metingServer: 'tencent',
    });
    expect(first).toBeNull();
    expect(mockFetch).toHaveBeenCalledTimes(2);

    // 冷却期内直接返回 null，不再发请求
    mockFetch.mockClear();
    const second = await meting.getSongUrl({
      urlId: '000o3Ay7339Lf4',
      metingServer: 'tencent',
    });
    expect(second).toBeNull();
    expect(mockFetch).not.toHaveBeenCalled();

    // 网易云不受 QQ 平台冷却影响
    mockFetch.mockResolvedValueOnce(
      makeResponse({ status: 302, location: 'https://m801.music.126.net/a.mp3' }),
    );
    expect(
      await meting.getSongUrl({ urlId: '1', metingServer: 'netease' }),
    ).toBe('https://m801.music.126.net/a.mp3');
  });

  test('跳转到 aqqmusic 根路径视为无效；force 重试可绕过冷却重新请求', async () => {
    setMetingApi('https://only.example/api');
    mockFetch.mockResolvedValueOnce(
      makeResponse({ status: 302, location: 'https://aqqmusic.tc.qq.com/' }),
    );
    expect(
      await meting.getSongUrl({ urlId: 'mid1', metingServer: 'tencent' }),
    ).toBeNull();

    mockFetch.mockClear();
    mockFetch.mockResolvedValueOnce(
      makeResponse({
        status: 302,
        location: 'https://isure.stream.qqmusic.qq.com/mid1.mp3',
      }),
    );
    expect(
      await meting.getSongUrl(
        { urlId: 'mid1', metingServer: 'tencent' },
        320,
        true,
      ),
    ).toBe('https://isure.stream.qqmusic.qq.com/mid1.mp3');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  test('全部候选地址都在冷却时直接返回 null，不再发起请求；冷却后自动恢复', async () => {
    mockFetch.mockResolvedValue(makeResponse({ status: 500, text: '' }));
    await expect(
      meting.getSongUrl({ urlId: '1', metingServer: 'netease' }),
    ).resolves.toBeNull();
    expect(mockFetch).toHaveBeenCalledTimes(2);

    mockFetch.mockClear();
    await expect(
      meting.getSongUrl({ urlId: '2', metingServer: 'netease' }),
    ).resolves.toBeNull();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  test('主地址 500 时尝试备用地址取播放地址', async () => {
    mockFetch
      .mockResolvedValueOnce(makeResponse({ status: 500, text: '' }))
      .mockResolvedValueOnce(
        makeResponse({
          status: 302,
          location: 'https://m801.music.126.net/backup.mp3',
        }),
      );
    const url = await meting.getSongUrl({
      urlId: '99',
      metingServer: 'netease',
    });
    expect(url).toBe('https://m801.music.126.net/backup.mp3');
    expect(mockUrls()[1]).toBe(
      `${BACKUP}?server=netease&type=url&id=99`,
    );
  });
});

describe('getLyric / getPicUrl / ping', () => {
  test('歌词直接返回纯文本 LRC；错误对象时切换备用地址；兼容 JSON {lyric,tlyric}', async () => {
    mockFetch.mockResolvedValueOnce(
      makeResponse({
        status: 200,
        contentType: 'text/plain; charset=UTF-8',
        text: '[00:00.00] 作曲 : 周杰伦\n[00:23.97]半夜睡不着觉',
      }),
    );
    expect(
      await meting.getLyric({ lyricId: '5257138', metingServer: 'netease' }),
    ).toEqual({
      lrc: '[00:00.00] 作曲 : 周杰伦\n[00:23.97]半夜睡不着觉',
      translation: '',
    });

    meting.resetMetingRuntimeState();
    mockFetch.mockReset();
    mockFetch
      .mockResolvedValueOnce(
        makeResponse({ status: 200, text: '{"error":"unknown song"}' }),
      )
      .mockResolvedValueOnce(
        makeResponse({ status: 200, text: '词：文咏曜\n曲：文咏曜' }),
      );
    expect(
      await meting.getLyric({
        lyricId: '004EALe94Pdesa',
        metingServer: 'tencent',
      }),
    ).toEqual({ lrc: '词：文咏曜\n曲：文咏曜', translation: '' });
    expect(mockUrls()[1]).toBe(
      `${BACKUP}?server=tencent&type=lrc&id=004EALe94Pdesa`,
    );

    meting.resetMetingRuntimeState();
    mockFetch.mockReset();
    mockFetch.mockResolvedValueOnce(
      makeResponse({
        status: 200,
        text: JSON.stringify({ lyric: '[00:01.00]hello', tlyric: '[00:01.00]你好' }),
      }),
    );
    expect(
      await meting.getLyric({ lyricId: '77', metingServer: 'netease' }),
    ).toEqual({ lrc: '[00:01.00]hello', translation: '[00:01.00]你好' });
  });

  test('歌词全部失败时抛出错误（由门面回退平台直连）', async () => {
    setMetingApi('https://only.example/api');
    mockFetch.mockResolvedValue(
      makeResponse({ status: 200, text: '{"error":"unknown song"}' }),
    );
    await expect(
      meting.getLyric({ lyricId: '1', metingServer: 'netease' }),
    ).rejects.toThrow('unknown song');
  });

  test('封面：type=pic 302 跳转并把网易云 param=90y90 升级为 400y400；主地址 500 时使用备用', async () => {
    mockFetch
      .mockResolvedValueOnce(makeResponse({ status: 500, text: '' }))
      .mockResolvedValueOnce(
        makeResponse({
          status: 302,
          location: 'https://p3.music.126.net/abc.jpg?param=90y90',
        }),
      );
    const url = await meting.getPicUrl({
      picId: '109951174509404446',
      metingServer: 'netease',
    });
    expect(url).toBe('https://p3.music.126.net/abc.jpg?param=400y400');
    expect(mockUrls()).toEqual([
      `${DEFAULT_METING_API}?server=netease&type=pic&id=109951174509404446`,
      `${BACKUP}?server=netease&type=pic&id=109951174509404446`,
    ]);
  });

  test('ping：主地址成功时返回延迟与主机；失败时自动尝试备用并标注已切换', async () => {
    mockFetch.mockResolvedValueOnce(
      makeResponse({
        status: 200,
        text: JSON.stringify([{ title: '屋顶', url: '?id=1' }]),
      }),
    );
    const ok = await meting.ping();
    expect(ok.ok).toBe(true);
    expect(ok.message).toContain('met.liiiu.cn');
    expect(ok.message).toContain('延迟');
    expect(ok.message).not.toContain('备用');

    meting.resetMetingRuntimeState();
    mockFetch.mockReset();
    mockFetch
      .mockResolvedValueOnce(makeResponse({ status: 500, text: '' }))
      .mockResolvedValueOnce(
        makeResponse({
          status: 200,
          text: JSON.stringify([{ name: '屋顶', url: '?id=1' }]),
        }),
      );
    const backup = await meting.ping();
    expect(backup.ok).toBe(true);
    expect(backup.message).toContain('api.injahow.cn');
    expect(backup.message).toContain('主地址不可用');
  });

  test('ping：全部失败时返回 ok=false 并汇总各地址错误', async () => {
    mockFetch.mockResolvedValue(
      makeResponse({ status: 500, text: 'Internal Server Error' }),
    );
    const r = await meting.ping();
    expect(r.ok).toBe(false);
    expect(r.message).toContain('met.liiiu.cn');
    expect(r.message).toContain('api.injahow.cn');
    expect(r.message).toContain('(500)');
  });
});
