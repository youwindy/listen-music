import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { HOT_KEYWORDS } from '../config';
import { SEARCH_PAGE_SIZE, searchSongs } from '../api';
import type { TabParamList } from '../navigation/types';
import type { Track } from '../types';
import { useLibraryStore } from '../store/libraryStore';
import { usePlayerStore } from '../store/playerStore';
import SongRow from '../components/SongRow';
import { EmptyView, ErrorView, LoadingView } from '../components/StateView';
import { colors, radius, spacing } from '../theme';

type Props = BottomTabScreenProps<TabParamList, 'Search'>;

export default function SearchScreen({ route, navigation }: Props) {
  const [keyword, setKeyword] = useState('');
  const [results, setResults] = useState<Track[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqIdRef = useRef(0);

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
  const currentKey =
    curIndex >= 0 && queue[curIndex] ? queue[curIndex].key : undefined;

  const favoriteKeys = useMemo(
    () => new Set(favorites.map(t => t.key)),
    [favorites],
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

  // 从「我的 - 搜索历史」跳转过来时自动搜索
  const routeKeyword = route.params?.keyword;
  const routeTs = route.params?.ts;
  useEffect(() => {
    if (routeKeyword && routeTs) {
      runSearch(routeKeyword);
      navigation.setParams({ keyword: undefined, ts: undefined });
    }
  }, [routeKeyword, routeTs, runSearch, navigation]);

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

  const clearInput = () => {
    reqIdRef.current++;
    setKeyword('');
    setResults([]);
    setSearched(false);
    setError(null);
    setLoading(false);
    setLoadingMore(false);
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <Text style={styles.title}>搜索</Text>
        <View style={styles.searchRow}>
          <View style={styles.inputWrap}>
            <Text style={styles.searchIcon}>🔍</Text>
            <TextInput
              style={styles.input}
              value={keyword}
              onChangeText={setKeyword}
              placeholder="搜索歌曲、歌手"
              placeholderTextColor={colors.textMuted}
              returnKeyType="search"
              onSubmitEditing={() => runSearch(keyword)}
              autoCorrect={false}
              autoCapitalize="none"
              selectionColor={colors.accent}
            />
            {keyword.length > 0 ? (
              <Pressable hitSlop={8} onPress={clearInput}>
                <Text style={styles.clearIcon}>✕</Text>
              </Pressable>
            ) : null}
          </View>
          <Pressable
            style={({ pressed }) => [
              styles.searchBtn,
              pressed && styles.pressed,
            ]}
            onPress={() => runSearch(keyword)}>
            <Text style={styles.searchBtnText}>搜索</Text>
          </Pressable>
        </View>
      </View>

      {loading ? (
        <LoadingView text="搜索中…" />
      ) : error ? (
        <ErrorView message={error} onRetry={() => runSearch(keyword)} />
      ) : searched ? (
        results.length === 0 ? (
          <EmptyView
            title="没有找到相关歌曲"
            hint="换个关键词试试"
            glyph="🔍"
          />
        ) : (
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
        )
      ) : (
        <ScrollView
          contentContainerStyle={styles.idleContent}
          keyboardShouldPersistTaps="handled">
          {history.length > 0 ? (
            <>
              <View style={styles.chipHeader}>
                <Text style={styles.chipTitle}>搜索历史</Text>
                <Pressable hitSlop={8} onPress={clearHistory}>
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
              <Pressable
                key={k}
                style={styles.chip}
                onPress={() => runSearch(k)}>
                <Text style={styles.chipText}>{k}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.tip}>搜索记录会自动保存在上方，长按词条可删除</Text>
        </ScrollView>
      )}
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
    paddingBottom: spacing.sm,
  },
  title: {
    color: colors.text,
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: 1,
    marginBottom: spacing.md,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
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
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.75,
  },
  searchBtnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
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
