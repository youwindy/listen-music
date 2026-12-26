import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Track } from '../types';
import Cover from './Cover';
import { artistsText, formatDurationMs } from '../utils/format';
import { colors, spacing } from '../theme';

interface Props {
  track: Track;
  index?: number;
  active?: boolean;
  playing?: boolean;
  favorite?: boolean;
  showCover?: boolean;
  onPress: () => void;
  onToggleFavorite?: () => void;
}

export default function SongRow({
  track,
  index,
  active = false,
  playing = false,
  favorite = false,
  showCover = false,
  onPress,
  onToggleFavorite,
}: Props) {
  const durationText = formatDurationMs(track.duration);
  const sub = [artistsText(track.artists), track.album].filter(Boolean).join(' · ');

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}>
      {index !== undefined ? (
        <View style={styles.indexBox}>
          {active ? (
            <Text style={styles.playingGlyph}>{playing ? '♪' : '❚❚'}</Text>
          ) : (
            <Text style={styles.indexText}>{index + 1}</Text>
          )}
        </View>
      ) : null}
      {showCover ? (
        <View style={styles.coverBox}>
          <Cover track={track} size={44} radius={8} />
        </View>
      ) : null}
      <View style={styles.info}>
        <Text
          numberOfLines={1}
          style={[styles.name, active && styles.nameActive]}>
          {track.name}
        </Text>
        <Text numberOfLines={1} style={styles.sub}>
          {sub}
        </Text>
      </View>
      {durationText ? (
        <Text style={styles.duration}>{durationText}</Text>
      ) : null}
      {onToggleFavorite ? (
        <Pressable
          hitSlop={10}
          onPress={onToggleFavorite}
          style={styles.favBtn}>
          <Text style={[styles.fav, favorite && styles.favActive]}>
            {favorite ? '♥' : '♡'}
          </Text>
        </Pressable>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
  },
  rowPressed: {
    backgroundColor: colors.surface,
  },
  indexBox: {
    width: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  indexText: {
    color: colors.textMuted,
    fontSize: 13,
  },
  playingGlyph: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '700',
  },
  coverBox: {
    marginRight: spacing.md,
  },
  info: {
    flex: 1,
    marginRight: spacing.sm,
  },
  name: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '500',
  },
  nameActive: {
    color: colors.accent,
  },
  sub: {
    color: colors.textSecondary,
    fontSize: 12,
    marginTop: 3,
  },
  duration: {
    color: colors.textMuted,
    fontSize: 11,
    marginLeft: spacing.sm,
  },
  favBtn: {
    marginLeft: spacing.md,
    padding: 4,
  },
  fav: {
    fontSize: 20,
    color: colors.textMuted,
  },
  favActive: {
    color: colors.accent,
  },
});
