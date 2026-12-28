import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import { getPlaylistForImport, getSongUrl, resolvePlaylistInput } from '../api';
import { useSettingsStore } from '../store/settingsStore';
import { useFailureStore } from '../store/failureStore';
import { resolvePlaylistTracks } from '../utils/importPlaylist';
import { colors, radius, spacing } from '../theme';

type Stage = 'idle' | 'loading' | 'resolving';

/**
 * 歌单导入页：
 * 解析链接 / 文案 / ID → 拉取歌单 → 逐首预解析播放地址（并发 4，Meting → 原平台 → B 站兜底）→
 * 仍无法解析的曲目跳过并写入「解析失败记录」，只把成功曲目交给歌单页展示 / 保存。
 */
export default function ParseScreen() {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const provider = useSettingsStore(s => s.provider);
  const [text, setText] = useState('');
  const [stage, setStage] = useState<Stage>('idle');
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef(false);

  const busy = stage !== 'idle';

  const onParse = async () => {
    if (busy) {
      return;
    }
    Keyboard.dismiss();
    setError(null);
    cancelRef.current = false;
    setCancelling(false);
    setProgress({ done: 0, total: 0 });
    setStage('loading');
    try {
      const ref = await resolvePlaylistInput(
        text,
        provider === 'qq' ? 'qq' : 'netease',
      );
      if (cancelRef.current) {
        return;
      }
      const loaded = await getPlaylistForImport(ref.id, ref.source);
      if (cancelRef.current) {
        return;
      }
      // Meting 歌单中格式异常 / 缺少 ID 的条目无法进入曲目列表：跳过并记录
      loaded.invalid.forEach((item, index) => {
        useFailureStore.getState().record({
          key: `import:${ref.source}:${ref.id}:invalid:${index}:${item.name}`,
          name: item.name,
          artists: item.artists,
          source: 'meting',
          stage: 'import',
          reason: item.reason,
        });
      });

      setProgress({ done: 0, total: loaded.playlist.tracks.length });
      setStage('resolving');
      const result = await resolvePlaylistTracks(
        loaded.playlist,
        track => getSongUrl(track),
        {
          concurrency: 4,
          onProgress: (done, total) => {
            if (!cancelRef.current) {
              setProgress({ done, total });
            }
          },
          isCancelled: () => cancelRef.current,
        },
      );
      if (!result || cancelRef.current) {
        return;
      }
      const failureStore = useFailureStore.getState();
      result.failures.forEach(failure => {
        failureStore.record({
          key: failure.track.key,
          name: failure.track.name || '未知歌曲',
          artists: failure.track.artists,
          source: failure.track.source,
          stage: 'import',
          reason: failure.reason,
        });
      });
      navigation.replace('Playlist', {
        id: result.playlist.id,
        source: result.playlist.source,
        title: result.playlist.name,
        snapshot: result.playlist,
        importSummary: result.summary,
      });
    } catch (e) {
      if (!cancelRef.current) {
        setError(e instanceof Error ? e.message : '解析失败');
      }
    } finally {
      setStage('idle');
      setCancelling(false);
      setProgress({ done: 0, total: 0 });
    }
  };

  const onCancel = () => {
    if (!busy || cancelling) {
      return;
    }
    cancelRef.current = true;
    setCancelling(true);
  };

  const progressText =
    stage === 'loading'
      ? '正在获取歌单…'
      : stage === 'resolving'
      ? progress.total > 0
        ? `正在解析播放地址 ${progress.done}/${progress.total}…`
        : '正在解析播放地址…'
      : '';

  return (
    <View style={styles.container}>
      <Text style={styles.label}>歌单链接 / 分享文案 / 歌单 ID</Text>
      <TextInput
        style={[styles.input, busy && styles.inputDisabled]}
        multiline
        editable={!busy}
        value={text}
        onChangeText={setText}
        placeholder={
          '例如：\nhttps://music.163.com/playlist?id=3778678\nhttps://y.qq.com/n/ryqq/playlist/7011264340\n或直接输入歌单 ID'
        }
        placeholderTextColor={colors.textMuted}
        autoCapitalize="none"
        autoCorrect={false}
        textAlignVertical="top"
        selectionColor={colors.accent}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {busy ? (
        <View style={styles.progressBox}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.progressText}>
            {cancelling ? '正在取消…' : progressText}
          </Text>
        </View>
      ) : null}
      <View style={styles.actionRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="解析并打开"
          style={[
            styles.btn,
            busy && styles.btnDisabled,
            busy && styles.btnFlex,
          ]}
          onPress={onParse}
          disabled={busy}>
          {busy && !cancelling ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.btnText}>解析并打开</Text>
          )}
        </Pressable>
        {busy ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="取消导入"
            style={[styles.cancelBtn, cancelling && styles.btnDisabled]}
            onPress={onCancel}
            disabled={cancelling}>
            <Text style={styles.cancelBtnText}>取消</Text>
          </Pressable>
        ) : null}
      </View>
      <Text style={styles.hint}>
        支持网易云音乐 / QQ 音乐歌单链接、分享文案、短链或纯数字歌单 ID；纯数字 ID
        默认按网易云解析，切换到「仅 QQ 音乐」后按 QQ 音乐解析（QQ 歌单 ID 需
        ≥200000）。导入时会逐首预解析播放地址：Meting / 原平台拿不到可用地址的曲目先用
        B 站同名音频兜底，仍失败的曲目会跳过并记录到「设置 → 解析失败记录」，只保留可播放的曲目。
        解析成功后可点击「保存歌单」保存到「我的 - 歌单」。
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
    padding: spacing.lg,
  },
  label: {
    color: colors.textSecondary,
    fontSize: 13,
    marginBottom: spacing.sm,
  },
  input: {
    minHeight: 140,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.text,
    fontSize: 14,
    padding: spacing.md,
    lineHeight: 22,
  },
  inputDisabled: {
    opacity: 0.6,
  },
  error: {
    color: colors.danger,
    fontSize: 13,
    marginTop: spacing.md,
  },
  progressBox: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.lg,
  },
  progressText: {
    color: colors.textSecondary,
    fontSize: 13,
    marginLeft: spacing.sm,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.lg,
  },
  btn: {
    flex: 1,
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnFlex: {
    flex: 1,
  },
  btnDisabled: {
    opacity: 0.6,
  },
  btnText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '700',
  },
  cancelBtn: {
    marginLeft: spacing.sm,
    height: 48,
    paddingHorizontal: spacing.xl,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceHi,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  hint: {
    color: colors.textMuted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: spacing.md,
  },
});
