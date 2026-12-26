import React, { useRef, useState } from 'react';
import {
  PanResponder,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { formatTime } from '../utils/format';
import { colors, spacing } from '../theme';

interface Props {
  value: number;
  max: number;
  onSeek: (value: number) => void;
}

/** 纯 JS 进度条（支持点击与拖动 seek）。 */
export default function ProgressSlider({ value, max, onSeek }: Props) {
  const [width, setWidth] = useState(0);
  const [dragValue, setDragValue] = useState<number | null>(null);

  const trackRef = useRef<React.ComponentRef<typeof View>>(null);
  const pageXRef = useRef(0);
  const widthRef = useRef(0);
  const maxRef = useRef(max);
  const onSeekRef = useRef(onSeek);
  maxRef.current = max;
  onSeekRef.current = onSeek;

  const measure = () => {
    trackRef.current?.measureInWindow(x => {
      pageXRef.current = x;
    });
  };

  const calc = (pageX: number) => {
    const w = widthRef.current;
    const m = maxRef.current;
    if (w <= 0 || m <= 0) {
      return 0;
    }
    const ratio = Math.min(1, Math.max(0, (pageX - pageXRef.current) / w));
    return ratio * m;
  };

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: e => {
        measure();
        setDragValue(calc(e.nativeEvent.pageX));
      },
      onPanResponderMove: e => {
        setDragValue(calc(e.nativeEvent.pageX));
      },
      onPanResponderRelease: e => {
        const v = calc(e.nativeEvent.pageX);
        setDragValue(null);
        onSeekRef.current(v);
      },
      onPanResponderTerminate: () => {
        setDragValue(null);
      },
    }),
  ).current;

  const onLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    widthRef.current = w;
    setWidth(w);
    measure();
  };

  const shown = dragValue !== null ? dragValue : value;
  const ratio = max > 0 ? Math.min(1, Math.max(0, shown / max)) : 0;
  const shownMax = dragValue !== null ? max : max;

  return (
    <View style={styles.wrap}>
      <View
        style={styles.touchArea}
        onLayout={onLayout}
        {...pan.panHandlers}>
        <View ref={trackRef} style={styles.track} collapsable={false}>
          <View style={[styles.fill, { width: `${ratio * 100}%` }]} />
          <View
            style={[
              styles.thumb,
              { left: Math.max(0, Math.min(width - 12, ratio * width - 6)) },
            ]}
          />
        </View>
      </View>
      <View style={styles.timeRow}>
        <Text style={styles.time}>{formatTime(shown)}</Text>
        <Text style={styles.time}>{formatTime(shownMax)}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: '100%',
  },
  touchArea: {
    paddingVertical: spacing.md,
    justifyContent: 'center',
  },
  track: {
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.surfaceHi,
    justifyContent: 'center',
  },
  fill: {
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.accent,
  },
  thumb: {
    position: 'absolute',
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: colors.accent,
    top: -4,
  },
  timeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  time: {
    color: colors.textMuted,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
});
