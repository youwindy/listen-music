import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import { getPlaylist } from '../api';
import type { PlaylistInfo } from '../types';
import { playlistKey, useLibraryStore } from '../store/libraryStore';
import { usePlayerStore } from '../store/playerStore';
import Cover from '../components/Cover';
import SongRow from '../components/SongRow';
import PlayPauseIcon from '../components/PlayPauseIcon';
import { ErrorView, LoadingView, EmptyView } from '../components/StateView';
import { colors, radius, spacing } from '../theme';

export default function PlaylistScreen() {
  const route = useRoute<RouteProp<RootStackParamList, 'Playlist'>>();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { id, source, saved } = route.params;

  const [info, setInfo] = useState<PlaylistInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  const favorites = useLibraryStore(s => s.favorites);
  const toggleFavorite = useLibraryStore(s => s.toggleFavorite);
  const playlists = useLibraryStore(s => s.playlists);
  const savePlaylist = useLibraryStore(s => s.savePlaylist);
  const removePlaylist = useLibraryStore(s => s.removePlaylist);
  const playQueue = usePlayerStore(s => s.playQueue);
  const queue = usePlayerStore(s => s.queue);
  const curIndex = usePlayerStore(s => s.index);
  const isPlaying = usePlayerStore(s => s.isPlaying);
  const currentKey =
    curIndex >= 0 && queue[curIndex] ? queue[curIndex].key : undefined;

  const favoriteKeys = useMemo(
    () => new Set(favorites.map(t => t.key)),
    [favorites],
  );

  const load = useCallback(async () => {
    const findLocal = () =>
      useLibraryStore
        .getState()
        .playlists.find(p => p.id === id && (!source || p.source === source));

    // 从「我的歌单」进入：直接展示本地保存的快照，无需联网
    if (saved) {
      const local = findLocal();
      if (local) {
        setInfo(local);
        setError(null);
        setLoading(false);
        navigation.setOptions({ title: local.name });
        return;
      }
    }

    setLoading(true);
    setError(null);
    try {
      const data = await getPlaylist(id, source);
      setInfo(data);
      if (data.name) {
        navigation.setOptions({ title: data.name });
      }
    } catch (e) {
      // 网络失败时，如果本地已保存过该歌单，则回退到保存的快照
      const local = findLocal();
      if (local) {
        setInfo(local);
        navigation.setOptions({ title: local.name });
      } else {
        setError(e instanceof Error ? e.message : '歌单加载失败');
      }
    } finally {
      setLoading(false);
    }
  }, [id, source, saved, navigation]);

  useEffect(() => {
    load();
  }, [load]);

  const confirmRemove = useCallback(
    (target: PlaylistInfo) => {
      Alert.alert('移除歌单', `确定从「我的歌单」移除「${target.name}」吗？`, [
        { text: '取消', style: 'cancel' },
        {
          text: '移除',
          style: 'destructive',
          onPress: () => removePlaylist(playlistKey(target)),
        },
      ]);
    },
    [removePlaylist],
  );

  if (loading) {
    return (
      <View style={styles.fill}>
        <LoadingView text="歌单加载中…" />
      </View>
    );
  }

  if (error || !info) {
    return (
      <View style={styles.fill}>
        <ErrorView message={error || '歌单加载失败'} onRetry={load} />
      </View>
    );
  }

  const tracks = info.tracks;
  const isSaved = playlists.some(p => p.key === playlistKey(info));

  const onToggleSave = () => {
    if (isSaved) {
      confirmRemove(info);
    } else {
      savePlaylist(info);
    }
  };

  return (
    <FlatList
      style={styles.fill}
      data={tracks}
      keyExtractor={(t, i) => `${t.key}:${i}`}
      contentContainerStyle={styles.listContent}
      ListHeaderComponent={
        <View>
          <View style={styles.hero}>
            <Cover uri={info.cover} size={116} radius={14} />
            <View style={styles.heroInfo}>
              <Text numberOfLines={2} style={styles.heroTitle}>
                {info.name}
              </Text>
              {info.creator ? (
                <Text style={styles.heroMeta}>by {info.creator}</Text>
              ) : null}
              <Text style={styles.heroMeta}>
                共 {info.trackCount || tracks.length} 首
                {info.source === 'qq' ? ' · QQ 音乐' : ' · 网易云音乐'}
              </Text>
            </View>
          </View>
          {info.description ? (
            <Pressable onPress={() => setExpanded(v => !v)}>
              <Text
                numberOfLines={expanded ? undefined : 2}
                style={styles.desc}>
                {info.description}
              </Text>
            </Pressable>
          ) : null}
          <View style={styles.actionRow}>
            {tracks.length > 0 ? (
              <Pressable
                style={({ pressed }) => [
                  styles.playAll,
                  pressed && styles.pressed,
                ]}
                onPress={() => playQueue(tracks, 0)}>
                <PlayPauseIcon playing={false} size={16} color="#fff" />
                <Text style={styles.playAllText}>播放全部</Text>
                <Text style={styles.playAllCount}>{tracks.length} 首</Text>
              </Pressable>
            ) : null}
            <Pressable
              style={({ pressed }) => [
                styles.saveBtn,
                isSaved && styles.saveBtnOn,
                pressed && styles.pressed,
              ]}
              onPress={onToggleSave}
              hitSlop={4}>
              <Text
                style={[
                  styles.saveBtnText,
                  isSaved && styles.saveBtnTextOn,
                ]}>
                {isSaved ? '★ 已保存' : '☆ 保存歌单'}
              </Text>
            </Pressable>
          </View>
          {isSaved ? (
            <Text style={styles.savedHint}>
              已保存到「我的 - 歌单」，可离线查看列表；点击「已保存」可移除
            </Text>
          ) : (
            <Text style={styles.savedHint}>
              保存后可在「我的 - 歌单」中随时打开，无需再次解析
            </Text>
          )}
        </View>
      }
      ListEmptyComponent={
        <EmptyView title="歌单为空" hint="暂时没有可播放的曲目" />
      }
      renderItem={({ item, index }) => (
        <SongRow
          track={item}
          index={index}
          active={item.key === currentKey}
          playing={isPlaying}
          favorite={favoriteKeys.has(item.key)}
          onPress={() => playQueue(tracks, index)}
          onToggleFavorite={() => toggleFavorite(item)}
        />
      )}
      ListFooterComponent={
        tracks.length > 0 ? (
          <Text style={styles.footer}>— 已经到底了 · 共 {tracks.length} 首 —</Text>
        ) : undefined
      }
    />
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  listContent: {
    paddingBottom: 150,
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
  desc: {
    color: colors.textSecondary,
    fontSize: 12,
    lineHeight: 19,
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.md,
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
  pressed: {
    opacity: 0.8,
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
  saveBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
    marginBottom: spacing.xs,
  },
  saveBtnOn: {
    borderColor: colors.accent,
    backgroundColor: 'rgba(255, 77, 109, 0.14)',
  },
  saveBtnText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  saveBtnTextOn: {
    color: colors.accent,
  },
  savedHint: {
    color: colors.textMuted,
    fontSize: 11,
    lineHeight: 16,
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.sm,
  },
  footer: {
    color: colors.textMuted,
    fontSize: 11,
    textAlign: 'center',
    paddingVertical: spacing.xl,
  },
});
