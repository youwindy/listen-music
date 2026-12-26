# Add project specific ProGuard rules here.
# By default, the flags in this file are appended to flags specified
# in /usr/local/Cellar/android-sdk/24.3.3/tools/proguard/proguard-android.txt
# You can edit the include path and order by changing the proguardFiles
# directive in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# Add any project specific keep options here:

# AsyncStorage
-keep class com.reactnativecommunity.asyncstorage.** { *; }
-keep class com.reactnativeasyncstorage.** { *; }
-dontwarn com.reactnativecommunity.asyncstorage.**

# 原生播放引擎 / 通知栏播放控制
-keep class com.listenmusic.app.playback.** { *; }

# 应用内更新原生模块（下载 / 安装）
-keep class com.listenmusic.app.update.** { *; }

# react-native-screens / safe-area-context 的 view manager 由 JS 通过名字查找
-keep class com.swmansion.rnscreens.** { *; }
-keep class com.th3rdwave.safeareacontext.** { *; }
-dontwarn com.swmansion.rnscreens.**
-dontwarn com.th3rdwave.safeareacontext.**
