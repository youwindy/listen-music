package com.listenmusic.app

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.facebook.react.internal.featureflags.ReactNativeFeatureFlags
import com.facebook.react.internal.featureflags.ReactNativeNewArchitectureFeatureFlagsDefaults
import com.listenmusic.app.playback.MusicPlaybackPackage
import com.listenmusic.app.update.UpdatePackage

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // 原生 ExoPlayer 播放服务（含通知栏 / 锁屏媒体控制）
          add(MusicPlaybackPackage())
          // 应用内更新（下载 GitHub Release APK + 调起系统安装器）
          add(UpdatePackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    loadReactNative(this)
    // loadReactNative 内部会先按默认策略 override 一次特性开关；
    // 这里在 ReactHost 创建之前强制覆盖（RN 允许在运行时初始化前 force override），
    // 让 App 切到后台时 JS 定时器继续运行，保证后台解析播放地址时的超时 / 重试（AbortController）正常生效。
    ReactNativeFeatureFlags.dangerouslyForceOverride(
      object : ReactNativeNewArchitectureFeatureFlagsDefaults() {
        override fun keepTimersRunningWhileHostPausedAndroid(): Boolean = true

        // 保留 RN 0.89 默认（RNOSS Stable）开启的 3 个特性开关
        override fun enableImmediateUpdateModeForScrollContentView(): Boolean = true
        override fun optimizedAnimatedPropUpdates(): Boolean = true
        override fun useSharedAnimatedBackend(): Boolean = true
      }
    )
  }
}
