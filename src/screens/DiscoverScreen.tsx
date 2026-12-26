import React, { useMemo } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { CHARTS, QQ_HOT_CHART, QQ_HOT_CHART_ID } from '../config';
import type { RootStackParamList } from '../navigation/types';
import { useLibraryStore } from '../store/libraryStore';
import { usePlayerStore } from '../store/playerStore';
import { useSettingsStore } from '../store/settingsStore';
import Cover from '../components/Cover';
import { artistsText } from '../utils/format';
import { colors, radius, spacing } from '../theme';

export default function DiscoverScreen() {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const recent = useLibraryStore(s => s.recent);
  const playTrack = usePlayerStore(s => s.playTrack);
  const provider = useSettingsStore(s => s.provider);
  const charts = useMemo(
    () =>
      provider === 'auto' || provider === 'qq'
        ? [QQ_HOT_CHART, ...CHARTS]
        : CHARTS,
    [provider],
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <View style={styles.headerText}>
            <Text style={styles.title}>听歌</Text>
            <Text style={styles.subtitle}>发现好音乐</Text>
          </View>
          <Pressable
            hitSlop={10}
            style={styles.settingsBtn}
            onPress={() => navigation.navigate('Settings')}>
            <Text style={styles.settingsIcon}>⚙</Text>
          </Pressable>
        </View>

        <Pressable
          style={({ pressed }) => [
            styles.parseBar,
            pressed && styles.pressed,
          ]}
          onPress={() => navigation.navigate('Parse')}>
          <Text style={styles.parseIcon}>🔗</Text>
          <Text style={styles.parseText}>粘贴歌单链接 / ID 解析歌单</Text>
          <Text style={styles.parseArrow}>›</Text>
        </Pressable>

        <Text style={styles.sectionTitle}>排行榜</Text>
        <View style={styles.grid}>
          {charts.map(chart => (
            <Pressable
              key={chart.id}
              style={({ pressed }) => [
                styles.chartCard,
                pressed && styles.pressed,
              ]}
              onPress={() =>
                navigation.navigate('Playlist', {
                  id: chart.id,
                  title: chart.name,
                  source: chart.id === QQ_HOT_CHART_ID ? 'qq' : 'netease',
                })
              }>
              <View
                style={[
                  styles.chartBadge,
                  {
                    backgroundColor: `${chart.color}26`,
                    borderColor: `${chart.color}66`,
                  },
                ]}>
                <Text style={[styles.chartGlyph, { color: chart.color }]}>
                  {chart.glyph}
                </Text>
              </View>
              <Text style={styles.chartName}>{chart.name}</Text>
              <Text style={styles.chartDesc}>{chart.desc}</Text>
            </Pressable>
          ))}
        </View>

        {recent.length > 0 ? (
          <>
            <Text style={styles.sectionTitle}>最近播放</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.recentRow}>
              {recent.slice(0, 15).map(t => (
                <Pressable
                  key={t.key}
                  style={styles.recentItem}
                  onPress={() => playTrack(t)}>
                  <Cover track={t} size={96} radius={12} />
                  <Text numberOfLines={1} style={styles.recentName}>
                    {t.name}
                  </Text>
                  <Text numberOfLines={1} style={styles.recentArtist}>
                    {artistsText(t.artists)}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </>
        ) : null}

        <Text style={styles.footer}>
          数据来自公共音乐接口 · 仅供个人学习使用
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingBottom: 150,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
  },
  headerText: {
    flex: 1,
  },
  title: {
    color: colors.text,
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: 1,
  },
  subtitle: {
    color: colors.textSecondary,
    fontSize: 13,
    marginTop: 4,
  },
  settingsBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  settingsIcon: {
    color: colors.textSecondary,
    fontSize: 20,
  },
  parseBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: 13,
    marginBottom: spacing.xl,
  },
  parseIcon: {
    fontSize: 14,
    marginRight: spacing.sm,
  },
  parseText: {
    flex: 1,
    color: colors.textSecondary,
    fontSize: 14,
  },
  parseArrow: {
    color: colors.textMuted,
    fontSize: 22,
    marginLeft: spacing.sm,
  },
  pressed: {
    opacity: 0.75,
  },
  sectionTitle: {
    color: colors.text,
    fontSize: 17,
    fontWeight: '700',
    marginBottom: spacing.md,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  chartCard: {
    width: '48.5%',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  chartBadge: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  chartGlyph: {
    fontSize: 17,
    fontWeight: '800',
  },
  chartName: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  chartDesc: {
    color: colors.textSecondary,
    fontSize: 12,
    marginTop: 4,
  },
  recentRow: {
    paddingBottom: spacing.lg,
  },
  recentItem: {
    width: 96,
    marginRight: spacing.md,
  },
  recentName: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '600',
    marginTop: spacing.sm,
  },
  recentArtist: {
    color: colors.textMuted,
    fontSize: 11,
    marginTop: 2,
  },
  footer: {
    color: colors.textMuted,
    fontSize: 11,
    textAlign: 'center',
    marginTop: spacing.xl,
  },
});
