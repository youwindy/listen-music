import { BROWSER_UA } from '../config';

export class ApiError extends Error {
  status?: number;
  retryable: boolean;

  constructor(message: string, options?: { status?: number; retryable?: boolean }) {
    super(message);
    this.name = 'ApiError';
    this.status = options?.status;
    this.retryable = options?.retryable ?? false;
  }
}

const DEFAULT_TIMEOUT = 15000;
const DEFAULT_RETRIES = 2;

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * 带超时、重试与错误归一的 JSON 请求。
 * 公共接口对非浏览器 UA 会返回 503，这里固定携带浏览器请求头。
 */
export async function fetchJson<T>(
  url: string,
  options?: {
    timeoutMs?: number;
    retries?: number;
    signal?: AbortSignal;
    headers?: Record<string, string>;
    /** 默认 GET；需要提交 JSON 时传 POST 与 body */
    method?: 'GET' | 'POST';
    body?: string;
  },
): Promise<T> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT;
  const retries = options?.retries ?? DEFAULT_RETRIES;
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (options?.signal?.aborted) {
      break;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onOuterAbort = () => controller.abort();
    options?.signal?.addEventListener('abort', onOuterAbort);

    try {
      const res = await fetch(url, {
        method: options?.method ?? 'GET',
        headers: {
          'User-Agent': BROWSER_UA,
          Accept: 'application/json, text/plain, */*',
          'Cache-Control': 'no-cache',
          ...(options?.body ? { 'Content-Type': 'application/json' } : {}),
          ...options?.headers,
        },
        body: options?.body,
        signal: controller.signal,
      });

      if (!res.ok) {
        const retryable = res.status >= 500 || res.status === 429 || res.status === 408;
        throw new ApiError(
          retryable ? `服务暂时不可用 (${res.status})` : `请求失败 (${res.status})`,
          { status: res.status, retryable },
        );
      }

      const text = (await res.text()).replace(/^\uFEFF/, '').trim();
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new ApiError('返回数据格式异常', { retryable: true });
      }
    } catch (e) {
      lastError = e;
      const isAbort = (e as { name?: string })?.name === 'AbortError';
      const retryable = e instanceof ApiError ? e.retryable : true; // 网络错误/超时可重试
      if (options?.signal?.aborted || attempt === retries || (!retryable && !isAbort)) {
        if (isAbort && options?.signal?.aborted) {
          lastError = new ApiError('请求已取消');
        }
        break;
      }
      await delay(500 * (attempt + 1));
    } finally {
      clearTimeout(timer);
      options?.signal?.removeEventListener('abort', onOuterAbort);
    }
  }

  if (lastError instanceof ApiError) {
    throw lastError;
  }
  if ((lastError as { name?: string })?.name === 'AbortError') {
    throw new ApiError('请求超时，请检查网络后重试', { retryable: true });
  }
  throw new ApiError('网络异常，请检查网络后重试', { retryable: true });
}
