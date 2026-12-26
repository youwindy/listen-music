import React, { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import type { Track } from '../types';
import { getPicUrl } from '../api';
import { colors } from '../theme';

interface Props {
  track?: Track;
  uri?: string;
  size: number;
  radius?: number;
}

/**
 * 封面组件：优先使用已解析的 cover / uri，否则按 picId 懒加载封面接口。
 */
export default function Cover({ track, uri, size, radius = 10 }: Props) {
  const initial = uri || track?.cover || '';
  const [resolved, setResolved] = useState(initial);
  const [failed, setFailed] = useState(false);

  const trackKey = track?.key;
  const trackCover = track?.cover;
  const trackPicId = track?.picId;
  const trackSource = track?.source;

  useEffect(() => {
    setResolved(uri || trackCover || '');
    setFailed(false);
  }, [uri, trackCover, trackKey]);

  useEffect(() => {
    if (resolved || !trackPicId) {
      return;
    }
    let cancelled = false;
    getPicUrl({ source: trackSource || 'netease', picId: trackPicId }).then(
      url => {
        if (!cancelled && url) {
          setResolved(url);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [resolved, trackPicId, trackSource]);

  const showImage = !!resolved && !failed;

  return (
    <View
      style={[
        styles.box,
        { width: size, height: size, borderRadius: radius },
      ]}>
      {showImage ? (
        <Image
          source={{ uri: resolved }}
          style={{ width: size, height: size, borderRadius: radius }}
          onError={() => setFailed(true)}
        />
      ) : (
        <Text style={[styles.glyph, { fontSize: Math.round(size * 0.4) }]}>
          ♪
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    backgroundColor: colors.surfaceHi,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  glyph: {
    color: colors.textMuted,
  },
});
