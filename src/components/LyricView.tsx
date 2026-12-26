import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { findActiveLyricIndex, parseLrc } from '../utils/lyric';
import { colors, spacing } from '../theme';

interface Props {
  lrc: string;
  currentTime: number;
  loading?: boolean;
}

const LINE_HEIGHT = 34;

/** 滚动歌词视图：按当前播放进度高亮并自动滚动。 */
export default function LyricView({ lrc, currentTime, loading }: Props) {
  const lines = useMemo(() => parseLrc(lrc), [lrc]);
  const activeIndex = findActiveLyricIndex(lines, currentTime);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [boxHeight, setBoxHeight] = useState(0);

  useEffect(() => {
    if (activeIndex < 0 || boxHeight <= 0) {
      return;
    }
    // 内容顶部留白为 (boxHeight - LINE_HEIGHT) / 2，行高固定 LINE_HEIGHT，
    // 因此把第 activeIndex 行滚到视口中心所需的 scrollY 恰为 activeIndex * LINE_HEIGHT。
    const y = Math.max(0, activeIndex * LINE_HEIGHT);
    scrollRef.current?.scrollTo({ y, animated: true });
  }, [activeIndex, boxHeight]);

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
          <Text style={styles.plain}>{lrc.trim()}</Text>
        </ScrollView>
      );
    }
    return (
      <View style={styles.center}>
        <Text style={styles.hint}>暂无歌词</Text>
      </View>
    );
  }

  const padding = Math.max(40, (boxHeight - LINE_HEIGHT) / 2);

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.scroll}
      onLayout={e => setBoxHeight(e.nativeEvent.layout.height)}
      contentContainerStyle={{ paddingVertical: padding }}
      showsVerticalScrollIndicator={false}>
      {lines.map((line, i) => (
        <Text
          key={`${i}-${line.time}`}
          numberOfLines={2}
          style={[styles.line, i === activeIndex && styles.lineActive]}>
          {line.text}
        </Text>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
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
  line: {
    height: LINE_HEIGHT,
    lineHeight: LINE_HEIGHT,
    textAlign: 'center',
    color: colors.textMuted,
    fontSize: 14,
    paddingHorizontal: spacing.lg,
  },
  lineActive: {
    color: colors.accent,
    fontSize: 16,
    fontWeight: '700',
  },
  plainWrap: {
    padding: spacing.lg,
  },
  plain: {
    color: colors.textSecondary,
    fontSize: 14,
    lineHeight: 24,
  },
});
