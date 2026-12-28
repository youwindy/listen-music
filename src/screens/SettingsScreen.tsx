import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  DEFAULT_METING_API,
  DEFAULT_PROVIDER,
  GITHUB_MIRROR_PREFIXES,
  GITHUB_REPO,
  GITHUB_REPO_URL,
  METING_API_FALLBACKS,
  type ProviderMode,
  type UpdateSourceMode,
} from '../config';
import type { RootStackParamList } from '../navigation/types';
import { pingProvider } from '../api';
import { normalizeMetingApiUrl } from '../api/metingUrl';
import { normalizeMirrorPrefix } from '../api/update';
import { useSettingsStore } from '../store/settingsStore';
import { useUpdateStore } from '../store/updateStore';
import { useFailureStore } from '../store/failureStore';
import { formatDateTime, sourceLabel } from '../utils/format';
import { colors, radius, spacing } from '../theme';

const PROVIDER_OPTIONS: {
  value: ProviderMode;
  label: string;
  desc: string;
}[] = [
  {
    value: 'auto',
    label: '自动（推荐）',
    desc: '已配置 Meting 地址时歌单 / 榜单 / 播放优先 Meting，失败回退 QQ / 网易云直连；搜索优先 QQ 音乐并回退网易云；全部失败用 B 站兜底（播放最终用 B 站同名音频）',
  },
  {
    value: 'meting',
    label: 'Meting API（B 站保底）',
    desc: '歌单 / 播放 / 歌词 / 封面优先走 Meting API（失败回退原平台直连，仍无可用地址用 B 站同名音频兜底）；搜索走 QQ 音乐 → 网易云 → B 站兜底',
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
  auto: '自动（Meting 优先 + B 站兜底）',
  meting: 'Meting API（B 站保底）',
  qq: '仅 QQ 音乐',
  netease: '仅网易云公开接口',
  bilibili: '仅 B 站（Bilibili）',
};

const FAILURE_PREVIEW_COUNT = 20;
const STAGE_LABEL: Record<'import' | 'playback', string> = {
  import: '导入跳过',
  playback: '播放跳过',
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

const DEFAULT_METING_NORMALIZED = normalizeMetingApiUrl(DEFAULT_METING_API);
const DEFAULT_METING_FALLBACK_TEXT = METING_API_FALLBACKS.map(
  item => normalizeMetingApiUrl(item) || item,
).join('、');

export default function SettingsScreen() {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const provider = useSettingsStore(s => s.provider);
  const setProvider = useSettingsStore(s => s.setProvider);
  const updateSource = useSettingsStore(s => s.updateSource);
  const setUpdateSource = useSettingsStore(s => s.setUpdateSource);
  const customMirror = useSettingsStore(s => s.customMirror);
  const setCustomMirror = useSettingsStore(s => s.setCustomMirror);
  const metingApi = useSettingsStore(s => s.metingApi);
  const setMetingApi = useSettingsStore(s => s.setMetingApi);
  const currentVersion = useUpdateStore(s => s.currentVersion);
  const versionCode = useUpdateStore(s => s.versionCode);
  const checkingUpdate = useUpdateStore(s => s.checking);
  const updateMessage = useUpdateStore(s => s.message);
  const checkManual = useUpdateStore(s => s.checkManual);
  const failures = useFailureStore(s => s.records);
  const removeFailure = useFailureStore(s => s.remove);
  const clearFailures = useFailureStore(s => s.clear);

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
  const [metingDraft, setMetingDraft] = useState(metingApi);
  const [metingMsg, setMetingMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [showAllFailures, setShowAllFailures] = useState(false);

  useEffect(() => {
    setProviderDraft(provider);
  }, [provider]);

  useEffect(() => {
    setMirrorDraft(customMirror);
  }, [customMirror]);

  useEffect(() => {
    setMetingDraft(metingApi);
  }, [metingApi]);

  const onSaveMeting = () => {
    Keyboard.dismiss();
    const raw = metingDraft.trim();
    if (!raw) {
      setMetingApi(DEFAULT_METING_API);
      setMetingDraft(DEFAULT_METING_API);
      setMetingMsg({
        ok: true,
        text: `已恢复默认 Meting 地址：${DEFAULT_METING_API}（自动附带内置备用地址）`,
      });
      return;
    }
    const normalized = normalizeMetingApiUrl(raw);
    if (!normalized) {
      setMetingMsg({
        ok: false,
        text: 'Meting 地址无效，请输入 https:// 开头的完整接口地址（如 https://example.com/meting/api）',
      });
      return;
    }
    setMetingApi(normalized);
    setMetingDraft(normalized);
    setMetingMsg({
      ok: true,
      text:
        normalized === DEFAULT_METING_NORMALIZED
          ? `已保存默认 Meting 地址：${normalized}（自动附带内置备用地址）`
          : `已保存自定义 Meting 地址：${normalized}（仅使用该地址）`,
    });
  };

  const onResetMeting = () => {
    Keyboard.dismiss();
    setMetingApi(DEFAULT_METING_API);
    setMetingDraft(DEFAULT_METING_API);
    setMetingMsg({
      ok: true,
      text: `已恢复默认 Meting 地址：${DEFAULT_METING_API}`,
    });
  };

  const confirmClearFailures = () => {
    if (failures.length === 0) {
      return;
    }
    Alert.alert(
      '清空解析失败记录',
      `确定清空全部 ${failures.length} 条解析失败记录吗？`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '清空',
          style: 'destructive',
          onPress: () => {
            clearFailures();
            setShowAllFailures(false);
          },
        },
      ],
    );
  };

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
      <Text style={styles.sectionTitle}>歌单导入</Text>
      <View style={styles.card}>
        <Text style={styles.importDesc}>
          粘贴网易云音乐 / QQ 音乐歌单链接、分享文案、短链，或直接输入歌单 ID。导入会立即打开歌单，播放时再按需解析播放地址（优先
          Meting / 原平台直连，拿不到可用地址时用 B 站同名音频兜底）；无法播放的曲目会自动跳过并记录到下方「解析失败记录」。想在导入后提前清理，可在歌单页点击「检测可播放」。
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="导入歌单"
          style={({ pressed }) => [
            styles.importBtn,
            pressed && styles.pressed,
          ]}
          onPress={() => {
            Keyboard.dismiss();
            navigation.navigate('Parse');
          }}>
          <Text style={styles.importBtnText}>粘贴链接 / ID 导入歌单</Text>
        </Pressable>
      </View>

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
          默认「自动」模式即可：已配置 Meting 地址时歌单 / 榜单 / 播放地址优先 Meting，失败自动回退 QQ / 网易云直连；搜索优先 QQ 音乐接口，失败回退网易云公开接口；全部失败或无可用地址时用 B 站兜底（播放用 B 站同名音频）。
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

      <Text style={styles.sectionTitle}>Meting API 服务</Text>
      <View style={styles.card}>
        <Text style={styles.mirrorDesc}>
          Meting 接口地址（BASE?server=netease|tencent&amp;type=...&amp;id=...），仅允许
          HTTPS（http:// 会自动升级）。使用默认地址时请求失败会自动尝试内置备用地址；填写自定义地址后只使用自定义地址。
        </Text>
        <View style={styles.mirrorRow}>
          <TextInput
            style={styles.mirrorInput}
            value={metingDraft}
            onChangeText={text => {
              setMetingDraft(text);
              if (metingMsg) {
                setMetingMsg(null);
              }
            }}
            placeholder={DEFAULT_METING_API}
            placeholderTextColor={colors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="done"
            onSubmitEditing={onSaveMeting}
            accessibilityLabel="Meting API 地址"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="保存 Meting API 地址"
            style={({ pressed }) => [
              styles.mirrorSaveBtn,
              pressed && styles.pressed,
            ]}
            onPress={onSaveMeting}>
            <Text style={styles.mirrorSaveText}>保存</Text>
          </Pressable>
        </View>
        {metingMsg ? (
          <Text
            style={[
              styles.updateMessage,
              { color: metingMsg.ok ? colors.green : colors.danger },
            ]}>
            {metingMsg.text}
          </Text>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="恢复默认 Meting 地址"
          hitSlop={6}
          style={styles.resetMetingBtn}
          onPress={onResetMeting}>
          <Text style={styles.resetMetingText}>恢复默认地址</Text>
        </Pressable>
        <Text style={styles.hint}>
          默认地址：{DEFAULT_METING_NORMALIZED}
          {'\n'}内置备用：{DEFAULT_METING_FALLBACK_TEXT}
          {'\n'}
          该服务不提供搜索能力：搜索仍按 QQ 音乐 → 网易云 → B 站兜底；歌单 / 播放 / 歌词 / 封面优先走
          Meting，失败回退原平台直连，最终用 B 站同名音频兜底。QQ 歌曲的 Meting 播放地址若不可用会自动回退并短时冷却。
        </Text>
      </View>

      <Text style={styles.sectionTitle}>音源</Text>
      <View style={styles.card}>
        <View style={styles.row}>
          <Text style={styles.rowLabel}>当前通道</Text>
          <Text style={styles.rowValue}>{PROVIDER_LABEL[providerDraft]}</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.row}>
          <Text style={styles.rowLabel}>歌曲来源</Text>
          <Text style={styles.rowValue}>QQ 音乐 / 网易云 / B 站 / Meting API</Text>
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
        <View style={styles.divider} />
        <View style={styles.row}>
          <Text style={styles.rowLabel}>Meting 服务</Text>
          <Text numberOfLines={1} style={[styles.rowValue, styles.rowValueFlex]}>
            {metingApi}
          </Text>
        </View>
      </View>

      <Text style={styles.sectionTitle}>解析失败记录</Text>
      <View style={styles.card}>
        {failures.length === 0 ? (
          <Text style={styles.failureEmpty}>
            暂无解析失败记录。歌单检测可播放（含 Meting 无效条目）或播放时无法获取可用地址的曲目会自动跳过并记录在这里（同一曲目同一阶段只保留最新一条，最多 200 条）。
          </Text>
        ) : (
          <>
            <View style={styles.failureHeader}>
              <Text style={styles.failureCount}>共 {failures.length} 条</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="清空解析失败记录"
                hitSlop={8}
                onPress={confirmClearFailures}>
                <Text style={styles.failureClear}>清空</Text>
              </Pressable>
            </View>
            {(showAllFailures
              ? failures
              : failures.slice(0, FAILURE_PREVIEW_COUNT)
            ).map(item => (
              <View
                key={`${item.stage}:${item.key}`}
                style={styles.failureItem}>
                <View style={styles.failureInfo}>
                  <Text numberOfLines={1} style={styles.failureName}>
                    {item.name}
                  </Text>
                  <Text numberOfLines={1} style={styles.failureMeta}>
                    {(item.artists.length > 0
                      ? `${item.artists.join(' / ')} · `
                      : '') +
                      `${sourceLabel(item.source)} · ${
                        STAGE_LABEL[item.stage]
                      } · ${formatDateTime(item.at)}`}
                  </Text>
                  <Text style={styles.failureReason}>{item.reason}</Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`移除失败记录 ${item.name}`}
                  hitSlop={8}
                  onPress={() => removeFailure(item.key, item.stage)}>
                  <Text style={styles.failureRemove}>移除</Text>
                </Pressable>
              </View>
            ))}
            {failures.length > FAILURE_PREVIEW_COUNT ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  showAllFailures ? '收起解析失败记录' : '展开全部解析失败记录'
                }
                hitSlop={6}
                style={styles.failureToggle}
                onPress={() => setShowAllFailures(prev => !prev)}>
                <Text style={styles.failureToggleText}>
                  {showAllFailures
                    ? '收起'
                    : `展开全部（还有 ${
                        failures.length - FAILURE_PREVIEW_COUNT
                      } 条）`}
                </Text>
              </Pressable>
            ) : null}
            <Text style={styles.hint}>
              记录保存在本机（listenmusic.failures.v1），导入跳过与播放跳过共用；重新导入或重新播放成功后旧记录不会自动删除，可手动移除或清空。
            </Text>
          </>
        )}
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
          本应用通过公共接口与可选的 Meting API 服务获取歌曲搜索、榜单、歌单、歌词与播放地址，仅供个人学习与自用。不提供
          VIP / 付费歌曲破解；Meting 或原平台拿不到可用地址时优先用 B 站同名音频兜底，仍失败的曲目在播放时或歌单页「检测可播放」时跳过并记录。
          应用内更新从 GitHub Releases（或镜像）获取官方安装包，安装前会校验包名、版本号与签名，升级前请保持网络畅通。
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
  importDesc: {
    color: colors.textSecondary,
    fontSize: 12,
    lineHeight: 19,
  },
  importBtn: {
    marginTop: spacing.md,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  importBtnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
  },
  resetMetingBtn: {
    alignSelf: 'flex-start',
    marginTop: spacing.sm,
  },
  resetMetingText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
  },
  rowValueFlex: {
    flex: 1,
    marginLeft: spacing.md,
    textAlign: 'right',
  },
  failureEmpty: {
    color: colors.textSecondary,
    fontSize: 12,
    lineHeight: 19,
  },
  failureHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  failureCount: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  failureClear: {
    color: colors.danger,
    fontSize: 13,
    fontWeight: '600',
  },
  failureItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  failureInfo: {
    flex: 1,
    marginRight: spacing.sm,
  },
  failureName: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  failureMeta: {
    color: colors.textSecondary,
    fontSize: 11,
    marginTop: 3,
  },
  failureReason: {
    color: colors.danger,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 3,
  },
  failureRemove: {
    color: colors.textSecondary,
    fontSize: 12,
    paddingTop: 1,
  },
  failureToggle: {
    alignSelf: 'center',
    marginTop: spacing.sm,
    paddingVertical: 4,
  },
  failureToggleText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
  },
});
