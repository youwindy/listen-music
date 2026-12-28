import type { PlaylistInfo, Track } from '../src/types';
import type { ProviderMode } from '../src/config';

let mockProvider: ProviderMode = 'auto';

jest.mock('../src/store/settingsStore', () => ({
  useSettingsStore: { getState: () => ({ provider: mockProvider }) },
}));
jest.mock('../src/api/qq', () => ({
  searchSongs: jest.fn(),
  getFreeSongUrl: jest.fn(),
  getSongUrl: jest.fn(),
  getPlaylist: jest.fn(),
  getHotChart: jest.fn(),
  getLyric: jest.fn(),
  getPicUrl: jest.fn(),
  ping: jest.fn(),
}));
jest.mock('../src/api/netease', () => ({
  SEARCH_PAGE_SIZE: 20,
  searchSongs: jest.fn(),
  getPlaylist: jest.fn(),
  getSongUrl: jest.fn(),
  getLyric: jest.fn(),
  getPicUrl: jest.fn(),
  ping: jest.fn(),
}));
jest.mock('../src/api/bilibili', () => ({
  searchSongs: jest.fn(),
  getSongUrl: jest.fn(),
  getLyric: jest.fn(),
  ping: jest.fn(),
}));
jest.mock('../src/api/meting', () => ({
  loadPlaylist: jest.fn(),
  getSongUrl: jest.fn(),
  getLyric: jest.fn(),
  getPicUrl: jest.fn(),
  ping: jest.fn(),
}));

type IndexModule = typeof import('../src/api/index');
type ApiMocks = {
  qq: Record<
    | 'searchSongs'
    | 'getFreeSongUrl'
    | 'getSongUrl'
    | 'getPlaylist'
    | 'getHotChart'
    | 'getLyric'
    | 'getPicUrl'
    | 'ping',
    jest.Mock
  >;
  nt: Record<
    | 'searchSongs'
    | 'getPlaylist'
    | 'getSongUrl'
    | 'getLyric'
    | 'getPicUrl'
    | 'ping',
    jest.Mock
  >;
  bb: Record<
    'searchSongs' | 'getSongUrl' | 'getLyric' | 'ping',
    jest.Mock
  >;
  meting: Record<
    'loadPlaylist' | 'getSongUrl' | 'getLyric' | 'getPicUrl' | 'ping',
    jest.Mock
  >;
};

function loadAll(): { api: IndexModule } & ApiMocks {
  jest.resetModules();
  const api = require('../src/api/index') as IndexModule;
  return {
    api,
    qq: require('../src/api/qq'),
    nt: require('../src/api/netease'),
    bb: require('../src/api/bilibili'),
    meting: require('../src/api/meting'),
  };
}

function track(
  source: Track['source'],
  id: string,
  extra: Partial<Track> = {},
): Track {
  return {
    key: `${source}:${id}`,
    id,
    urlId: id,
    lyricId: id,
    picId: '',
    source,
    name: '歌曲1',
    artists: ['歌手'],
    album: '',
    duration: 180_000,
    ...extra,
  };
}

beforeEach(() => {
  mockProvider = 'auto';
});

describe('搜索兜底顺序（QQ → 网易云 → B 站）', () => {
  test('auto：QQ 失败、网易云失败时用 B 站搜索兜底；5 分钟内再次搜索跳过 QQ', async () => {
    const { api, qq, nt, bb } = loadAll();
    const bili = [track('bilibili', 'BV1xx')];
    qq.searchSongs.mockRejectedValue(new Error('qq down'));
    nt.searchSongs.mockRejectedValue(new Error('nt down'));
    bb.searchSongs.mockResolvedValue(bili);

    await expect(api.searchSongs('周杰伦', 1)).resolves.toEqual(bili);
    expect(qq.searchSongs).toHaveBeenCalledTimes(1);
    expect(nt.searchSongs).toHaveBeenCalledTimes(1);
    expect(bb.searchSongs).toHaveBeenCalledWith('周杰伦', 1, 20);

    qq.searchSongs.mockClear();
    nt.searchSongs.mockClear();
    bb.searchSongs.mockClear();
    nt.searchSongs.mockRejectedValue(new Error('nt down'));
    bb.searchSongs.mockResolvedValue(bili);
    await expect(api.searchSongs('林俊杰', 1)).resolves.toEqual(bili);
    expect(qq.searchSongs).not.toHaveBeenCalled();
    expect(bb.searchSongs).toHaveBeenCalledTimes(1);
  });

  test('auto：QQ 首页为空时用网易云确认，网易云有结果则不调用 B 站', async () => {
    const { api, qq, nt, bb } = loadAll();
    const ntList = [track('netease', '1')];
    qq.searchSongs.mockResolvedValue([]);
    nt.searchSongs.mockResolvedValue(ntList);

    await expect(api.searchSongs('晴天', 1)).resolves.toEqual(ntList);
    expect(bb.searchSongs).not.toHaveBeenCalled();
  });

  test('auto：QQ 与网易云首页都为空时最终用 B 站兜底', async () => {
    const { api, qq, nt, bb } = loadAll();
    const bili = [track('bilibili', 'BV2')];
    qq.searchSongs.mockResolvedValue([]);
    nt.searchSongs.mockResolvedValue([]);
    bb.searchSongs.mockResolvedValue(bili);

    await expect(api.searchSongs('不存在', 1)).resolves.toEqual(bili);
    expect(bb.searchSongs).toHaveBeenCalledTimes(1);
  });

  test('翻页失败不混入其它来源结果；显式通道不额外兜底', async () => {
    const { api, qq, nt, bb } = loadAll();
    qq.searchSongs.mockResolvedValue([track('qq', 'p1')]);
    await api.searchSongs('周杰伦', 1);
    qq.searchSongs.mockRejectedValueOnce(new Error('page2 failed'));
    await expect(api.searchSongs('周杰伦', 2)).rejects.toThrow('page2 failed');
    expect(nt.searchSongs).not.toHaveBeenCalled();
    expect(bb.searchSongs).not.toHaveBeenCalled();

    mockProvider = 'qq';
    const explicit = loadAll();
    explicit.qq.searchSongs.mockRejectedValue(new Error('qq only failed'));
    await expect(explicit.api.searchSongs('周杰伦', 1)).rejects.toThrow(
      'qq only failed',
    );
    expect(explicit.nt.searchSongs).not.toHaveBeenCalled();
    expect(explicit.bb.searchSongs).not.toHaveBeenCalled();
  });
});

describe('播放地址：Meting 优先 → 原平台直连 → B 站兜底', () => {
  test('auto：网易云歌曲先试 Meting，成功则不请求网易云直连', async () => {
    const { api, nt, meting, bb } = loadAll();
    meting.getSongUrl.mockResolvedValue('https://meting.test/1.mp3');
    const t = track('netease', '5257138');
    await expect(api.getSongUrl(t)).resolves.toBe('https://meting.test/1.mp3');
    expect(meting.getSongUrl).toHaveBeenCalledWith(
      { urlId: '5257138', metingServer: 'netease' },
      320,
      false,
      { timeoutMs: 6000 },
    );
    expect(nt.getSongUrl).not.toHaveBeenCalled();
    expect(bb.searchSongs).not.toHaveBeenCalled();
  });

  test('auto：Meting 无地址时回退网易云直连；再失败用 B 站同名兜底', async () => {
    const { api, nt, meting, bb } = loadAll();
    const t = track('netease', '1');
    meting.getSongUrl.mockResolvedValue(null);
    nt.getSongUrl.mockResolvedValue('https://nt.test/1.mp3');
    await expect(api.getSongUrl(t)).resolves.toBe('https://nt.test/1.mp3');
    expect(nt.getSongUrl).toHaveBeenCalledWith(t, 320, false);

    nt.getSongUrl.mockResolvedValue(null);
    bb.searchSongs.mockResolvedValue([track('bilibili', 'BVx', { key: 'bilibili:BVx' })]);
    bb.getSongUrl.mockResolvedValue('https://bili.test/audio.m4s');
    await expect(api.getSongUrl(t)).resolves.toBe('https://bili.test/audio.m4s');
    expect(bb.getSongUrl).toHaveBeenCalledWith({ urlId: 'BVx' }, 320, false);
  });

  test('auto：QQ 歌曲先试 Meting（tencent），Meting 不可用再走 vkey / 原流程', async () => {
    const { api, qq, meting, bb } = loadAll();
    const t = track('qq', '004EALe94Pdesa');
    meting.getSongUrl.mockResolvedValue(null);
    qq.getFreeSongUrl.mockResolvedValue('https://qq.test/free.mp3');
    await expect(api.getSongUrl(t)).resolves.toBe('https://qq.test/free.mp3');
    expect(meting.getSongUrl).toHaveBeenCalledWith(
      { urlId: '004EALe94Pdesa', metingServer: 'tencent' },
      320,
      false,
      { timeoutMs: 6000 },
    );
    expect(qq.getFreeSongUrl).toHaveBeenCalledWith(t, false);
    expect(bb.searchSongs).not.toHaveBeenCalled();
  });

  test('meting 歌单曲目：Meting → 原平台直连（按 server）→ B 站兜底', async () => {
    const { api, meting, nt, qq, bb } = loadAll();
    mockProvider = 'meting';
    const ntTrack = track('meting', 'netease:123', {
      urlId: '123',
      metingServer: 'netease',
    });
    meting.getSongUrl.mockResolvedValue(null);
    nt.getSongUrl.mockResolvedValue('https://nt.test/123.mp3');
    await expect(api.getSongUrl(ntTrack)).resolves.toBe(
      'https://nt.test/123.mp3',
    );
    expect(meting.getSongUrl).toHaveBeenCalledWith(
      { urlId: '123', metingServer: 'netease' },
      320,
      false,
      { timeoutMs: 12000 },
    );
    expect(nt.getSongUrl).toHaveBeenCalledWith({ urlId: '123' }, 320, false);

    const qqTrack = track('meting', 'tencent:mid1', {
      urlId: 'mid1',
      metingServer: 'tencent',
    });
    meting.getSongUrl.mockRejectedValue(new Error('meting down'));
    qq.getSongUrl.mockResolvedValue('https://qq.test/mid1.mp3');
    await expect(api.getSongUrl(qqTrack)).resolves.toBe(
      'https://qq.test/mid1.mp3',
    );
    expect(qq.getSongUrl).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'qq', urlId: 'mid1' }),
      320,
      false,
    );

    qq.getSongUrl.mockResolvedValue(null);
    bb.searchSongs.mockResolvedValue([track('bilibili', 'BVm')]);
    bb.getSongUrl.mockResolvedValue('https://bili.test/mid1.m4s');
    await expect(api.getSongUrl(qqTrack)).resolves.toBe(
      'https://bili.test/mid1.m4s',
    );
  });

  test('试听地址识别：网易云 jd-musicrep-ts 试听片段与普通地址区分', () => {
    const { api } = loadAll();
    expect(
      api.isPreviewAudioUrl(
        'https://m802.music.126.net/2026/abc/jd-musicrep-ts/2826/e83c/clip.mp3?vuutv=1',
      ),
    ).toBe(true);
    expect(
      api.isPreviewAudioUrl(
        'https://m801.music.126.net/2026/abc/jdymusic/obj/wo3DlMOGwrbDjj7DisKw/song.mp3',
      ),
    ).toBe(false);
    expect(api.isPreviewAudioUrl('https://qq.test/free.mp3')).toBe(false);
    expect(api.isPreviewAudioUrl('')).toBe(false);
    expect(api.isPreviewAudioUrl(null)).toBe(false);
  });

  test('auto：Meting 返回试听地址时先尝试其他通道，B 站完整音频优先', async () => {
    const { api, nt, bb, meting } = loadAll();
    const trial =
      'https://m802.music.126.net/2026/abc/jd-musicrep-ts/2826/e83c/clip.mp3?vuutv=1';
    const t = track('netease', '287398');
    meting.getSongUrl.mockResolvedValue(trial);
    nt.getSongUrl.mockResolvedValue(null);
    bb.searchSongs.mockResolvedValue([track('bilibili', 'BVfull')]);
    bb.getSongUrl.mockResolvedValue('https://bili.test/full.m4s');

    await expect(api.getSongUrl(t)).resolves.toBe('https://bili.test/full.m4s');
    expect(nt.getSongUrl).toHaveBeenCalledWith(t, 320, false);
    expect(bb.getSongUrl).toHaveBeenCalledWith({ urlId: 'BVfull' }, 320, false);
  });

  test('auto：Meting 只返回试听且其他通道都无结果时，最后仍返回试听地址', async () => {
    const { api, nt, bb, meting } = loadAll();
    const trial =
      'https://m802.music.126.net/2026/abc/jd-musicrep-ts/2826/e83c/clip.mp3?vuutv=1';
    const t = track('netease', '287398');
    meting.getSongUrl.mockResolvedValue(trial);
    nt.getSongUrl.mockResolvedValue(null);
    bb.searchSongs.mockResolvedValue([]);

    await expect(api.getSongUrl(t)).resolves.toBe(trial);
    expect(bb.searchSongs).toHaveBeenCalledTimes(1);
  });

  test('auto：QQ 来源的试听地址（Meting / 网易云同名）跳过并优先 B 站完整音频，无完整音源才返回试听', async () => {
    const { api, qq, nt, bb, meting } = loadAll();
    const metingTrial =
      'https://m802.music.126.net/2026/a/jd-musicrep-ts/111/clip.mp3';
    const ntTrial =
      'https://m702.music.126.net/2026/b/jd-musicrep-ts/222/clip.mp3';
    const t = track('qq', '004EALe94Pdesa');
    meting.getSongUrl.mockResolvedValue(metingTrial);
    qq.getFreeSongUrl.mockResolvedValue(null);
    nt.searchSongs.mockResolvedValue([track('netease', '999')]);
    nt.getSongUrl.mockResolvedValue(ntTrial);
    bb.searchSongs.mockResolvedValue([track('bilibili', 'BVq')]);
    bb.getSongUrl.mockResolvedValue('https://bili.test/q.m4s');

    await expect(api.getSongUrl(t)).resolves.toBe('https://bili.test/q.m4s');
    expect(nt.getSongUrl).toHaveBeenCalledTimes(1);

    // 重新加载模块以清空 B 站 / 网易云同名缓存，验证所有完整音源都失败时返回最早的试听地址
    const again = loadAll();
    again.meting.getSongUrl.mockResolvedValue(metingTrial);
    again.qq.getFreeSongUrl.mockResolvedValue(null);
    again.nt.searchSongs.mockResolvedValue([track('netease', '999')]);
    again.nt.getSongUrl.mockResolvedValue(ntTrial);
    again.bb.searchSongs.mockResolvedValue([]);
    await expect(again.api.getSongUrl(t)).resolves.toBe(metingTrial);
    expect(again.bb.getSongUrl).not.toHaveBeenCalled();
  });

  test('meting 歌单曲目：Meting 试听 → 原平台直连无完整地址 → B 站兜底；再失败返回试听', async () => {
    mockProvider = 'meting';
    const { api, meting, nt, bb } = loadAll();
    const trial =
      'https://m802.music.126.net/2026/c/jd-musicrep-ts/333/clip.mp3';
    const t = track('meting', 'netease:287398', {
      urlId: '287398',
      metingServer: 'netease',
    });
    meting.getSongUrl.mockResolvedValue(trial);
    nt.getSongUrl.mockResolvedValue(null);
    bb.searchSongs.mockResolvedValue([track('bilibili', 'BVm')]);
    bb.getSongUrl.mockResolvedValue('https://bili.test/m.m4s');

    await expect(api.getSongUrl(t)).resolves.toBe('https://bili.test/m.m4s');
    expect(nt.getSongUrl).toHaveBeenCalledWith({ urlId: '287398' }, 320, false);

    const again = loadAll();
    again.meting.getSongUrl.mockResolvedValue(trial);
    again.nt.getSongUrl.mockResolvedValue(null);
    again.bb.searchSongs.mockResolvedValue([]);
    await expect(again.api.getSongUrl(t)).resolves.toBe(trial);
    expect(again.bb.getSongUrl).not.toHaveBeenCalled();
  });

  test('显式 qq / netease 通道保持原行为：不调用 Meting 与 B 站兜底', async () => {
    mockProvider = 'netease';
    const n = loadAll();
    const ntTrack = track('netease', '9');
    n.nt.getSongUrl.mockResolvedValue(null);
    await expect(n.api.getSongUrl(ntTrack)).resolves.toBeNull();
    expect(n.meting.getSongUrl).not.toHaveBeenCalled();
    expect(n.bb.searchSongs).not.toHaveBeenCalled();

    mockProvider = 'qq';
    const q = loadAll();
    const qqTrack = track('qq', 'mid9');
    q.qq.getSongUrl.mockResolvedValue(null);
    await expect(q.api.getSongUrl(qqTrack)).resolves.toBeNull();
    expect(q.meting.getSongUrl).not.toHaveBeenCalled();
    expect(q.bb.searchSongs).not.toHaveBeenCalled();
  });
});

describe('歌单与榜单', () => {
  test('meting / auto：优先 Meting 歌单并返回无效条目；失败冷却后回退平台直连', async () => {
    mockProvider = 'meting';
    const { api, meting, nt } = loadAll();
    const info: PlaylistInfo = {
      id: '3778678',
      source: 'meting',
      name: '网易云歌单 3778678',
      trackCount: 1,
      tracks: [track('meting', 'netease:1', { metingServer: 'netease' })],
    };
    meting.loadPlaylist.mockResolvedValue({
      info,
      invalid: [{ name: '坏条目', artists: [], reason: '缺少歌曲 ID' }],
    });
    const loaded = await api.getPlaylistForImport('3778678', 'netease');
    expect(loaded.playlist).toBe(info);
    expect(loaded.invalid).toHaveLength(1);
    expect(meting.loadPlaylist).toHaveBeenCalledWith('3778678', 'netease');

    // QQ 链接映射到 tencent
    meting.loadPlaylist.mockResolvedValue({ info, invalid: [] });
    await api.getPlaylist('7011264340', 'qq');
    expect(meting.loadPlaylist).toHaveBeenLastCalledWith(
      '7011264340',
      'tencent',
    );

    // Meting 失败 → 回退直连并冷却
    meting.loadPlaylist.mockRejectedValue(new Error('meting down'));
    nt.getPlaylist.mockResolvedValue({ ...info, source: 'netease' });
    await expect(api.getPlaylist('3778678', 'netease')).resolves.toMatchObject({
      source: 'netease',
    });
    expect(meting.loadPlaylist).toHaveBeenCalledTimes(3);
    nt.getPlaylist.mockClear();
    meting.loadPlaylist.mockClear();
    await api.getPlaylist('3778678', 'netease');
    expect(meting.loadPlaylist).not.toHaveBeenCalled();
    expect(nt.getPlaylist).toHaveBeenCalledTimes(1);
  });

  test('QQ 热歌榜仍走 qq.getHotChart；显式 qq / netease 通道不调用 Meting', async () => {
    mockProvider = 'auto';
    const { api, qq, meting } = loadAll();
    const hot: PlaylistInfo = {
      id: 'qq_hot',
      source: 'qq',
      name: 'QQ 热歌榜',
      trackCount: 0,
      tracks: [],
    };
    qq.getHotChart.mockResolvedValue(hot);
    await expect(api.getPlaylist('qq_hot')).resolves.toBe(hot);
    expect(meting.loadPlaylist).not.toHaveBeenCalled();

    mockProvider = 'qq';
    const explicit = loadAll();
    explicit.qq.getPlaylist.mockResolvedValue(hot);
    await explicit.api.getPlaylist('7011264340', 'qq');
    expect(explicit.qq.getPlaylist).toHaveBeenCalledWith('7011264340');
    expect(explicit.meting.loadPlaylist).not.toHaveBeenCalled();
    expect(explicit.nt.getPlaylist).not.toHaveBeenCalled();
  });
});

describe('歌词 / 封面 / 连通性测试', () => {
  test('Meting 曲目歌词与封面走 Meting，失败回退平台直连，最终为空', async () => {
    const { api, meting, nt, qq } = loadAll();
    const t = track('meting', 'netease:1', {
      urlId: '1',
      lyricId: '1',
      picId: '99',
      metingServer: 'netease',
    });
    meting.getLyric.mockResolvedValue({ lrc: '[00:00]hi', translation: '' });
    await expect(api.getLyric(t)).resolves.toEqual({
      lrc: '[00:00]hi',
      translation: '',
    });
    expect(meting.getLyric).toHaveBeenCalledWith({
      lyricId: '1',
      urlId: '1',
      metingServer: 'netease',
    });

    meting.getLyric.mockRejectedValue(new Error('down'));
    nt.getLyric.mockResolvedValue({ lrc: '[00:00]nt', translation: '' });
    await expect(api.getLyric(t)).resolves.toEqual({
      lrc: '[00:00]nt',
      translation: '',
    });
    expect(nt.getLyric).toHaveBeenCalledWith({ lyricId: '1' });

    const tencent = track('meting', 'tencent:mid', {
      urlId: 'mid',
      lyricId: 'mid',
      metingServer: 'tencent',
    });
    meting.getLyric.mockRejectedValue(new Error('down'));
    qq.getLyric.mockResolvedValue({ lrc: '', translation: '' });
    await expect(api.getLyric(tencent)).resolves.toEqual({
      lrc: '',
      translation: '',
    });
    expect(qq.getLyric).toHaveBeenCalledWith({ lyricId: 'mid' });

    meting.getPicUrl.mockResolvedValue('https://p3.music.126.net/x.jpg');
    await expect(
      api.getPicUrl({
        source: 'meting',
        picId: '99',
        metingServer: 'netease',
      }),
    ).resolves.toBe('https://p3.music.126.net/x.jpg');
    expect(meting.getPicUrl).toHaveBeenCalledWith({
      picId: '99',
      metingServer: 'netease',
    });
  });

  test('pingProvider：meting 直接测 Meting；auto 先测 Meting，失败回退 QQ / 网易云', async () => {
    mockProvider = 'meting';
    const m = loadAll();
    m.meting.ping.mockResolvedValue({
      ok: true,
      ms: 88,
      message: '连接正常，延迟 88 ms（met.liiiu.cn）',
    });
    await expect(m.api.pingProvider('meting')).resolves.toEqual({
      ok: true,
      message: 'Meting API：连接正常，延迟 88 ms（met.liiiu.cn）',
    });
    expect(m.qq.ping).not.toHaveBeenCalled();

    mockProvider = 'auto';
    const a1 = loadAll();
    a1.meting.ping.mockResolvedValue({ ok: true, ms: 50, message: 'ok' });
    await expect(a1.api.pingProvider('auto')).resolves.toEqual({
      ok: true,
      message: 'Meting API：ok（已优先使用）',
    });
    expect(a1.qq.ping).not.toHaveBeenCalled();

    const a2 = loadAll();
    a2.meting.ping.mockResolvedValue({ ok: false, ms: 5, message: 'timeout' });
    a2.qq.ping.mockResolvedValue({ ok: true, ms: 20, message: '连接正常' });
    const r2 = await a2.api.pingProvider('auto');
    expect(r2.ok).toBe(true);
    expect(r2.message).toContain('Meting API 暂不可用（timeout）');
    expect(r2.message).toContain('QQ 音乐接口：连接正常');
    expect(a2.nt.ping).not.toHaveBeenCalled();

    const a3 = loadAll();
    a3.meting.ping.mockResolvedValue({ ok: false, ms: 5, message: 'timeout' });
    a3.qq.ping.mockResolvedValue({ ok: false, ms: 5, message: 'blocked' });
    a3.nt.ping.mockResolvedValue({ ok: true, ms: 30, message: '连接正常' });
    const r3 = await a3.api.pingProvider('auto');
    expect(r3.ok).toBe(true);
    expect(r3.message).toContain('已自动切换到网易云公开接口');

    const a4 = loadAll();
    a4.meting.ping.mockResolvedValue({ ok: false, ms: 5, message: 'm' });
    a4.qq.ping.mockResolvedValue({ ok: false, ms: 5, message: 'q' });
    a4.nt.ping.mockResolvedValue({ ok: false, ms: 5, message: 'n' });
    const r4 = await a4.api.pingProvider('auto');
    expect(r4.ok).toBe(false);
    expect(r4.message).toContain('Meting API：m');
    expect(r4.message).toContain('QQ 音乐接口：q');
    expect(r4.message).toContain('网易云公开接口：n');
  });
});

describe('播放地址预取与在途去重', () => {
  test('同一首非 force 请求在途时复用同一 Promise：预取与切歌解析只触发一次底层请求', async () => {
    mockProvider = 'netease';
    const { api, nt } = loadAll();
    const t = track('netease', '1');
    let resolveUrl!: (url: string | null) => void;
    nt.getSongUrl.mockReturnValue(
      new Promise<string | null>(resolve => {
        resolveUrl = resolve;
      }),
    );

    const p1 = api.getSongUrl(t);
    const p2 = api.getSongUrl(t);
    const prefetch = api.prefetchSongUrl(t);
    expect(nt.getSongUrl).toHaveBeenCalledTimes(1);
    resolveUrl('https://cdn.test/1.mp3');
    await expect(p1).resolves.toBe('https://cdn.test/1.mp3');
    await expect(p2).resolves.toBe('https://cdn.test/1.mp3');
    await expect(prefetch).resolves.toBeUndefined();
    expect(nt.getSongUrl).toHaveBeenCalledTimes(1);
  });

  test('force 请求不参与在途去重，会立即重新解析', async () => {
    mockProvider = 'netease';
    const { api, nt } = loadAll();
    const t = track('netease', '1');
    let resolveFirst!: (url: string | null) => void;
    let resolveForced!: (url: string | null) => void;
    nt.getSongUrl
      .mockReturnValueOnce(
        new Promise<string | null>(resolve => {
          resolveFirst = resolve;
        }),
      )
      .mockReturnValueOnce(
        new Promise<string | null>(resolve => {
          resolveForced = resolve;
        }),
      );

    const normal = api.getSongUrl(t);
    const forced = api.getSongUrl(t, 320, true);
    expect(nt.getSongUrl).toHaveBeenCalledTimes(2);
    resolveFirst('https://cdn.test/normal.mp3');
    resolveForced('https://cdn.test/forced.mp3');
    await expect(normal).resolves.toBe('https://cdn.test/normal.mp3');
    await expect(forced).resolves.toBe('https://cdn.test/forced.mp3');
  });

  test('prefetchSongUrl 吞掉解析异常；请求结束后在途记录清理，下次可重新解析', async () => {
    mockProvider = 'netease';
    const { api, nt } = loadAll();
    const t = track('netease', '1');
    nt.getSongUrl
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce('https://cdn.test/1.mp3');

    await expect(api.prefetchSongUrl(t)).resolves.toBeUndefined();
    await expect(api.getSongUrl(t)).resolves.toBe('https://cdn.test/1.mp3');
    expect(nt.getSongUrl).toHaveBeenCalledTimes(2);
  });

  test('不同歌曲 / 不同通道不共享在途请求', async () => {
    mockProvider = 'netease';
    const { api, nt } = loadAll();
    const t1 = track('netease', '1');
    const t2 = track('netease', '2');
    let resolveA!: (url: string | null) => void;
    let resolveB!: (url: string | null) => void;
    nt.getSongUrl
      .mockReturnValueOnce(
        new Promise<string | null>(resolve => {
          resolveA = resolve;
        }),
      )
      .mockReturnValueOnce(
        new Promise<string | null>(resolve => {
          resolveB = resolve;
        }),
      );
    const a = api.getSongUrl(t1);
    const b = api.getSongUrl(t2);
    expect(nt.getSongUrl).toHaveBeenCalledTimes(2);
    resolveA('https://cdn.test/1.mp3');
    resolveB('https://cdn.test/2.mp3');
    await expect(a).resolves.toBe('https://cdn.test/1.mp3');
    await expect(b).resolves.toBe('https://cdn.test/2.mp3');
  });
});

describe('歌词路由与跨通道兜底', () => {
  test('meting 来源按 metingServer 请求：tencent 空结果时回退 QQ 直连', async () => {
    const { api, meting, qq, nt } = loadAll();
    const tencent = track('meting', 'tencent:004EALe94Pdesa', {
      urlId: '004EALe94Pdesa',
      lyricId: '004EALe94Pdesa',
      metingServer: 'tencent',
    });
    meting.getLyric.mockResolvedValueOnce({
      lrc: '词：文咏曜',
      translation: '',
    });
    await expect(api.getLyric(tencent)).resolves.toEqual({
      lrc: '词：文咏曜',
      translation: '',
    });
    expect(meting.getLyric).toHaveBeenCalledWith({
      lyricId: '004EALe94Pdesa',
      urlId: '004EALe94Pdesa',
      metingServer: 'tencent',
    });
    expect(qq.getLyric).not.toHaveBeenCalled();
    expect(nt.getLyric).not.toHaveBeenCalled();

    meting.getLyric.mockResolvedValueOnce({ lrc: '', translation: '' });
    qq.getLyric.mockResolvedValueOnce({
      lrc: '[00:00.00]晴天',
      translation: '',
    });
    await expect(api.getLyric(tencent)).resolves.toEqual({
      lrc: '[00:00.00]晴天',
      translation: '',
    });
    expect(qq.getLyric).toHaveBeenCalledWith({ lyricId: '004EALe94Pdesa' });
  });

  test('QQ 来源优先 oiapi 直连，空结果或抛错时回退 Meting server=tencent', async () => {
    const { api, qq, meting } = loadAll();
    const t = track('qq', '0039MnYb0qxYhV');
    qq.getLyric.mockResolvedValueOnce({
      lrc: '[00:00.00]qq direct',
      translation: '',
    });
    await expect(api.getLyric(t)).resolves.toEqual({
      lrc: '[00:00.00]qq direct',
      translation: '',
    });
    expect(meting.getLyric).not.toHaveBeenCalled();

    qq.getLyric.mockResolvedValueOnce({ lrc: '  ', translation: '' });
    meting.getLyric.mockResolvedValueOnce({
      lrc: '[00:00.00]meting qq',
      translation: '',
    });
    await expect(api.getLyric(t)).resolves.toEqual({
      lrc: '[00:00.00]meting qq',
      translation: '',
    });
    expect(meting.getLyric).toHaveBeenLastCalledWith({
      lyricId: '0039MnYb0qxYhV',
      urlId: '0039MnYb0qxYhV',
      metingServer: 'tencent',
    });

    qq.getLyric.mockRejectedValueOnce(new Error('oiapi down'));
    meting.getLyric.mockResolvedValueOnce({ lrc: '', translation: '' });
    await expect(api.getLyric(t)).resolves.toEqual({
      lrc: '',
      translation: '',
    });
  });

  test('网易云来源优先直连，空结果或抛错时回退 Meting server=netease 并保留翻译', async () => {
    const { api, nt, meting } = loadAll();
    const t = track('netease', '186016');
    nt.getLyric.mockResolvedValueOnce({
      lrc: '[00:00.00]nt',
      translation: '[00:00.00]译文',
    });
    await expect(api.getLyric(t)).resolves.toEqual({
      lrc: '[00:00.00]nt',
      translation: '[00:00.00]译文',
    });
    expect(meting.getLyric).not.toHaveBeenCalled();

    nt.getLyric.mockRejectedValueOnce(new Error('nt down'));
    meting.getLyric.mockResolvedValueOnce({
      lrc: '[00:00.00]meting nt',
      translation: '[00:00.00]译文2',
    });
    await expect(api.getLyric(t)).resolves.toEqual({
      lrc: '[00:00.00]meting nt',
      translation: '[00:00.00]译文2',
    });
    expect(meting.getLyric).toHaveBeenLastCalledWith({
      lyricId: '186016',
      urlId: '186016',
      metingServer: 'netease',
    });

    nt.getLyric.mockResolvedValueOnce({ lrc: '', translation: '' });
    meting.getLyric.mockRejectedValueOnce(new Error('meting down'));
    await expect(api.getLyric(t)).resolves.toEqual({
      lrc: '',
      translation: '',
    });
  });

  test('B 站来源保持同名匹配；缺少 lyricId 时返回空歌词', async () => {
    const { api, bb } = loadAll();
    const b = track('bilibili', 'BV1xx', {
      name: '晴天',
      artists: ['周杰伦'],
    });
    bb.getLyric.mockResolvedValueOnce({
      lrc: '[00:00.00]bili',
      translation: '',
    });
    await expect(api.getLyric(b)).resolves.toEqual({
      lrc: '[00:00.00]bili',
      translation: '',
    });
    expect(bb.getLyric).toHaveBeenCalledWith(b);

    await expect(
      api.getLyric(track('netease', '', { lyricId: '' })),
    ).resolves.toEqual({ lrc: '', translation: '' });
  });
});
