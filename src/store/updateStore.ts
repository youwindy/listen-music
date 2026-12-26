import { create } from 'zustand';
import { APP_VERSION } from '../config';
import {
  buildDownloadCandidates,
  checkForUpdate,
  type LatestRelease,
} from '../api/update';
import {
  addUpdateProgressListener,
  canInstallPackages,
  cancelApkDownload,
  downloadApk,
  getAppVersionInfo,
  installApk,
  openInstallPermissionSettings,
  pruneUpdateFiles,
} from '../services/appUpdate';
import { storageGet, storageSet } from '../services/storage';
import { errorText, runDownloadCandidates } from '../utils/updateDownload';
import { useSettingsStore } from './settingsStore';

const STORAGE_KEY = 'listenmusic.update.v1';
/** 自动检查（启动 / 回前台）的最小间隔 */
const AUTO_CHECK_COOLDOWN_MS = 10 * 60 * 1000;
/** 回前台复查要求的最短后台停留，过滤权限页 / 安装器等短暂失焦 */
const FOREGROUND_CHECK_MIN_BACKGROUND_MS = 60 * 1000;

export type UpdatePhase =
  | 'idle'
  | 'prompt'
  | 'downloading'
  | 'permission'
  | 'installing'
  | 'error';

export interface UpdateMessage {
  ok: boolean;
  text: string;
}

interface PersistedUpdate {
  /** 用户选择「跳过此版本」的版本号；后续版本仍会正常提醒 */
  skippedVersion?: string;
}

export interface UpdateState {
  hydrated: boolean;
  phase: UpdatePhase;
  checking: boolean;
  /** 当前安装版本（来自原生 PackageInfo.versionName） */
  currentVersion: string;
  versionCode: number;
  latest: LatestRelease | null;
  hasUpdate: boolean;
  /** 设置页「检查更新」的内联结果文案 */
  message: UpdateMessage | null;
  /** 当前弹窗的错误 / 权限提示文案 */
  error: string | null;
  skippedVersion: string | null;
  /** 本次运行内点过「稍后」的版本：仅抑制自动弹窗，下次冷启动仍会提醒 */
  snoozedVersion: string | null;
  downloaded: number;
  total: number;
  percent: number;
  apkPath: string | null;
  /** 当前下载尝试使用的来源名称（官方 / 镜像域名） */
  downloadSource: string | null;
  /** 失败后是否保留了已下载进度，重试时可续传 */
  resumable: boolean;
  /** 可续传进度所属的目标版本 */
  resumableVersion: string | null;

  hydrate: () => Promise<void>;
  checkAuto: () => Promise<void>;
  checkManual: () => Promise<void>;
  /** 稍后提醒：关闭弹窗，下次启动再检查 */
  remindLater: () => void;
  /** 跳过此版本：写入本地记录，不再对该版本自动弹窗（手动检查仍会提示） */
  skipVersion: () => void;
  startDownload: () => Promise<void>;
  cancelDownload: () => Promise<void>;
  retryInstall: () => Promise<void>;
  openPermissionSettings: () => Promise<void>;
  /**
   * App 回到前台时调用：
   * - 若在等待安装权限且已授权，则继续安装；
   * - 否则在空闲且满足冷却 / 后台停留条件时静默复查更新。
   */
  handleAppActive: (backgroundMs?: number) => Promise<void>;
  closeModal: () => void;
}

function persistSkipped(skippedVersion: string | null) {
  storageSet(STORAGE_KEY, { skippedVersion });
}

function currentUpdateOptions() {
  const settings = useSettingsStore.getState();
  return {
    sourceMode: settings.updateSource,
    customMirror: settings.customMirror,
  };
}

/** 检查成功后清理更新目录：有新版本时保留该版本 .part 供续传，否则全部清理 */
function pruneAfterCheck(
  res: { hasUpdate: boolean; latest: { apk: { name: string } | null } },
) {
  const keepPart = res.hasUpdate && res.latest.apk ? res.latest.apk.name : null;
  pruneUpdateFiles(keepPart).catch(() => {});
}

let downloadSeq = 0;
let checkAbort: AbortController | null = null;
/** 最近一次自动检查开始时间（用于回前台复查冷却） */
let lastAutoCheckAt = 0;

export const useUpdateStore = create<UpdateState>()((set, get) => {
  /** 下载完成（或从权限页返回）后尝试调起系统安装器 */
  const installDownloaded = async (seq: number) => {
    const path = get().apkPath;
    if (!path) {
      set({ phase: 'error', error: '安装包不存在，请重新下载' });
      return;
    }
    try {
      const res = await installApk(path);
      if (seq !== downloadSeq) {
        return;
      }
      if (!res.needsPermission) {
        set({ phase: 'installing', error: null });
        return;
      }
      const opened = await openInstallPermissionSettings();
      if (seq !== downloadSeq) {
        return;
      }
      set({
        phase: 'permission',
        error: opened
          ? null
          : '无法打开「安装未知应用」设置页，请手动在系统设置中授权后返回应用',
      });
    } catch (e) {
      if (seq !== downloadSeq) {
        return;
      }
      set({ phase: 'error', error: errorText(e, '无法调起系统安装器，请重试') });
    }
  };

  return {
    hydrated: false,
    phase: 'idle',
    checking: false,
    currentVersion: APP_VERSION,
    versionCode: 0,
    latest: null,
    hasUpdate: false,
    message: null,
    error: null,
    skippedVersion: null,
    snoozedVersion: null,
    downloaded: 0,
    total: 0,
    percent: 0,
    apkPath: null,
    downloadSource: null,
    resumable: false,
    resumableVersion: null,

    hydrate: async () => {
      const persisted = await storageGet<PersistedUpdate>(STORAGE_KEY);
      const skippedVersion =
        typeof persisted?.skippedVersion === 'string' &&
        persisted.skippedVersion
          ? persisted.skippedVersion
          : null;
      const info = await getAppVersionInfo();
      set({
        hydrated: true,
        skippedVersion,
        currentVersion: info.versionName,
        versionCode: info.versionCode,
      });
    },

    checkAuto: async () => {
      if (get().checking || get().phase !== 'idle') {
        return;
      }
      lastAutoCheckAt = Date.now();
      set({ checking: true });
      try {
        const res = await checkForUpdate(
          get().currentVersion,
          currentUpdateOptions(),
        );
        set({ latest: res.latest, hasUpdate: res.hasUpdate });
        pruneAfterCheck(res);
        const version = res.latest.version;
        if (
          res.hasUpdate &&
          version !== get().skippedVersion &&
          version !== get().snoozedVersion
        ) {
          set({ phase: 'prompt', error: null, snoozedVersion: null });
        }
      } catch {
        // 启动 / 回前台的自动检查静默失败，不打扰播放
      } finally {
        set({ checking: false });
      }
    },

    checkManual: async () => {
      const s = get();
      if (s.checking || (s.phase !== 'idle' && s.phase !== 'prompt')) {
        return;
      }
      checkAbort?.abort();
      const controller = new AbortController();
      checkAbort = controller;
      set({ checking: true, message: null });
      try {
        const res = await checkForUpdate(
          get().currentVersion,
          currentUpdateOptions(),
          controller.signal,
        );
        if (checkAbort !== controller) {
          return;
        }
        set({ latest: res.latest, hasUpdate: res.hasUpdate });
        pruneAfterCheck(res);
        if (res.hasUpdate) {
          set({
            phase: 'prompt',
            error: null,
            message: null,
            snoozedVersion: null,
          });
        } else if (res.newer) {
          set({
            message: {
              ok: false,
              text: `发现新版本 v${res.latest.version}，但该 Release 暂未附带 APK 安装包，请前往 GitHub Releases 页面查看`,
            },
          });
        } else {
          set({
            message: {
              ok: true,
              text: `当前已是最新版本 v${get().currentVersion}（更新源：${res.sourceLabel}）`,
            },
          });
        }
      } catch (e) {
        if (checkAbort === controller) {
          set({
            message: {
              ok: false,
              text: errorText(e, '检查更新失败，请稍后重试'),
            },
          });
        }
      } finally {
        if (checkAbort === controller) {
          checkAbort = null;
          set({ checking: false });
        }
      }
    },

    remindLater: () => {
      if (get().phase === 'prompt') {
        // 仅本次运行内抑制同一版本的自动弹窗；下次冷启动仍会提醒
        set({ phase: 'idle', snoozedVersion: get().latest?.version ?? null });
      }
    },

    skipVersion: () => {
      const version = get().latest?.version;
      if (get().phase !== 'prompt' || !version) {
        return;
      }
      persistSkipped(version);
      set({
        skippedVersion: version,
        snoozedVersion: null,
        phase: 'idle',
        message: { ok: true, text: `已跳过 v${version}，下次启动不再自动提醒` },
      });
    },

    startDownload: async () => {
      if (get().phase === 'downloading') {
        return;
      }
      const latest = get().latest;
      const apk = latest?.apk;
      if (!latest || !apk) {
        set({
          phase: 'error',
          error: '该版本暂未附带 APK 安装包，请前往 GitHub Releases 页面手动下载',
          resumable: false,
          resumableVersion: null,
        });
        return;
      }
      const settings = useSettingsStore.getState();
      const candidates = buildDownloadCandidates(
        apk.downloadUrl,
        settings.updateSource,
        settings.customMirror,
      );
      if (candidates.length === 0) {
        set({
          phase: 'error',
          error: '更新地址无效，请重新检查更新',
          resumable: false,
          resumableVersion: null,
        });
        return;
      }

      const seq = ++downloadSeq;
      const before = get();
      const resumingExisting =
        before.resumable &&
        before.resumableVersion === latest.version &&
        before.downloaded > 0;
      set({
        phase: 'downloading',
        error: null,
        downloaded: resumingExisting ? before.downloaded : 0,
        total: apk.size > 0 ? apk.size : resumingExisting ? before.total : 0,
        percent: resumingExisting ? before.percent : 0,
        apkPath: null,
        downloadSource: candidates[0].label,
        resumable: false,
      });

      const outcome = await runDownloadCandidates({
        candidates,
        expectedVersion: latest.version,
        fallbackError: '下载更新失败，请检查网络后重试',
        download: (candidate, opts) =>
          downloadApk(candidate.url, apk.name, {
            resume: opts.resume,
            expectedVersionName: opts.expectedVersionName,
          }),
        discard: () => cancelApkDownload(),
        isCurrent: () => seq === downloadSeq,
        onAttemptStart: (candidate, _index, info) => {
          if (seq !== downloadSeq) {
            return;
          }
          const cur = get();
          // 校验失败后原生已删除文件：从头开始并清零进度
          const resetProgress = !info.resume && cur.downloaded > 0;
          set({
            downloadSource: candidate.label,
            error: null,
            resumable: false,
            downloaded: resetProgress ? 0 : cur.downloaded,
            total: apk.size > 0 ? apk.size : resetProgress ? 0 : cur.total,
            percent: resetProgress ? 0 : cur.percent,
          });
        },
        onAttemptFailure: (_candidate, _error, info) => {
          if (seq !== downloadSeq) {
            return;
          }
          if (info.integrity) {
            set({
              downloaded: 0,
              total: apk.size > 0 ? apk.size : 0,
              percent: 0,
            });
          }
        },
        onDownloaded: async result => {
          if (seq !== downloadSeq) {
            return;
          }
          const size =
            result.size > 0
              ? result.size
              : get().downloaded > 0
                ? get().downloaded
                : Math.max(0, get().total);
          set({
            apkPath: result.path,
            downloaded: size,
            total: size > 0 ? size : get().total,
            percent: 100,
            resumable: false,
            resumableVersion: null,
          });
          await installDownloaded(seq);
        },
      });

      if (seq !== downloadSeq) {
        return;
      }
      if (outcome.status === 'success' || outcome.status === 'cancelled') {
        return;
      }
      const cur = get();
      const resumable = !!outcome.resumable && cur.downloaded > 0;
      set({
        phase: 'error',
        error: outcome.error ?? '下载更新失败，请检查网络后重试',
        downloadSource: null,
        resumable,
        resumableVersion: resumable ? latest.version : null,
      });
    },

    cancelDownload: async () => {
      if (get().phase !== 'downloading') {
        return;
      }
      // 先让在途下载的回调失效，再通知原生断开连接并清理半成品
      downloadSeq++;
      await cancelApkDownload();
      set({
        phase: get().latest?.apk ? 'prompt' : 'idle',
        downloaded: 0,
        total: 0,
        percent: 0,
        apkPath: null,
        downloadSource: null,
        error: null,
        resumable: false,
        resumableVersion: null,
      });
    },

    retryInstall: async () => {
      if (get().apkPath) {
        await installDownloaded(downloadSeq);
      } else {
        await get().startDownload();
      }
    },

    openPermissionSettings: async () => {
      const opened = await openInstallPermissionSettings();
      if (get().phase === 'permission') {
        set({
          error: opened
            ? null
            : '无法打开「安装未知应用」设置页，请手动在系统设置中授权后返回应用',
        });
      }
    },

    handleAppActive: async (backgroundMs = 0) => {
      if (get().phase === 'permission' && get().apkPath) {
        let allowed = false;
        try {
          allowed = await canInstallPackages();
        } catch {
          allowed = false;
        }
        if (get().phase !== 'permission') {
          return;
        }
        if (allowed) {
          await installDownloaded(downloadSeq);
        } else {
          set({ error: '尚未授权「安装未知应用」，请点击「去设置」允许后返回' });
        }
        return;
      }
      // 回前台静默复查：仅在空闲、满足后台停留与冷却间隔时进行；不打扰下载 / 安装 / 错误提示
      const s = get();
      if (
        !s.hydrated ||
        s.phase !== 'idle' ||
        s.checking ||
        backgroundMs < FOREGROUND_CHECK_MIN_BACKGROUND_MS ||
        Date.now() - lastAutoCheckAt < AUTO_CHECK_COOLDOWN_MS
      ) {
        return;
      }
      await get().checkAuto();
    },

    closeModal: () => {
      const phase = get().phase;
      if (phase === 'downloading') {
        return;
      }
      set({ phase: 'idle', error: null, downloadSource: null });
    },
  };
});

// 下载进度事件（原生 UpdateModule 通过 RCTDeviceEventEmitter 派发）
addUpdateProgressListener(ev => {
  if (useUpdateStore.getState().phase !== 'downloading') {
    return;
  }
  const state = useUpdateStore.getState();
  const downloaded = Math.max(
    0,
    typeof ev.downloaded === 'number' && Number.isFinite(ev.downloaded)
      ? ev.downloaded
      : 0,
  );
  const total =
    typeof ev.total === 'number' && ev.total > 0 ? ev.total : state.total;
  let percent = 0;
  if (typeof ev.percent === 'number' && ev.percent >= 0) {
    percent = ev.percent;
  } else if (total > 0) {
    percent = (downloaded / total) * 100;
  }
  useUpdateStore.setState({
    downloaded,
    total,
    percent: Math.max(0, Math.min(100, Math.round(percent))),
  });
});
