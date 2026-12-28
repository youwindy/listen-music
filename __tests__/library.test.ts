import type { Track } from '../src/types';
import {
  filterAndSortFavorites,
  filterFavorites,
  filterTracks,
  sortFavorites,
} from '../src/utils/library';

function track(id: string, overrides: Partial<Track> = {}): Track {
  return {
    key: `qq:${id}`,
    id,
    urlId: id,
    lyricId: id,
    picId: id,
    source: 'qq',
    name: `歌曲${id}`,
    artists: ['歌手'],
    album: '专辑',
    duration: 180_000,
    ...overrides,
  };
}

describe('收藏搜索', () => {
  const list = [
    track('1', { name: '晴天', artists: ['周杰伦'], album: '叶惠美' }),
    track('2', { name: 'Hello', artists: ['Adele'], album: '25' }),
    track('3', {
      name: '稻香',
      artists: ['周杰伦', '温岚'],
      album: '魔杰座',
    }),
  ];

  test('空查询原样返回列表，纯空白查询同样不筛选', () => {
    expect(filterFavorites(list, '')).toBe(list);
    expect(filterFavorites(list, '   ')).toBe(list);
  });

  test('按歌名 / 歌手 / 专辑匹配，忽略大小写与首尾空格', () => {
    expect(filterFavorites(list, ' 晴天 ').map(t => t.id)).toEqual(['1']);
    expect(filterFavorites(list, '周杰伦').map(t => t.id)).toEqual(['1', '3']);
    expect(filterFavorites(list, '温岚').map(t => t.id)).toEqual(['3']);
    expect(filterFavorites(list, '叶惠美').map(t => t.id)).toEqual(['1']);
    expect(filterFavorites(list, 'hello').map(t => t.id)).toEqual(['2']);
    expect(filterFavorites(list, 'ADELE').map(t => t.id)).toEqual(['2']);
  });

  test('无匹配返回空数组，不修改原列表', () => {
    expect(filterFavorites(list, '不存在的关键词')).toEqual([]);
    expect(list).toHaveLength(3);
  });
});

describe('歌单内搜索（filterTracks）', () => {
  const playlist = [
    track('1', { name: '晴天', artists: ['周杰伦'], album: '叶惠美' }),
    track('2', { name: 'Hello', artists: ['Adele'], album: '25' }),
    track('3', {
      name: '稻香',
      artists: ['周杰伦', '温岚'],
      album: '魔杰座',
    }),
    track('4', { name: '夜曲', artists: ['周杰伦'], album: '十一月的萧邦' }),
  ];

  test('空查询与纯空白查询原样返回列表', () => {
    expect(filterTracks(playlist, '')).toBe(playlist);
    expect(filterTracks(playlist, '   ')).toBe(playlist);
  });

  test('按歌名 / 歌手 / 专辑匹配，忽略大小写与首尾空格，保持原顺序', () => {
    expect(filterTracks(playlist, ' 晴天 ').map(t => t.id)).toEqual(['1']);
    expect(filterTracks(playlist, '周杰伦').map(t => t.id)).toEqual([
      '1',
      '3',
      '4',
    ]);
    expect(filterTracks(playlist, '温岚').map(t => t.id)).toEqual(['3']);
    expect(filterTracks(playlist, '魔杰座').map(t => t.id)).toEqual(['3']);
    expect(filterTracks(playlist, 'hello').map(t => t.id)).toEqual(['2']);
    expect(filterTracks(playlist, 'ADELE').map(t => t.id)).toEqual(['2']);
  });

  test('无匹配返回空数组，不修改原列表', () => {
    expect(filterTracks(playlist, '不存在的关键词')).toEqual([]);
    expect(playlist.map(t => t.id)).toEqual(['1', '2', '3', '4']);
  });
});

describe('收藏排序', () => {
  const list = [
    track('1', { name: '晴天', artists: ['周杰伦'] }),
    track('2', { name: 'Hello', artists: ['Adele'] }),
    track('3', { name: '稻香', artists: ['周杰伦'] }),
    track('4', { name: 'Hello', artists: ['Adele'] }),
  ];

  test('最近收藏保持原有顺序，且返回新数组不修改原列表', () => {
    const result = sortFavorites(list, 'recent');
    expect(result).not.toBe(list);
    expect(result.map(t => t.id)).toEqual(['1', '2', '3', '4']);
    expect(list.map(t => t.id)).toEqual(['1', '2', '3', '4']);
  });

  test('按歌名排序，同名保持原相对顺序（稳定排序）', () => {
    const result = sortFavorites(list, 'title');
    const names = result.map(t => t.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'zh-CN')));
    const helloIds = result.filter(t => t.name === 'Hello').map(t => t.id);
    expect(helloIds).toEqual(['2', '4']);
    expect(list.map(t => t.id)).toEqual(['1', '2', '3', '4']);
  });

  test('按歌手排序，同歌手保持原相对顺序', () => {
    const artists = [
      track('1', { name: '晴天', artists: ['Zara'] }),
      track('2', { name: 'Hello', artists: ['Adele'] }),
      track('3', { name: '稻香', artists: ['Beta'] }),
      track('4', { name: 'Hello', artists: ['Adele'] }),
    ];
    const result = sortFavorites(artists, 'artist');
    expect(result.map(t => t.artists.join('/'))).toEqual([
      'Adele',
      'Adele',
      'Beta',
      'Zara',
    ]);
    expect(result.map(t => t.id)).toEqual(['2', '4', '3', '1']);
    expect(artists.map(t => t.id)).toEqual(['1', '2', '3', '4']);
  });

  test('筛选与排序组合：先过滤再排序', () => {
    expect(
      filterAndSortFavorites(list, '周杰伦', 'title').map(t => t.id),
    ).toEqual(
      ['1', '3'].sort((a, b) =>
        list[Number(a) - 1].name.localeCompare(list[Number(b) - 1].name, 'zh-CN'),
      ),
    );
    expect(filterAndSortFavorites(list, 'hello', 'recent').map(t => t.id)).toEqual(
      ['2', '4'],
    );
    expect(filterAndSortFavorites(list, '无结果', 'artist')).toEqual([]);
  });
});
