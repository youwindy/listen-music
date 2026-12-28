import type { Track } from '../types';

export type FavoriteSort = 'recent' | 'title' | 'artist';

export const DEFAULT_FAVORITE_SORT: FavoriteSort = 'recent';

function normalizeText(value: string): string {
  return value.trim().toLowerCase();
}

/** 在曲目列表中按歌名 / 歌手 / 专辑做本地搜索（忽略大小写与首尾空格），空查询原样返回。 */
export function filterTracks(tracks: Track[], query: string): Track[] {
  const keyword = normalizeText(query);
  if (!keyword) {
    return tracks;
  }
  return tracks.filter(track => {
    const fields = [track.name, track.album ?? '', ...track.artists];
    return fields.some(field => normalizeText(field).includes(keyword));
  });
}

/** 在收藏列表中按歌名 / 歌手 / 专辑做本地搜索（忽略大小写与首尾空格）。 */
export function filterFavorites(favorites: Track[], query: string): Track[] {
  return filterTracks(favorites, query);
}

/** 收藏排序：recent 保持传入顺序（最近收藏在前），其余返回新数组稳定排序。 */
export function sortFavorites(
  favorites: Track[],
  sort: FavoriteSort,
): Track[] {
  const list = favorites.slice();
  if (sort === 'title') {
    list.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  } else if (sort === 'artist') {
    list.sort((a, b) =>
      a.artists
        .join(' / ')
        .localeCompare(b.artists.join(' / '), 'zh-CN'),
    );
  }
  return list;
}

/** 收藏列表的搜索 + 排序组合，供界面「播放全部」与列表展示共用。 */
export function filterAndSortFavorites(
  favorites: Track[],
  query: string,
  sort: FavoriteSort,
): Track[] {
  return sortFavorites(filterFavorites(favorites, query), sort);
}
