import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  CHARTS,
  HOT_KEYWORDS,
  QQ_HOT_CHART,
  QQ_HOT_CHART_ID,
} from '../config';
import { SEARCH_PAGE_SIZE, searchSongs } from '../api';
import type { RootStackParamList } from '../navigation/types';
import type { Track } from '../types';
import { useLibraryStore } from '../store/libraryStore';
import { usePlayerStore } from '../store/playerStore';
import { useSettingsStore } from '../store/settingsStore';
import Cover from '../components/Cover';
import SongRow from '../components/SongRow';
import { EmptyView, ErrorView, LoadingView } from '../components/StateView';
import { artistsText } from '../utils/format';
import { colors, radius, spacing } from '../theme';

/**
 * 首页（发现）：
 * - 顶部为搜索栏（搜索已并入首页，不再有独立搜索 Tab）；
 * - 未搜索时展示排行榜与最近播放；输入框聚焦且未提交时展示搜索历史与热门搜索；
 * - 提交后展示搜索结果（分页加载更多），清空输入即回到首页内容。
 */
export default function DiscoverScreen() {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const recent = useLibraryStore(s => s.recent);
  const history = useLibraryStore(s => s.searchHistory);
  const addHistory = useLibraryStore(s => s.addSearchHistory);
  const clearHistory = useLibraryStore(s => s.clearSearchHistory);
  const removeHistory = useLibraryStore(s => s.removeSearchHistory);
  const favorites = useLibraryStore(s => s.favorites);
  const toggleFavorite = useLibraryStore(s => s.toggleFavorite);
  const playTrack = usePlayerStore(s => s.playTrack);
  const queue = usePlayerStore(s => s.queue);
  const curIndex = usePlayerStore(s => s.index);
  const isPlaying = usePlayerStore(s => s.isPlaying);
  const provider = useSettingsStore(s => s.provider);

  const [keyword, setKeyword] = useState('');
  const [results, setResults] = useState<Track[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searched, setSearched] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqIdRef = useRef(0);

  const currentKey =
    curIndex >= 0 && queue[curIndex] ? queue[curIndex].key : undefined;
  const favoriteKeys = useMemo(
    () => new Set(favorites.map(t => t.key)),
    [favorites],
  );
  const charts = useMemo(
    () =>
      provider === 'auto' || provider === 'qq' || provider === 'meting'
        ? [QQ_HOT_CHART, ...CHARTS]
        : CHARTS,
    [provider],
  );

  const runSearch = useCallback(
    async (raw: string) => {
      const kw = raw.trim();
      if (!kw) {
        return;
      }
      Keyboard.dismiss();
      const reqId = ++reqIdRef.current;
      setKeyword(kw);
      setSearchFocused(false);
      setLoading(true);
      setSearched(true);
      setError(null);
      setResults([]);
      setPage(1);
      setHasMore(false);
      addHistory(kw);
      try {
        const list = await searchSongs(kw, 1, SEARCH_PAGE_SIZE);
        if (reqId !== reqIdRef.current) {
          return;
        }
        setResults(list);
        setHasMore(list.length >= SEARCH_PAGE_SIZE);
      } catch (e) {
        if (reqId !== reqIdRef.current) {
          return;
        }
        setError(e instanceof Error ? e.message : '搜索失败');
      } finally {
        if (reqId === reqIdRef.current) {
          setLoading(false);
        }
      }
    },
    [addHistory],
  );

  const loadMore = async () => {
    if (loading || loadingMore || !hasMore || !searched || error) {
      return;
    }
    const kw = keyword.trim();
    if (!kw) {
      return;
    }
    const reqId = reqIdRef.current;
    const nextPage = page + 1;
    setLoadingMore(true);
    try {
      const list = await searchSongs(kw, nextPage, SEARCH_PAGE_SIZE);
      if (reqId !== reqIdRef.current) {
        return;
      }
      setResults(prev => {
        const seen = new Set(prev.map(t => t.key));
        return [...prev, ...list.filter(t => !seen.has(t.key))];
      });
      setPage(nextPage);
      setHasMore(list.length >= SEARCH_PAGE_SIZE);
    } catch {
      if (reqId === reqIdRef.current) {
        setHasMore(false);
      }
    } finally {
      if (reqId === reqIdRef.current) {
        setLoadingMore(false);
      }
    }
  };

  /** 清空搜索：作废在途请求并回到首页内容（排行榜 / 最近播放）。 */
  const clearInput = () => {
    reqIdRef.current++;
    setKeyword('');
    setResults([]);
    setSearched(false);
    setError(null);
    setLoading(false);
    setLoadingMore(false);
    setSearchFocused(false);
    Keyboard.dismiss();
  };

  const renderSearchIdle = () => (
    <ScrollView
      contentContainerStyle={styles.idleContent}
      keyboardShouldPersistTaps="handled">
      {history.length > 0 ? (
        <>
          <View style={styles.chipHeader}>
            <Text style={styles.chipTitle}>搜索历史</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="清空搜索历史"
              hitSlop={8}
              onPress={clearHistory}>
              <Text style={styles.chipAction}>清空</Text>
            </Pressable>
          </View>
          <View style={styles.chips}>
            {history.map(k => (
              <Pressable
                key={k}
                style={styles.chip}
                onPress={() => runSearch(k)}
                onLongPress={() => removeHistory(k)}>
                <Text style={styles.chipText}>{k}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.tip}>点击词条搜索，长按删除记录</Text>
        </>
      ) : null}
      <View style={styles.chipHeader}>
        <Text style={styles.chipTitle}>热门搜索</Text>
      </View>
      <View style={styles.chips}>
        {HOT_KEYWORDS.map(k => (
          <Pressable key={k} style={styles.chip} onPress={() => runSearch(k)}>
            <Text style={styles.chipText}>{k}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={styles.tip}>搜索记录会自动保存在上方，长按词条可删除</Text>
    </ScrollView>
  );

  const renderHome = () => (
    <ScrollView
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled">
      <View style={styles.header}>
        <Text style={styles.title}>听歌</Text>
        <Text style={styles.subtitle}>发现好音乐</Text>
      </View>

      <Text style={styles.sectionTitle}>排行榜</Text>
      <View style={styles.grid}>
        {charts.map(chart => (
          <Pressable
            key={chart.id}
            style={({ pressed }) => [
              styles.chartCard,
              pressed && styles.pressed,
            ]}
            onPress={() =>
              navigation.navigate('Playlist', {
                id: chart.id,
                title: chart.name,
                source: chart.id === QQ_HOT_CHART_ID ? 'qq' : 'netease',
              })
            }>
            <View
              style={[
                styles.chartBadge,
                {
                  backgroundColor: `${chart.color}26`,
                  borderColor: `${chart.color}66`,
                },
              ]}>
              <Text style={[styles.chartGlyph, { color: chart.color }]}>
                {chart.glyph}
              </Text>
            </View>
            <Text style={styles.chartName}>{chart.name}</Text>
            <Text style={styles.chartDesc}>{chart.desc}</Text>
          </Pressable>
        ))}
      </View>

      {recent.length > 0 ? (
        <>
          <Text style={styles.sectionTitle}>最近播放</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.recentRow}>
            {recent.slice(0, 15).map(t => (
              <Pressable
                key={t.key}
                style={styles.recentItem}
                onPress={() => playTrack(t)}>
                <Cover track={t} size={96} radius={12} />
                <Text numberOfLines={1} style={styles.recentName}>
                  {t.name}
                </Text>
                <Text numberOfLines={1} style={styles.recentArtist}>
                  {artistsText(t.artists)}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </>
      ) : null}

      <Text style={styles.footer}>
        数据来自公共音乐接口 · 仅供个人学习使用
      </Text>
    </ScrollView>
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.searchHeader}>
        <View style={styles.inputWrap}>
          <Text style={styles.searchIcon}>🔍</Text>
          <TextInput
            style={styles.input}
            value={keyword}
            onChangeText={setKeyword}
            onFocus={() => {
              if (!searched) {
                setSearchFocused(true);
              }
            }}
            placeholder="搜索歌曲、歌手"
            placeholderTextColor={colors.textMuted}
            returnKeyType="search"
            onSubmitEditing={() => runSearch(keyword)}
            autoCorrect={false}
            autoCapitalize="none"
            selectionColor={colors.accent}
            accessibilityLabel="搜索歌曲或歌手"
          />
          {keyword.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="清空搜索"
              hitSlop={8}
              onPress={clearInput}>
              <Text style={styles.clearIcon}>✕</Text>
            </Pressable>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="搜索"
          style={({ pressed }) => [styles.searchBtn, pressed && styles.pressed]}
          onPress={() => runSearch(keyword)}>
          <Text style={styles.searchBtnText}>搜索</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="设置"
          hitSlop={10}
          style={styles.settingsBtn}
          onPress={() => navigation.navigate('Settings')}>
          <Text style={styles.settingsIcon}>⚙</Text>
        </Pressable>
      </View>

      {loading ? (
        <LoadingView text="搜索中…" />
      ) : error ? (
        <ErrorView message={error} onRetry={() => runSearch(keyword)} />
      ) : searched && results.length > 0 ? (
        <FlatList
          data={results}
          keyExtractor={t => t.key}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={styles.listContent}
          renderItem={({ item, index }) => (
            <SongRow
              track={item}
              index={index}
              active={item.key === currentKey}
              playing={isPlaying}
              favorite={favoriteKeys.has(item.key)}
              onPress={() => playTrack(item)}
              onToggleFavorite={() => toggleFavorite(item)}
            />
          )}
          onEndReached={loadMore}
          onEndReachedThreshold={0.4}
          ListFooterComponent={
            <View style={styles.footerBox}>
              {loadingMore ? (
                <ActivityIndicator color={colors.accent} />
              ) : (
                <Text style={styles.footerText}>
                  {hasMore ? '上拉加载更多' : '没有更多了'}
                </Text>
              )}
            </View>
          }
        />
      ) : searched ? (
        <EmptyView
          title="没有找到相关歌曲"
          hint="换个关键词试试"
          glyph="🔍"
        />
      ) : searchFocused ? (
        renderSearchIdle()
      ) : (
        renderHome()
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  searchHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  inputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    height: 44,
  },
  searchIcon: {
    fontSize: 13,
    marginRight: spacing.sm,
  },
  input: {
    flex: 1,
    color: colors.text,
    fontSize: 14,
    paddingVertical: 0,
  },
  clearIcon: {
    color: colors.textMuted,
    fontSize: 14,
    paddingHorizontal: spacing.xs,
  },
  searchBtn: {
    marginLeft: spacing.sm,
    height: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBtnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
  },
  settingsBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: spacing.sm,
  },
  settingsIcon: {
    color: colors.textSecondary,
    fontSize: 20,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingBottom: 150,
  },
  header: {
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
  },
  title: {
    color: colors.text,
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: 1,
  },
  subtitle: {
    color: colors.textSecondary,
    fontSize: 13,
    marginTop: 4,
  },
  pressed: {
    opacity: 0.75,
  },
  sectionTitle: {
    color: colors.text,
    fontSize: 17,
    fontWeight: '700',
    marginBottom: spacing.md,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  chartCard: {
    width: '48.5%',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  chartBadge: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  chartGlyph: {
    fontSize: 17,
    fontWeight: '800',
  },
  chartName: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  chartDesc: {
    color: colors.textSecondary,
    fontSize: 12,
    marginTop: 4,
  },
  recentRow: {
    paddingBottom: spacing.lg,
  },
  recentItem: {
    width: 96,
    marginRight: spacing.md,
  },
  recentName: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '600',
    marginTop: spacing.sm,
  },
  recentArtist: {
    color: colors.textMuted,
    fontSize: 11,
    marginTop: 2,
  },
  footer: {
    color: colors.textMuted,
    fontSize: 11,
    textAlign: 'center',
    marginTop: spacing.xl,
  },
  listContent: {
    paddingTop: spacing.sm,
    paddingBottom: 150,
  },
  footerBox: {
    paddingVertical: spacing.lg,
    alignItems: 'center',
  },
  footerText: {
    color: colors.textMuted,
    fontSize: 12,
  },
  idleContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: 150,
  },
  chipHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
    marginTop: spacing.sm,
  },
  chipTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
  chipAction: {
    color: colors.textSecondary,
    fontSize: 13,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: spacing.lg,
  },
  chip: {
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.lg,
    paddingVertical: 8,
    marginRight: spacing.sm,
    marginBottom: spacing.sm,
  },
  chipText: {
    color: colors.textSecondary,
    fontSize: 13,
  },
  tip: {
    color: colors.textMuted,
    fontSize: 12,
    marginTop: spacing.sm,
  },
});
