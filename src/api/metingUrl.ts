import { DEFAULT_METING_API, METING_API_FALLBACKS } from '../config';
import type { MetingServer } from '../types';

/**
 * Meting API 地址与请求 URL 的纯函数工具（不依赖设置 / 状态，便于设置存储与接口层共用）。
 * Meting 接口约定：BASE?server=netease|tencent&type=playlist|song|url|lrc|pic&id=...
 */

/**
 * 规范化用户填写的 Meting 服务地址：
 * - 去掉首尾空白与末尾斜杠；http:// 自动升级为 https://（Release 包禁止明文 HTTP）；
 * - 只接受 https://host[:port][/path] 形式；空串或非法地址返回空字符串。
 */
export function normalizeMetingApiUrl(raw: string): string {
  const text = String(raw ?? '').trim();
  if (!text) {
    return '';
  }
  let url = text;
  if (/^http:\/\//i.test(url)) {
    url = `https://${url.slice('http://'.length)}`;
  }
  if (!/^https:\/\//i.test(url)) {
    return '';
  }
  url = url.replace(/\/+$/, '');
  if (/\s/.test(url)) {
    return '';
  }
  const m = url.match(/^https:\/\/([a-z0-9.-]+(?::\d{1,5})?)(\/[^?#]*)?$/i);
  if (!m) {
    return '';
  }
  // 主机名大小写不敏感，统一转小写
  return `https://${m[1].toLowerCase()}${m[2] || ''}`;
}

/** 拼接 Meting 请求地址；base 允许已带查询参数（用 & 追加）。 */
export function buildMetingUrl(
  base: string,
  server: MetingServer,
  type: 'playlist' | 'song' | 'url' | 'lrc' | 'pic',
  id: string,
): string {
  const sep = base.includes('?') ? '&' : '?';
  return (
    `${base}${sep}server=${encodeURIComponent(server)}` +
    `&type=${encodeURIComponent(type)}&id=${encodeURIComponent(id)}`
  );
}

/**
 * 当前应尝试的 Meting 地址列表（按顺序）：
 * - 配置地址非法 / 为空时回落默认主地址；
 * - 使用默认主地址时附带内置备用地址（https://api.injahow.cn/meting/）；
 * - 填写自定义地址时只使用自定义地址，不与内置地址混用。
 */
export function metingApiCandidates(configured: string): string[] {
  const fallbackDefault = normalizeMetingApiUrl(DEFAULT_METING_API);
  const primary = normalizeMetingApiUrl(configured) || fallbackDefault;
  if (!primary) {
    return [];
  }
  if (primary !== fallbackDefault) {
    return [primary];
  }
  const list = [primary];
  for (const raw of METING_API_FALLBACKS) {
    const normalized = normalizeMetingApiUrl(raw);
    if (normalized && !list.includes(normalized)) {
      list.push(normalized);
    }
  }
  return list;
}

/** 是否正在使用默认 Meting 地址（含内置备用）。 */
export function isDefaultMetingApi(configured: string): boolean {
  const primary =
    normalizeMetingApiUrl(configured) ||
    normalizeMetingApiUrl(DEFAULT_METING_API);
  return primary === normalizeMetingApiUrl(DEFAULT_METING_API);
}

/** 取 URL 的主机名（用于界面提示与测试连接结果展示），失败返回空字符串。 */
export function hostOfUrl(url: string): string {
  const m = String(url || '').match(/^https?:\/\/([^/?#]+)/i);
  return m ? m[1].toLowerCase() : '';
}
