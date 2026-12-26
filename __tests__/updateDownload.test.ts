import {
  UpdateDownloadError,
  errorText,
  isIntegrityError,
  isResumableDownloadError,
  runDownloadCandidates,
  type AttemptDownloadOptions,
  type DownloadCandidateLike,
  type DownloadResultLike,
} from '../src/utils/updateDownload';

const CANDIDATES: DownloadCandidateLike[] = [
  {
    url: 'https://mirror.example/https://github.com/youwindy/listen-music/releases/download/v1.2.0/listen-music-v1.2.0.apk',
    via: 'mirror',
    label: '镜像 mirror.example',
  },
  {
    url: 'https://github.com/youwindy/listen-music/releases/download/v1.2.0/listen-music-v1.2.0.apk',
    via: 'official',
    label: 'GitHub 官方',
  },
];

function okResult(
  versionName = '1.2.0',
  path = '/data/user/0/com.listenmusic.app/files/updates/listen-music-v1.2.0.apk',
): DownloadResultLike {
  return { path, size: 1000, versionName, versionCode: 4 };
}

function networkError(message = '下载超时，请检查网络后重试') {
  return new UpdateDownloadError(message, 'DOWNLOAD_NETWORK_FAILED');
}

function noopCallbacks() {
  return {
    discard: jest.fn(async () => {}),
    isCurrent: () => true,
    onDownloaded: jest.fn(),
  };
}

describe('下载错误分类', () => {
  test('isIntegrityError：优先识别原生错误码，也兼容中文错误文案', () => {
    expect(
      isIntegrityError(
        new UpdateDownloadError('任意文案', 'DOWNLOAD_INVALID_ARCHIVE'),
      ),
    ).toBe(true);
    expect(isIntegrityError(new Error('安装包签名与当前应用不一致，已拒绝安装'))).toBe(
      true,
    );
    expect(isIntegrityError(new Error('安装包版本不高于当前版本，已中止更新'))).toBe(
      true,
    );
    expect(
      isIntegrityError(new Error('安装包版本 v1.2.0 与发布版本 v1.3.0 不一致')),
    ).toBe(true);
    expect(isIntegrityError(new Error('下载的文件不是有效的安装包'))).toBe(true);
    expect(isIntegrityError(networkError())).toBe(false);
  });

  test('isResumableDownloadError：校验失败 / 地址无效 / 取消不保留进度，网络与 HTTP 失败可续传', () => {
    expect(isResumableDownloadError(networkError())).toBe(true);
    expect(
      isResumableDownloadError(
        new UpdateDownloadError('下载服务器暂时不可用（502）', 'DOWNLOAD_HTTP_FAILED'),
      ),
    ).toBe(true);
    expect(
      isResumableDownloadError(
        new UpdateDownloadError('已取消下载', 'DOWNLOAD_CANCELLED'),
      ),
    ).toBe(false);
    expect(
      isResumableDownloadError(
        new UpdateDownloadError('更新地址无效，仅支持 HTTPS 下载', 'DOWNLOAD_FAILED'),
      ),
    ).toBe(false);
    expect(
      isResumableDownloadError(
        new UpdateDownloadError('已拒绝安装', 'DOWNLOAD_INVALID_ARCHIVE'),
      ),
    ).toBe(false);
    expect(isResumableDownloadError(new Error('无法连接下载服务器'))).toBe(true);
  });

  test('errorText 使用 fallback 处理非 Error', () => {
    expect(errorText(new Error('boom'), 'fallback')).toBe('boom');
    expect(errorText(null, 'fallback')).toBe('fallback');
    expect(errorText({}, 'fallback')).toBe('fallback');
  });
});

describe('runDownloadCandidates 多源回退', () => {
  test('首个源成功：传 resume=true 与 expectedVersionName，并调用 onDownloaded', async () => {
    const result = okResult();
    const download = jest.fn(async () => result);
    const { discard, isCurrent, onDownloaded } = noopCallbacks();
    const onAttemptStart = jest.fn();

    const outcome = await runDownloadCandidates({
      candidates: CANDIDATES,
      expectedVersion: '1.2.0',
      fallbackError: '下载更新失败，请检查网络后重试',
      download,
      discard,
      isCurrent,
      onAttemptStart,
      onDownloaded,
    });

    expect(outcome).toEqual({ status: 'success' });
    expect(download).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledWith(CANDIDATES[0], {
      resume: true,
      expectedVersionName: '1.2.0',
    });
    expect(onAttemptStart).toHaveBeenCalledWith(CANDIDATES[0], 0, {
      resume: true,
    });
    expect(onDownloaded).toHaveBeenCalledWith(result);
    expect(discard).not.toHaveBeenCalled();
  });

  test('网络失败后切换下一个源并带 resume=true 续传', async () => {
    const result = okResult();
    const opts: AttemptDownloadOptions[] = [];
    const download = jest
      .fn()
      .mockImplementationOnce(async (_c, o: AttemptDownloadOptions) => {
        opts.push(o);
        throw networkError();
      })
      .mockImplementationOnce(async (_c, o: AttemptDownloadOptions) => {
        opts.push(o);
        return result;
      });
    const { discard, isCurrent, onDownloaded } = noopCallbacks();
    const onAttemptStart = jest.fn();
    const onAttemptFailure = jest.fn();

    const outcome = await runDownloadCandidates({
      candidates: CANDIDATES,
      expectedVersion: '1.2.0',
      fallbackError: '下载更新失败，请检查网络后重试',
      download,
      discard,
      isCurrent,
      onAttemptStart,
      onAttemptFailure,
      onDownloaded,
    });

    expect(outcome).toEqual({ status: 'success' });
    expect(download).toHaveBeenCalledTimes(2);
    expect(opts).toEqual([
      { resume: true, expectedVersionName: '1.2.0' },
      { resume: true, expectedVersionName: '1.2.0' },
    ]);
    expect(onAttemptStart.mock.calls).toEqual([
      [CANDIDATES[0], 0, { resume: true }],
      [CANDIDATES[1], 1, { resume: true }],
    ]);
    expect(onAttemptFailure).toHaveBeenCalledTimes(1);
    expect(onAttemptFailure.mock.calls[0][1]).toBeInstanceOf(Error);
    expect(onAttemptFailure.mock.calls[0][2]).toEqual({
      integrity: false,
      keepPartial: true,
      resumeRequested: true,
    });
    expect(onDownloaded).toHaveBeenCalledTimes(1);
    expect(discard).not.toHaveBeenCalled();
  });

  test('校验失败后切换下一个源，以 resume=false 全量重新下载', async () => {
    const result = okResult();
    const opts: AttemptDownloadOptions[] = [];
    const download = jest
      .fn()
      .mockImplementationOnce(async (_c, o: AttemptDownloadOptions) => {
        opts.push(o);
        throw new UpdateDownloadError(
          '安装包签名与当前应用不一致，已拒绝安装',
          'DOWNLOAD_INVALID_ARCHIVE',
        );
      })
      .mockImplementationOnce(async (_c, o: AttemptDownloadOptions) => {
        opts.push(o);
        return result;
      });
    const { discard, isCurrent, onDownloaded } = noopCallbacks();
    const onAttemptFailure = jest.fn();

    const outcome = await runDownloadCandidates({
      candidates: CANDIDATES,
      expectedVersion: '1.2.0',
      fallbackError: '下载更新失败，请检查网络后重试',
      download,
      discard,
      isCurrent,
      onAttemptFailure,
      onDownloaded,
    });

    expect(outcome).toEqual({ status: 'success' });
    expect(opts.map(o => o.resume)).toEqual([true, false]);
    expect(onAttemptFailure.mock.calls[0][2]).toEqual({
      integrity: true,
      keepPartial: false,
      resumeRequested: true,
    });
    expect(onDownloaded).toHaveBeenCalledWith(result);
  });

  test('校验错误优先展示，并注明已尝试的更新源数量', async () => {
    const download = jest
      .fn()
      .mockRejectedValueOnce(
        new UpdateDownloadError(
          '安装包签名与当前应用不一致，已拒绝安装',
          'DOWNLOAD_INVALID_ARCHIVE',
        ),
      )
      .mockRejectedValueOnce(networkError());
    const { discard, isCurrent, onDownloaded } = noopCallbacks();

    const outcome = await runDownloadCandidates({
      candidates: CANDIDATES,
      expectedVersion: '1.2.0',
      fallbackError: '下载更新失败，请检查网络后重试',
      download,
      discard,
      isCurrent,
      onDownloaded,
    });

    expect(outcome).toEqual({
      status: 'error',
      error: '安装包签名与当前应用不一致，已拒绝安装（已尝试 2 个更新源）',
      resumable: true,
      integrity: true,
      tried: 2,
    });
    expect(download).toHaveBeenCalledTimes(2);
    expect(onDownloaded).not.toHaveBeenCalled();
  });

  test('全部网络失败：保留可续传标记并注明已尝试源数量', async () => {
    const download = jest.fn().mockRejectedValue(networkError());
    const { discard, isCurrent, onDownloaded } = noopCallbacks();

    const outcome = await runDownloadCandidates({
      candidates: CANDIDATES,
      expectedVersion: '1.2.0',
      fallbackError: '下载更新失败，请检查网络后重试',
      download,
      discard,
      isCurrent,
      onDownloaded,
    });

    expect(outcome).toEqual({
      status: 'error',
      error: '下载超时，请检查网络后重试（已尝试 2 个更新源）',
      resumable: true,
      integrity: false,
      tried: 2,
    });
    expect(download).toHaveBeenCalledTimes(2);
  });

  test('单源失败：不追加「已尝试 N 个更新源」后缀', async () => {
    const download = jest.fn().mockRejectedValue(networkError());
    const { discard, isCurrent, onDownloaded } = noopCallbacks();

    const outcome = await runDownloadCandidates({
      candidates: [CANDIDATES[1]],
      expectedVersion: '1.2.0',
      fallbackError: '下载更新失败，请检查网络后重试',
      download,
      discard,
      isCurrent,
      onDownloaded,
    });

    expect(outcome).toEqual({
      status: 'error',
      error: '下载超时，请检查网络后重试',
      resumable: true,
      integrity: false,
      tried: 1,
    });
    expect(outcome.error).not.toContain('已尝试');
  });

  test('没有保留任何进度（地址无效等）时 resumable=false，并使用 fallback 文案', async () => {
    const download = jest
      .fn()
      .mockRejectedValue(
        new UpdateDownloadError('更新地址无效，仅支持 HTTPS 下载', 'DOWNLOAD_FAILED'),
      );
    const { discard, isCurrent, onDownloaded } = noopCallbacks();

    const outcome = await runDownloadCandidates({
      candidates: [CANDIDATES[0]],
      expectedVersion: '1.2.0',
      fallbackError: '下载更新失败，请检查网络后重试',
      download,
      discard,
      isCurrent,
      onDownloaded,
    });

    expect(outcome.status).toBe('error');
    expect(outcome.resumable).toBe(false);
    expect(outcome.error).toBe('更新地址无效，仅支持 HTTPS 下载');
  });

  test('JS 二次校验 versionName 不一致：清理安装包、视为校验失败并继续下一个源（全量）', async () => {
    const opts: AttemptDownloadOptions[] = [];
    const download = jest
      .fn()
      .mockImplementationOnce(async (_c, o: AttemptDownloadOptions) => {
        opts.push(o);
        return okResult('1.2.0');
      })
      .mockImplementationOnce(async (_c, o: AttemptDownloadOptions) => {
        opts.push(o);
        return okResult('1.3.0');
      });
    const discard = jest.fn(async () => {});
    const onDownloaded = jest.fn();
    const onAttemptFailure = jest.fn();

    const outcome = await runDownloadCandidates({
      candidates: CANDIDATES,
      expectedVersion: '1.3.0',
      fallbackError: '下载更新失败，请检查网络后重试',
      download,
      discard,
      isCurrent: () => true,
      onAttemptFailure,
      onDownloaded,
    });

    expect(outcome).toEqual({ status: 'success' });
    expect(discard).toHaveBeenCalledTimes(1);
    expect(opts.map(o => o.resume)).toEqual([true, false]);
    expect(onAttemptFailure.mock.calls[0][2]).toEqual({
      integrity: true,
      keepPartial: false,
      resumeRequested: true,
    });
    expect(onDownloaded).toHaveBeenCalledTimes(1);
    expect(onDownloaded).toHaveBeenCalledWith(okResult('1.3.0'));
  });

  test('JS 二次校验 versionName 不一致且没有下一个源：提示版本不一致并清理', async () => {
    const download = jest.fn().mockResolvedValue(okResult('1.2.0'));
    const discard = jest.fn(async () => {});
    const onDownloaded = jest.fn();

    const outcome = await runDownloadCandidates({
      candidates: [CANDIDATES[0]],
      expectedVersion: '1.3.0',
      fallbackError: '下载更新失败，请检查网络后重试',
      download,
      discard,
      isCurrent: () => true,
      onDownloaded,
    });

    expect(outcome.status).toBe('error');
    expect(outcome.error).toBe('安装包版本 v1.2.0 与发布版本 v1.3.0 不一致');
    expect(outcome.integrity).toBe(true);
    expect(outcome.resumable).toBe(false);
    expect(discard).toHaveBeenCalledTimes(1);
    expect(onDownloaded).not.toHaveBeenCalled();
  });

  test('无法读取安装包版本信息：按校验失败处理且不调起安装', async () => {
    const download = jest.fn().mockResolvedValue(okResult('  '));
    const { discard, isCurrent, onDownloaded } = noopCallbacks();

    const outcome = await runDownloadCandidates({
      candidates: [CANDIDATES[0]],
      expectedVersion: '1.2.0',
      fallbackError: '下载更新失败，请检查网络后重试',
      download,
      discard,
      isCurrent,
      onDownloaded,
    });

    expect(outcome.status).toBe('error');
    expect(outcome.error).toBe('无法读取安装包版本信息');
    expect(outcome.integrity).toBe(true);
    expect(onDownloaded).not.toHaveBeenCalled();
  });
});

describe('runDownloadCandidates 取消与失效', () => {
  test('下载请求返回时已取消：直接返回 cancelled，不再尝试后续源', async () => {
    let current = true;
    const download = jest.fn(async () => {
      current = false;
      throw new UpdateDownloadError('已取消下载', 'DOWNLOAD_CANCELLED');
    });
    const { discard, onDownloaded } = noopCallbacks();

    const outcome = await runDownloadCandidates({
      candidates: CANDIDATES,
      expectedVersion: '1.2.0',
      fallbackError: '下载更新失败，请检查网络后重试',
      download,
      discard,
      isCurrent: () => current,
      onDownloaded,
    });

    expect(outcome).toEqual({ status: 'cancelled' });
    expect(download).toHaveBeenCalledTimes(1);
    expect(onDownloaded).not.toHaveBeenCalled();
  });

  test('下载成功但已取消：不校验、不调起安装', async () => {
    let current = true;
    const download = jest.fn(async () => {
      current = false;
      return okResult('1.2.0');
    });
    const { discard, onDownloaded } = noopCallbacks();

    const outcome = await runDownloadCandidates({
      candidates: CANDIDATES,
      expectedVersion: '1.2.0',
      fallbackError: '下载更新失败，请检查网络后重试',
      download,
      discard,
      isCurrent: () => current,
      onDownloaded,
    });

    expect(outcome).toEqual({ status: 'cancelled' });
    expect(onDownloaded).not.toHaveBeenCalled();
  });

  test('失败回调中取消：循环在下一个候选前停止', async () => {
    let current = true;
    const download = jest.fn().mockRejectedValue(networkError());
    const { discard, onDownloaded } = noopCallbacks();
    const onAttemptFailure = jest.fn(() => {
      current = false;
    });

    const outcome = await runDownloadCandidates({
      candidates: CANDIDATES,
      expectedVersion: '1.2.0',
      fallbackError: '下载更新失败，请检查网络后重试',
      download,
      discard,
      isCurrent: () => current,
      onAttemptFailure,
      onDownloaded,
    });

    expect(outcome).toEqual({ status: 'cancelled' });
    expect(download).toHaveBeenCalledTimes(1);
    expect(onAttemptFailure).toHaveBeenCalledTimes(1);
    expect(onDownloaded).not.toHaveBeenCalled();
  });
});
