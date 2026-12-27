import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import type { Track } from '../types';
import { usePlayerStore } from '../store/playerStore';
import Cover from '../components/Cover';
import OptionSheet, { type SheetOption } from '../components/OptionSheet';
import { EmptyView } from '../components/StateView';
import { artistsText, formatDurationMs } from '../utils/format';
import { colors, radius, spacing } from '../theme';

const ROW_HEIGHT = 64;

/** 播放列表（当前播放队列）：查看队列、点歌切换、移除单曲、清空队列。 */
export default function QueueScreen() {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const queue = usePlayerStore(s => s.queue);
  const curIndex = usePlayerStore(s => s.index);
  const isPlaying = usePlayerStore(s => s.isPlaying);
  const repeat = usePlayerStore(s => s.repeat);
  const shuffle = usePlayerStore(s => s.shuffle);
  const playAt = usePlayerStore(s => s.playAt);
  const removeFromQueue = usePlayerStore(s => s.removeFromQueue);
  const moveQueueItem = usePlayerStore(s => s.moveQueueItem);
  const playNext = usePlayerStore(s => s.playNext);
  const clearQueue = usePlayerStore(s => s.clearQueue);

  const [menuIndex, setMenuIndex] = useState<number | null>(null);
  const listRef = useRef<FlatList<Track>>(null);
  const initialIndexRef = useRef(curIndex);

  // 打开时自动滚动到当前播放曲目附近
  useEffect(() => {
    const target = initialIndexRef.current;
    if (target <= 0) {
      return;
    }
    const timer = setTimeout(() => {
      listRef.current?.scrollToIndex({
        index: target,
        viewPosition: 0.35,
        animated: false,
      });
    }, 100);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (menuIndex !== null && (menuIndex < 0 || menuIndex >= queue.length)) {
      setMenuIndex(null);
    }
  }, [menuIndex, queue.length]);

  const confirmClear = () => {
    Alert.alert('清空播放列表', '确定清空播放列表并停止播放吗？', [
      { text: '取消', style: 'cancel' },
      {
        text: '清空',
        style: 'destructive',
        onPress: () => clearQueue(),
      },
    ]);
  };

  if (queue.length === 0) {
    return (
      <View style={styles.root}>
        <EmptyView
          title="播放列表为空"
          hint="去发现页挑一首歌，播放列表会自动生成"
          glyph="♫"
        />
      </View>
    );
  }

  const validMenuIndex =
    menuIndex !== null && menuIndex >= 0 && menuIndex < queue.length
      ? menuIndex
      : null;
  const menuTrack = validMenuIndex !== null ? queue[validMenuIndex] : undefined;
  let menuOptions: SheetOption[] = [];

  if (validMenuIndex !== null) {
    const isOnlyOne = queue.length <= 1;
    const isFirst = validMenuIndex === 0;
    const isLast = validMenuIndex === queue.length - 1;
    const isCurrent = validMenuIndex === curIndex;
    const currentIsLast = curIndex >= 0 && curIndex === queue.length - 1;
    const isAlreadyNext =
      curIndex >= 0 &&
      ((!currentIsLast && validMenuIndex === curIndex + 1) ||
        (currentIsLast && repeat === 'all' && validMenuIndex === 0));

    let nextHint: string | undefined;
    if (shuffle) {
      nextHint = '随机播放中';
    } else if (isOnlyOne) {
      nextHint = '仅一首';
    } else if (curIndex < 0) {
      nextHint = '未在播放';
    } else if (isCurrent) {
      nextHint = '当前播放';
    } else if (currentIsLast && repeat !== 'all') {
      nextHint = '已是最后一首';
    } else if (isAlreadyNext) {
      nextHint = '已是下一首';
    }

    menuOptions = [
      {
        key: 'play-next',
        label: '下一首播放',
        hint: nextHint,
        disabled: !!nextHint,
        onPress: () => {
          playNext(validMenuIndex);
          setMenuIndex(null);
        },
      },
      {
        key: 'move-up',
        label: '上移',
        hint: isFirst ? (isOnlyOne ? '仅一首' : '已在最前') : undefined,
        disabled: isFirst,
        onPress: () => {
          moveQueueItem(validMenuIndex, validMenuIndex - 1);
          setMenuIndex(null);
        },
      },
      {
        key: 'move-down',
        label: '下移',
        hint: isLast ? (isOnlyOne ? '仅一首' : '已在最后') : undefined,
        disabled: isLast,
        onPress: () => {
          moveQueueItem(validMenuIndex, validMenuIndex + 1);
          setMenuIndex(null);
        },
      },
    ];
  }

  return (
    <View style={styles.root}>
      <View style={styles.topRow}>
        <Text style={styles.topText}>共 {queue.length} 首 · 点击切换播放</Text>
        <Pressable
          hitSlop={8}
          onPress={confirmClear}
          style={({ pressed }) => pressed && styles.pressed}>
          <Text style={styles.clearText}>清空</Text>
        </Pressable>
      </View>
      <FlatList
        ref={listRef}
        data={queue}
        keyExtractor={(t, i) => `${t.key}:${i}`}
        getItemLayout={(_, index) => ({
          length: ROW_HEIGHT,
          offset: ROW_HEIGHT * index,
          index,
        })}
        onScrollToIndexFailed={info => {
          setTimeout(() => {
            listRef.current?.scrollToOffset({
              offset: info.index * ROW_HEIGHT,
              animated: false,
            });
          }, 60);
        }}
        contentContainerStyle={styles.listContent}
        renderItem={({ item, index }) => {
          const active = index === curIndex;
          return (
            <Pressable
              style={({ pressed }) => [
                styles.row,
                active && styles.rowActive,
                pressed && styles.rowPressed,
              ]}
              onPress={() => {
                playAt(index);
                navigation.goBack();
              }}>
              <View style={styles.indexBox}>
                {active ? (
                  <Text style={styles.playingGlyph}>{isPlaying ? '♫' : '♪'}</Text>
                ) : (
                  <Text style={styles.indexText}>{index + 1}</Text>
                )}
              </View>
              <Cover track={item} size={44} radius={8} />
              <View style={styles.info}>
                <Text
                  numberOfLines={1}
                  style={[styles.name, active && styles.nameActive]}>
                  {item.name}
                </Text>
                <Text numberOfLines={1} style={styles.sub}>
                  {[artistsText(item.artists), item.album]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </View>
              {item.duration > 0 ? (
                <Text style={styles.duration}>
                  {formatDurationMs(item.duration)}
                </Text>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${item.name} 队列操作`}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.moreBtn,
                  pressed && styles.pressed,
                ]}
                onPress={e => {
                  e.stopPropagation();
                  setMenuIndex(index);
                }}>
                <Text style={styles.moreText}>⋯</Text>
              </Pressable>
              <Pressable
                hitSlop={8}
                style={({ pressed }) => [
                  styles.removeBtn,
                  pressed && styles.pressed,
                ]}
                onPress={e => {
                  e.stopPropagation();
                  removeFromQueue(index);
                }}>
                <Text style={styles.removeText}>✕</Text>
              </Pressable>
            </Pressable>
          );
        }}
      />
      <OptionSheet
        visible={menuTrack !== undefined}
        title="队列操作"
        options={menuOptions}
        onClose={() => setMenuIndex(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  topText: {
    color: colors.textSecondary,
    fontSize: 12,
  },
  clearText: {
    color: colors.danger,
    fontSize: 13,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.65,
  },
  listContent: {
    paddingBottom: 60,
  },
  row: {
    height: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
  },
  rowActive: {
    backgroundColor: 'rgba(255, 77, 109, 0.09)',
  },
  rowPressed: {
    opacity: 0.7,
  },
  indexBox: {
    width: 26,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.xs,
  },
  indexText: {
    color: colors.textMuted,
    fontSize: 12,
  },
  playingGlyph: {
    color: colors.accent,
    fontSize: 15,
    fontWeight: '700',
  },
  info: {
    flex: 1,
    marginLeft: spacing.md,
    marginRight: spacing.sm,
  },
  name: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  nameActive: {
    color: colors.accent,
  },
  sub: {
    color: colors.textSecondary,
    fontSize: 11,
    marginTop: 4,
  },
  duration: {
    color: colors.textMuted,
    fontSize: 11,
    marginRight: spacing.sm,
  },
  moreBtn: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreText: {
    color: colors.textSecondary,
    fontSize: 18,
    fontWeight: '700',
  },
  removeBtn: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeText: {
    color: colors.textMuted,
    fontSize: 14,
  },
});
