import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import type { LyricResult } from '../types';
import { getLyric } from '../api';
import { usePlayerStore } from '../store/playerStore';
import { useLibraryStore } from '../store/libraryStore';
import {
  LYRIC_FONT_SIZES,
  useSettingsStore,
} from '../store/settingsStore';
import Cover from '../components/Cover';
import PlayPauseIcon from '../components/PlayPauseIcon';
import ProgressSlider from '../components/ProgressSlider';
import LyricView from '../components/LyricView';
import OptionSheet, { type SheetOption } from '../components/OptionSheet';
import { EmptyView } from '../components/StateView';
import {
  artistsText,
  formatCountdown,
  formatLyricOffset,
  formatPlaybackRate,
} from '../utils/format';
import {
  LYRIC_OFFSET_MAX,
  LYRIC_OFFSET_STEP,
  buildLyricRequest,
  hasLyricTranslation,
  resolveLyricSeekTime,
} from '../utils/lyric';
import { colors, radius, spacing } from '../theme';

const EMPTY_LYRIC: LyricResult = { lrc: '', translation: '' };
const lyricCache = new Map<string, LyricResult>();

const SLEEP_TIMER_MINUTES = [15, 30, 45, 60];
const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2];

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
  const sleepTimerMode = usePlayerStore(s => s.sleepTimerMode);
  const sleepTimerEndsAt = usePlayerStore(s => s.sleepTimerEndsAt);
  const sleepTimerMinutes = usePlayerStore(s => s.sleepTimerMinutes);
  const playbackRate = usePlayerStore(s => s.playbackRate);
  const setSleepTimer = usePlayerStore(s => s.setSleepTimer);
  const setSleepTimerTrackEnd = usePlayerStore(s => s.setSleepTimerTrackEnd);
  const clearSleepTimer = usePlayerStore(s => s.clearSleepTimer);
  const setPlaybackRate = usePlayerStore(s => s.setPlaybackRate);

  const favorites = useLibraryStore(s => s.favorites);
  const toggleFavorite = useLibraryStore(s => s.toggleFavorite);
  const lyricOffsets = useLibraryStore(s => s.lyricOffsets);
  const setLyricOffset = useLibraryStore(s => s.setLyricOffset);

  const lyricFontSize = useSettingsStore(s => s.lyricFontSize);
  const lyricTranslation = useSettingsStore(s => s.lyricTranslation);
  const setLyricFontSize = useSettingsStore(s => s.setLyricFontSize);
  const setLyricTranslation = useSettingsStore(s => s.setLyricTranslation);

  const [showLyrics, setShowLyrics] = useState(false);
  const [lyric, setLyric] = useState<LyricResult>(EMPTY_LYRIC);
  const [lrcLoading, setLrcLoading] = useState(false);
  const [lyricReload, setLyricReload] = useState(0);
  const handledLyricReloadRef = useRef(0);
  const [sheet, setSheet] = useState<'timer' | 'rate' | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const trackKey = track?.key;
  const lyricId = track?.lyricId;
  const source = track?.source;
  const urlId = track?.urlId;
  const metingServer = track?.metingServer;
  const trackName = track?.name;
  const artistKey = track?.artists.join('\u0001') ?? '';

  const hasTranslation = useMemo(
    () => hasLyricTranslation(lyric.translation),
    [lyric.translation],
  );

  useEffect(() => {
    if (!lyricId || !source) {
      setLyric(EMPTY_LYRIC);
      setLrcLoading(false);
      return;
    }
    // 缓存 key 纳入 metingServer：同一 lyricId 在不同 Meting 来源下不串用
    const cacheKey = `${source}:${metingServer ?? ''}:${lyricId}`;
    // 每次「重新加载」只消费一次：消费后切走再回到本曲仍可命中已缓存歌词
    const reloadRequested = lyricReload > handledLyricReloadRef.current;
    if (reloadRequested) {
      handledLyricReloadRef.current = lyricReload;
    }
    const cached = reloadRequested ? undefined : lyricCache.get(cacheKey);
    if (cached !== undefined) {
      setLyric(cached);
      setLrcLoading(false);
      return;
    }
    let cancelled = false;
    setLyric(EMPTY_LYRIC);
    setLrcLoading(true);
    getLyric(
      buildLyricRequest({
        source,
        lyricId,
        urlId,
        metingServer,
        name: trackName,
        artists: artistKey ? artistKey.split('\u0001') : undefined,
      }),
    )
      .then(result => {
        if (!cancelled) {
          // 只缓存成功拿到的歌词：空结果/暂时失败不锁死本次会话，便于重新加载
          if (result.lrc && result.lrc.trim()) {
            lyricCache.set(cacheKey, result);
          }
          setLyric(result);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLyric(EMPTY_LYRIC);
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
  }, [
    trackKey,
    lyricId,
    source,
    urlId,
    metingServer,
    trackName,
    artistKey,
    lyricReload,
  ]);

  const reloadLyric = () => {
    setLyricReload(n => n + 1);
  };

  useEffect(() => {
    if (sleepTimerMode !== 'duration' || sleepTimerEndsAt == null) {
      return;
    }
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [sleepTimerMode, sleepTimerEndsAt]);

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
  const offsetSec = lyricOffsets[track.key] ?? 0;
  const fontSizeIndex = LYRIC_FONT_SIZES.indexOf(lyricFontSize);
  const sleepTimerActive = sleepTimerMode !== null;
  const rateChanged = Math.abs(playbackRate - 1) > 0.001;

  let sleepLabel = '定时';
  if (sleepTimerMode === 'track-end') {
    sleepLabel = '播完当前曲';
  } else if (sleepTimerMode === 'duration' && sleepTimerEndsAt != null) {
    sleepLabel = formatCountdown(sleepTimerEndsAt - now);
  }

  const changeFontSize = (delta: number) => {
    const nextIndex = Math.max(
      0,
      Math.min(LYRIC_FONT_SIZES.length - 1, fontSizeIndex + delta),
    );
    if (nextIndex !== fontSizeIndex) {
      setLyricFontSize(LYRIC_FONT_SIZES[nextIndex]);
    }
  };

  const changeOffset = (delta: number) => {
    setLyricOffset(track.key, offsetSec + delta);
  };

  const resetOffset = () => {
    setLyricOffset(track.key, 0);
  };

  const seekToLyricLine = (lineTimeSec: number) => {
    seekTo(resolveLyricSeekTime(lineTimeSec, offsetSec, duration));
  };

  const timerOptions: SheetOption[] = [
    {
      key: 'off',
      label: '关闭定时',
      selected: sleepTimerMode === null,
      onPress: () => {
        clearSleepTimer();
        setSheet(null);
      },
    },
    ...SLEEP_TIMER_MINUTES.map(minutes => ({
      key: `timer-${minutes}`,
      label: `${minutes} 分钟`,
      selected: sleepTimerMode === 'duration' && sleepTimerMinutes === minutes,
      onPress: () => {
        setSleepTimer(minutes);
        setSheet(null);
      },
    })),
    {
      key: 'track-end',
      label: '播完当前曲',
      selected: sleepTimerMode === 'track-end',
      onPress: () => {
        setSleepTimerTrackEnd();
        setSheet(null);
      },
    },
  ];

  const rateOptions: SheetOption[] = PLAYBACK_RATES.map(rate => ({
    key: `rate-${rate}`,
    label: formatPlaybackRate(rate),
    hint: rate === 1 ? '默认' : undefined,
    selected: Math.abs(playbackRate - rate) < 0.001,
    onPress: () => {
      setPlaybackRate(rate);
      setSheet(null);
    },
  }));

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
          <View style={styles.lyricArea}>
            <LyricView
              lrc={lyric.lrc}
              translation={lyric.translation}
              currentTime={progress}
              offsetSec={offsetSec}
              fontSize={lyricFontSize}
              showTranslation={lyricTranslation}
              loading={lrcLoading}
              onSeek={seekToLyricLine}
              onRetry={reloadLyric}
            />
            <View style={styles.lyricTools}>
              <View style={styles.lyricToolGroup}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="减小歌词字号"
                  disabled={fontSizeIndex === 0}
                  hitSlop={4}
                  style={[
                    styles.lyricChip,
                    fontSizeIndex === 0 && styles.chipDisabled,
                  ]}
                  onPress={() => changeFontSize(-1)}>
                  <Text style={styles.lyricChipText}>A-</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="增大歌词字号"
                  disabled={fontSizeIndex === LYRIC_FONT_SIZES.length - 1}
                  hitSlop={4}
                  style={[
                    styles.lyricChip,
                    fontSizeIndex === LYRIC_FONT_SIZES.length - 1 &&
                      styles.chipDisabled,
                  ]}
                  onPress={() => changeFontSize(1)}>
                  <Text style={styles.lyricChipText}>A+</Text>
                </Pressable>
                {hasTranslation ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="显示或隐藏翻译歌词"
                    hitSlop={4}
                    style={[
                      styles.lyricChip,
                      lyricTranslation && styles.lyricChipActive,
                    ]}
                    onPress={() => setLyricTranslation(!lyricTranslation)}>
                    <Text
                      style={[
                        styles.lyricChipText,
                        lyricTranslation && styles.lyricChipTextActive,
                      ]}>
                      译
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              <View style={styles.lyricToolGroup}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="歌词提前0.5秒"
                  disabled={offsetSec <= -LYRIC_OFFSET_MAX}
                  hitSlop={4}
                  style={[
                    styles.lyricChip,
                    offsetSec <= -LYRIC_OFFSET_MAX && styles.chipDisabled,
                  ]}
                  onPress={() => changeOffset(-LYRIC_OFFSET_STEP)}>
                  <Text style={styles.lyricChipText}>−0.5s</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="重置歌词偏移"
                  hitSlop={4}
                  style={[
                    styles.lyricChip,
                    styles.lyricOffsetValue,
                    offsetSec !== 0 && styles.lyricChipActive,
                  ]}
                  onPress={resetOffset}>
                  <Text
                    style={[
                      styles.lyricChipText,
                      offsetSec !== 0 && styles.lyricChipTextActive,
                    ]}>
                    {formatLyricOffset(offsetSec)}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="歌词延后0.5秒"
                  disabled={offsetSec >= LYRIC_OFFSET_MAX}
                  hitSlop={4}
                  style={[
                    styles.lyricChip,
                    offsetSec >= LYRIC_OFFSET_MAX && styles.chipDisabled,
                  ]}
                  onPress={() => changeOffset(LYRIC_OFFSET_STEP)}>
                  <Text style={styles.lyricChipText}>+0.5s</Text>
                </Pressable>
              </View>
            </View>
          </View>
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

      <View style={styles.tools}>
        <Pressable
          accessibilityRole="button"
          hitSlop={6}
          style={[styles.toolBtn, sleepTimerActive && styles.toolBtnActive]}
          onPress={() => setSheet('timer')}>
          <Text
            style={[
              styles.toolText,
              sleepTimerActive && styles.toolTextActive,
            ]}>
            ⏱ {sleepLabel}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          hitSlop={6}
          style={[styles.toolBtn, rateChanged && styles.toolBtnActive]}
          onPress={() => setSheet('rate')}>
          <Text
            style={[styles.toolText, rateChanged && styles.toolTextActive]}>
            倍速 {formatPlaybackRate(playbackRate)}
          </Text>
        </Pressable>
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

      <OptionSheet
        visible={sheet === 'timer'}
        title="睡眠定时"
        options={timerOptions}
        onClose={() => setSheet(null)}
      />
      <OptionSheet
        visible={sheet === 'rate'}
        title="播放倍速"
        options={rateOptions}
        onClose={() => setSheet(null)}
      />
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
  lyricArea: {
    flex: 1,
    width: '100%',
  },
  lyricTools: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
    paddingHorizontal: spacing.xs,
  },
  lyricToolGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: -3,
  },
  lyricChip: {
    minWidth: 32,
    height: 28,
    paddingHorizontal: 7,
    marginHorizontal: 3,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lyricChipActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  lyricOffsetValue: {
    minWidth: 48,
  },
  chipDisabled: {
    opacity: 0.35,
  },
  lyricChipText: {
    color: colors.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  lyricChipTextActive: {
    color: colors.accent,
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
  tools: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.sm,
  },
  toolBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    marginHorizontal: spacing.xs,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  toolBtnActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  toolText: {
    color: colors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  toolTextActive: {
    color: colors.accent,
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
