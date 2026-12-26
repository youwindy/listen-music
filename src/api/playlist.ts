import { BROWSER_UA } from '../config';
import type { TrackSource } from '../types';
import { ApiError } from './http';

/**
 * 歌单链接 / 分享文案 / 纯数字 ID 解析。
 * 支持网易云音乐（含 163cn.tv 短链）与 QQ 音乐（y.qq.com 等）歌单链接。
 */

export interface ResolvedPlaylist {
  id: string;
  source: TrackSource;
}

/** 是否为网易云音乐相关域名（含 163cn.tv 短链）。 */
function isNeteaseHost(host: string): boolean {
  const h = host.toLowerCase();
  return (
    h === 'music.163.com' ||
    h === '163cn.tv' ||
    h === 'y.music.163.com' ||
    h.endsWith('.music.163.com') ||
    h.endsWith('.163cn.tv')
  );
}

/** 是否为 QQ 音乐相关域名。 */
function isQQHost(host: string): boolean {
  const h = host.toLowerCase();
  return h === 'y.qq.com' || h.endsWith('.y.qq.com');
}

function hostOf(url: string): string | null {
  const m = url.match(/^https?:\/\/([^/?#]+)/i);
  if (!m) {
    return null;
  }
  return m[1].replace(/:\d+$/, '').toLowerCase();
}

function extractIdFromNeteaseUrl(url: string): string | null {
  let m = url.match(/playlist\/(\d+)/i);
  if (m) {
    return m[1];
  }
  m = url.match(/[?&#]id=(\d+)/i);
  if (m) {
    return m[1];
  }
  m = url.match(/(?:disstid|dissid)[=:](\d+)/i);
  if (m) {
    return m[1];
  }
  return null;
}

function extractIdFromQQUrl(url: string): string | null {
  let m = url.match(/playlist\/(\d+)/i);
  if (m) {
    return m[1];
  }
  m = url.match(/[?&#](?:id|disstid|dissid)=(\d+)/i);
  if (m) {
    return m[1];
  }
  return null;
}

function validQQPlaylistId(id: string): boolean {
  return /^\d{5,}$/.test(id) && Number(id) >= 200000;
}

function makeQQRef(id: string): ResolvedPlaylist {
  if (!validQQPlaylistId(id)) {
    throw new ApiError(
      'QQ 音乐歌单 ID 需为不少于 6 位的数字（≥200000），或请粘贴 QQ 音乐歌单链接',
    );
  }
  return { id, source: 'qq' };
}

function extractRefFromText(
  text: string,
  defaultSource: TrackSource,
): ResolvedPlaylist | null {
  if (!text) {
    return null;
  }
  const t = text.trim();
  if (/^\d{5,}$/.test(t)) {
    if (defaultSource === 'qq') {
      return makeQQRef(t);
    }
    return { id: t, source: 'netease' };
  }
  const urls = t.match(/https?:\/\/[^\s"'<>）)]+/gi);
  if (urls && urls.length > 0) {
    // 含链接时只接受网易云 / QQ 音乐域名，避免把其他平台的歌单 ID 误当歌单 ID
    for (const u of urls) {
      const host = hostOf(u);
      if (!host) {
        continue;
      }
      if (isNeteaseHost(host)) {
        const id = extractIdFromNeteaseUrl(u);
        if (id) {
          return { id, source: 'netease' };
        }
      } else if (isQQHost(host)) {
        const id = extractIdFromQQUrl(u);
        if (id) {
          return makeQQRef(id);
        }
      }
    }
    return null;
  }
  const m = t.match(/(?:disstid|dissid)[=:](\d+)/i);
  if (m) {
    return { id: m[1], source: 'netease' };
  }
  return null;
}

/**
 * 从文本中提取网易云歌单 ID（兼容旧调用；QQ 音乐链接请使用 resolvePlaylistInput）。
 */
export function extractPlaylistIdFromText(text: string): string | null {
  const ref = extractRefFromText(text || '', 'netease');
  return ref && ref.source === 'netease' ? ref.id : null;
}

/**
 * 把用户输入（歌单 ID / 链接 / 分享文案 / 短链）解析为歌单 ID 与来源平台。
 * 纯数字 ID 按 defaultSource 解析（默认网易云）；含链接时按域名判断平台。
 */
export async function resolvePlaylistInput(
  input: string,
  defaultSource: TrackSource = 'netease',
): Promise<ResolvedPlaylist> {
  const text = (input || '').trim();
  if (!text) {
    throw new ApiError('请输入歌单链接或 ID');
  }
  const direct = extractRefFromText(text, defaultSource);
  if (direct) {
    return direct;
  }
  const urlMatch = text.match(/https?:\/\/[^\s"'<>）)]+/i);
  if (!urlMatch) {
    throw new ApiError('无法识别歌单链接或 ID');
  }
  const rawUrl = urlMatch[0];
  const host = hostOf(rawUrl);
  if (!host || (!isNeteaseHost(host) && !isQQHost(host))) {
    throw new ApiError('目前仅支持网易云音乐或 QQ 音乐歌单');
  }
  const source: TrackSource = isQQHost(host) ? 'qq' : 'netease';

  // 短链 / 分享链接：跟随重定向后再尝试提取
  let finalUrl = rawUrl;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(rawUrl, {
      method: 'GET',
      headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,*/*' },
      signal: controller.signal,
    });
    finalUrl = res.url || rawUrl;
  } catch {
    // 跟随重定向失败时仍尝试直接从原始链接提取
  } finally {
    clearTimeout(timer);
  }
  const ref =
    extractRefFromText(finalUrl, source) || extractRefFromText(rawUrl, source);
  if (ref) {
    return ref;
  }
  throw new ApiError('解析失败：未从链接中找到歌单 ID');
}
