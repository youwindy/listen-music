import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import { getPlaylist, getSongUrl } from '../api';
import type { PlaylistInfo } from '../types';
import { playlistKey, useLibraryStore } from '../store/libraryStore';
import { useFailureStore } from '../store/failureStore';
import { usePlayerStore } from '../store/playerStore';
import {
  resolvePlaylistTracks,
  type PlaylistImportSummary,
} from '../utils/importPlaylist';
import { filterTracks } from '../utils/library';
import Cover from '../components/Cover';
import SongRow from '../components/SongRow';
import PlayPauseIcon from '../components/PlayPauseIcon';
import { ErrorView, LoadingView, EmptyView } from '../components/StateView';
import { sourceLabel } from '../utils/format';
import { colors, radius, spacing } from '../theme';

export default function PlaylistScreen() {
  const route = useRoute<RouteProp<RootStackParamList, 'Playlist'>>();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { id, source, saved, snapshot } = route.params;

  const [info, setInfo] = useState<PlaylistInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const [checking, setChecking] = useState(false);
  const [checkProgress, setCheckProgress] = useState({ done: 0, total: 0 });
  const [checkSummary, setCheckSummary] = useState<PlaylistImportSummary | null>(
    null,
  );

  const mountedRef = useRef(true);
  const checkSeqRef = useRef(0);
  /** 当前有效的检测编号；取消 / 卸载后置 0，旧检测结果与进度回调会全部丢弃 */
  const activeCheckRef = useRef(0);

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

  const infoTracks = info?.tracks;
  // 搜索只过滤当前展示列表，不修改 info.tracks 与已保存歌单
  const visibleTracks = useMemo(
    () => (infoTracks ? filterTracks(infoTracks, query) : []),
    [infoTracks, query],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeCheckRef.current = 0;
    };
  }, []);

  const load = useCallback(async () => {
    // 歌单导入 / 手动检测后的快照：直接展示，不再重复请求
    if (snapshot) {
      setInfo(snapshot);
      setError(null);
      setLoading(false);
      if (snapshot.name) {
        navigation.setOptions({ title: snapshot.name });
      }
      return;
    }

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
      // Meting 歌单接口不返回歌单名称：榜单等带标题进入时沿用入口标题（如「热歌榜」），
      // 不显示通用的「网易云歌单 xxx」。
      const paramTitle = route.params.title;
      const isGenericMetingName =
        data.source === 'meting' &&
        !!paramTitle &&
        data.name.endsWith(`歌单 ${id}`);
      const display = isGenericMetingName
        ? { ...data, name: paramTitle as string }
        : data;
      setInfo(display);
      if (display.name) {
        navigation.setOptions({ title: display.name });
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
  }, [id, source, saved, snapshot, navigation, route.params.title]);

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

  /** 手动检测可播放：确认无源的曲目跳过并记录；网络异常等无法判断的曲目保留。 */
  const runCheck = async () => {
    if (checking || !info || info.tracks.length === 0) {
      return;
    }
    const runId = ++checkSeqRef.current;
    activeCheckRef.current = runId;
    setChecking(true);
    setCheckSummary(null);
    setCheckProgress({ done: 0, total: info.tracks.length });
    try {
      const result = await resolvePlaylistTracks(
        info,
        t => getSongUrl(t),
        {
          concurrency: 6,
          errorPolicy: 'keep',
          onProgress: (done, total) => {
            if (activeCheckRef.current === runId && mountedRef.current) {
              setCheckProgress({ done, total });
            }
          },
          isCancelled: () => activeCheckRef.current !== runId,
        },
      );
      if (!result || activeCheckRef.current !== runId || !mountedRef.current) {
        return;
      }
      const failureStore = useFailureStore.getState();
      result.failures.forEach(failure => {
        failureStore.record({
          key: failure.track.key,
          name: failure.track.name || '未知歌曲',
          artists: failure.track.artists,
          source: failure.track.source,
          stage: 'import',
          reason: failure.reason,
        });
      });
      const filtered = result.playlist;
      const wasSaved = useLibraryStore
        .getState()
        .playlists.some(p => p.key === playlistKey(filtered));
      setInfo(filtered);
      setCheckSummary(result.summary);
      // 更新路由快照，避免页面重建后回到过滤前的列表
      navigation.setParams({ snapshot: filtered });
      if (wasSaved && result.summary.skipped > 0) {
        // 已保存歌单同步更新为过滤后的快照，重新打开不会再出现已跳过的曲目
        savePlaylist(filtered);
      }
    } catch (e) {
      if (activeCheckRef.current === runId && mountedRef.current) {
        Alert.alert('检测失败', e instanceof Error ? e.message : '请稍后重试');
      }
    } finally {
      if (activeCheckRef.current === runId) {
        activeCheckRef.current = 0;
        if (mountedRef.current) {
          setChecking(false);
          setCheckProgress({ done: 0, total: 0 });
        }
      }
    }
  };

  /** 取消检测：立即恢复界面，在途结果 / 进度回调按检测编号作废，不写失败记录。 */
  const cancelCheck = () => {
    activeCheckRef.current = 0;
    setChecking(false);
    setCheckProgress({ done: 0, total: 0 });
  };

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
  const searching = query.trim().length > 0;
  const isSaved = playlists.some(p => p.key === playlistKey(info));

  const onToggleSave = () => {
    if (isSaved) {
      confirmRemove(info);
    } else {
      savePlaylist(info);
    }
  };

  return (
    <View style={styles.fill}>
      {tracks.length > 0 || query.length > 0 ? (
        <View style={styles.searchWrap}>
          <View style={styles.searchBox}>
            <Text style={styles.searchIcon}>⌕</Text>
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="搜索歌单内歌曲 / 歌手 / 专辑"
              placeholderTextColor={colors.textMuted}
              style={styles.searchInput}
              returnKeyType="search"
              autoCorrect={false}
              autoCapitalize="none"
              accessibilityLabel="搜索歌单内歌曲"
              selectionColor={colors.accent}
            />
            {query ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="清除歌单搜索"
                hitSlop={8}
                onPress={() => setQuery('')}>
                <Text style={styles.searchClear}>✕</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}
      <FlatList
        style={styles.fill}
        data={visibleTracks}
        keyExtractor={(t, i) => `${t.key}:${i}`}
        keyboardShouldPersistTaps="handled"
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
                  {searching
                    ? `找到 ${visibleTracks.length} 首 / 共 ${tracks.length} 首`
                    : `共 ${info.trackCount || tracks.length} 首`}{' '}
                  · {sourceLabel(info.source)}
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
              {visibleTracks.length > 0 ? (
                <Pressable
                  style={({ pressed }) => [
                    styles.playAll,
                    pressed && styles.pressed,
                  ]}
                  onPress={() => playQueue(visibleTracks, 0)}>
                  <PlayPauseIcon playing={false} size={16} color="#fff" />
                  <Text style={styles.playAllText}>
                    {searching ? '播放搜索结果' : '播放全部'}
                  </Text>
                  <Text style={styles.playAllCount}>
                    {visibleTracks.length} 首
                  </Text>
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
            {checking ? (
              <View style={styles.checkRow}>
                <Text style={styles.checkProgress}>
                  正在检测可播放 {checkProgress.done}/{checkProgress.total}…
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="取消检测"
                  style={({ pressed }) => [
                    styles.checkCancelBtn,
                    pressed && styles.pressed,
                  ]}
                  onPress={cancelCheck}
                  hitSlop={4}>
                  <Text style={styles.checkCancelText}>取消</Text>
                </Pressable>
              </View>
            ) : tracks.length > 0 ? (
              <View style={styles.checkRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="检测可播放"
                  style={({ pressed }) => [
                    styles.checkBtn,
                    pressed && styles.pressed,
                  ]}
                  onPress={runCheck}
                  hitSlop={4}>
                  <Text style={styles.checkBtnText}>检测可播放</Text>
                </Pressable>
              </View>
            ) : null}
            {checkSummary ? (
              <View style={styles.checkBanner}>
                <Text style={styles.checkBannerText}>
                  {`检测完成：共 ${checkSummary.total} 首，保留 ${checkSummary.kept} 首` +
                    (checkSummary.skipped > 0
                      ? `，跳过 ${checkSummary.skipped} 首无法播放的曲目（已记录）`
                      : '') +
                    (checkSummary.uncertain > 0
                      ? `；${checkSummary.uncertain} 首检测失败已保留`
                      : '')}
                </Text>
              </View>
            ) : null}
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
          searching && tracks.length > 0 ? (
            <View>
              <EmptyView
                title="未找到匹配的歌曲"
                hint={`没有找到与「${query.trim()}」匹配的歌曲，换个关键词试试`}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="清空搜索"
                style={({ pressed }) => [
                  styles.emptyClearBtn,
                  pressed && styles.pressed,
                ]}
                onPress={() => setQuery('')}>
                <Text style={styles.emptyClearText}>清空搜索</Text>
              </Pressable>
            </View>
          ) : (
            <EmptyView
              title="歌单为空"
              hint={
                checkSummary &&
                checkSummary.skipped > 0 &&
                checkSummary.skipped === checkSummary.total
                  ? '所有曲目均检测为无法播放，已跳过并记录到解析失败记录'
                  : '暂时没有可播放的曲目'
              }
            />
          )
        }
        renderItem={({ item, index }) => (
          <SongRow
            track={item}
            index={index}
            active={item.key === currentKey}
            playing={isPlaying}
            favorite={favoriteKeys.has(item.key)}
            onPress={() => playQueue(visibleTracks, index)}
            onToggleFavorite={() => toggleFavorite(item)}
          />
        )}
        ListFooterComponent={
          visibleTracks.length > 0 ? (
            <Text style={styles.footer}>
              {searching
                ? `— 已显示 ${visibleTracks.length} 首 / 共 ${tracks.length} 首 —`
                : `— 已经到底了 · 共 ${tracks.length} 首 —`}
            </Text>
          ) : undefined
        }
      />
    </View>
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
  searchWrap: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
    backgroundColor: colors.bg,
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
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    paddingHorizontal: spacing.lg,
    marginTop: spacing.xs,
  },
  checkBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    marginBottom: spacing.xs,
  },
  checkBtnText: {
    color: colors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  checkProgress: {
    color: colors.textSecondary,
    fontSize: 12,
    marginRight: spacing.sm,
    marginBottom: spacing.xs,
  },
  checkCancelBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceHi,
    marginBottom: spacing.xs,
  },
  checkCancelText: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '600',
  },
  checkBanner: {
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: 'rgba(255, 180, 84, 0.45)',
    backgroundColor: 'rgba(255, 180, 84, 0.12)',
  },
  checkBannerText: {
    color: colors.warning,
    fontSize: 12,
    lineHeight: 18,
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
  emptyClearBtn: {
    alignSelf: 'center',
    marginTop: -spacing.md,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  emptyClearText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  footer: {
    color: colors.textMuted,
    fontSize: 11,
    textAlign: 'center',
    paddingVertical: spacing.xl,
  },
});
