import React, { useEffect } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { usePlayerStore } from '../store/playerStore';
import Cover from './Cover';
import PlayPauseIcon from './PlayPauseIcon';
import { artistsText } from '../utils/format';
import { colors, radius, spacing } from '../theme';

interface Props {
  bottom: number;
  onOpen: () => void;
}

/** 全局底部迷你播放条。 */
export default function MiniPlayer({ bottom, onOpen }: Props) {
  const track = usePlayerStore(s =>
    s.index >= 0 && s.index < s.queue.length ? s.queue[s.index] : undefined,
  );
  const isPlaying = usePlayerStore(s => s.isPlaying);
  const isLoading = usePlayerStore(s => s.isLoading);
  const progress = usePlayerStore(s => s.progress);
  const duration = usePlayerStore(s => s.duration);
  const notice = usePlayerStore(s => s.notice);
  const error = usePlayerStore(s => s.error);
  const toggle = usePlayerStore(s => s.toggle);
  const next = usePlayerStore(s => s.next);
  const setNotice = usePlayerStore(s => s.setNotice);

  useEffect(() => {
    if (!notice) {
      return;
    }
    const timer = setTimeout(() => setNotice(null), 2800);
    return () => clearTimeout(timer);
  }, [notice, setNotice]);

  if (!track) {
    return null;
  }

  const ratio =
    duration > 0 ? Math.min(1, Math.max(0, progress / duration)) : 0;
  const sub = error
    ? error
    : notice
      ? notice
      : isLoading
        ? '正在解析播放地址…'
        : artistsText(track.artists);
  const subWarn = !!error || !!notice;

  return (
    <View style={[styles.wrap, { bottom }]}>
      <View style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: `${ratio * 100}%` }]} />
      </View>
      <Pressable style={styles.bar} onPress={onOpen}>
        <Cover track={track} size={42} radius={8} />
        <View style={styles.info}>
          <Text numberOfLines={1} style={styles.name}>
            {track.name}
          </Text>
          <Text
            numberOfLines={1}
            style={[styles.sub, subWarn && styles.subWarn]}>
            {sub}
          </Text>
        </View>
        <Pressable
          hitSlop={10}
          style={styles.btn}
          onPress={e => {
            e.stopPropagation();
            toggle();
          }}>
          {isLoading ? (
            <ActivityIndicator size="small" color={colors.text} />
          ) : (
            <PlayPauseIcon playing={isPlaying} size={20} color={colors.text} />
          )}
        </Pressable>
        <Pressable
          hitSlop={10}
          style={styles.btn}
          onPress={e => {
            e.stopPropagation();
            next();
          }}>
          <Text style={styles.nextIcon}>⏭</Text>
        </Pressable>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    elevation: 10,
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  progressTrack: {
    height: 2,
    backgroundColor: colors.surfaceHi,
  },
  progressFill: {
    height: 2,
    backgroundColor: colors.accent,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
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
  sub: {
    color: colors.textSecondary,
    fontSize: 12,
    marginTop: 2,
  },
  subWarn: {
    color: colors.warning,
  },
  btn: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nextIcon: {
    color: colors.text,
    fontSize: 18,
  },
});
