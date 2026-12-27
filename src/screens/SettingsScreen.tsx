import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  DEFAULT_PROVIDER,
  GITHUB_MIRROR_PREFIXES,
  GITHUB_REPO,
  GITHUB_REPO_URL,
  type ProviderMode,
  type UpdateSourceMode,
} from '../config';
import { pingProvider } from '../api';
import { normalizeMirrorPrefix } from '../api/update';
import { useSettingsStore } from '../store/settingsStore';
import { useUpdateStore } from '../store/updateStore';
import { colors, radius, spacing } from '../theme';

const PROVIDER_OPTIONS: {
  value: ProviderMode;
  label: string;
  desc: string;
}[] = [
  {
    value: 'auto',
    label: '自动（推荐）',
    desc: '搜索优先 QQ 音乐接口，失败回退网易云公开接口；QQ / 网易云无可用地址的歌曲自动用 B 站同名音频兜底播放',
  },
  {
    value: 'qq',
    label: '仅 QQ 音乐',
    desc: '搜索 / 歌单 / 播放 / 歌词 / 热歌榜均使用 QQ 音乐接口（QQ 音乐歌单 ID 需 ≥200000）',
  },
  {
    value: 'netease',
    label: '仅网易云公开接口',
    desc: '直接使用网易云公开搜索 / 歌单 / 播放地址接口，不依赖第三方聚合服务',
  },
  {
    value: 'bilibili',
    label: '仅 B 站（Bilibili）',
    desc: '搜索 / 播放均使用 B 站公开视频接口（无需登录），播放视频音轨；歌词自动匹配同名歌词',
  },
];

const PROVIDER_LABEL: Record<ProviderMode, string> = {
  auto: '自动（QQ 优先 + B 站兜底）',
  qq: '仅 QQ 音乐',
  netease: '仅网易云公开接口',
  bilibili: '仅 B 站（Bilibili）',
};

const UPDATE_SOURCE_OPTIONS: {
  value: UpdateSourceMode;
  label: string;
  desc: string;
}[] = [
  {
    value: 'mirror',
    label: '镜像优先（推荐）',
    desc: '优先通过自定义 / 内置 GitHub 镜像检查更新与下载 APK，失败时自动回退 GitHub 官方；安装前会校验签名与版本',
  },
  {
    value: 'auto',
    label: '自动',
    desc: '优先 GitHub 官方直连，失败或接口限流时自动切换到镜像',
  },
  {
    value: 'official',
    label: '仅官方',
    desc: '只使用 GitHub 官方接口与下载地址（国内网络可能较慢或被限流）',
  },
];

const BUILTIN_MIRROR_TEXT = GITHUB_MIRROR_PREFIXES.map(prefix =>
  prefix.replace(/^https:\/\//, '').replace(/\/+$/, ''),
).join('、');

export default function SettingsScreen() {
  const provider = useSettingsStore(s => s.provider);
  const setProvider = useSettingsStore(s => s.setProvider);
  const updateSource = useSettingsStore(s => s.updateSource);
  const setUpdateSource = useSettingsStore(s => s.setUpdateSource);
  const customMirror = useSettingsStore(s => s.customMirror);
  const setCustomMirror = useSettingsStore(s => s.setCustomMirror);
  const currentVersion = useUpdateStore(s => s.currentVersion);
  const versionCode = useUpdateStore(s => s.versionCode);
  const checkingUpdate = useUpdateStore(s => s.checking);
  const updateMessage = useUpdateStore(s => s.message);
  const checkManual = useUpdateStore(s => s.checkManual);

  const [providerDraft, setProviderDraft] = useState<ProviderMode>(provider);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(
    null,
  );
  const [mirrorDraft, setMirrorDraft] = useState(customMirror);
  const [mirrorMsg, setMirrorMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  useEffect(() => {
    setProviderDraft(provider);
  }, [provider]);

  useEffect(() => {
    setMirrorDraft(customMirror);
  }, [customMirror]);

  const onSaveMirror = () => {
    Keyboard.dismiss();
    const raw = mirrorDraft.trim();
    if (!raw) {
      setCustomMirror('');
      setMirrorDraft('');
      setMirrorMsg({ ok: true, text: '已清除自定义镜像，将使用内置镜像' });
      return;
    }
    const normalized = normalizeMirrorPrefix(raw);
    if (!normalized) {
      setMirrorMsg({
        ok: false,
        text: '镜像地址无效，请输入 https:// 开头的地址（可带端口与路径）',
      });
      return;
    }
    setCustomMirror(normalized);
    setMirrorDraft(normalized);
    setMirrorMsg({ ok: true, text: `已保存自定义镜像：${normalized}` });
  };

  const onSave = () => {
    Keyboard.dismiss();
    setProvider(providerDraft);
    setResult({ ok: true, message: '已保存' });
  };

  const onTest = async () => {
    if (testing) {
      return;
    }
    Keyboard.dismiss();
    setTesting(true);
    setResult(null);
    const r = await pingProvider(providerDraft);
    setTesting(false);
    setResult({ ok: r.ok, message: r.message });
  };

  const onCheckUpdate = () => {
    Keyboard.dismiss();
    checkManual();
  };

  const onOpenRepo = () => {
    Linking.openURL(GITHUB_REPO_URL).catch(() => {
      // 打不开浏览器时忽略
    });
  };

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Text style={styles.sectionTitle}>接口通道</Text>
      <View style={styles.card}>
        {PROVIDER_OPTIONS.map((opt, i) => {
          const active = providerDraft === opt.value;
          return (
            <Pressable
              key={opt.value}
              style={[styles.optionRow, i > 0 && styles.optionDivider]}
              onPress={() => {
                setProviderDraft(opt.value);
                setResult(null);
              }}>
              <View style={[styles.radio, active && styles.radioActive]}>
                {active ? <View style={styles.radioDot} /> : null}
              </View>
              <View style={styles.optionText}>
                <Text style={[styles.optionLabel, active && styles.optionLabelActive]}>
                  {opt.label}
                </Text>
                <Text style={styles.optionDesc}>{opt.desc}</Text>
              </View>
            </Pressable>
          );
        })}
        <Text style={styles.hint}>
          默认「自动」模式即可：搜索优先使用 QQ 音乐接口，接口波动时自动切换到网易云公开接口；播放时 QQ / 网易云拿不到可用地址的歌曲会自动用 B 站同名音频兜底。
        </Text>
      </View>

      <View style={styles.actionRow}>
        <Pressable
          style={({ pressed }) => [
            styles.actionBtn,
            styles.btnPrimary,
            pressed && styles.pressed,
          ]}
          onPress={onSave}>
          <Text style={styles.btnPrimaryText}>保存设置</Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [
            styles.actionBtn,
            styles.btnGhost,
            pressed && styles.pressed,
          ]}
          onPress={onTest}
          disabled={testing}>
          {testing ? (
            <ActivityIndicator size="small" color={colors.text} />
          ) : (
            <Text style={styles.btnGhostText}>测试连接</Text>
          )}
        </Pressable>
      </View>

      {result ? (
        <View
          style={[
            styles.resultBox,
            result.ok ? styles.resultOk : styles.resultErr,
          ]}>
          <Text
            style={[
              styles.result,
              { color: result.ok ? colors.green : colors.danger },
            ]}>
            {result.message}
          </Text>
        </View>
      ) : null}

      <Text style={styles.sectionTitle}>音源</Text>
      <View style={styles.card}>
        <View style={styles.row}>
          <Text style={styles.rowLabel}>当前通道</Text>
          <Text style={styles.rowValue}>{PROVIDER_LABEL[providerDraft]}</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.row}>
          <Text style={styles.rowLabel}>歌曲来源</Text>
          <Text style={styles.rowValue}>QQ 音乐 / 网易云 / B 站</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.row}>
          <Text style={styles.rowLabel}>播放策略</Text>
          <Text style={styles.rowValue}>按歌曲来源自动路由</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.row}>
          <Text style={styles.rowLabel}>默认通道</Text>
          <Text style={styles.rowValue}>{DEFAULT_PROVIDER}</Text>
        </View>
      </View>

      <Text style={styles.sectionTitle}>应用更新</Text>
      <View style={styles.card}>
        {UPDATE_SOURCE_OPTIONS.map((opt, i) => {
          const active = updateSource === opt.value;
          return (
            <Pressable
              key={opt.value}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
              style={[styles.optionRow, i > 0 && styles.optionDivider]}
              onPress={() => {
                Keyboard.dismiss();
                setUpdateSource(opt.value);
              }}>
              <View style={[styles.radio, active && styles.radioActive]}>
                {active ? <View style={styles.radioDot} /> : null}
              </View>
              <View style={styles.optionText}>
                <Text
                  style={[styles.optionLabel, active && styles.optionLabelActive]}>
                  {opt.label}
                </Text>
                <Text style={styles.optionDesc}>{opt.desc}</Text>
              </View>
            </Pressable>
          );
        })}
        <View style={styles.divider} />
        <Text style={styles.mirrorTitle}>自定义镜像前缀</Text>
        <Text style={styles.mirrorDesc}>
          前缀式代理：镜像地址 + 完整 GitHub 链接，例如 https://gh-proxy.org/ 。留空则只使用内置镜像。
        </Text>
        <View style={styles.mirrorRow}>
          <TextInput
            style={styles.mirrorInput}
            value={mirrorDraft}
            onChangeText={text => {
              setMirrorDraft(text);
              if (mirrorMsg) {
                setMirrorMsg(null);
              }
            }}
            placeholder="https://gh-proxy.org/"
            placeholderTextColor={colors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="done"
            onSubmitEditing={onSaveMirror}
            accessibilityLabel="自定义镜像前缀"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="保存自定义镜像"
            style={({ pressed }) => [
              styles.mirrorSaveBtn,
              pressed && styles.pressed,
            ]}
            onPress={onSaveMirror}>
            <Text style={styles.mirrorSaveText}>保存</Text>
          </Pressable>
        </View>
        {mirrorMsg ? (
          <Text
            style={[
              styles.updateMessage,
              { color: mirrorMsg.ok ? colors.green : colors.danger },
            ]}>
            {mirrorMsg.text}
          </Text>
        ) : null}
        <Text style={styles.hint}>
          内置镜像：{BUILTIN_MIRROR_TEXT}。更新源与镜像设置即时生效；镜像仅用于公开的更新检查与安装包下载，不会携带任何账号信息，安装前仍会校验包名、版本号与官方签名。
        </Text>
      </View>

      <Text style={styles.sectionTitle}>关于</Text>
      <View style={styles.card}>
        <View style={styles.row}>
          <Text style={styles.rowLabel}>应用</Text>
          <Text style={styles.rowValue}>听歌</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.row}>
          <Text style={styles.rowLabel}>版本号</Text>
          <Text style={styles.rowValue}>
            v{currentVersion}
            {versionCode > 0 ? ` (${versionCode})` : ''}
          </Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.row}>
          <Text style={styles.rowLabel}>应用更新</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="检查更新"
            style={({ pressed }) => [
              styles.updateBtn,
              pressed && styles.pressed,
            ]}
            onPress={onCheckUpdate}
            disabled={checkingUpdate}>
            {checkingUpdate ? (
              <ActivityIndicator size="small" color={colors.text} />
            ) : (
              <Text style={styles.updateBtnText}>检查更新</Text>
            )}
          </Pressable>
        </View>
        {updateMessage ? (
          <Text
            style={[
              styles.updateMessage,
              { color: updateMessage.ok ? colors.green : colors.danger },
            ]}>
            {updateMessage.text}
          </Text>
        ) : null}
        <View style={styles.divider} />
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="打开 GitHub 仓库"
          onPress={onOpenRepo}>
          <View style={styles.row}>
            <Text style={styles.rowLabel}>GitHub 仓库</Text>
            <Text style={styles.repoLink}>{GITHUB_REPO} ↗</Text>
          </View>
        </Pressable>
        <View style={styles.divider} />
        <Text style={styles.about}>
          本应用通过公共接口获取歌曲搜索、榜单、歌单、歌词与播放地址，仅供个人学习与自用。不提供
          VIP / 付费歌曲破解；无版权或需付费的歌曲会提示暂无可用音源并自动跳过。应用内更新从
          GitHub Releases（或镜像）获取官方安装包，安装前会校验包名、版本号与签名，升级前请保持网络畅通。
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    padding: spacing.lg,
    paddingBottom: 140,
  },
  sectionTitle: {
    color: colors.textSecondary,
    fontSize: 13,
    fontWeight: '600',
    marginBottom: spacing.sm,
    marginTop: spacing.md,
    marginLeft: spacing.xs,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: spacing.sm + 2,
  },
  optionDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: colors.textMuted,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md,
    marginTop: 1,
  },
  radioActive: {
    borderColor: colors.accent,
  },
  radioDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.accent,
  },
  optionText: {
    flex: 1,
  },
  optionLabel: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  optionLabelActive: {
    color: colors.accent,
  },
  optionDesc: {
    color: colors.textSecondary,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 3,
  },
  actionRow: {
    flexDirection: 'row',
    marginTop: spacing.lg,
  },
  actionBtn: {
    flex: 1,
    height: 46,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: spacing.xs,
  },
  btnPrimary: {
    backgroundColor: colors.accent,
  },
  btnPrimaryText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
  },
  btnGhost: {
    backgroundColor: colors.surfaceHi,
    borderWidth: 1,
    borderColor: colors.border,
  },
  btnGhostText: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.75,
  },
  resultBox: {
    marginTop: spacing.md,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface,
  },
  resultOk: {
    borderColor: 'rgba(61, 220, 151, 0.45)',
  },
  resultErr: {
    borderColor: 'rgba(255, 107, 107, 0.45)',
  },
  result: {
    fontSize: 13,
    lineHeight: 19,
  },
  hint: {
    color: colors.textMuted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: spacing.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  rowLabel: {
    color: colors.textSecondary,
    fontSize: 14,
  },
  rowValue: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.border,
    marginVertical: spacing.md,
  },
  about: {
    color: colors.textSecondary,
    fontSize: 13,
    lineHeight: 21,
  },
  updateBtn: {
    minWidth: 92,
    height: 34,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceHi,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  updateBtnText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  updateMessage: {
    fontSize: 12,
    lineHeight: 18,
    marginTop: spacing.sm,
  },
  mirrorTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  mirrorDesc: {
    color: colors.textSecondary,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 4,
    marginBottom: spacing.sm,
  },
  mirrorRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  mirrorInput: {
    flex: 1,
    height: 40,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgElevated,
    color: colors.text,
    fontSize: 13,
    paddingHorizontal: spacing.md,
    paddingVertical: 0,
  },
  mirrorSaveBtn: {
    marginLeft: spacing.sm,
    height: 40,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mirrorSaveText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '700',
  },
  repoLink: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '600',
  },
});
