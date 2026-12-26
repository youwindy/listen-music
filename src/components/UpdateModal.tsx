import React from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useUpdateStore } from '../store/updateStore';
import { colors, radius, spacing } from '../theme';
import { formatBytes, formatDate } from '../utils/format';

function ActionButton({
  label,
  onPress,
  kind = 'ghost',
}: {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'ghost';
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.btn,
        kind === 'primary' ? styles.btnPrimary : styles.btnGhost,
        pressed && styles.pressed,
      ]}
      onPress={onPress}>
      <Text
        style={[
          styles.btnText,
          kind === 'primary' ? styles.btnPrimaryText : styles.btnGhostText,
        ]}>
        {label}
      </Text>
    </Pressable>
  );
}

/** 全局应用内更新弹窗：发现新版本 / 下载进度 / 安装权限 / 安装器 / 错误重试。 */
export default function UpdateModal() {
  const phase = useUpdateStore(s => s.phase);
  const latest = useUpdateStore(s => s.latest);
  const currentVersion = useUpdateStore(s => s.currentVersion);
  const error = useUpdateStore(s => s.error);
  const downloaded = useUpdateStore(s => s.downloaded);
  const total = useUpdateStore(s => s.total);
  const percent = useUpdateStore(s => s.percent);
  const downloadSource = useUpdateStore(s => s.downloadSource);
  const resumable = useUpdateStore(s => s.resumable);
  const remindLater = useUpdateStore(s => s.remindLater);
  const skipVersion = useUpdateStore(s => s.skipVersion);
  const startDownload = useUpdateStore(s => s.startDownload);
  const cancelDownload = useUpdateStore(s => s.cancelDownload);
  const retryInstall = useUpdateStore(s => s.retryInstall);
  const openPermissionSettings = useUpdateStore(s => s.openPermissionSettings);
  const closeModal = useUpdateStore(s => s.closeModal);

  const visible = phase !== 'idle';
  const version = latest?.version ?? '';
  const apk = latest?.apk;
  const published = latest ? formatDate(latest.publishedAt) : '';
  const sizeText = apk && apk.size > 0 ? formatBytes(apk.size) : '';
  const metaParts = [`当前版本 v${currentVersion}`];
  if (published) {
    metaParts.push(published);
  }
  if (sizeText) {
    metaParts.push(sizeText);
  }

  const onRequestClose = () => {
    if (phase === 'prompt') {
      remindLater();
    } else if (phase === 'error' || phase === 'installing' || phase === 'permission') {
      closeModal();
    }
  };

  const fillWidth = percent > 0 ? `${Math.max(3, Math.min(100, percent))}%` : '0%';

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onRequestClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          {phase === 'prompt' ? (
            <>
              <View style={styles.badge}>
                <Text style={styles.badgeText}>发现新版本</Text>
              </View>
              <Text style={styles.title}>v{version}</Text>
              <Text style={styles.meta}>{metaParts.join(' · ')}</Text>
              <View style={styles.notesBox}>
                <ScrollView
                  style={styles.notesScroll}
                  contentContainerStyle={styles.notesContent}
                  showsVerticalScrollIndicator={false}>
                  <Text style={styles.notes}>
                    {latest?.notes || '包含稳定性改进与问题修复，建议更新。'}
                  </Text>
                </ScrollView>
              </View>
              <View style={styles.actions}>
                <ActionButton label="稍后" onPress={remindLater} />
                <ActionButton
                  label="立即更新"
                  kind="primary"
                  onPress={() => {
                    startDownload();
                  }}
                />
              </View>
              <Pressable
                accessibilityRole="button"
                hitSlop={10}
                style={styles.skipBtn}
                onPress={skipVersion}>
                <Text style={styles.skipText}>跳过此版本，不再自动提醒</Text>
              </Pressable>
            </>
          ) : null}

          {phase === 'downloading' ? (
            <>
              <View style={styles.badge}>
                <Text style={styles.badgeText}>正在下载更新</Text>
              </View>
              <Text style={styles.title}>v{version}</Text>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: fillWidth }]} />
              </View>
              <View style={styles.progressRow}>
                <Text style={styles.progressPercent}>
                  {percent > 0 ? `${percent}%` : '下载中…'}
                </Text>
                <Text style={styles.progressSize}>
                  {total > 0
                    ? `${formatBytes(downloaded)} / ${formatBytes(total)}`
                    : formatBytes(downloaded)}
                </Text>
              </View>
              <Text style={styles.body}>
                安装包正在下载到应用私有目录，完成后会自动校验签名与版本并调起系统安装器。失败会自动切换更新源，并从已下载的进度继续续传。
                {downloadSource ? `\n下载源：${downloadSource}（失败会自动尝试其他源）` : ''}
              </Text>
              <View style={styles.actions}>
                <ActionButton
                  label="取消下载"
                  onPress={() => {
                    cancelDownload();
                  }}
                />
              </View>
            </>
          ) : null}

          {phase === 'permission' ? (
            <>
              <View style={styles.badge}>
                <Text style={styles.badgeText}>需要安装权限</Text>
              </View>
              <Text style={styles.title}>允许安装未知应用</Text>
              <Text style={styles.body}>
                安装包已下载完成。请在系统设置中允许「听歌」安装未知应用，授权后返回应用会自动继续安装。
              </Text>
              {error ? <Text style={styles.warn}>{error}</Text> : null}
              <View style={styles.actions}>
                <ActionButton label="关闭" onPress={closeModal} />
                <ActionButton
                  label="去设置"
                  kind="primary"
                  onPress={() => {
                    openPermissionSettings();
                  }}
                />
              </View>
            </>
          ) : null}

          {phase === 'installing' ? (
            <>
              <View style={styles.badge}>
                <Text style={styles.badgeText}>准备安装</Text>
              </View>
              <Text style={styles.title}>已调起系统安装器</Text>
              <Text style={styles.body}>
                请在系统安装界面中确认更新。若安装器没有弹出，可点击「重新安装」再次调起。
              </Text>
              <View style={styles.actions}>
                <ActionButton label="完成" onPress={closeModal} />
                <ActionButton
                  label="重新安装"
                  kind="primary"
                  onPress={() => {
                    retryInstall();
                  }}
                />
              </View>
            </>
          ) : null}

          {phase === 'error' ? (
            <>
              <View style={[styles.badge, styles.badgeDanger]}>
                <Text style={[styles.badgeText, styles.badgeDangerText]}>
                  更新未完成
                </Text>
              </View>
              <Text style={styles.title}>下载或安装失败</Text>
              <Text style={styles.body}>{error || '请稍后重试'}</Text>
              {resumable && downloaded > 0 ? (
                <Text style={styles.resumeHint}>
                  已保留 {formatBytes(downloaded)} 下载进度，点击「继续下载」会从断点续传。
                </Text>
              ) : null}
              <View style={styles.actions}>
                <ActionButton label="关闭" onPress={closeModal} />
                {apk ? (
                  <ActionButton
                    label={resumable && downloaded > 0 ? '继续下载' : '重试'}
                    kind="primary"
                    onPress={() => {
                      retryInstall();
                    }}
                  />
                ) : null}
              </View>
            </>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
  },
  badge: {
    alignSelf: 'flex-start',
    backgroundColor: colors.accentSoft,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    marginBottom: spacing.sm,
  },
  badgeText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '700',
  },
  badgeDanger: {
    backgroundColor: 'rgba(255, 107, 107, 0.16)',
  },
  badgeDangerText: {
    color: colors.danger,
  },
  title: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '700',
  },
  meta: {
    color: colors.textSecondary,
    fontSize: 12,
    marginTop: 6,
    marginBottom: spacing.md,
  },
  notesBox: {
    backgroundColor: colors.bgElevated,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.lg,
  },
  notesScroll: {
    maxHeight: 220,
  },
  notesContent: {
    padding: spacing.md,
  },
  notes: {
    color: colors.textSecondary,
    fontSize: 13,
    lineHeight: 21,
  },
  body: {
    color: colors.textSecondary,
    fontSize: 14,
    lineHeight: 22,
    marginTop: spacing.sm,
    marginBottom: spacing.lg,
  },
  warn: {
    color: colors.warning,
    fontSize: 12,
    lineHeight: 18,
    marginBottom: spacing.md,
  },
  resumeHint: {
    color: colors.accent,
    fontSize: 12,
    lineHeight: 18,
    marginBottom: spacing.md,
  },
  actions: {
    flexDirection: 'row',
    marginHorizontal: -spacing.xs,
  },
  btn: {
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
  btnGhost: {
    backgroundColor: colors.surfaceHi,
    borderWidth: 1,
    borderColor: colors.border,
  },
  btnText: {
    fontSize: 14,
    fontWeight: '700',
  },
  btnPrimaryText: {
    color: '#fff',
  },
  btnGhostText: {
    color: colors.text,
  },
  pressed: {
    opacity: 0.75,
  },
  skipBtn: {
    alignSelf: 'center',
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
  },
  skipText: {
    color: colors.textMuted,
    fontSize: 12,
  },
  progressTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.surfaceHi,
    overflow: 'hidden',
    marginTop: spacing.lg,
  },
  progressFill: {
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.accent,
  },
  progressRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: spacing.sm,
  },
  progressPercent: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
  progressSize: {
    color: colors.textSecondary,
    fontSize: 12,
  },
});
