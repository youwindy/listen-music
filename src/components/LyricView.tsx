import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type TextStyle,
} from 'react-native';
import type { LyricFontSize } from '../store/settingsStore';
import type { LyricLine } from '../types';
import { findActiveLyricIndex, mergeLyrics, parseLrc } from '../utils/lyric';
import { colors, spacing } from '../theme';

/** 用户手动拖动歌词后恢复自动跟随的延迟（毫秒） */
const FOLLOW_RESUME_DELAY_MS = 3000;

interface Props {
  lrc: string;
  /** 翻译 LRC（可为空） */
  translation?: string;
  currentTime: number;
  /** 歌词偏移秒数（正数表示歌词延后出现） */
  offsetSec?: number;
  fontSize?: LyricFontSize;
  /** 有译文时是否显示译文行 */
  showTranslation?: boolean;
  loading?: boolean;
  /** 点击歌词行时回调（参数为该行原始时间戳与下标，偏移换算由调用方处理） */
  onSeek?: (lineTimeSec: number, lineIndex: number) => void;
  /** 暂无歌词时点击「重新加载」的回调（不传则不显示按钮） */
  onRetry?: () => void;
}

interface RowLayout {
  y: number;
  height: number;
}

/** 滚动歌词视图：按当前播放进度高亮并自动滚动，支持字号、译文、偏移与点句跳转。 */
export default function LyricView({
  lrc,
  translation = '',
  currentTime,
  offsetSec = 0,
  fontSize = 'normal',
  showTranslation = true,
  loading,
  onSeek,
  onRetry,
}: Props) {
  const baseLines = useMemo(() => parseLrc(lrc), [lrc]);
  const lines = useMemo(
    () => mergeLyrics(baseLines, translation),
    [baseLines, translation],
  );
  // 正偏移 = 歌词延后出现：用「进度 - 偏移」参与高亮判定
  const activeIndex = findActiveLyricIndex(lines, currentTime - offsetSec);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const rowLayouts = useRef<Record<number, RowLayout>>({});
  const boxHeightRef = useRef(0);
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;
  const followSuspendedRef = useRef(false);
  const userDraggingRef = useRef(false);
  const followTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [boxHeight, setBoxHeight] = useState(0);
  const [layoutTick, setLayoutTick] = useState(0);
  const sizeStyles = SIZE_STYLES[fontSize];

  const clearFollowTimer = useCallback(() => {
    if (followTimerRef.current !== null) {
      clearTimeout(followTimerRef.current);
      followTimerRef.current = null;
    }
  }, []);

  /** 把指定行（含译文）的中心滚动到视口中心 */
  const scrollToLine = useCallback((index: number, animated: boolean) => {
    if (index < 0) {
      return;
    }
    const height = boxHeightRef.current;
    if (height <= 0) {
      return;
    }
    const layout = rowLayouts.current[index];
    if (!layout) {
      return;
    }
    const y = Math.max(0, layout.y - (height - layout.height) / 2);
    scrollRef.current?.scrollTo({ y, animated });
  }, []);

  // 切歌（歌词变化）时恢复跟随
  useEffect(() => {
    clearFollowTimer();
    followSuspendedRef.current = false;
    userDraggingRef.current = false;
  }, [lrc, clearFollowTimer]);

  useEffect(() => {
    if (followSuspendedRef.current) {
      return;
    }
    scrollToLine(activeIndex, true);
  }, [
    activeIndex,
    boxHeight,
    layoutTick,
    fontSize,
    showTranslation,
    lines,
    scrollToLine,
  ]);

  useEffect(() => clearFollowTimer, [clearFollowTimer]);

  const onBoxLayout = (event: LayoutChangeEvent) => {
    const height = event.nativeEvent.layout.height;
    boxHeightRef.current = height;
    setBoxHeight(prev => (Math.abs(prev - height) < 0.5 ? prev : height));
  };

  const onRowLayout = (index: number) => (event: LayoutChangeEvent) => {
    const { y, height } = event.nativeEvent.layout;
    const prev = rowLayouts.current[index];
    if (
      prev &&
      Math.abs(prev.y - y) < 0.5 &&
      Math.abs(prev.height - height) < 0.5
    ) {
      return;
    }
    rowLayouts.current[index] = { y, height };
    setLayoutTick(tick => tick + 1);
  };

  const handleScrollBeginDrag = () => {
    userDraggingRef.current = true;
    clearFollowTimer();
    followSuspendedRef.current = true;
  };

  const scheduleFollowResume = () => {
    clearFollowTimer();
    followSuspendedRef.current = true;
    followTimerRef.current = setTimeout(() => {
      followTimerRef.current = null;
      userDraggingRef.current = false;
      followSuspendedRef.current = false;
      scrollToLine(activeIndexRef.current, true);
    }, FOLLOW_RESUME_DELAY_MS);
  };

  // 只在用户拖动开始的滚动结束后计时；程序自动滚动触发的 momentum 事件不打断跟随
  const handleScrollEndDrag = () => {
    if (!userDraggingRef.current) {
      return;
    }
    scheduleFollowResume();
  };

  const handleMomentumScrollEnd = () => {
    if (!userDraggingRef.current) {
      return;
    }
    userDraggingRef.current = false;
    scheduleFollowResume();
  };

  const handleLinePress = (line: LyricLine, index: number) => {
    if (!onSeek) {
      return;
    }
    clearFollowTimer();
    followSuspendedRef.current = false;
    userDraggingRef.current = false;
    scrollToLine(index, true);
    onSeek(line.time, index);
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} />
        <Text style={styles.hint}>歌词加载中…</Text>
      </View>
    );
  }

  if (lines.length === 0) {
    if (lrc && lrc.trim()) {
      return (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.plainWrap}
          showsVerticalScrollIndicator={false}>
          <Text style={[styles.plain, sizeStyles.base]}>{lrc.trim()}</Text>
        </ScrollView>
      );
    }
    return (
      <View style={styles.center}>
        <Text style={styles.hint}>暂无歌词</Text>
        {onRetry ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="重新加载歌词"
            style={({ pressed }) => [
              styles.retryBtn,
              pressed && styles.rowPressed,
            ]}
            onPress={onRetry}
            hitSlop={6}>
            <Text style={styles.retryText}>重新加载</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  const padding = Math.max(40, boxHeight / 2 - 20);

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.scroll}
      onLayout={onBoxLayout}
      onScrollBeginDrag={handleScrollBeginDrag}
      onScrollEndDrag={handleScrollEndDrag}
      onMomentumScrollEnd={handleMomentumScrollEnd}
      contentContainerStyle={{ paddingVertical: padding }}
      showsVerticalScrollIndicator={false}>
      {lines.map((line, i) => {
        const active = i === activeIndex;
        return (
          <Pressable
            key={`${i}-${line.time}`}
            style={({ pressed }) => [
              styles.row,
              pressed && onSeek && styles.rowPressed,
            ]}
            onLayout={onRowLayout(i)}
            disabled={!onSeek}
            accessibilityRole={onSeek ? 'button' : undefined}
            accessibilityLabel={onSeek ? `跳到：${line.text}` : undefined}
            accessibilityState={onSeek ? { selected: active } : undefined}
            onPress={() => handleLinePress(line, i)}>
            <Text
              numberOfLines={2}
              style={[
                styles.lineText,
                sizeStyles.base,
                active && styles.lineActive,
                active && sizeStyles.active,
              ]}>
              {line.text}
            </Text>
            {showTranslation && line.translation ? (
              <Text
                numberOfLines={2}
                style={[styles.translationText, sizeStyles.translation]}>
                {line.translation}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
    width: '100%',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hint: {
    color: colors.textSecondary,
    fontSize: 13,
    marginTop: spacing.sm,
  },
  retryBtn: {
    marginTop: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs + 2,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  retryText: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '600',
  },
  row: {
    paddingHorizontal: spacing.lg,
    paddingVertical: 7,
    alignItems: 'center',
  },
  rowPressed: {
    opacity: 0.65,
  },
  lineText: {
    textAlign: 'center',
    color: colors.textMuted,
  },
  lineActive: {
    color: colors.accent,
    fontWeight: '700',
  },
  translationText: {
    textAlign: 'center',
    color: colors.textSecondary,
    marginTop: 3,
  },
  lineSmall: {
    fontSize: 13,
    lineHeight: 20,
  },
  lineNormal: {
    fontSize: 14,
    lineHeight: 22,
  },
  lineLarge: {
    fontSize: 17,
    lineHeight: 26,
  },
  lineXLarge: {
    fontSize: 20,
    lineHeight: 30,
  },
  activeSmall: {
    fontSize: 15,
    lineHeight: 22,
  },
  activeNormal: {
    fontSize: 16,
    lineHeight: 24,
  },
  activeLarge: {
    fontSize: 19,
    lineHeight: 28,
  },
  activeXLarge: {
    fontSize: 22,
    lineHeight: 32,
  },
  transSmall: {
    fontSize: 11,
    lineHeight: 16,
  },
  transNormal: {
    fontSize: 12,
    lineHeight: 18,
  },
  transLarge: {
    fontSize: 14,
    lineHeight: 20,
  },
  transXLarge: {
    fontSize: 16,
    lineHeight: 22,
  },
  plainWrap: {
    padding: spacing.lg,
  },
  plain: {
    color: colors.textSecondary,
  },
});

interface SizeStyleSet {
  base: TextStyle;
  active: TextStyle;
  translation: TextStyle;
}

const SIZE_STYLES: Record<LyricFontSize, SizeStyleSet> = {
  small: {
    base: styles.lineSmall,
    active: styles.activeSmall,
    translation: styles.transSmall,
  },
  normal: {
    base: styles.lineNormal,
    active: styles.activeNormal,
    translation: styles.transNormal,
  },
  large: {
    base: styles.lineLarge,
    active: styles.activeLarge,
    translation: styles.transLarge,
  },
  xlarge: {
    base: styles.lineXLarge,
    active: styles.activeXLarge,
    translation: styles.transXLarge,
  },
};
