import type { Track } from '../src/types';

jest.mock('../src/api/netease', () => ({
  searchSongs: jest.fn(),
  getLyric: jest.fn(),
}));
jest.mock('../src/api/meting', () => ({
  getLyric: jest.fn(),
}));

import * as bb from '../src/api/bilibili';
import * as meting from '../src/api/meting';
import * as nt from '../src/api/netease';

const searchSongs = jest.mocked(nt.searchSongs);
const getNeteaseLyric = jest.mocked(nt.getLyric);
const getMetingLyric = jest.mocked(meting.getLyric);

const EMPTY = { lrc: '', translation: '' };

function ntTrack(id: string, name: string, artists: string[]): Track {
  return {
    key: `netease:${id}`,
    id,
    urlId: id,
    lyricId: id,
    picId: id,
    source: 'netease',
    name,
    artists,
    album: '',
    duration: 0,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('bilibili.getLyric', () => {
  test('同名结果优先歌手匹配，直连异常时回退 Meting server=netease', async () => {
    searchSongs.mockResolvedValueOnce([
      ntTrack('cover', '晴天', ['翻唱歌手']),
      ntTrack('orig', '晴天', ['周杰伦']),
      ntTrack('inst', '晴天 (伴奏)', ['周杰伦']),
    ]);
    getNeteaseLyric.mockRejectedValueOnce(new Error('nt down'));
    getMetingLyric.mockResolvedValueOnce({
      lrc: '[00:00.00]故事的小黄花',
      translation: '',
    });

    await expect(
      bb.getLyric({ name: '晴天', artists: ['周杰伦'] }),
    ).resolves.toEqual({
      lrc: '[00:00.00]故事的小黄花',
      translation: '',
    });

    expect(searchSongs).toHaveBeenCalledWith('晴天', 1, 5);
    expect(getNeteaseLyric).toHaveBeenCalledTimes(1);
    expect(getNeteaseLyric).toHaveBeenCalledWith({ lyricId: 'orig' });
    expect(getMetingLyric).toHaveBeenCalledTimes(1);
    expect(getMetingLyric).toHaveBeenCalledWith({
      lyricId: 'orig',
      metingServer: 'netease',
    });
  });

  test('直连与 Meting 均为空时继续尝试下一条同名匹配', async () => {
    searchSongs.mockResolvedValueOnce([
      ntTrack('a', '夜曲测试曲', ['歌手甲']),
      ntTrack('b', '夜曲测试曲', ['歌手乙']),
    ]);
    getNeteaseLyric
      .mockResolvedValueOnce(EMPTY)
      .mockResolvedValueOnce({
        lrc: '[00:00.00]第二版歌词',
        translation: '[00:00.00]译文',
      });
    getMetingLyric.mockResolvedValueOnce(EMPTY);

    await expect(
      bb.getLyric({ name: '夜曲测试曲', artists: ['其他歌手'] }),
    ).resolves.toEqual({
      lrc: '[00:00.00]第二版歌词',
      translation: '[00:00.00]译文',
    });

    expect(getNeteaseLyric.mock.calls).toEqual([
      [{ lyricId: 'a' }],
      [{ lyricId: 'b' }],
    ]);
    expect(getMetingLyric).toHaveBeenCalledTimes(1);
    expect(getMetingLyric).toHaveBeenCalledWith({
      lyricId: 'a',
      metingServer: 'netease',
    });
  });

  test('空结果不缓存（可重新加载），成功匹配后复用缓存', async () => {
    const track = { name: '不缓存测试曲', artists: ['测试歌手'] };
    searchSongs.mockResolvedValue([ntTrack('c', '不缓存测试曲', ['测试歌手'])]);
    getNeteaseLyric.mockResolvedValueOnce(EMPTY);
    getMetingLyric.mockResolvedValueOnce(EMPTY);

    await expect(bb.getLyric(track)).resolves.toEqual(EMPTY);
    expect(searchSongs).toHaveBeenCalledTimes(1);
    expect(getNeteaseLyric).toHaveBeenCalledTimes(1);
    expect(getMetingLyric).toHaveBeenCalledTimes(1);

    const lyric = { lrc: '[00:00.00]恢复歌词', translation: '' };
    getNeteaseLyric.mockResolvedValueOnce(lyric);
    await expect(bb.getLyric(track)).resolves.toEqual(lyric);
    expect(searchSongs).toHaveBeenCalledTimes(2);
    expect(getNeteaseLyric).toHaveBeenCalledTimes(2);

    // 成功结果命中模块内缓存，不再请求搜索 / 歌词接口
    await expect(bb.getLyric(track)).resolves.toEqual(lyric);
    expect(searchSongs).toHaveBeenCalledTimes(2);
    expect(getNeteaseLyric).toHaveBeenCalledTimes(2);
    expect(getMetingLyric).toHaveBeenCalledTimes(1);
  });

  test('缺少歌名时直接返回空歌词且不请求接口', async () => {
    await expect(bb.getLyric({ name: '  ', artists: ['周杰伦'] })).resolves.toEqual(
      EMPTY,
    );
    expect(searchSongs).not.toHaveBeenCalled();
    expect(getNeteaseLyric).not.toHaveBeenCalled();
    expect(getMetingLyric).not.toHaveBeenCalled();
  });
});
