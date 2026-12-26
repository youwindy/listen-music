import { ApiError, fetchJson } from './http';
import {
  GITHUB_REPO,
  RELEASES_URL,
  UPDATE_USER_AGENT,
} from '../config';

const LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

export interface ReleaseAsset {
  name: string;
  downloadUrl: string;
  /** 字节数，未知为 0 */
  size: number;
}

export interface LatestRelease {
  tagName: string;
  /** 去掉前缀 v 的版本号，例如 1.1.0 */
  version: string;
  name: string;
  /** Release 说明（Markdown 文本） */
  notes: string;
  htmlUrl: string;
  publishedAt: string;
  /** Release 附件中的 APK，没有时为 null */
  apk: ReleaseAsset | null;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latest: LatestRelease;
  /** 远程版本号高于当前版本 */
  newer: boolean;
  /** 有新版本且 Release 附带 APK，可直接应用内下载安装 */
  hasUpdate: boolean;
}

interface ParsedVersion {
  nums: number[];
  pre: string;
}

function normalizeVersion(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().replace(/^v/i, '') : '';
}

function parseVersion(raw: string): ParsedVersion {
  const cleaned = normalizeVersion(raw).split('+')[0];
  const dash = cleaned.indexOf('-');
  const core = dash >= 0 ? cleaned.slice(0, dash) : cleaned;
  const pre = dash >= 0 ? cleaned.slice(dash + 1) : '';
  const nums = core.split('.').map(part => {
    const n = parseInt(part, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  });
  return { nums: nums.length > 0 ? nums : [0], pre };
}

function comparePre(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  if (!a) {
    return 1;
  }
  if (!b) {
    return -1;
  }
  const pa = a.split('.');
  const pb = b.split('.');
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i];
    const y = pb[i];
    if (x === undefined) {
      return -1;
    }
    if (y === undefined) {
      return 1;
    }
    const nx = /^\d+$/.test(x) ? parseInt(x, 10) : NaN;
    const ny = /^\d+$/.test(y) ? parseInt(y, 10) : NaN;
    if (!Number.isNaN(nx) && !Number.isNaN(ny)) {
      if (nx !== ny) {
        return nx > ny ? 1 : -1;
      }
    } else if (nx !== ny) {
      // 数字标识符优先级低于字母标识符（semver）
      if (!Number.isNaN(nx)) {
        return -1;
      }
      if (!Number.isNaN(ny)) {
        return 1;
      }
      if (x !== y) {
        return x > y ? 1 : -1;
      }
    }
  }
  return 0;
}

/**
 * 比较两个版本号：a > b 返回 1，a < b 返回 -1，相等返回 0。
 * 兼容前缀 v、不同段数（1.2 == 1.2.0）与 -beta.1 这类预发布后缀。
 */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  const len = Math.max(pa.nums.length, pb.nums.length);
  for (let i = 0; i < len; i++) {
    const x = pa.nums[i] ?? 0;
    const y = pb.nums[i] ?? 0;
    if (x !== y) {
      return x > y ? 1 : -1;
    }
  }
  return comparePre(pa.pre, pb.pre);
}

export function isNewerVersion(latest: string, current: string): boolean {
  return compareVersions(latest, current) > 0;
}

/** 解析 GitHub `releases/latest` 返回的 JSON。 */
export function parseLatestRelease(payload: unknown): LatestRelease {
  if (!payload || typeof payload !== 'object') {
    throw new Error('GitHub 返回数据格式异常');
  }
  const obj = payload as Record<string, unknown>;
  const tagName = typeof obj.tag_name === 'string' ? obj.tag_name.trim() : '';
  const version = normalizeVersion(tagName);
  if (!version) {
    throw new Error('GitHub Release 缺少版本号');
  }

  const assets = Array.isArray(obj.assets) ? obj.assets : [];
  let apk: ReleaseAsset | null = null;
  for (const item of assets) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const asset = item as Record<string, unknown>;
    const name = typeof asset.name === 'string' ? asset.name.trim() : '';
    const downloadUrl =
      typeof asset.browser_download_url === 'string'
        ? asset.browser_download_url.trim()
        : '';
    if (!name || !downloadUrl || !/\.apk$/i.test(name)) {
      continue;
    }
    apk = {
      name,
      downloadUrl,
      size:
        typeof asset.size === 'number' && asset.size > 0 ? asset.size : 0,
    };
    break;
  }

  const name =
    typeof obj.name === 'string' && obj.name.trim()
      ? obj.name.trim()
      : `v${version}`;
  return {
    tagName,
    version,
    name,
    notes: typeof obj.body === 'string' ? obj.body.trim() : '',
    htmlUrl:
      typeof obj.html_url === 'string' && obj.html_url
        ? obj.html_url
        : RELEASES_URL,
    publishedAt: typeof obj.published_at === 'string' ? obj.published_at : '',
    apk,
  };
}

function toFriendlyError(e: unknown): Error {
  if (e instanceof ApiError) {
    if (e.status === 404) {
      return new Error('尚未发布可用版本');
    }
    if (e.status === 403 || e.status === 429) {
      return new Error('GitHub 接口请求过于频繁，请稍后重试');
    }
    if (/超时/.test(e.message)) {
      return new Error('检查更新超时，请检查网络后重试');
    }
    if (/数据格式/.test(e.message)) {
      return new Error('GitHub 返回数据格式异常');
    }
  }
  if (e instanceof Error) {
    if (/超时/.test(e.message)) {
      return new Error('检查更新超时，请检查网络后重试');
    }
    if (/GitHub/.test(e.message)) {
      return e;
    }
  }
  return new Error('无法连接 GitHub，请检查网络后重试');
}

/** 请求 GitHub 最新 Release（匿名接口限额 60 次/小时/IP）。 */
export async function fetchLatestRelease(
  signal?: AbortSignal,
): Promise<LatestRelease> {
  let payload: unknown;
  try {
    payload = await fetchJson<unknown>(LATEST_RELEASE_API, {
      timeoutMs: 12000,
      retries: 1,
      signal,
      headers: {
        'User-Agent': UPDATE_USER_AGENT,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
  } catch (e) {
    throw toFriendlyError(e);
  }
  try {
    return parseLatestRelease(payload);
  } catch (e) {
    throw new Error(e instanceof Error ? e.message : 'GitHub 返回数据格式异常');
  }
}

/** 检查是否有新版本；失败时抛出可直接展示给用户的中文错误。 */
export async function checkForUpdate(
  currentVersion: string,
  signal?: AbortSignal,
): Promise<UpdateCheckResult> {
  const current = normalizeVersion(currentVersion) || currentVersion.trim();
  const latest = await fetchLatestRelease(signal);
  const newer = isNewerVersion(latest.version, current);
  return {
    currentVersion: current,
    latest,
    newer,
    hasUpdate: newer && !!latest.apk,
  };
}
