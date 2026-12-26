import { create } from 'zustand';
import { APP_VERSION } from '../config';
import {
  buildDownloadCandidates,
  checkForUpdate,
  compareVersions,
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
} from '../services/appUpdate';
import { storageGet, storageSet } from '../services/storage';
import { useSettingsStore } from './settingsStore';

const STORAGE_KEY = 'listenmusic.update.v1';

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
  downloaded: number;
  total: number;
  percent: number;
  apkPath: string | null;
  /** 当前下载尝试使用的来源名称（官方 / 镜像域名） */
  downloadSource: string | null;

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
  /** App 回到前台时调用：若在等待安装权限且已授权，则继续安装 */
  handleAppActive: () => Promise<void>;
  closeModal: () => void;
}

function errorText(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

/** 安装包校验类错误比普通网络错误更值得展示给用户 */
function isIntegrityError(e: unknown): boolean {
  const message = errorText(e, '');
  return /(签名与当前应用不一致|版本不高于当前版本|版本.*与发布版本.*不一致|无法读取安装包版本信息|不是有效的.*安装包|安装包格式无效)/.test(
    message,
  );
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

let downloadSeq = 0;
let checkAbort: AbortController | null = null;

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
    downloaded: 0,
    total: 0,
    percent: 0,
    apkPath: null,
    downloadSource: null,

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
      set({ checking: true });
      try {
        const res = await checkForUpdate(
          get().currentVersion,
          currentUpdateOptions(),
        );
        set({ latest: res.latest, hasUpdate: res.hasUpdate });
        if (res.hasUpdate && res.latest.version !== get().skippedVersion) {
          set({ phase: 'prompt', error: null });
        }
      } catch {
        // 启动时的自动检查静默失败，不打扰播放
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
        if (res.hasUpdate) {
          set({ phase: 'prompt', error: null, message: null });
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
        set({ phase: 'idle' });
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
      if (!apk || !latest) {
        set({
          phase: 'error',
          error: '该版本暂未附带 APK 安装包，请前往 GitHub Releases 页面手动下载',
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
        set({ phase: 'error', error: '更新地址无效，请重新检查更新' });
        return;
      }

      const seq = ++downloadSeq;
      set({
        phase: 'downloading',
        error: null,
        downloaded: 0,
        total: apk.size > 0 ? apk.size : 0,
        percent: 0,
        apkPath: null,
        downloadSource: candidates[0].label,
      });

      let lastError: unknown = null;
      let integrityError: unknown = null;
      for (let i = 0; i < candidates.length; i++) {
        if (seq !== downloadSeq) {
          return;
        }
        const candidate = candidates[i];
        set({
          downloadSource: candidate.label,
          downloaded: 0,
          total: apk.size > 0 ? apk.size : 0,
          percent: 0,
          error: null,
        });
        try {
          const result = await downloadApk(candidate.url, apk.name);
          if (seq !== downloadSeq) {
            return;
          }
          const actualVersion = result.versionName;
          if (!actualVersion) {
            throw new Error('无法读取安装包版本信息');
          }
          if (compareVersions(actualVersion, latest.version) !== 0) {
            throw new Error(
              `安装包版本 v${actualVersion} 与发布版本 v${latest.version} 不一致`,
            );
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
          });
          await installDownloaded(seq);
          return;
        } catch (e) {
          if (seq !== downloadSeq) {
            return;
          }
          lastError = e;
          if (!integrityError && isIntegrityError(e)) {
            integrityError = e;
          }
          // 当前更新源失败：继续尝试下一个候选（镜像 / 官方）
        }
      }

      if (seq !== downloadSeq) {
        return;
      }
      const tried =
        candidates.length > 1 ? `（已尝试 ${candidates.length} 个更新源）` : '';
      set({
        phase: 'error',
        error: `${errorText(
          integrityError ?? lastError,
          '下载更新失败，请检查网络后重试',
        )}${tried}`,
        downloadSource: null,
      });
    },

    cancelDownload: async () => {
      if (get().phase !== 'downloading') {
        return;
      }
      // 先让在途下载的回调失效，再通知原生断开连接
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

    handleAppActive: async () => {
      if (get().phase !== 'permission' || !get().apkPath) {
        return;
      }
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
