import React from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius, spacing } from '../theme';

export interface SheetOption {
  key: string;
  label: string;
  hint?: string;
  selected?: boolean;
  disabled?: boolean;
  danger?: boolean;
  onPress: () => void;
}

interface Props {
  visible: boolean;
  title: string;
  options: SheetOption[];
  onClose: () => void;
}

/** 底部选项弹层：用于睡眠定时、播放倍速等单选面板。 */
export default function OptionSheet({ visible, title, options, onClose }: Props) {
  const insets = useSafeAreaInsets();

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}>
      <View style={styles.root}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="关闭选项弹层"
          style={StyleSheet.absoluteFill}
          onPress={onClose}
        />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          <View style={styles.header}>
            <Text style={styles.title}>{title}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="完成"
              hitSlop={10}
              style={styles.doneBtn}
              onPress={onClose}>
              <Text style={styles.doneText}>完成</Text>
            </Pressable>
          </View>
          {options.map(option => (
            <Pressable
              key={option.key}
              accessibilityRole="button"
              accessibilityState={{
                selected: !!option.selected,
                disabled: !!option.disabled,
              }}
              disabled={option.disabled}
              style={({ pressed }) => [
                styles.option,
                option.selected && styles.optionSelected,
                option.disabled && styles.optionDisabled,
                pressed && styles.pressed,
              ]}
              onPress={option.onPress}>
              <Text
                style={[
                  styles.optionLabel,
                  option.selected && styles.optionLabelSelected,
                  option.danger && styles.optionLabelDanger,
                ]}>
                {option.label}
              </Text>
              {option.selected ? (
                <Text style={styles.check}>✓</Text>
              ) : option.hint ? (
                <Text style={styles.hint}>{option.hint}</Text>
              ) : null}
            </Pressable>
          ))}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.bgElevated,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  title: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  doneBtn: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  doneText: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '600',
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 46,
    paddingHorizontal: spacing.md,
    marginTop: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  optionSelected: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  optionLabel: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  optionLabelSelected: {
    color: colors.accent,
  },
  optionLabelDanger: {
    color: colors.danger,
  },
  optionDisabled: {
    opacity: 0.45,
  },
  check: {
    color: colors.accent,
    fontSize: 16,
    fontWeight: '700',
  },
  hint: {
    color: colors.textMuted,
    fontSize: 12,
  },
  pressed: {
    opacity: 0.75,
  },
});
