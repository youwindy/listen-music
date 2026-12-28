import type { ParseFailure } from '../src/types';

const mockStorageGet = jest.fn<Promise<unknown>, [string]>();
const mockStorageSet = jest.fn<Promise<void>, [string, unknown]>();

jest.mock('../src/services/storage', () => ({
  storageGet: mockStorageGet,
  storageSet: mockStorageSet,
}));

const FAILURES_KEY = 'listenmusic.failures.v1';

type FailureModule = typeof import('../src/store/failureStore');

function loadFailureStore(): FailureModule {
  jest.resetModules();
  return require('../src/store/failureStore') as FailureModule;
}

function failure(
  key: string,
  overrides: Partial<ParseFailure> = {},
): Omit<ParseFailure, 'at'> {
  return {
    key,
    name: `歌曲${key}`,
    artists: ['歌手'],
    source: 'qq',
    stage: 'playback',
    reason: '暂无可用音源',
    ...overrides,
  };
}

beforeEach(() => {
  mockStorageGet.mockReset().mockResolvedValue(null);
  mockStorageSet.mockReset().mockResolvedValue(undefined);
});

describe('failureStore 基础', () => {
  test('默认空列表；无存储数据 hydrate 后保持空', async () => {
    const { useFailureStore } = loadFailureStore();
    expect(useFailureStore.getState().records).toEqual([]);
    expect(useFailureStore.getState().hydrated).toBe(false);

    await useFailureStore.getState().hydrate();
    expect(useFailureStore.getState().hydrated).toBe(true);
    expect(useFailureStore.getState().records).toEqual([]);
  });

  test('record 新增最新在前；同曲同阶段去重并置顶更新；不同阶段互不影响', async () => {
    const { useFailureStore } = loadFailureStore();
    useFailureStore.getState().record(failure('qq:a', { at: 1000 }));
    useFailureStore.getState().record(
      failure('qq:b', { stage: 'import', reason: '缺少歌曲 ID', at: 2000 }),
    );
    useFailureStore.getState().record(
      failure('qq:a', { reason: '播放失败', at: 3000 }),
    );
    const records = useFailureStore.getState().records;
    expect(records.map(r => `${r.stage}:${r.key}:${r.reason}`)).toEqual([
      'playback:qq:a:播放失败',
      'import:qq:b:缺少歌曲 ID',
    ]);
    expect(records[0].at).toBe(3000);
    expect(mockStorageSet).toHaveBeenCalledTimes(3);
    expect(mockStorageSet).toHaveBeenLastCalledWith(FAILURES_KEY, {
      records,
    });

    // 同一首曲目的导入阶段记录与播放阶段分开保存
    useFailureStore.getState().record(
      failure('qq:a', { stage: 'import', reason: '导入跳过', at: 4000 }),
    );
    expect(
      useFailureStore.getState().records.map(r => `${r.stage}:${r.key}`),
    ).toEqual(['import:qq:a', 'playback:qq:a', 'import:qq:b']);
  });

  test('空 key / 空曲名被忽略且不写存储；原因与歌手字段被清洗', async () => {
    const { useFailureStore } = loadFailureStore();
    useFailureStore
      .getState()
      .record(failure('', { name: '有名字' }) as ParseFailure);
    useFailureStore
      .getState()
      .record(failure('qq:x', { name: '   ' }) as ParseFailure);
    expect(mockStorageSet).not.toHaveBeenCalled();

    useFailureStore.getState().record({
      key: 'qq:y',
      name: ' 歌名 ',
      artists: [' A ', '', 'B'] as string[],
      source: 'meting',
      stage: 'import',
      reason: '',
      at: 0,
    });
    const item = useFailureStore.getState().records[0];
    expect(item.name).toBe('歌名');
    expect(item.artists).toEqual(['A', 'B']);
    expect(item.reason).toBe('解析失败');
    expect(item.at).toBeGreaterThan(0);
  });

  test('最多保留 200 条，新增第 201 条淘汰最旧一条', async () => {
    const { useFailureStore, MAX_PARSE_FAILURES } = loadFailureStore();
    for (let i = 0; i < 202; i += 1) {
      useFailureStore
        .getState()
        .record(failure(`qq:${i}`, { at: 1000 + i }));
    }
    const records = useFailureStore.getState().records;
    expect(records).toHaveLength(MAX_PARSE_FAILURES);
    expect(records).toHaveLength(200);
    expect(records[0].key).toBe('qq:201');
    expect(records[records.length - 1].key).toBe('qq:2');
  });

  test('remove 只删除指定 key + stage；无匹配时不写存储；clear 清空并写回空列表', async () => {
    const { useFailureStore } = loadFailureStore();
    useFailureStore.getState().record(failure('qq:a', { at: 1000 }));
    useFailureStore
      .getState()
      .record(failure('qq:a', { stage: 'import', at: 2000 }));
    useFailureStore.getState().record(failure('qq:b', { at: 3000 }));
    mockStorageSet.mockClear();

    useFailureStore.getState().remove('qq:a', 'playback');
    expect(useFailureStore.getState().records.map(r => `${r.stage}:${r.key}`)).toEqual([
      'playback:qq:b',
      'import:qq:a',
    ]);
    expect(mockStorageSet).toHaveBeenCalledTimes(1);

    useFailureStore.getState().remove('qq:missing', 'playback');
    expect(mockStorageSet).toHaveBeenCalledTimes(1);

    useFailureStore.getState().clear();
    expect(useFailureStore.getState().records).toEqual([]);
    expect(mockStorageSet).toHaveBeenLastCalledWith(FAILURES_KEY, {
      records: [],
    });

    mockStorageSet.mockClear();
    useFailureStore.getState().clear();
    expect(mockStorageSet).not.toHaveBeenCalled();
  });
});

describe('failureStore hydrate 兼容与清洗', () => {
  test('过滤非法项、按时间倒序、同曲同阶段去重并保留最新', async () => {
    const { useFailureStore } = loadFailureStore();
    mockStorageGet.mockResolvedValueOnce({
      records: [
        {
          key: 'qq:a',
          name: '旧记录',
          artists: ['歌手'],
          source: 'qq',
          stage: 'playback',
          reason: '旧原因',
          at: 1000,
        },
        {
          key: 'qq:a',
          name: '新记录',
          artists: ['歌手'],
          source: 'qq',
          stage: 'playback',
          reason: '新原因',
          at: 5000,
        },
        {
          key: 'netease:b',
          name: 'B',
          artists: [],
          source: 'netease',
          stage: 'import',
          reason: '暂无可用音源',
          at: 3000,
        },
        {
          key: 'meting:c',
          name: 'C',
          artists: 'bad',
          source: 'meting',
          stage: 'playback',
          reason: 'x'.repeat(300),
          at: 4000,
        },
        { key: '', name: 'bad', source: 'qq', stage: 'playback', at: 1 },
        { key: 'qq:bad', name: 'bad', source: 'unknown', stage: 'playback', at: 1 },
        { key: 'qq:bad2', name: 'bad', source: 'qq', stage: 'other', at: 1 },
        null,
        'oops',
      ],
    });
    await useFailureStore.getState().hydrate();
    const records = useFailureStore.getState().records;
    expect(records.map(r => `${r.stage}:${r.key}`)).toEqual([
      'playback:qq:a',
      'playback:meting:c',
      'import:netease:b',
    ]);
    expect(records[0].name).toBe('新记录');
    expect(records[0].reason).toBe('新原因');
    expect(records[1].artists).toEqual([]);
    expect(records[1].reason).toHaveLength(200);
    expect(records[2].source).toBe('netease');
  });

  test('旧数据 / 非数组 / 超过 200 条时归一：截断为最新 200 条', async () => {
    const { useFailureStore } = loadFailureStore();
    mockStorageGet.mockResolvedValueOnce({ records: 'bad' });
    await useFailureStore.getState().hydrate();
    expect(useFailureStore.getState().records).toEqual([]);

    const many = Array.from({ length: 205 }, (_, i) => ({
      key: `qq:${i}`,
      name: `歌${i}`,
      artists: ['A'],
      source: 'qq',
      stage: 'playback',
      reason: '暂无可用音源',
      at: 1000 + i,
    }));
    mockStorageGet.mockResolvedValueOnce({ records: many });
    const second = loadFailureStore();
    await second.useFailureStore.getState().hydrate();
    const records = second.useFailureStore.getState().records;
    expect(records).toHaveLength(200);
    expect(records[0].key).toBe('qq:204');
    expect(records[199].key).toBe('qq:5');
  });
});

describe('recordPlaybackFailure', () => {
  test('把曲目信息写入播放阶段记录', async () => {
    const { useFailureStore, recordPlaybackFailure } = loadFailureStore();
    recordPlaybackFailure(
      {
        key: 'meting:netease:1',
        name: '歌曲一',
        artists: ['歌手甲', '歌手乙'],
        source: 'meting',
      },
      '暂无可用音源',
    );
    const records = useFailureStore.getState().records;
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      key: 'meting:netease:1',
      name: '歌曲一',
      artists: ['歌手甲', '歌手乙'],
      source: 'meting',
      stage: 'playback',
      reason: '暂无可用音源',
    });
  });
});
