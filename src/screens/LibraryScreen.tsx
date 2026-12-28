import React, { useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import type { SavedPlaylist } from '../types';
import { useLibraryStore } from '../store/libraryStore';
import { usePlayerStore } from '../store/playerStore';
import { useSettingsStore } from '../store/settingsStore';
import {
  filterAndSortFavorites,
  type FavoriteSort,
} from '../utils/library';
import { sourceLabel } from '../utils/format';
import Cover from '../components/Cover';
import SongRow from '../components/SongRow';
import PlayPauseIcon from '../components/PlayPauseIcon';
import { EmptyView } from '../components/StateView';
import { colors, radius, spacing } from '../theme';

type Segment = 'playlists' | 'favorites' | 'recent';

const FAVORITE_SORT_OPTIONS: { key: FavoriteSort; label: string }[] = [
  { key: 'recent', label: '最近收藏' },
  { key: 'title', label: '歌名' },
  { key: 'artist', label: '歌手' },
];

export default function LibraryScreen() {
  const [segment, setSegment] = useState<Segment>('playlists');
  const [favoriteQuery, setFavoriteQuery] = useState('');
  const [editMode, setEditMode] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const rootNav =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();

  const favorites = useLibraryStore(s => s.favorites);
  const recent = useLibraryStore(s => s.recent);
  const playlists = useLibraryStore(s => s.playlists);
  const toggleFavorite = useLibraryStore(s => s.toggleFavorite);
  const removeFavorites = useLibraryStore(s => s.removeFavorites);
  const clearRecent = useLibraryStore(s => s.clearRecent);
  const removePlaylist = useLibraryStore(s => s.removePlaylist);
  const favoriteSort = useSettingsStore(s => s.favoriteSort);
  const setFavoriteSort = useSettingsStore(s => s.setFavoriteSort);

  const playQueue = usePlayerStore(s => s.playQueue);
  const playTrack = usePlayerStore(s => s.playTrack);
  const queue = usePlayerStore(s => s.queue);
  const curIndex = usePlayerStore(s => s.index);
  const isPlaying = usePlayerStore(s => s.isPlaying);
  const currentKey =
    curIndex >= 0 && queue[curIndex] ? queue[curIndex].key : undefined;

  const favoriteKeys = useMemo(
    () => new Set(favorites.map(t => t.key)),
    [favorites],
  );
  const visibleFavorites = useMemo(
    () => filterAndSortFavorites(favorites, favoriteQuery, favoriteSort),
    [favorites, favoriteQuery, favoriteSort],
  );
  const allVisibleSelected =
    visibleFavorites.length > 0 &&
    visibleFavorites.every(t => selectedKeys.has(t.key));

  const switchSegment = (next: Segment) => {
    if (next !== segment) {
      setEditMode(false);
      setSelectedKeys(new Set());
    }
    setSegment(next);
  };

  const handleToggleEdit = () => {
    setSelectedKeys(new Set());
    setEditMode(prev => !prev);
  };

  const toggleSelectFavorite = (key: string) => {
    setSelectedKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(new Set(visibleFavorites.map(t => t.key)));
    }
  };

  const confirmRemoveSelected = () => {
    const keys = Array.from(selectedKeys);
    if (keys.length === 0) {
      return;
    }
    Alert.alert('取消收藏', `确定取消收藏选中的 ${keys.length} 首歌曲吗？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '取消收藏',
        style: 'destructive',
        onPress: () => {
          removeFavorites(keys);
          setSelectedKeys(new Set());
          setEditMode(false);
        },
      },
    ]);
  };

  const confirmRemovePlaylist = (item: SavedPlaylist) => {
    Alert.alert('删除歌单', `确定从「我的歌单」中删除「${item.name}」吗？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => removePlaylist(item.key),
      },
    ]);
  };

  const segments: { key: Segment; label: string; count: number }[] = [
    { key: 'playlists', label: '歌单', count: playlists.length },
    { key: 'favorites', label: '收藏', count: favorites.length },
    { key: 'recent', label: '最近', count: recent.length },
  ];

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <Text style={styles.title}>我的</Text>
      </View>

      <View style={styles.segmentRow}>
        {segments.map(s => {
          const active = segment === s.key;
          return (
            <Pressable
              key={s.key}
              style={[styles.seg, active && styles.segActive]}
              onPress={() => switchSegment(s.key)}>
              <Text style={[styles.segText, active && styles.segTextActive]}>
                {s.label} {s.count}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {segment === 'playlists' ? (
        playlists.length === 0 ? (
          <View style={styles.emptyWrap}>
            <EmptyView
              title="还没有保存的歌单"
              hint="解析歌单链接后点击「保存歌单」，即可在这里随时打开"
              glyph="♫"
            />
            <Pressable
              style={({ pressed }) => [
                styles.addBtn,
                pressed && styles.rowPressed,
              ]}
              onPress={() => rootNav.navigate('Parse')}>
              <Text style={styles.addBtnText}>＋ 解析并保存歌单</Text>
            </Pressable>
          </View>
        ) : (
          <FlatList
            data={playlists}
            keyExtractor={p => p.key}
            contentContainerStyle={styles.listContent}
            ListHeaderComponent={
              <View style={styles.subHeader}>
                <Text style={styles.subHeaderText}>
                  共 {playlists.length} 个歌单
                </Text>
                <Pressable
                  hitSlop={8}
                  onPress={() => rootNav.navigate('Parse')}>
                  <Text style={styles.subHeaderAction}>＋ 添加歌单</Text>
                </Pressable>
              </View>
            }
            ListFooterComponent={
              <Text style={styles.tipCenter}>
                点击歌单打开播放，点击「删除」或长按可移除
              </Text>
            }
            renderItem={({ item }) => (
              <Pressable
                style={({ pressed }) => [
                  styles.playlistRow,
                  pressed && styles.rowPressed,
                ]}
                onPress={() =>
                  rootNav.navigate('Playlist', {
                    id: item.id,
                    source: item.source,
                    title: item.name,
                    saved: true,
                  })
                }
                onLongPress={() => confirmRemovePlaylist(item)}>
                <Cover uri={item.cover} size={56} radius={10} />
                <View style={styles.playlistInfo}>
                  <Text numberOfLines={1} style={styles.playlistName}>
                    {item.name}
                  </Text>
                  <Text numberOfLines={1} style={styles.playlistMeta}>
                    {[
                      item.creator,
                      `${item.trackCount || item.tracks.length} 首`,
                      sourceLabel(item.source),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
                <Pressable
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.deleteBtn,
                    pressed && styles.rowPressed,
                  ]}
                  onPress={() => confirmRemovePlaylist(item)}>
                  <Text style={styles.deleteBtnText}>删除</Text>
                </Pressable>
              </Pressable>
            )}
          />
        )
      ) : null}

      {segment === 'favorites' ? (
        favorites.length === 0 ? (
          <EmptyView
            title="还没有收藏歌曲"
            hint="在歌曲列表点击 ♡ 即可收藏"
            glyph="♥"
          />
        ) : (
          <FlatList
            data={visibleFavorites}
            keyExtractor={t => t.key}
            contentContainerStyle={styles.listContent}
            ListHeaderComponent={
              <View>
                <View style={styles.hero}>
                  <Cover track={favorites[0]} size={116} radius={14} />
                  <View style={styles.heroInfo}>
                    <Text numberOfLines={2} style={styles.heroTitle}>
                      我的收藏
                    </Text>
                    <Text style={styles.heroMeta}>
                      共 {favorites.length} 首
                    </Text>
                    <Text style={styles.heroMeta}>
                      支持搜索、排序与批量整理
                    </Text>
                  </View>
                </View>
                <View style={styles.favControls}>
                  <View style={styles.searchBox}>
                    <Text style={styles.searchIcon}>⌕</Text>
                    <TextInput
                      value={favoriteQuery}
                      onChangeText={setFavoriteQuery}
                      placeholder="搜索歌名 / 歌手 / 专辑"
                      placeholderTextColor={colors.textMuted}
                      style={styles.searchInput}
                      returnKeyType="search"
                      autoCorrect={false}
                      autoCapitalize="none"
                    />
                    {favoriteQuery ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="清除搜索"
                        hitSlop={8}
                        onPress={() => setFavoriteQuery('')}>
                        <Text style={styles.searchClear}>✕</Text>
                      </Pressable>
                    ) : null}
                  </View>
                  <View style={styles.favToolbar}>
                    <View style={styles.sortRow}>
                      {FAVORITE_SORT_OPTIONS.map(option => {
                        const active = favoriteSort === option.key;
                        return (
                          <Pressable
                            key={option.key}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active }}
                            style={[
                              styles.sortChip,
                              active && styles.sortChipActive,
                            ]}
                            onPress={() => setFavoriteSort(option.key)}>
                            <Text
                              style={[
                                styles.sortChipText,
                                active && styles.sortChipTextActive,
                              ]}>
                              {option.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      hitSlop={6}
                      style={styles.editBtn}
                      onPress={handleToggleEdit}>
                      <Text style={styles.editBtnText}>
                        {editMode ? '完成' : '整理'}
                      </Text>
                    </Pressable>
                  </View>
                  {editMode ? (
                    <View style={styles.editBar}>
                      <Pressable
                        accessibilityRole="button"
                        hitSlop={6}
                        disabled={visibleFavorites.length === 0}
                        onPress={toggleSelectAllVisible}>
                        <Text
                          style={[
                            styles.editBarAction,
                            visibleFavorites.length === 0 &&
                              styles.disabledText,
                          ]}>
                          {allVisibleSelected ? '取消全选' : '全选'}
                        </Text>
                      </Pressable>
                      <Text style={styles.editCount}>
                        已选 {selectedKeys.size} 首
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        hitSlop={6}
                        disabled={selectedKeys.size === 0}
                        onPress={confirmRemoveSelected}>
                        <Text
                          style={[
                            styles.editBarDanger,
                            selectedKeys.size === 0 && styles.disabledText,
                          ]}>
                          取消收藏 ({selectedKeys.size})
                        </Text>
                      </Pressable>
                    </View>
                  ) : null}
                  {favoriteQuery.trim() ? (
                    <Text style={styles.resultText}>
                      找到 {visibleFavorites.length} 首
                    </Text>
                  ) : null}
                </View>
                <View style={styles.actionRow}>
                  <Pressable
                    disabled={visibleFavorites.length === 0}
                    style={({ pressed }) => [
                      styles.playAll,
                      visibleFavorites.length === 0 && styles.playAllDisabled,
                      pressed && styles.rowPressed,
                    ]}
                    onPress={() => {
                      if (visibleFavorites.length > 0) {
                        playQueue(visibleFavorites, 0);
                      }
                    }}>
                    <PlayPauseIcon playing={false} size={16} color="#fff" />
                    <Text style={styles.playAllText}>播放全部</Text>
                    <Text style={styles.playAllCount}>
                      {visibleFavorites.length} 首
                    </Text>
                  </Pressable>
                </View>
              </View>
            }
            ListEmptyComponent={
              <EmptyView
                title="没有匹配的收藏"
                hint="换个关键词试试"
                glyph="♡"
              />
            }
            ListFooterComponent={
              visibleFavorites.length > 0 ? (
                <Text style={styles.tipCenter}>
                  {editMode
                    ? '点击歌曲切换选中 · 全选仅作用于当前筛选结果'
                    : '点击 ♥ 可取消收藏 · 点歌会插入当前播放列表'}
                </Text>
              ) : undefined
            }
            renderItem={({ item }) => (
              <SongRow
                track={item}
                showCover
                active={item.key === currentKey}
                playing={isPlaying}
                favorite
                selectable={editMode}
                selected={editMode && selectedKeys.has(item.key)}
                onPress={() => {
                  if (editMode) {
                    toggleSelectFavorite(item.key);
                  } else {
                    playTrack(item);
                  }
                }}
                onToggleFavorite={
                  editMode ? undefined : () => toggleFavorite(item)
                }
              />
            )}
          />
        )
      ) : null}

      {segment === 'recent' ? (
        recent.length === 0 ? (
          <EmptyView title="还没有播放记录" hint="播放过的歌曲会出现在这里" />
        ) : (
          <FlatList
            data={recent}
            keyExtractor={t => t.key}
            contentContainerStyle={styles.listContent}
            ListHeaderComponent={
              <View style={styles.subHeader}>
                <Text style={styles.subHeaderText}>
                  共 {recent.length} 首
                </Text>
                <Pressable hitSlop={8} onPress={clearRecent}>
                  <Text style={styles.subHeaderAction}>清空记录</Text>
                </Pressable>
              </View>
            }
            renderItem={({ item }) => (
              <SongRow
                track={item}
                showCover
                active={item.key === currentKey}
                playing={isPlaying}
                favorite={favoriteKeys.has(item.key)}
                onPress={() => playTrack(item)}
                onToggleFavorite={() => toggleFavorite(item)}
              />
            )}
          />
        )
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  header: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
  },
  title: {
    color: colors.text,
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: 1,
  },
  segmentRow: {
    flexDirection: 'row',
    marginHorizontal: spacing.lg,
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    padding: 4,
    marginBottom: spacing.sm,
  },
  seg: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: radius.pill,
    alignItems: 'center',
  },
  segActive: {
    backgroundColor: colors.accent,
  },
  segText: {
    color: colors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  segTextActive: {
    color: '#fff',
  },
  listContent: {
    paddingTop: spacing.xs,
    paddingBottom: 150,
  },
  emptyWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 90,
  },
  addBtn: {
    backgroundColor: colors.accent,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.xl,
    paddingVertical: 11,
    marginTop: -40,
  },
  addBtnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
  },
  playlistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
  },
  rowPressed: {
    opacity: 0.65,
  },
  playlistInfo: {
    flex: 1,
    marginLeft: spacing.md,
    marginRight: spacing.sm,
  },
  playlistName: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  playlistMeta: {
    color: colors.textSecondary,
    fontSize: 12,
    marginTop: 5,
  },
  deleteBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: 'rgba(255, 107, 107, 0.4)',
  },
  deleteBtnText: {
    color: colors.danger,
    fontSize: 12,
    fontWeight: '600',
  },
  tipCenter: {
    color: colors.textMuted,
    fontSize: 12,
    textAlign: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
  },
  subHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  subHeaderText: {
    color: colors.textMuted,
    fontSize: 12,
  },
  subHeaderAction: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '600',
  },
  hero: {
    flexDirection: 'row',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
  },
  heroInfo: {
    flex: 1,
    marginLeft: spacing.lg,
    justifyContent: 'center',
  },
  heroTitle: {
    color: colors.text,
    fontSize: 19,
    fontWeight: '800',
    lineHeight: 26,
  },
  heroMeta: {
    color: colors.textSecondary,
    fontSize: 12,
    marginTop: 6,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.xs,
  },
  playAll: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.accent,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
    marginRight: spacing.sm,
    marginBottom: spacing.xs,
  },
  playAllText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
    marginLeft: spacing.sm,
  },
  playAllCount: {
    color: 'rgba(255,255,255,0.8)',
    fontSize: 12,
    marginLeft: spacing.sm,
  },
  playAllDisabled: {
    opacity: 0.45,
  },
  favControls: {
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.sm,
  },
  searchBox: {
    height: 38,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
  },
  searchIcon: {
    color: colors.textMuted,
    fontSize: 16,
    marginRight: spacing.sm,
  },
  searchInput: {
    flex: 1,
    color: colors.text,
    fontSize: 13,
    paddingVertical: 0,
  },
  searchClear: {
    color: colors.textSecondary,
    fontSize: 13,
    fontWeight: '700',
    paddingLeft: spacing.sm,
  },
  favToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
  },
  sortRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: spacing.sm,
  },
  sortChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    marginRight: 6,
  },
  sortChipActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  sortChipText: {
    color: colors.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  sortChipTextActive: {
    color: colors.accent,
  },
  editBtn: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
  },
  editBtnText: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '700',
  },
  editBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  editBarAction: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
  },
  editCount: {
    color: colors.textSecondary,
    fontSize: 12,
  },
  editBarDanger: {
    color: colors.danger,
    fontSize: 12,
    fontWeight: '700',
  },
  disabledText: {
    opacity: 0.4,
  },
  resultText: {
    color: colors.textMuted,
    fontSize: 11,
    marginTop: spacing.xs,
  },
});
