import React from 'react';
import { StyleSheet, View } from 'react-native';

interface Props {
  playing: boolean;
  size?: number;
  color?: string;
}

/** 纯 View 绘制的播放/暂停图标，避免依赖图标字体。 */
export default function PlayPauseIcon({
  playing,
  size = 22,
  color = '#FFFFFF',
}: Props) {
  if (playing) {
    const barW = Math.max(3, Math.round(size * 0.24));
    const barH = Math.round(size * 0.9);
    return (
      <View
        style={[
          styles.row,
          { width: size, height: barH },
        ]}>
        <View
          style={{
            width: barW,
            height: barH,
            borderRadius: 2,
            backgroundColor: color,
          }}
        />
        <View
          style={{
            width: barW,
            height: barH,
            borderRadius: 2,
            backgroundColor: color,
          }}
        />
      </View>
    );
  }
  return (
    <View
      style={{
        width: 0,
        height: 0,
        marginLeft: size * 0.18,
        borderTopWidth: size * 0.5,
        borderBottomWidth: size * 0.5,
        borderLeftWidth: size * 0.82,
        borderTopColor: 'transparent',
        borderBottomColor: 'transparent',
        borderLeftColor: color,
      }}
    />
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
});
