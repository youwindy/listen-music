import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type TextStyle,
} from 'react-native';
import type { LyricFontSize } from '../store/settingsStore';
import { findActiveLyricIndex, mergeLyrics, parseLrc } from '../utils/lyric';
import { colors, spacing } from '../theme';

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
}

interface RowLayout {
  y: number;
  height: number;
}

/** 滚动歌词视图：按当前播放进度高亮并自动滚动，支持字号、译文与偏移。 */
export default function LyricView({
  lrc,
  translation = '',
  currentTime,
  offsetSec = 0,
  fontSize = 'normal',
  showTranslation = true,
  loading,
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
  const [boxHeight, setBoxHeight] = useState(0);
  const [layoutTick, setLayoutTick] = useState(0);
  const sizeStyles = SIZE_STYLES[fontSize];

  useEffect(() => {
    if (activeIndex < 0 || boxHeight <= 0) {
      return;
    }
    const layout = rowLayouts.current[activeIndex];
    if (!layout) {
      return;
    }
    // 把当前高亮行（含译文行）的中心滚动到视口中心
    const y = Math.max(0, layout.y - (boxHeight - layout.height) / 2);
    scrollRef.current?.scrollTo({ y, animated: true });
  }, [activeIndex, boxHeight, layoutTick, fontSize, showTranslation, lines]);

  const onBoxLayout = (event: LayoutChangeEvent) => {
    const height = event.nativeEvent.layout.height;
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
      </View>
    );
  }

  const padding = Math.max(40, boxHeight / 2 - 20);

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.scroll}
      onLayout={onBoxLayout}
      contentContainerStyle={{ paddingVertical: padding }}
      showsVerticalScrollIndicator={false}>
      {lines.map((line, i) => {
        const active = i === activeIndex;
        return (
          <View
            key={`${i}-${line.time}`}
            style={styles.row}
            onLayout={onRowLayout(i)}>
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
          </View>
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
  row: {
    paddingHorizontal: spacing.lg,
    paddingVertical: 7,
    alignItems: 'center',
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
