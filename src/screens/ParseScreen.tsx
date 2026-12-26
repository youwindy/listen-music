import React, { useState } from 'react';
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
import { resolvePlaylistInput } from '../api';
import { useSettingsStore } from '../store/settingsStore';
import { colors, radius, spacing } from '../theme';

export default function ParseScreen() {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const provider = useSettingsStore(s => s.provider);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onParse = async () => {
    if (busy) {
      return;
    }
    Keyboard.dismiss();
    setBusy(true);
    setError(null);
    try {
      const ref = await resolvePlaylistInput(
        text,
        provider === 'qq' ? 'qq' : 'netease',
      );
      navigation.replace('Playlist', {
        id: ref.id,
        source: ref.source,
        title: '解析的歌单',
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : '解析失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.label}>歌单链接 / 分享文案 / 歌单 ID</Text>
      <TextInput
        style={styles.input}
        multiline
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
      <Pressable
        style={[styles.btn, busy && styles.btnDisabled]}
        onPress={onParse}
        disabled={busy}>
        {busy ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Text style={styles.btnText}>解析并打开</Text>
        )}
      </Pressable>
      <Text style={styles.hint}>
        支持网易云音乐 / QQ 音乐歌单链接、分享文案、短链或纯数字歌单 ID；纯数字 ID
        默认按网易云解析，切换到「仅 QQ 音乐」后按 QQ 音乐解析（QQ 歌单 ID 需 ≥200000）。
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
  error: {
    color: colors.danger,
    fontSize: 13,
    marginTop: spacing.md,
  },
  btn: {
    marginTop: spacing.lg,
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnDisabled: {
    opacity: 0.6,
  },
  btnText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '700',
  },
  hint: {
    color: colors.textMuted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: spacing.md,
  },
});
