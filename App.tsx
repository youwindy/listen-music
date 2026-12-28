/**
 * 听歌 - 个人音乐播放器
 *
 * @format
 */

import React, { useCallback, useEffect, useState } from 'react';
import { AppState, StatusBar, StyleSheet, View } from 'react-native';
import {
  DarkTheme,
  NavigationContainer,
  createNavigationContainerRef,
  type Theme,
} from '@react-navigation/native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import RootNavigator from './src/navigation/RootNavigator';
import type { RootStackParamList } from './src/navigation/types';
import PlayerHost from './src/playback/PlayerHost';
import MiniPlayer from './src/components/MiniPlayer';
import UpdateModal from './src/components/UpdateModal';
import { useSettingsStore } from './src/store/settingsStore';
import { useLibraryStore } from './src/store/libraryStore';
import { useFailureStore } from './src/store/failureStore';
import {
  persistPlayerSessionNow,
  usePlayerStore,
} from './src/store/playerStore';
import { useUpdateStore } from './src/store/updateStore';
import { TAB_BAR_HEIGHT } from './src/config';
import { colors } from './src/theme';

const navTheme: Theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: colors.accent,
    background: colors.bg,
    card: colors.bgElevated,
    text: colors.text,
    border: colors.border,
    notification: colors.accent,
  },
};

const navRef = createNavigationContainerRef<RootStackParamList>();

function AppShell() {
  const insets = useSafeAreaInsets();
  const [routeName, setRouteName] = useState<string>('Tabs');

  useEffect(() => {
    useSettingsStore.getState().hydrate();
    useLibraryStore.getState().hydrate();
    useFailureStore.getState().hydrate();
    // 恢复上次的播放会话（队列 / 当前曲 / 进度 / 循环与随机模式，保持暂停态）
    usePlayerStore.getState().hydrate();
  }, []);

  // 启动后延迟静默检查 GitHub 最新 Release（按设置中的更新源走镜像 / 官方）；不阻塞首屏，也不打扰播放
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    Promise.all([
      // 确保更新源 / 自定义镜像设置已从本地恢复后再检查更新
      useSettingsStore.getState().hydrate(),
      useUpdateStore.getState().hydrate(),
    ]).then(() => {
      if (cancelled) {
        return;
      }
      timer = setTimeout(() => {
        useUpdateStore.getState().checkAuto();
      }, 1500);
    });
    return () => {
      cancelled = true;
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, []);

  // 切后台 / 离开前台时立即保存一次播放进度与会话；回到前台时继续等待中的更新安装，
  // 并在后台停留足够久且空闲时静默复查更新
  useEffect(() => {
    let backgroundedAt: number | null = null;
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        const backgroundMs =
          backgroundedAt == null ? 0 : Date.now() - backgroundedAt;
        backgroundedAt = null;
        useUpdateStore.getState().handleAppActive(backgroundMs);
      } else {
        if (backgroundedAt == null) {
          backgroundedAt = Date.now();
        }
        persistPlayerSessionNow();
      }
    });
    return () => sub.remove();
  }, []);

  // getCurrentRoute() 返回的是最内层聚焦页面（Tab 页为 Discover/Library），
  // 这里取根导航器的当前路由，用于判断是否处于 Tabs / Player。
  const syncRoute = useCallback(() => {
    if (!navRef.isReady()) {
      setRouteName('Tabs');
      return;
    }
    const root = navRef.getRootState();
    const top = root?.routes[root.index]?.name;
    setRouteName(top ?? 'Tabs');
  }, []);

  const openPlayer = useCallback(() => {
    if (navRef.isReady()) {
      navRef.navigate('Player');
    }
  }, []);

  // Player / 播放列表页不显示迷你播放条（避免遮挡）
  const showMini = routeName !== 'Player' && routeName !== 'Queue';
  const miniBottom =
    routeName === 'Tabs'
      ? TAB_BAR_HEIGHT + insets.bottom + 8
      : insets.bottom + 8;

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" />
      <NavigationContainer
        ref={navRef}
        theme={navTheme}
        onReady={syncRoute}
        onStateChange={syncRoute}>
        <RootNavigator />
      </NavigationContainer>
      <PlayerHost />
      {showMini ? <MiniPlayer bottom={miniBottom} onOpen={openPlayer} /> : null}
      <UpdateModal />
    </View>
  );
}

function App() {
  return (
    <SafeAreaProvider>
      <AppShell />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
});

export default App;
