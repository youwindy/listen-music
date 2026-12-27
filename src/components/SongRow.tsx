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
  selectable?: boolean;
  selected?: boolean;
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
  selectable = false,
  selected = false,
  onPress,
  onToggleFavorite,
}: Props) {
  const durationText = formatDurationMs(track.duration);
  const sub = [artistsText(track.artists), track.album].filter(Boolean).join(' · ');

  return (
    <Pressable
      accessibilityRole={selectable ? 'checkbox' : undefined}
      accessibilityState={selectable ? { checked: selected } : undefined}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        pressed && styles.rowPressed,
        selectable && selected && styles.rowSelected,
      ]}>
      {selectable ? (
        <View style={[styles.selectBox, selected && styles.selectBoxSelected]}>
          {selected ? <Text style={styles.selectMark}>✓</Text> : null}
        </View>
      ) : null}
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
      {!selectable && onToggleFavorite ? (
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
  rowSelected: {
    backgroundColor: colors.accentSoft,
  },
  selectBox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.sm,
  },
  selectBoxSelected: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  selectMark: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '800',
    lineHeight: 16,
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
