import { DeviceEventEmitter, NativeModules, Platform } from 'react-native';
import { APP_VERSION } from '../config';

export interface AppVersionInfo {
  versionName: string;
  versionCode: number;
}

export interface ApkDownloadResult {
  /** 安装包在本机应用私有目录的绝对路径 */
  path: string;
  size: number;
  /** 从下载的 APK 中解析出的 versionName */
  versionName: string;
  /** 从下载的 APK 中解析出的 versionCode */
  versionCode: number;
}

export interface ApkInstallResult {
  /** Android 8+ 未允许「安装未知应用」时为 true，需要先跳转系统设置授权 */
  needsPermission: boolean;
  /** 是否已调起系统安装器 */
  started: boolean;
}

export interface DownloadApkOptions {
  /** 允许复用同名 .part 文件，通过 HTTP Range 续传 */
  resume?: boolean;
  /** 期望的 versionName（Release 版本），原生校验不一致时删除安装包并拒绝 */
  expectedVersionName?: string;
}

/** 保留原生错误码的错误对象（如 DOWNLOAD_INVALID_ARCHIVE / DOWNLOAD_NETWORK_FAILED） */
export class AppUpdateError extends Error {
  code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = 'AppUpdateError';
    this.code = code;
  }
}

export interface UpdateProgressEvent {
  type: 'progress';
  downloaded: number;
  /** 总字节数，未知为 -1 或 0 */
  total: number;
  /** 0~100，总长未知时为 -1 */
  percent: number;
}

interface NativeAppUpdate {
  getVersionInfo(): Promise<AppVersionInfo>;
  canInstallPackages(): Promise<boolean>;
  openInstallPermissionSettings(): Promise<boolean>;
  downloadApk(
    url: string,
    fileName: string,
    options: DownloadApkOptions,
  ): Promise<ApkDownloadResult>;
  cancelDownload(): Promise<boolean>;
  /** 清理更新目录旧文件，仅保留指定安装包文件名的 .part 以续传；传空则全部清理 */
  pruneUpdateFiles(keepPartFileName: string | null): Promise<boolean>;
  installApk(path: string): Promise<ApkInstallResult>;
}

const native: NativeAppUpdate | undefined =
  Platform.OS === 'android' ? NativeModules.AppUpdate : undefined;

/** 与 UpdateModule.EVENT 保持一致 */
const PROGRESS_EVENT = 'ListenMusicUpdateEvent';

function toError(e: unknown, fallback: string): Error {
  if (e && typeof e === 'object') {
    const message = (e as { message?: unknown }).message;
    const code = (e as { code?: unknown }).code;
    const text = typeof message === 'string' && message.trim() ? message.trim() : fallback;
    return new AppUpdateError(
      text,
      typeof code === 'string' && code ? code : undefined,
    );
  }
  return new AppUpdateError(fallback);
}

/** 读取原生 PackageInfo 中的版本信息；原生模块不可用时退回 JS 常量。 */
export async function getAppVersionInfo(): Promise<AppVersionInfo> {
  if (!native) {
    return { versionName: APP_VERSION, versionCode: 0 };
  }
  try {
    const info = await native.getVersionInfo();
    return {
      versionName:
        info && typeof info.versionName === 'string' && info.versionName
          ? info.versionName
          : APP_VERSION,
      versionCode:
        info && typeof info.versionCode === 'number' ? info.versionCode : 0,
    };
  } catch {
    return { versionName: APP_VERSION, versionCode: 0 };
  }
}

/** Android 8+ 是否已允许本应用安装未知来源应用。 */
export async function canInstallPackages(): Promise<boolean> {
  if (!native) {
    return true;
  }
  try {
    return !!(await native.canInstallPackages());
  } catch {
    return false;
  }
}

/** 打开本应用的「安装未知应用」系统授权页。 */
export async function openInstallPermissionSettings(): Promise<boolean> {
  if (!native) {
    return false;
  }
  try {
    return !!(await native.openInstallPermissionSettings());
  } catch {
    return false;
  }
}

/**
 * 在后台线程下载 APK 到应用私有目录（仅 HTTPS，跟随重定向并校验版本与签名）。
 * 传入 resume=true 时原生会复用同名 .part 并通过 Range 续传。
 */
export async function downloadApk(
  url: string,
  fileName: string,
  options: DownloadApkOptions = {},
): Promise<ApkDownloadResult> {
  if (!native) {
    throw new Error('当前平台不支持应用内更新');
  }
  try {
    const res = await native.downloadApk(url, fileName, {
      resume: !!options.resume,
      expectedVersionName: options.expectedVersionName ?? '',
    });
    if (!res || typeof res.path !== 'string' || !res.path) {
      throw new Error('下载完成但未找到安装包');
    }
    return {
      path: res.path,
      size: typeof res.size === 'number' && res.size > 0 ? res.size : 0,
      versionName:
        typeof res.versionName === 'string' ? res.versionName.trim() : '',
      versionCode:
        typeof res.versionCode === 'number' && Number.isFinite(res.versionCode)
          ? res.versionCode
          : 0,
    };
  } catch (e) {
    throw toError(e, '下载更新失败，请检查网络后重试');
  }
}

export async function cancelApkDownload(): Promise<void> {
  if (!native) {
    return;
  }
  try {
    await native.cancelDownload();
  } catch {
    // 取消失败不影响界面回到待更新状态
  }
}

/** 清理旧安装包与过期 .part；keepPartFileName 为仍可续传的目标 APK 文件名，为空表示全部清理。 */
export async function pruneUpdateFiles(
  keepPartFileName?: string | null,
): Promise<boolean> {
  if (!native?.pruneUpdateFiles) {
    return false;
  }
  try {
    return !!(await native.pruneUpdateFiles(keepPartFileName || null));
  } catch {
    return false;
  }
}

/** 调起系统安装器；返回 needsPermission=true 时需先授权再重试。 */
export async function installApk(path: string): Promise<ApkInstallResult> {
  if (!native) {
    throw new Error('当前平台不支持应用内更新');
  }
  try {
    const res = await native.installApk(path);
    return {
      needsPermission: !!res?.needsPermission,
      started: !!res?.started,
    };
  } catch (e) {
    throw toError(e, '无法调起系统安装器');
  }
}

/** 订阅下载进度事件（dispatcher 为 RCTDeviceEventEmitter）。 */
export function addUpdateProgressListener(
  handler: (event: UpdateProgressEvent) => void,
): { remove: () => void } {
  if (Platform.OS !== 'android') {
    return { remove: () => {} };
  }
  const sub = DeviceEventEmitter.addListener(PROGRESS_EVENT, (raw: unknown) => {
    if (raw && typeof raw === 'object' && (raw as UpdateProgressEvent).type === 'progress') {
      handler(raw as UpdateProgressEvent);
    }
  });
  return { remove: () => sub.remove() };
}
