import React, { useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import type { SavedPlaylist } from '../types';
import { useLibraryStore } from '../store/libraryStore';
import { usePlayerStore } from '../store/playerStore';
import Cover from '../components/Cover';
import SongRow from '../components/SongRow';
import PlayPauseIcon from '../components/PlayPauseIcon';
import { EmptyView } from '../components/StateView';
import { colors, radius, spacing } from '../theme';

type Segment = 'playlists' | 'favorites' | 'recent';

export default function LibraryScreen() {
  const [segment, setSegment] = useState<Segment>('playlists');
  const rootNav =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();

  const favorites = useLibraryStore(s => s.favorites);
  const recent = useLibraryStore(s => s.recent);
  const playlists = useLibraryStore(s => s.playlists);
  const toggleFavorite = useLibraryStore(s => s.toggleFavorite);
  const clearRecent = useLibraryStore(s => s.clearRecent);
  const removePlaylist = useLibraryStore(s => s.removePlaylist);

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
              onPress={() => setSegment(s.key)}>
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
                      item.source === 'qq' ? 'QQ 音乐' : '网易云',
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
            data={favorites}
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
                      最近收藏在最前，自动同步
                    </Text>
                  </View>
                </View>
                <View style={styles.actionRow}>
                  <Pressable
                    style={({ pressed }) => [
                      styles.playAll,
                      pressed && styles.rowPressed,
                    ]}
                    onPress={() => playQueue(favorites, 0)}>
                    <PlayPauseIcon playing={false} size={16} color="#fff" />
                    <Text style={styles.playAllText}>播放全部</Text>
                    <Text style={styles.playAllCount}>
                      {favorites.length} 首
                    </Text>
                  </Pressable>
                </View>
              </View>
            }
            ListFooterComponent={
              <Text style={styles.tipCenter}>
                点击 ♥ 可取消收藏 · 点歌会插入当前播放列表
              </Text>
            }
            renderItem={({ item }) => (
              <SongRow
                track={item}
                showCover
                active={item.key === currentKey}
                playing={isPlaying}
                favorite
                onPress={() => playTrack(item)}
                onToggleFavorite={() => toggleFavorite(item)}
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
});
