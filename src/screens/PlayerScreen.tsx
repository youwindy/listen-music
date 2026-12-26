import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RootStackParamList } from '../navigation/types';
import { getLyric } from '../api';
import { usePlayerStore } from '../store/playerStore';
import { useLibraryStore } from '../store/libraryStore';
import Cover from '../components/Cover';
import PlayPauseIcon from '../components/PlayPauseIcon';
import ProgressSlider from '../components/ProgressSlider';
import LyricView from '../components/LyricView';
import { EmptyView } from '../components/StateView';
import { artistsText } from '../utils/format';
import { colors, radius, spacing } from '../theme';

const lyricCache = new Map<string, string>();

export default function PlayerScreen() {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();

  const track = usePlayerStore(s =>
    s.index >= 0 && s.index < s.queue.length ? s.queue[s.index] : undefined,
  );
  const isPlaying = usePlayerStore(s => s.isPlaying);
  const isLoading = usePlayerStore(s => s.isLoading);
  const progress = usePlayerStore(s => s.progress);
  const duration = usePlayerStore(s => s.duration);
  const repeat = usePlayerStore(s => s.repeat);
  const shuffle = usePlayerStore(s => s.shuffle);
  const queueLength = usePlayerStore(s => s.queue.length);
  const error = usePlayerStore(s => s.error);
  const notice = usePlayerStore(s => s.notice);
  const toggle = usePlayerStore(s => s.toggle);
  const next = usePlayerStore(s => s.next);
  const prev = usePlayerStore(s => s.prev);
  const cycleMode = usePlayerStore(s => s.cycleMode);
  const seekTo = usePlayerStore(s => s.seekTo);
  const retry = usePlayerStore(s => s.retry);

  const favorites = useLibraryStore(s => s.favorites);
  const toggleFavorite = useLibraryStore(s => s.toggleFavorite);

  const [showLyrics, setShowLyrics] = useState(false);
  const [lrc, setLrc] = useState('');
  const [lrcLoading, setLrcLoading] = useState(false);

  const trackKey = track?.key;
  const lyricId = track?.lyricId;
  const source = track?.source;
  const trackName = track?.name;
  const artistKey = track?.artists.join('\u0001') ?? '';

  useEffect(() => {
    if (!lyricId || !source) {
      return;
    }
    const cacheKey = `${source}:${lyricId}`;
    const cached = lyricCache.get(cacheKey);
    if (cached !== undefined) {
      setLrc(cached);
      setLrcLoading(false);
      return;
    }
    let cancelled = false;
    setLrc('');
    setLrcLoading(true);
    getLyric({
      source,
      lyricId,
      name: trackName,
      artists: artistKey ? artistKey.split('\u0001') : undefined,
    })
      .then(text => {
        if (!cancelled) {
          lyricCache.set(cacheKey, text);
          setLrc(text);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLrc('');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLrcLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [trackKey, lyricId, source, trackName, artistKey]);

  if (!track) {
    return (
      <View style={[styles.root, { paddingTop: insets.top + 8 }]}>
        <View style={styles.topBar}>
          <Pressable
            hitSlop={12}
            style={styles.topBtn}
            onPress={() => navigation.goBack()}>
            <Text style={styles.topIcon}>⌄</Text>
          </Pressable>
          <Text style={styles.topTitle}>正在播放</Text>
          <View style={styles.topBtn} />
        </View>
        <EmptyView title="还没有播放中的歌曲" hint="去发现页挑一首吧" />
      </View>
    );
  }

  const isFav = favorites.some(t => t.key === track.key);
  const modeInfo = shuffle
    ? { icon: '🔀', label: '随机播放' }
    : repeat === 'one'
      ? { icon: '🔂', label: '单曲循环' }
      : repeat === 'all'
        ? { icon: '🔁', label: '列表循环' }
        : { icon: '➡', label: '顺序播放' };
  const coverSize = Math.min(width - 96, 300, Math.max(170, height * 0.34));
  const bannerText = error ? `${error}（点击重试）` : notice;

  return (
    <View
      style={[
        styles.root,
        {
          paddingTop: insets.top + 8,
          paddingBottom: Math.max(insets.bottom, 16),
        },
      ]}>
      <View style={styles.topBar}>
        <Pressable
          hitSlop={12}
          style={styles.topBtn}
          onPress={() => navigation.goBack()}>
          <Text style={styles.topIcon}>⌄</Text>
        </Pressable>
        <Text style={styles.topTitle}>正在播放</Text>
        <View style={styles.topRight}>
          <Pressable
            hitSlop={8}
            style={styles.queueBtn}
            onPress={() => navigation.navigate('Queue')}>
            <Text style={styles.queueIcon}>☰</Text>
            <Text style={styles.queueCount}>{queueLength}</Text>
          </Pressable>
          <Pressable
            hitSlop={12}
            style={styles.topBtn}
            onPress={() => toggleFavorite(track)}>
            <Text style={[styles.topIcon, isFav && styles.topIconActive]}>
              {isFav ? '♥' : '♡'}
            </Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.artArea}>
        {showLyrics ? (
          <LyricView lrc={lrc} currentTime={progress} loading={lrcLoading} />
        ) : (
          <Pressable onPress={() => setShowLyrics(true)}>
            <Cover track={track} size={coverSize} radius={20} />
          </Pressable>
        )}
      </View>

      <View style={styles.meta}>
        <Text numberOfLines={1} style={styles.name}>
          {track.name}
        </Text>
        <Text numberOfLines={1} style={styles.artist}>
          {artistsText(track.artists)}
          {track.album ? ` · ${track.album}` : ''}
        </Text>
      </View>

      {bannerText ? (
        <Pressable
          style={styles.banner}
          onPress={error ? retry : undefined}
          disabled={!error}>
          <Text numberOfLines={2} style={styles.bannerText}>
            {bannerText}
          </Text>
        </Pressable>
      ) : null}

      <View style={styles.sliderWrap}>
        <ProgressSlider
          value={progress}
          max={duration > 0 ? duration : Math.max(progress, 1)}
          onSeek={seekTo}
        />
      </View>

      <View style={styles.controls}>
        <Pressable style={styles.sideBtn} onPress={cycleMode}>
          <Text style={styles.sideIcon}>{modeInfo.icon}</Text>
          <Text style={styles.sideLabel}>{modeInfo.label}</Text>
        </Pressable>
        <Pressable style={styles.ctrlBtn} onPress={() => prev()}>
          <Text style={styles.ctrlIcon}>⏮</Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [styles.playBtn, pressed && styles.pressed]}
          onPress={toggle}>
          {isLoading ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <PlayPauseIcon playing={isPlaying} size={28} color="#fff" />
          )}
        </Pressable>
        <Pressable style={styles.ctrlBtn} onPress={() => next()}>
          <Text style={styles.ctrlIcon}>⏭</Text>
        </Pressable>
        <Pressable
          style={styles.sideBtn}
          onPress={() => setShowLyrics(v => !v)}>
          <Text style={styles.sideIcon}>词</Text>
          <Text style={styles.sideLabel}>
            {showLyrics ? '封面' : '歌词'}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
    paddingHorizontal: spacing.xl,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 44,
  },
  topBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topRight: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  queueBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 36,
    paddingHorizontal: spacing.sm,
    marginRight: spacing.xs,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  queueIcon: {
    color: colors.textSecondary,
    fontSize: 16,
    lineHeight: 20,
  },
  queueCount: {
    color: colors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    marginLeft: 4,
  },
  topIcon: {
    color: colors.text,
    fontSize: 24,
    lineHeight: 28,
  },
  topIconActive: {
    color: colors.accent,
  },
  topTitle: {
    color: colors.textSecondary,
    fontSize: 14,
    fontWeight: '600',
  },
  artArea: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: spacing.md,
  },
  meta: {
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  name: {
    color: colors.text,
    fontSize: 21,
    fontWeight: '800',
    textAlign: 'center',
  },
  artist: {
    color: colors.textSecondary,
    fontSize: 13,
    marginTop: 6,
    textAlign: 'center',
  },
  banner: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginBottom: spacing.sm,
  },
  bannerText: {
    color: colors.warning,
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
  },
  sliderWrap: {
    marginBottom: spacing.sm,
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: spacing.sm,
  },
  sideBtn: {
    width: 64,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.sm,
  },
  sideIcon: {
    color: colors.textSecondary,
    fontSize: 17,
    height: 22,
    lineHeight: 22,
  },
  sideLabel: {
    color: colors.textMuted,
    fontSize: 11,
    marginTop: 3,
  },
  ctrlBtn: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctrlIcon: {
    color: colors.text,
    fontSize: 26,
  },
  playBtn: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.accent,
    shadowOpacity: 0.5,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  pressed: {
    opacity: 0.8,
  },
});
