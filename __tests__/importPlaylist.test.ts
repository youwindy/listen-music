import type { PlaylistInfo, Track } from '../src/types';
import { resolvePlaylistTracks } from '../src/utils/importPlaylist';

function track(id: string): Track {
  return {
    key: `meting:netease:${id}`,
    id: `netease:${id}`,
    urlId: id,
    lyricId: id,
    picId: '',
    source: 'meting',
    name: `歌曲${id}`,
    artists: ['歌手'],
    album: '',
    duration: 0,
    metingServer: 'netease',
  };
}

function playlist(ids: string[]): PlaylistInfo {
  const tracks = ids.map(track);
  return {
    id: '3778678',
    source: 'meting',
    name: '网易云歌单 3778678',
    trackCount: tracks.length,
    tracks,
  };
}

describe('resolvePlaylistTracks（歌单可用性检测）', () => {
  test('全部成功：保留原顺序、更新 trackCount、如实回调进度', async () => {
    const progress: Array<[number, number]> = [];
    const result = await resolvePlaylistTracks(
      playlist(['1', '2', '3']),
      async t => `https://cdn.test/${t.urlId}.mp3`,
      {
        concurrency: 2,
        onProgress: (done, total) => progress.push([done, total]),
      },
    );
    expect(result).not.toBeNull();
    expect(result!.playlist.tracks.map(t => t.urlId)).toEqual(['1', '2', '3']);
    expect(result!.playlist.trackCount).toBe(3);
    expect(result!.playlist.name).toBe('网易云歌单 3778678');
    expect(result!.playlist.id).toBe('3778678');
    expect(result!.failures).toEqual([]);
    expect(result!.uncertain).toEqual([]);
    expect(result!.summary).toEqual({
      total: 3,
      kept: 3,
      skipped: 0,
      uncertain: 0,
    });
    expect(progress).toHaveLength(3);
    expect(progress[progress.length - 1]).toEqual([3, 3]);
  });

  test('返回 null 记为暂无可用音源，抛错使用错误信息（非 Error 用默认原因），并保持保留曲目顺序', async () => {
    const result = await resolvePlaylistTracks(
      playlist(['1', '2', '3', '4', '5']),
      async t => {
        if (t.urlId === '1' || t.urlId === '4') {
          return `https://cdn.test/${t.urlId}.mp3`;
        }
        if (t.urlId === '2') {
          return null;
        }
        if (t.urlId === '3') {
          throw new Error('网络超时');
        }
        throw 'oops';
      },
      { concurrency: 1 },
    );
    expect(result).not.toBeNull();
    expect(result!.playlist.tracks.map(t => t.urlId)).toEqual(['1', '4']);
    expect(result!.playlist.trackCount).toBe(2);
    expect(result!.failures).toEqual([
      { track: expect.objectContaining({ urlId: '2' }), reason: '暂无可用音源' },
      { track: expect.objectContaining({ urlId: '3' }), reason: '网络超时' },
      { track: expect.objectContaining({ urlId: '5' }), reason: '解析失败' },
    ]);
    expect(result!.summary).toEqual({
      total: 5,
      kept: 2,
      skipped: 3,
      uncertain: 0,
    });
    expect(result!.uncertain).toEqual([]);
  });

  test("errorPolicy='keep'：仅无可用音源跳过；抛错曲目保留并计入 uncertain，不写入 failures", async () => {
    const result = await resolvePlaylistTracks(
      playlist(['1', '2', '3', '4']),
      async t => {
        if (t.urlId === '1') {
          return 'https://cdn.test/1.mp3';
        }
        if (t.urlId === '2') {
          return null;
        }
        if (t.urlId === '3') {
          throw new Error('网络超时');
        }
        throw 'oops';
      },
      { concurrency: 2, errorPolicy: 'keep' },
    );
    expect(result).not.toBeNull();
    expect(result!.playlist.tracks.map(t => t.urlId)).toEqual(['1', '3', '4']);
    expect(result!.playlist.trackCount).toBe(3);
    expect(result!.failures).toEqual([
      { track: expect.objectContaining({ urlId: '2' }), reason: '暂无可用音源' },
    ]);
    expect(result!.uncertain).toEqual([
      { track: expect.objectContaining({ urlId: '3' }), reason: '网络超时' },
      { track: expect.objectContaining({ urlId: '4' }), reason: '解析失败' },
    ]);
    expect(result!.summary).toEqual({
      total: 4,
      kept: 3,
      skipped: 1,
      uncertain: 2,
    });
  });

  test("errorPolicy='skip' 显式指定时保持旧行为：抛错跳过并写入 failures", async () => {
    const result = await resolvePlaylistTracks(
      playlist(['1', '2']),
      async t => {
        if (t.urlId === '1') {
          return 'https://cdn.test/1.mp3';
        }
        throw new Error('boom');
      },
      { errorPolicy: 'skip' },
    );
    expect(result!.playlist.tracks.map(t => t.urlId)).toEqual(['1']);
    expect(result!.failures).toEqual([
      { track: expect.objectContaining({ urlId: '2' }), reason: 'boom' },
    ]);
    expect(result!.uncertain).toEqual([]);
    expect(result!.summary).toEqual({
      total: 2,
      kept: 1,
      skipped: 1,
      uncertain: 0,
    });
  });

  test('全部失败时返回空曲目列表与完整失败明细', async () => {
    const result = await resolvePlaylistTracks(playlist(['1', '2']), async () => null);
    expect(result!.playlist.tracks).toEqual([]);
    expect(result!.playlist.trackCount).toBe(0);
    expect(result!.summary).toEqual({
      total: 2,
      kept: 0,
      skipped: 2,
      uncertain: 0,
    });
    expect(result!.failures.map(f => f.track.urlId)).toEqual(['1', '2']);
  });

  test('空歌单不调用解析器，直接返回空结果', async () => {
    const resolver = jest.fn(async () => 'https://cdn.test/x.mp3');
    const result = await resolvePlaylistTracks(playlist([]), resolver);
    expect(resolver).not.toHaveBeenCalled();
    expect(result).toEqual({
      playlist: expect.objectContaining({ tracks: [], trackCount: 0 }),
      failures: [],
      uncertain: [],
      summary: { total: 0, kept: 0, skipped: 0, uncertain: 0 },
    });
  });

  test('并发数受限（默认 4，可指定 2）且并发执行', async () => {
    let active = 0;
    let maxActive = 0;
    const resolvers: Array<() => void> = [];
    const task = resolvePlaylistTracks(
      playlist(['1', '2', '3', '4', '5', '6']),
      async t => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise<void>(resolve => {
          resolvers.push(resolve);
        });
        active -= 1;
        return `https://cdn.test/${t.urlId}.mp3`;
      },
      { concurrency: 2 },
    );
    // 让首批两个任务进入解析
    await Promise.resolve();
    await Promise.resolve();
    expect(resolvers).toHaveLength(2);
    expect(active).toBe(2);
    // 依次放行全部任务
    for (let i = 0; i < 6; i += 1) {
      resolvers[i]?.();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    }
    const result = await task;
    expect(maxActive).toBe(2);
    expect(result!.summary).toEqual({
      total: 6,
      kept: 6,
      skipped: 0,
      uncertain: 0,
    });
  });

  test('取消后返回 null 且不再回调进度 / 不再开始新任务', async () => {
    let cancelled = false;
    const started: string[] = [];
    let progressCalls = 0;
    const result = await resolvePlaylistTracks(
      playlist(['1', '2', '3', '4', '5']),
      async t => {
        started.push(t.urlId);
        return `https://cdn.test/${t.urlId}.mp3`;
      },
      {
        concurrency: 1,
        onProgress: () => {
          progressCalls += 1;
          if (progressCalls >= 1) {
            cancelled = true;
          }
        },
        isCancelled: () => cancelled,
      },
    );
    expect(result).toBeNull();
    expect(started).toEqual(['1']);
    expect(progressCalls).toBe(1);

    const preCancelled = await resolvePlaylistTracks(
      playlist(['1']),
      async () => 'https://cdn.test/1.mp3',
      { isCancelled: () => true },
    );
    expect(preCancelled).toBeNull();
  });
});
