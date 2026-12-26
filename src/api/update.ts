import { ApiError, fetchJson } from './http';
import {
  DEFAULT_UPDATE_SOURCE,
  GITHUB_MIRROR_PREFIXES,
  GITHUB_REPO,
  LATEST_RELEASE_API_URL,
  RELEASES_ATOM_URL,
  RELEASES_URL,
  UPDATE_USER_AGENT,
  type UpdateSourceMode,
} from '../config';

const CHECK_TIMEOUT_MS = 8000;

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
  /** Release 说明（Markdown / 纯文本） */
  notes: string;
  htmlUrl: string;
  publishedAt: string;
  /** Release 附件中的 APK，没有时为 null */
  apk: ReleaseAsset | null;
}

export interface UpdateCheckOptions {
  sourceMode?: UpdateSourceMode;
  /** 用户在设置页填写的自定义镜像前缀（可为空） */
  customMirror?: string;
  /** 仅供测试覆盖内置镜像列表 */
  builtInMirrors?: string[];
  /** 仅供测试固定防缓存参数 */
  cacheNonce?: string | number;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latest: LatestRelease;
  /** 远程版本号高于当前版本 */
  newer: boolean;
  /** 有新版本且 Release 附带 APK，可直接应用内下载安装 */
  hasUpdate: boolean;
  /** 本次检查实际使用的通道类型 */
  via: 'official' | 'mirror';
  /** 展示用来源名称，例如「GitHub 官方」「镜像 gh-proxy.org」 */
  sourceLabel: string;
}

export interface UpdateCheckCandidate {
  url: string;
  kind: 'api' | 'atom';
  via: 'official' | 'mirror';
  label: string;
}

export interface DownloadCandidate {
  url: string;
  via: 'official' | 'mirror';
  label: string;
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

/**
 * 规范化镜像前缀：仅允许 https，缺省协议自动补 https；去掉 query/hash，末尾保证有一个 `/`。
 * 非法或非 https 地址返回空字符串。
 */
export function normalizeMirrorPrefix(raw: string): string {
  let s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) {
    return '';
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    s = `https://${s}`;
  }
  if (!/^https:\/\//i.test(s)) {
    return '';
  }
  s = s.replace(/[?#].*$/, '');
  const match = /^https:\/\/([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*(?::\d{1,5})?)(\/[^\s]*)?$/i.exec(
    s,
  );
  if (!match) {
    return '';
  }
  const host = match[1].toLowerCase();
  const path = (match[2] || '/').replace(/\/+$/, '') + '/';
  return `https://${host}${path}`;
}

/** 追加防缓存参数：避免公共镜像 / CDN 返回过期的 Release 信息或旧安装包。 */
export function appendCacheBuster(url: string, nonce: string | number): string {
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}_=${encodeURIComponent(String(nonce))}`;
}

/** 前缀式镜像地址：镜像前缀 + 完整 GitHub 原始链接。 */
export function mirrorUrl(prefix: string, targetUrl: string): string {
  return `${prefix}${targetUrl}`;
}

function mirrorLabel(prefix: string): string {
  return prefix.replace(/^https:\/\//i, '').replace(/\/+$/, '');
}

/** 自定义镜像（若有效）排在最前，其后是去重后的内置镜像。 */
export function getMirrorPrefixes(
  customMirror = '',
  builtInMirrors: string[] = GITHUB_MIRROR_PREFIXES,
): string[] {
  const out: string[] = [];
  const push = (raw: string) => {
    const normalized = normalizeMirrorPrefix(raw);
    if (normalized && !out.includes(normalized)) {
      out.push(normalized);
    }
  };
  push(customMirror);
  for (const item of builtInMirrors) {
    push(item);
  }
  return out;
}

/** 按更新源策略生成检查更新的候选请求顺序（每个镜像先 API 后 Atom）。 */
export function buildCheckCandidates(
  sourceMode: UpdateSourceMode = DEFAULT_UPDATE_SOURCE,
  customMirror = '',
  builtInMirrors: string[] = GITHUB_MIRROR_PREFIXES,
  nonce: string | number = Date.now().toString(36),
): UpdateCheckCandidate[] {
  const apiTarget = appendCacheBuster(LATEST_RELEASE_API_URL, nonce);
  const atomTarget = appendCacheBuster(RELEASES_ATOM_URL, nonce);
  const official: UpdateCheckCandidate[] = [
    {
      url: apiTarget,
      kind: 'api',
      via: 'official',
      label: 'GitHub 官方',
    },
    {
      url: atomTarget,
      kind: 'atom',
      via: 'official',
      label: 'GitHub 官方',
    },
  ];
  if (sourceMode === 'official') {
    return official;
  }
  const mirrors: UpdateCheckCandidate[] = [];
  for (const prefix of getMirrorPrefixes(customMirror, builtInMirrors)) {
    const label = `镜像 ${mirrorLabel(prefix)}`;
    mirrors.push({
      url: mirrorUrl(prefix, apiTarget),
      kind: 'api',
      via: 'mirror',
      label,
    });
    mirrors.push({
      url: mirrorUrl(prefix, atomTarget),
      kind: 'atom',
      via: 'mirror',
      label,
    });
  }
  return sourceMode === 'auto' ? [...official, ...mirrors] : [...mirrors, ...official];
}

/** 按更新源策略生成 APK 下载候选地址（官方原地址 + 镜像前缀拼接）。 */
export function buildDownloadCandidates(
  directUrl: string,
  sourceMode: UpdateSourceMode = DEFAULT_UPDATE_SOURCE,
  customMirror = '',
  builtInMirrors: string[] = GITHUB_MIRROR_PREFIXES,
  nonce: string | number = Date.now().toString(36),
): DownloadCandidate[] {
  const stampedDirect = appendCacheBuster(directUrl, nonce);
  const out: DownloadCandidate[] = [];
  const seen = new Set<string>();
  const push = (candidate: DownloadCandidate) => {
    if (candidate.url.startsWith('https://') && !seen.has(candidate.url)) {
      seen.add(candidate.url);
      out.push(candidate);
    }
  };
  const pushOfficial = () =>
    push({ url: stampedDirect, via: 'official', label: 'GitHub 官方' });
  const pushMirrors = () => {
    for (const prefix of getMirrorPrefixes(customMirror, builtInMirrors)) {
      push({
        url: mirrorUrl(prefix, stampedDirect),
        via: 'mirror',
        label: `镜像 ${mirrorLabel(prefix)}`,
      });
    }
  };

  if (sourceMode === 'official') {
    pushOfficial();
  } else if (sourceMode === 'auto') {
    pushOfficial();
    pushMirrors();
  } else {
    pushMirrors();
    pushOfficial();
  }
  return out;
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
    if (
      !name ||
      !downloadUrl ||
      !/^https:\/\//i.test(downloadUrl) ||
      !/\.apk$/i.test(name)
    ) {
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

function decodeXmlEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g,
    (whole, entity: string) => {
      if (entity[0] === '#') {
        const hex = entity[1] === 'x' || entity[1] === 'X';
        const code = hex
          ? parseInt(entity.slice(2), 16)
          : parseInt(entity.slice(1), 10);
        if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) {
          return whole;
        }
        try {
          return String.fromCodePoint(code);
        } catch {
          return whole;
        }
      }
      switch (entity.toLowerCase()) {
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'amp':
          return '&';
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        case 'nbsp':
          return ' ';
        default:
          return whole;
      }
    },
  );
}

function htmlToPlainText(html: string): string {
  return html
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*li(?:\s[^>]*)?>/gi, '- ')
    .replace(/<\s*\/\s*(?:p|div|h[1-6]|li|ul|ol|tr)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .split('\n')
    .map(line => decodeXmlEntities(line).replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * 解析 `https://github.com/<repo>/releases.atom` 的最新一条 Release。
 * Atom 不含附件列表，APK 按发布约定拼接：listen-music-<tag>.apk（如 listen-music-v1.2.0.apk）。
 */
export function parseAtomRelease(xml: string): LatestRelease {
  if (typeof xml !== 'string' || !/<feed[\s>]/i.test(xml)) {
    throw new Error('GitHub 返回数据格式异常');
  }
  const entryMatch = /<entry\b[^>]*>([\s\S]*?)<\/entry>/i.exec(xml);
  if (!entryMatch) {
    throw new Error('尚未发布可用版本');
  }
  const entry = entryMatch[1];

  const hrefs: string[] = [];
  const linkRe = /<link\b[^>]*\bhref\s*=\s*"([^"]*)"[^>]*>/gi;
  let linkMatch: RegExpExecArray | null;
  while ((linkMatch = linkRe.exec(entry)) !== null) {
    hrefs.push(decodeXmlEntities(linkMatch[1]));
  }
  const htmlUrl = hrefs.find(h => /\/releases\/tag\//i.test(h)) ?? '';
  const tagMatch = /\/releases\/tag\/([^/?#\s"<]+)/i.exec(htmlUrl);
  if (!tagMatch) {
    throw new Error('GitHub Release 缺少版本号');
  }
  let tagName = tagMatch[1];
  try {
    tagName = decodeURIComponent(tagName);
  } catch {
    // 保留原始 tag
  }
  const version = normalizeVersion(tagName);
  if (!version) {
    throw new Error('GitHub Release 缺少版本号');
  }

  const pick = (re: RegExp) => {
    const m = re.exec(entry);
    return m ? m[1] : '';
  };
  const title = decodeXmlEntities(
    pick(/<title[^>]*>([\s\S]*?)<\/title>/i),
  ).trim();
  const updated = pick(/<updated[^>]*>([\s\S]*?)<\/updated>/i).trim();
  const content = decodeXmlEntities(
    pick(/<content[^>]*>([\s\S]*?)<\/content>/i),
  );
  const notes = htmlToPlainText(content);

  const assetName = `listen-music-${tagName}.apk`;
  return {
    tagName,
    version,
    name: title || `v${version}`,
    notes,
    htmlUrl: htmlUrl || RELEASES_URL,
    publishedAt: updated,
    apk: {
      name: assetName,
      downloadUrl: `https://github.com/${GITHUB_REPO}/releases/download/${encodeURIComponent(
        tagName,
      )}/${assetName}`,
      size: 0,
    },
  };
}

function isAbort(error: unknown): boolean {
  if (error instanceof ApiError && error.message === '请求已取消') {
    return true;
  }
  return (
    !!error &&
    typeof error === 'object' &&
    (error as { name?: string }).name === 'AbortError'
  );
}

async function fetchAtomText(
  url: string,
  signal?: AbortSignal,
): Promise<string> {
  if (signal?.aborted) {
    throw new ApiError('请求已取消');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
  const onOuterAbort = () => controller.abort();
  signal?.addEventListener('abort', onOuterAbort);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': UPDATE_USER_AGENT,
        Accept: 'application/atom+xml, application/xml, text/xml, */*',
        'Cache-Control': 'no-cache',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new ApiError(`请求失败 (${res.status})`, {
        status: res.status,
        retryable: res.status >= 500 || res.status === 429 || res.status === 408,
      });
    }
    return (await res.text()).replace(/^\uFEFF/, '');
  } catch (e) {
    if (e instanceof ApiError) {
      throw e;
    }
    if ((e as { name?: string })?.name === 'AbortError') {
      if (signal?.aborted) {
        throw new ApiError('请求已取消');
      }
      throw new ApiError('请求超时，请检查网络后重试', { retryable: true });
    }
    throw new ApiError('网络异常，请检查网络后重试', { retryable: true });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onOuterAbort);
  }
}

async function fetchCandidateRelease(
  candidate: UpdateCheckCandidate,
  signal?: AbortSignal,
): Promise<LatestRelease> {
  if (candidate.kind === 'api') {
    const payload = await fetchJson<unknown>(candidate.url, {
      timeoutMs: CHECK_TIMEOUT_MS,
      retries: 0,
      signal,
      headers: {
        'User-Agent': UPDATE_USER_AGENT,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
    return parseLatestRelease(payload);
  }
  const xml = await fetchAtomText(candidate.url, signal);
  return parseAtomRelease(xml);
}

function friendlyErrorFrom(errors: unknown[]): Error {
  const apiErrors = errors.filter((e): e is ApiError => e instanceof ApiError);
  if (apiErrors.some(e => e.status === 403 || e.status === 429)) {
    return new Error('GitHub 接口请求过于频繁，请稍后重试');
  }
  if (
    apiErrors.some(e => /超时/.test(e.message)) ||
    errors.some(e => e instanceof Error && /超时/.test(e.message))
  ) {
    return new Error('检查更新超时，请检查网络后重试');
  }
  if (
    errors.some(e => e instanceof Error && /尚未发布可用版本/.test(e.message))
  ) {
    return new Error('尚未发布可用版本');
  }
  if (
    errors.some(
      e =>
        e instanceof Error &&
        /(数据格式|缺少版本号)/.test(e.message),
    )
  ) {
    return new Error('GitHub 返回数据格式异常');
  }
  return new Error('无法连接 GitHub，请检查网络后重试');
}

export interface CheckedRelease {
  release: LatestRelease;
  via: 'official' | 'mirror';
  sourceLabel: string;
}

/** 按更新源策略依次尝试检查更新，返回第一个成功结果；失败时抛出中文错误。 */
export async function fetchLatestRelease(
  options: UpdateCheckOptions = {},
  signal?: AbortSignal,
): Promise<CheckedRelease> {
  const candidates = buildCheckCandidates(
    options.sourceMode ?? DEFAULT_UPDATE_SOURCE,
    options.customMirror ?? '',
    options.builtInMirrors ?? GITHUB_MIRROR_PREFIXES,
    options.cacheNonce ?? Date.now().toString(36),
  );
  const errors: unknown[] = [];
  for (const candidate of candidates) {
    if (signal?.aborted) {
      throw new ApiError('请求已取消');
    }
    try {
      const release = await fetchCandidateRelease(candidate, signal);
      return {
        release,
        via: candidate.via,
        sourceLabel: candidate.label,
      };
    } catch (e) {
      if (isAbort(e)) {
        throw new ApiError('请求已取消');
      }
      // 官方接口明确返回 404：确实尚未发布 Release，无需再尝试其他候选
      if (
        candidate.via === 'official' &&
        candidate.kind === 'api' &&
        e instanceof ApiError &&
        e.status === 404
      ) {
        throw new Error('尚未发布可用版本');
      }
      errors.push(e);
    }
  }
  throw friendlyErrorFrom(errors);
}

/** 检查是否有新版本；失败时抛出可直接展示给用户的中文错误。 */
export async function checkForUpdate(
  currentVersion: string,
  options: UpdateCheckOptions = {},
  signal?: AbortSignal,
): Promise<UpdateCheckResult> {
  const current = normalizeVersion(currentVersion) || currentVersion.trim();
  const { release: latest, via, sourceLabel } = await fetchLatestRelease(
    options,
    signal,
  );
  const newer = isNewerVersion(latest.version, current);
  return {
    currentVersion: current,
    latest,
    newer,
    hasUpdate: newer && !!latest.apk,
    via,
    sourceLabel,
  };
}
