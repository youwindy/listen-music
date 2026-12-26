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

/** 单次检查的总超时（每组候选共享该截止时间） */
const CHECK_TIMEOUT_MS = 8000;
/** 同一来源内 API 未返回时，提前并发 Atom 的对冲延迟 */
const CHECK_HEDGE_DELAY_MS = 1200;
/** 镜像优先时，官方先返回后等待镜像结果的宽限窗口 */
const MIRROR_GRACE_MS = 2000;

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
  /** 单次检查的总超时（默认 8 秒） */
  timeoutMs?: number;
  /** 同一来源内 API → Atom 的对冲延迟（默认 1.2 秒） */
  hedgeDelayMs?: number;
  /** 镜像优先时官方先成功后等待镜像的宽限（默认 2 秒） */
  mirrorGraceMs?: number;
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

/** 同一来源（官方或某个镜像前缀）的 API / Atom 候选 */
export interface CheckSourceGroup {
  id: string;
  via: 'official' | 'mirror';
  label: string;
  candidates: UpdateCheckCandidate[];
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

/** 把候选按来源分组（官方一组，每个镜像前缀一组），保留候选顺序。 */
export function groupCheckCandidates(
  candidates: UpdateCheckCandidate[],
): CheckSourceGroup[] {
  const groups: CheckSourceGroup[] = [];
  const byId = new Map<string, CheckSourceGroup>();
  for (const candidate of candidates) {
    const id = `${candidate.via}:${candidate.label}`;
    let group = byId.get(id);
    if (!group) {
      group = {
        id,
        via: candidate.via,
        label: candidate.label,
        candidates: [],
      };
      byId.set(id, group);
      groups.push(group);
    }
    group.candidates.push(candidate);
  }
  return groups;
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

async function fetchAtomText(
  url: string,
  signal?: AbortSignal,
  timeoutMs = CHECK_TIMEOUT_MS,
): Promise<string> {
  if (signal?.aborted) {
    throw new ApiError('请求已取消');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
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
  timeoutMs = CHECK_TIMEOUT_MS,
): Promise<LatestRelease> {
  if (candidate.kind === 'api') {
    const payload = await fetchJson<unknown>(candidate.url, {
      timeoutMs,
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
  const xml = await fetchAtomText(candidate.url, signal, timeoutMs);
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

interface CheckSourceSuccess {
  release: LatestRelease;
  candidate: UpdateCheckCandidate;
}

type CheckGroupOutcome =
  | { group: CheckSourceGroup; status: 'success'; result: CheckSourceSuccess }
  | { group: CheckSourceGroup; status: 'failed'; errors: unknown[] }
  | { group: CheckSourceGroup; status: 'cancelled' };

interface CheckGroupRun {
  outcome: Promise<CheckGroupOutcome>;
  cancel: () => void;
}

interface CheckGroupOptions {
  timeoutMs: number;
  hedgeDelayMs: number;
  onCandidateError?: (candidate: UpdateCheckCandidate, error: unknown) => void;
}

/**
 * 并发探测同一来源的候选：先发 API，失败或超过对冲延迟后并发 Atom，谁先成功用谁。
 * 整组共享 timeoutMs 截止时间；成功 / 失败 / 取消都会中止剩余请求并清理定时器。
 */
function startCheckGroup(
  group: CheckSourceGroup,
  opts: CheckGroupOptions,
): CheckGroupRun {
  let resolveOutcome!: (outcome: CheckGroupOutcome) => void;
  const outcome = new Promise<CheckGroupOutcome>(resolve => {
    resolveOutcome = resolve;
  });
  const controller = new AbortController();
  const deadline = Date.now() + opts.timeoutMs;
  let finished = false;
  let nextIndex = 0;
  let pending = 0;
  const errors: unknown[] = [];
  let hedgeTimer: ReturnType<typeof setTimeout> | undefined;
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;

  const finish = (result: CheckGroupOutcome) => {
    if (finished) {
      return;
    }
    finished = true;
    if (hedgeTimer !== undefined) {
      clearTimeout(hedgeTimer);
      hedgeTimer = undefined;
    }
    if (deadlineTimer !== undefined) {
      clearTimeout(deadlineTimer);
      deadlineTimer = undefined;
    }
    controller.abort();
    resolveOutcome(result);
  };

  deadlineTimer = setTimeout(() => {
    errors.push(new ApiError('请求超时，请检查网络后重试', { retryable: true }));
    finish({ group, status: 'failed', errors: errors.slice() });
  }, Math.max(1, opts.timeoutMs));

  const launchNext = () => {
    if (finished || nextIndex >= group.candidates.length) {
      return;
    }
    const candidate = group.candidates[nextIndex++];
    pending += 1;
    if (hedgeTimer !== undefined) {
      clearTimeout(hedgeTimer);
      hedgeTimer = undefined;
    }
    if (nextIndex < group.candidates.length) {
      hedgeTimer = setTimeout(() => {
        hedgeTimer = undefined;
        launchNext();
      }, Math.max(0, opts.hedgeDelayMs));
    }
    const remaining = Math.max(1, deadline - Date.now());
    fetchCandidateRelease(candidate, controller.signal, remaining).then(
      release => {
        finish({
          group,
          status: 'success',
          result: { release, candidate },
        });
      },
      (e: unknown) => {
        pending -= 1;
        if (finished) {
          return;
        }
        errors.push(e);
        opts.onCandidateError?.(candidate, e);
        if (finished) {
          return;
        }
        if (nextIndex < group.candidates.length) {
          launchNext();
        } else if (pending <= 0) {
          finish({ group, status: 'failed', errors: errors.slice() });
        }
      },
    );
  };

  launchNext();

  return {
    outcome,
    cancel: () => finish({ group, status: 'cancelled' }),
  };
}

/**
 * 按更新源策略并发检查更新：
 * - official：仅官方 API / Atom 对冲；
 * - auto：官方与镜像同时探测，官方成功立即返回，官方失败用最快镜像；
 * - mirror：镜像优先，官方先成功时最多再等 mirrorGraceMs 给镜像机会，超时后返回官方。
 * 失败时抛出可直接展示的中文错误。
 */
export function fetchLatestRelease(
  options: UpdateCheckOptions = {},
  signal?: AbortSignal,
): Promise<CheckedRelease> {
  if (signal?.aborted) {
    return Promise.reject(new ApiError('请求已取消'));
  }
  const mode = options.sourceMode ?? DEFAULT_UPDATE_SOURCE;
  const timeoutMs = options.timeoutMs ?? CHECK_TIMEOUT_MS;
  const hedgeDelayMs = options.hedgeDelayMs ?? CHECK_HEDGE_DELAY_MS;
  const mirrorGraceMs = options.mirrorGraceMs ?? MIRROR_GRACE_MS;
  const candidates = buildCheckCandidates(
    mode,
    options.customMirror ?? '',
    options.builtInMirrors ?? GITHUB_MIRROR_PREFIXES,
    options.cacheNonce ?? Date.now().toString(36),
  );
  const groups = groupCheckCandidates(candidates);
  const officialGroup = groups.find(g => g.via === 'official') ?? null;
  const mirrorGroups = groups.filter(g => g.via === 'mirror');
  const launchGroups =
    mode === 'official'
      ? officialGroup
        ? [officialGroup]
        : []
      : [...mirrorGroups, ...(officialGroup ? [officialGroup] : [])];
  const mirrorTotal = mirrorGroups.length;

  return new Promise<CheckedRelease>((resolve, reject) => {
    let done = false;
    let officialResult: CheckSourceSuccess | null = null;
    let officialFailed = false;
    let mirrorWinner: CheckSourceSuccess | null = null;
    let mirrorsSettled = 0;
    const officialErrors: unknown[] = [];
    const mirrorErrors: unknown[] = [];
    const runs: CheckGroupRun[] = [];
    let graceTimer: ReturnType<typeof setTimeout> | undefined;

    const onAbort = () => finishReject(new ApiError('请求已取消'));
    const cleanup = () => {
      if (graceTimer !== undefined) {
        clearTimeout(graceTimer);
        graceTimer = undefined;
      }
      signal?.removeEventListener('abort', onAbort);
      for (const run of runs) {
        run.cancel();
      }
    };
    const finishResolve = (winner: CheckSourceSuccess) => {
      if (done) {
        return;
      }
      done = true;
      cleanup();
      resolve({
        release: winner.release,
        via: winner.candidate.via,
        sourceLabel: winner.candidate.label,
      });
    };
    const finishReject = (error: unknown) => {
      if (done) {
        return;
      }
      done = true;
      cleanup();
      reject(error);
    };
    const failWithErrors = () =>
      finishReject(friendlyErrorFrom([...officialErrors, ...mirrorErrors]));

    signal?.addEventListener('abort', onAbort);

    const handleOutcome = (outcome: CheckGroupOutcome) => {
      if (done || outcome.status === 'cancelled') {
        return;
      }
      const isOfficial = outcome.group.via === 'official';
      if (outcome.status === 'success') {
        if (isOfficial) {
          officialResult = outcome.result;
          if (mode === 'official' || mode === 'auto') {
            finishResolve(officialResult);
            return;
          }
          // 镜像优先：官方先成功，给镜像一个短宽限窗口
          if (mirrorWinner) {
            finishResolve(mirrorWinner);
            return;
          }
          if (mirrorsSettled >= mirrorTotal) {
            finishResolve(officialResult);
            return;
          }
          if (graceTimer === undefined) {
            graceTimer = setTimeout(() => {
              graceTimer = undefined;
              if (!done && !mirrorWinner && officialResult) {
                finishResolve(officialResult);
              }
            }, Math.max(0, mirrorGraceMs));
          }
          return;
        }
        if (!mirrorWinner) {
          mirrorWinner = outcome.result;
        }
        mirrorsSettled += 1;
        if (mode === 'mirror') {
          finishResolve(mirrorWinner);
        } else if (mode === 'auto' && officialFailed) {
          finishResolve(mirrorWinner);
        }
        return;
      }

      // 来源失败
      if (isOfficial) {
        officialErrors.push(...outcome.errors);
        officialFailed = true;
        if (mode === 'official') {
          failWithErrors();
          return;
        }
        if (mode === 'auto') {
          if (mirrorWinner) {
            finishResolve(mirrorWinner);
          } else if (mirrorsSettled >= mirrorTotal) {
            failWithErrors();
          }
          return;
        }
        if (mirrorWinner) {
          finishResolve(mirrorWinner);
        } else if (mirrorsSettled >= mirrorTotal) {
          failWithErrors();
        }
        return;
      }

      mirrorErrors.push(...outcome.errors);
      mirrorsSettled += 1;
      if (mode === 'mirror') {
        if (mirrorWinner) {
          finishResolve(mirrorWinner);
          return;
        }
        if (mirrorsSettled >= mirrorTotal) {
          if (officialResult) {
            finishResolve(officialResult);
          } else if (officialFailed) {
            failWithErrors();
          }
        }
        return;
      }
      if (
        mode === 'auto' &&
        officialFailed &&
        !mirrorWinner &&
        mirrorsSettled >= mirrorTotal
      ) {
        failWithErrors();
      }
    };

    const onCandidateError =
      (group: CheckSourceGroup) =>
      (candidate: UpdateCheckCandidate, error: unknown) => {
        if (done || group.via !== 'official' || candidate.kind !== 'api') {
          return;
        }
        // 官方接口明确返回 404：确实尚未发布 Release，立即中止其他请求
        if (error instanceof ApiError && error.status === 404) {
          finishReject(new Error('尚未发布可用版本'));
        }
      };

    for (const group of launchGroups) {
      const run = startCheckGroup(group, {
        timeoutMs,
        hedgeDelayMs,
        onCandidateError: onCandidateError(group),
      });
      runs.push(run);
      run.outcome.then(handleOutcome);
    }
  });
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
