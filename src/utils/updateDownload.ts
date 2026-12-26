import { compareVersions } from '../api/update';

/**
 * 应用内更新下载的纯逻辑：多个更新源依次回退、失败保留进度、JS 侧版本二次校验与错误归并。
 * 不依赖 React Native / zustand / 原生模块，便于单测。
 */

export interface DownloadCandidateLike {
  url: string;
  via: 'official' | 'mirror';
  label: string;
}

export interface DownloadResultLike {
  path: string;
  size: number;
  versionName: string;
  versionCode: number;
}

export interface AttemptDownloadOptions {
  resume: boolean;
  expectedVersionName: string;
}

export class UpdateDownloadError extends Error {
  code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = 'UpdateDownloadError';
    this.code = code;
  }
}

export function errorCode(error: unknown): string {
  if (error && typeof error === 'object') {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') {
      return code;
    }
  }
  return '';
}

export function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

const INTEGRITY_MESSAGE_RE =
  /(签名与当前应用不一致|版本不高于当前版本|版本.*与发布版本.*不一致|无法读取安装包版本信息|不是有效的.*安装包|安装包格式无效|安装包为空)/;

/** 安装包完整性 / 版本 / 签名类错误：比普通网络错误更值得展示，且文件已不可续传 */
export function isIntegrityError(error: unknown): boolean {
  if (errorCode(error) === 'DOWNLOAD_INVALID_ARCHIVE') {
    return true;
  }
  return INTEGRITY_MESSAGE_RE.test(errorText(error, ''));
}

/** 失败后原生是否可能保留了 .part 供续传 */
export function isResumableDownloadError(error: unknown): boolean {
  if (isIntegrityError(error)) {
    return false;
  }
  const code = errorCode(error);
  if (code === 'DOWNLOAD_FAILED' || code === 'DOWNLOAD_CANCELLED') {
    return false;
  }
  return true;
}

export interface RunDownloadOptions {
  candidates: DownloadCandidateLike[];
  /** 目标 Release 版本（versionName，不含前缀 v） */
  expectedVersion: string;
  fallbackError: string;
  download: (
    candidate: DownloadCandidateLike,
    options: AttemptDownloadOptions,
  ) => Promise<DownloadResultLike>;
  /** 清理已下载的安装包 / 半成品（用于 JS 二次校验失败） */
  discard: () => Promise<void>;
  /** 每次异步操作后检查本次下载是否仍有效（取消 / 被新下载取代） */
  isCurrent: () => boolean;
  onAttemptStart?: (
    candidate: DownloadCandidateLike,
    index: number,
    info: { resume: boolean },
  ) => void;
  onAttemptFailure?: (
    candidate: DownloadCandidateLike,
    error: unknown,
    info: { integrity: boolean; keepPartial: boolean; resumeRequested: boolean },
  ) => void;
  /** 下载完成并通过 JS 版本校验后调用（调起安装器等） */
  onDownloaded: (result: DownloadResultLike) => Promise<void> | void;
}

export interface RunDownloadOutcome {
  status: 'success' | 'cancelled' | 'error';
  /** status=error 时展示给用户的文案（含已尝试源数量） */
  error?: string;
  /** 失败后是否保留了可续传的部分文件（原生 .part） */
  resumable?: boolean;
  /** 失败原因中是否包含安装包校验错误 */
  integrity?: boolean;
  tried?: number;
}

/**
 * 依次尝试下载候选：
 * - 网络 / HTTP 失败保留进度，下一个源带 resume=true 续传；校验失败后下一个源全量重下；
 * - 取消后立即停止，不再尝试后续候选，也不设置错误；
 * - 全部失败时优先展示校验类错误，并注明已尝试的更新源数量。
 */
export async function runDownloadCandidates(
  options: RunDownloadOptions,
): Promise<RunDownloadOutcome> {
  const {
    candidates,
    expectedVersion,
    fallbackError,
    download,
    discard,
    isCurrent,
    onAttemptStart,
    onAttemptFailure,
    onDownloaded,
  } = options;

  let keepPartial = false;
  let lastError: unknown = null;
  let integrityError: unknown = null;

  for (let i = 0; i < candidates.length; i++) {
    if (!isCurrent()) {
      return { status: 'cancelled' };
    }
    const candidate = candidates[i];
    // 第一次尝试也允许原生复用上次（含重新启动前）留下的同名 .part
    const resume = i === 0 ? true : keepPartial;
    onAttemptStart?.(candidate, i, { resume });
    try {
      const result = await download(candidate, {
        resume,
        expectedVersionName: expectedVersion,
      });
      if (!isCurrent()) {
        return { status: 'cancelled' };
      }
      const actualVersion = (result.versionName || '').trim();
      if (!actualVersion) {
        throw new UpdateDownloadError(
          '无法读取安装包版本信息',
          'DOWNLOAD_INVALID_ARCHIVE',
        );
      }
      if (compareVersions(actualVersion, expectedVersion) !== 0) {
        // 原生已校验 expectedVersionName，这里是二次防线；清理后继续尝试下一个源
        try {
          await discard();
        } catch {
          // 清理失败不影响继续尝试其他源
        }
        throw new UpdateDownloadError(
          `安装包版本 v${actualVersion} 与发布版本 v${expectedVersion} 不一致`,
          'DOWNLOAD_INVALID_ARCHIVE',
        );
      }
      await onDownloaded(result);
      return { status: 'success' };
    } catch (e) {
      if (!isCurrent()) {
        return { status: 'cancelled' };
      }
      const integrity = isIntegrityError(e);
      lastError = e;
      if (integrity) {
        if (!integrityError) {
          integrityError = e;
        }
        keepPartial = false;
      } else if (isResumableDownloadError(e)) {
        keepPartial = true;
      }
      onAttemptFailure?.(candidate, e, {
        integrity,
        keepPartial,
        resumeRequested: resume,
      });
    }
  }

  if (!isCurrent()) {
    return { status: 'cancelled' };
  }
  const tried =
    candidates.length > 1 ? `（已尝试 ${candidates.length} 个更新源）` : '';
  return {
    status: 'error',
    error: `${errorText(integrityError ?? lastError, fallbackError)}${tried}`,
    resumable: keepPartial,
    integrity: !!integrityError,
    tried: candidates.length,
  };
}
