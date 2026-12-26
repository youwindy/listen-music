import type { ApkInstallResult } from '../src/services/appUpdate';
import type { LatestRelease, UpdateCheckResult } from '../src/api/update';

const mockStorageGet = jest.fn<Promise<unknown>, [string]>();
const mockStorageSet = jest.fn<Promise<void>, [string, unknown]>();

const mockCheckForUpdate = jest.fn<
  Promise<UpdateCheckResult>,
  [string, unknown, AbortSignal?]
>();
const mockBuildDownloadCandidates = jest.fn();

const mockAddUpdateProgressListener = jest.fn(
  (_handler: (event: unknown) => void) => ({ remove: jest.fn() }),
);
const mockCanInstallPackages = jest.fn<Promise<boolean>, []>();
const mockCancelApkDownload = jest.fn<Promise<boolean>, []>();
const mockDownloadApk = jest.fn();
const mockGetAppVersionInfo = jest.fn<
  Promise<{ versionName: string; versionCode: number }>,
  []
>();
const mockInstallApk = jest.fn<Promise<ApkInstallResult>, [string]>();
const mockOpenInstallPermissionSettings = jest.fn<Promise<boolean>, []>();
const mockPruneUpdateFiles = jest.fn<Promise<boolean>, [string | null]>();

jest.mock('../src/services/storage', () => ({
  storageGet: (...args: [string]) => mockStorageGet(...args),
  storageSet: (...args: [string, unknown]) => mockStorageSet(...args),
}));

jest.mock('../src/api/update', () => {
  const actual = jest.requireActual('../src/api/update');
  return {
    ...actual,
    checkForUpdate: (...args: [string, unknown, AbortSignal?]) =>
      mockCheckForUpdate(...args),
    buildDownloadCandidates: (...args: unknown[]) =>
      mockBuildDownloadCandidates(...args),
  };
});

jest.mock('../src/services/appUpdate', () => ({
  addUpdateProgressListener: (handler: (event: unknown) => void) =>
    mockAddUpdateProgressListener(handler),
  canInstallPackages: () => mockCanInstallPackages(),
  cancelApkDownload: () => mockCancelApkDownload(),
  downloadApk: (...args: unknown[]) => mockDownloadApk(...args),
  getAppVersionInfo: () => mockGetAppVersionInfo(),
  installApk: (path: string) => mockInstallApk(path),
  openInstallPermissionSettings: () => mockOpenInstallPermissionSettings(),
  pruneUpdateFiles: (keep: string | null) => mockPruneUpdateFiles(keep),
}));

const UPDATE_KEY = 'listenmusic.update.v1';
const BASE_TIME = new Date('2026-01-01T00:00:00.000Z').getTime();
const APK_NAME = 'listen-music-v1.3.0.apk';

type UpdateStore = typeof import('../src/store/updateStore')['useUpdateStore'];

let useUpdateStore: UpdateStore;

function makeLatest(
  version = '1.3.0',
  withApk = true,
): LatestRelease {
  return {
    tagName: `v${version}`,
    version,
    name: `听歌 v${version}`,
    notes: '',
    htmlUrl: `https://github.com/youwindy/listen-music/releases/tag/v${version}`,
    publishedAt: '2026-12-27T00:00:00Z',
    apk: withApk
      ? {
          name: `listen-music-v${version}.apk`,
          downloadUrl: `https://github.com/youwindy/listen-music/releases/download/v${version}/listen-music-v${version}.apk`,
          size: 10_000_000,
        }
      : null,
  };
}

function makeResult(
  options: {
    version?: string;
    newer?: boolean;
    withApk?: boolean;
    sourceLabel?: string;
  } = {},
): UpdateCheckResult {
  const version = options.version ?? '1.3.0';
  const newer = options.newer ?? true;
  const withApk = options.withApk ?? true;
  const latest = makeLatest(version, withApk);
  return {
    currentVersion: '1.2.0',
    latest,
    newer,
    hasUpdate: newer && withApk,
    via: 'official',
    sourceLabel: options.sourceLabel ?? 'GitHub 官方',
  };
}

function store() {
  return useUpdateStore.getState();
}

async function loadStore(persisted: unknown = null) {
  jest.resetModules();
  useUpdateStore = require('../src/store/updateStore').useUpdateStore;
  mockStorageGet.mockImplementation(async (key: string) =>
    key === UPDATE_KEY ? persisted : null,
  );
  mockGetAppVersionInfo.mockResolvedValue({
    versionName: '1.2.0',
    versionCode: 4,
  });
  await useUpdateStore.getState().hydrate();
}

/** 模拟冷启动重新加载模块（模块级冷却时间 / 状态归零），再执行 hydrate */
async function reloadStore(persisted: unknown = null) {
  await loadStore(persisted);
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(BASE_TIME);
  mockStorageGet.mockReset().mockResolvedValue(null);
  mockStorageSet.mockReset().mockResolvedValue(undefined);
  mockCheckForUpdate.mockReset();
  mockBuildDownloadCandidates.mockReset();
  mockAddUpdateProgressListener.mockClear();
  mockCanInstallPackages.mockReset();
  mockCancelApkDownload.mockReset();
  mockDownloadApk.mockReset();
  mockGetAppVersionInfo.mockReset();
  mockInstallApk.mockReset();
  mockOpenInstallPermissionSettings.mockReset().mockResolvedValue(true);
  mockPruneUpdateFiles.mockReset().mockResolvedValue(true);
});

afterEach(() => {
  jest.useRealTimers();
});

describe('hydrate', () => {
  test('读取持久化的跳过版本并同步原生版本信息', async () => {
    await loadStore({ skippedVersion: '1.3.0' });
    expect(store().hydrated).toBe(true);
    expect(store().skippedVersion).toBe('1.3.0');
    expect(store().snoozedVersion).toBeNull();
    expect(store().currentVersion).toBe('1.2.0');
    expect(store().versionCode).toBe(4);
  });

  test('持久化数据缺失或字段非法时跳过版本为空', async () => {
    await loadStore({ skippedVersion: 123 });
    expect(store().skippedVersion).toBeNull();
    await reloadStore(null);
    expect(store().skippedVersion).toBeNull();
  });
});

describe('checkAuto', () => {
  test('发现有 APK 的新版本时弹窗，并按目标 APK 名保留 .part 清理其余文件', async () => {
    await loadStore();
    const result = makeResult();
    mockCheckForUpdate.mockResolvedValue(result);

    await store().checkAuto();

    expect(mockCheckForUpdate).toHaveBeenCalledTimes(1);
    expect(mockCheckForUpdate).toHaveBeenCalledWith('1.2.0', {
      sourceMode: 'mirror',
      customMirror: '',
    });
    expect(store().latest).toEqual(result.latest);
    expect(store().hasUpdate).toBe(true);
    expect(store().phase).toBe('prompt');
    expect(store().checking).toBe(false);
    expect(store().error).toBeNull();
    expect(mockPruneUpdateFiles).toHaveBeenCalledTimes(1);
    expect(mockPruneUpdateFiles).toHaveBeenCalledWith(APK_NAME);
  });

  test('没有新版本时不弹窗，并全量清理更新目录', async () => {
    await loadStore();
    mockCheckForUpdate.mockResolvedValue(
      makeResult({ newer: false, withApk: true }),
    );

    await store().checkAuto();

    expect(store().latest?.version).toBe('1.3.0');
    expect(store().hasUpdate).toBe(false);
    expect(store().phase).toBe('idle');
    expect(store().checking).toBe(false);
    expect(mockPruneUpdateFiles).toHaveBeenCalledWith(null);
  });

  test('有新版本但 Release 未附带 APK 时自动检查不弹窗，仍全量清理', async () => {
    await loadStore();
    mockCheckForUpdate.mockResolvedValue(makeResult({ withApk: false }));

    await store().checkAuto();

    expect(store().hasUpdate).toBe(false);
    expect(store().phase).toBe('idle');
    expect(mockPruneUpdateFiles).toHaveBeenCalledWith(null);
  });

  test('检查异常时静默失败，不弹窗也不清理文件', async () => {
    await loadStore();
    mockCheckForUpdate.mockRejectedValue(new Error('network down'));

    await expect(store().checkAuto()).resolves.toBeUndefined();

    expect(store().phase).toBe('idle');
    expect(store().checking).toBe(false);
    expect(store().error).toBeNull();
    expect(store().message).toBeNull();
    expect(store().latest).toBeNull();
    expect(mockPruneUpdateFiles).not.toHaveBeenCalled();
  });

  test('清理调用失败不影响弹窗结果', async () => {
    await loadStore();
    mockCheckForUpdate.mockResolvedValue(makeResult());
    mockPruneUpdateFiles.mockRejectedValue(new Error('io'));

    await store().checkAuto();

    expect(store().phase).toBe('prompt');
    expect(mockPruneUpdateFiles).toHaveBeenCalledTimes(1);
  });

  test('正在检查或当前不处于空闲阶段时自动检查直接忽略', async () => {
    await loadStore();
    useUpdateStore.setState({ checking: true });
    await store().checkAuto();
    expect(mockCheckForUpdate).not.toHaveBeenCalled();

    useUpdateStore.setState({ checking: false, phase: 'prompt' });
    await store().checkAuto();
    useUpdateStore.setState({ phase: 'error' });
    await store().checkAuto();
    useUpdateStore.setState({ phase: 'downloading' });
    await store().checkAuto();
    expect(mockCheckForUpdate).not.toHaveBeenCalled();
  });
});

describe('稍后提醒与跳过版本', () => {
  test('点「稍后」仅抑制本次运行内同一版本的自动弹窗，手动检查仍会提示', async () => {
    await loadStore();
    mockCheckForUpdate.mockResolvedValue(makeResult());
    await store().checkAuto();
    expect(store().phase).toBe('prompt');

    store().remindLater();
    expect(store().phase).toBe('idle');
    expect(store().snoozedVersion).toBe('1.3.0');
    // 稍后提醒不写入持久化跳过记录
    expect(mockStorageSet).not.toHaveBeenCalled();

    await store().checkAuto();
    expect(store().phase).toBe('idle');
    expect(store().snoozedVersion).toBe('1.3.0');
    expect(store().latest?.version).toBe('1.3.0');

    await store().checkManual();
    expect(store().phase).toBe('prompt');
    expect(store().snoozedVersion).toBeNull();
  });

  test('点「稍后」后出现更高版本，自动检查仍会弹窗并清除稍后标记', async () => {
    await loadStore();
    mockCheckForUpdate.mockResolvedValueOnce(makeResult({ version: '1.3.0' }));
    await store().checkAuto();
    store().remindLater();
    expect(store().snoozedVersion).toBe('1.3.0');

    mockCheckForUpdate.mockResolvedValueOnce(makeResult({ version: '1.4.0' }));
    await store().checkAuto();
    expect(store().phase).toBe('prompt');
    expect(store().latest?.version).toBe('1.4.0');
    expect(store().snoozedVersion).toBeNull();
    expect(mockPruneUpdateFiles).toHaveBeenLastCalledWith(
      'listen-music-v1.4.0.apk',
    );
  });

  test('「稍后」不跨进程：下次冷启动后自动检查仍会提醒同一版本', async () => {
    await loadStore();
    mockCheckForUpdate.mockResolvedValue(makeResult());
    await store().checkAuto();
    store().remindLater();
    expect(store().snoozedVersion).toBe('1.3.0');

    await reloadStore(null);
    expect(store().snoozedVersion).toBeNull();
    mockCheckForUpdate.mockResolvedValue(makeResult());
    await store().checkAuto();
    expect(store().phase).toBe('prompt');
  });

  test('跳过此版本会持久化记录并关闭弹窗', async () => {
    await loadStore();
    mockCheckForUpdate.mockResolvedValue(makeResult());
    await store().checkAuto();

    store().skipVersion();
    expect(mockStorageSet).toHaveBeenCalledWith(UPDATE_KEY, {
      skippedVersion: '1.3.0',
    });
    expect(store().skippedVersion).toBe('1.3.0');
    expect(store().snoozedVersion).toBeNull();
    expect(store().phase).toBe('idle');
    expect(store().message).toEqual({
      ok: true,
      text: '已跳过 v1.3.0，下次启动不再自动提醒',
    });
  });

  test('跳过后同一版本自动检查不再弹窗，手动检查与更高版本仍提示', async () => {
    await loadStore();
    mockCheckForUpdate.mockResolvedValue(makeResult());
    await store().checkAuto();
    store().skipVersion();

    // 同一版本：自动检查不弹窗（清理仍保留目标 .part）
    mockPruneUpdateFiles.mockClear();
    await store().checkAuto();
    expect(store().phase).toBe('idle');
    expect(mockPruneUpdateFiles).toHaveBeenCalledWith(APK_NAME);

    // 手动检查仍会提示
    await store().checkManual();
    expect(store().phase).toBe('prompt');
    await store().closeModal();

    // 更高版本自动检查会提示，并清除稍后标记
    await store().checkAuto();
    store().remindLater();
    mockCheckForUpdate.mockResolvedValue(makeResult({ version: '1.4.0' }));
    await store().checkAuto();
    expect(store().phase).toBe('prompt');
    expect(store().latest?.version).toBe('1.4.0');
    expect(store().snoozedVersion).toBeNull();
    expect(store().skippedVersion).toBe('1.3.0');
  });

  test('跳过记录跨冷启动生效，同一版本不再自动弹窗', async () => {
    await loadStore();
    mockCheckForUpdate.mockResolvedValue(makeResult());
    await store().checkAuto();
    store().skipVersion();

    await reloadStore({ skippedVersion: '1.3.0' });
    expect(store().skippedVersion).toBe('1.3.0');
    mockCheckForUpdate.mockResolvedValue(makeResult());
    await store().checkAuto();
    expect(store().phase).toBe('idle');
  });

  test('不在提示阶段时「稍后 / 跳过」忽略', async () => {
    await loadStore();
    store().remindLater();
    store().skipVersion();
    expect(store().snoozedVersion).toBeNull();
    expect(store().skippedVersion).toBeNull();
    expect(mockStorageSet).not.toHaveBeenCalled();

    useUpdateStore.setState({ phase: 'prompt', latest: null });
    store().skipVersion();
    expect(mockStorageSet).not.toHaveBeenCalled();
    expect(store().phase).toBe('prompt');
  });
});

describe('checkManual', () => {
  test('手动检查有新版本时弹窗并清理更新目录', async () => {
    await loadStore();
    mockCheckForUpdate.mockResolvedValue(makeResult({ sourceLabel: '镜像 gh-proxy.org' }));

    await store().checkManual();

    expect(store().phase).toBe('prompt');
    expect(store().message).toBeNull();
    expect(store().error).toBeNull();
    expect(store().checking).toBe(false);
    expect(mockPruneUpdateFiles).toHaveBeenCalledWith(APK_NAME);
  });

  test('手动检查发现新版本但缺少 APK 时内联提示，不弹窗', async () => {
    await loadStore();
    mockCheckForUpdate.mockResolvedValue(
      makeResult({ version: '1.4.0', withApk: false }),
    );

    await store().checkManual();

    expect(store().phase).toBe('idle');
    expect(store().latest?.version).toBe('1.4.0');
    expect(store().hasUpdate).toBe(false);
    expect(store().message?.ok).toBe(false);
    expect(store().message?.text).toContain('v1.4.0');
    expect(store().message?.text).toContain('GitHub Releases');
    expect(mockPruneUpdateFiles).toHaveBeenCalledWith(null);
  });

  test('手动检查已是最新时内联提示当前版本与来源', async () => {
    await loadStore();
    mockCheckForUpdate.mockResolvedValue(
      makeResult({ newer: false, sourceLabel: '镜像 gh-proxy.org' }),
    );

    await store().checkManual();

    expect(store().phase).toBe('idle');
    expect(store().message).toEqual({
      ok: true,
      text: '当前已是最新版本 v1.2.0（更新源：镜像 gh-proxy.org）',
    });
    expect(mockPruneUpdateFiles).toHaveBeenCalledWith(null);
  });

  test('手动检查失败时内联显示错误并复位 checking，不清理文件', async () => {
    await loadStore();
    mockCheckForUpdate.mockRejectedValue(new Error('请求超时'));

    await store().checkManual();

    expect(store().phase).toBe('idle');
    expect(store().message).toEqual({ ok: false, text: '请求超时' });
    expect(store().checking).toBe(false);
    expect(mockPruneUpdateFiles).not.toHaveBeenCalled();

    mockCheckForUpdate.mockRejectedValueOnce('非错误对象');
    await store().checkManual();
    expect(store().message).toEqual({
      ok: false,
      text: '检查更新失败，请稍后重试',
    });
  });

  test('正在检查 / 下载 / 安装 / 错误阶段忽略手动检查，提示阶段可重新检查', async () => {
    await loadStore();
    useUpdateStore.setState({ checking: true });
    await store().checkManual();
    expect(mockCheckForUpdate).not.toHaveBeenCalled();

    useUpdateStore.setState({ checking: false, phase: 'downloading' });
    await store().checkManual();
    useUpdateStore.setState({ phase: 'permission' });
    await store().checkManual();
    useUpdateStore.setState({ phase: 'error' });
    await store().checkManual();
    expect(mockCheckForUpdate).not.toHaveBeenCalled();

    useUpdateStore.setState({ phase: 'prompt' });
    mockCheckForUpdate.mockResolvedValue(makeResult({ newer: false }));
    await store().checkManual();
    expect(mockCheckForUpdate).toHaveBeenCalledTimes(1);
    expect(store().message?.ok).toBe(true);
  });
});

describe('handleAppActive：安装权限返回', () => {
  /** 构造已经下载完成并停在等待授权阶段的 store */
  async function enterPermissionPhase() {
    await loadStore();
    useUpdateStore.setState({
      phase: 'permission',
      apkPath: '/data/user/0/com.listenmusic.app/files/updates/listen-music-v1.3.0.apk',
      latest: makeLatest(),
      hasUpdate: true,
    });
  }

  test('已授权时继续安装并进入安装中，不触发更新检查', async () => {
    await enterPermissionPhase();
    mockCanInstallPackages.mockResolvedValue(true);
    mockInstallApk.mockResolvedValue({ needsPermission: false, started: true });

    await store().handleAppActive(500);

    expect(mockInstallApk).toHaveBeenCalledWith(
      '/data/user/0/com.listenmusic.app/files/updates/listen-music-v1.3.0.apk',
    );
    expect(mockOpenInstallPermissionSettings).not.toHaveBeenCalled();
    expect(store().phase).toBe('installing');
    expect(store().error).toBeNull();
    expect(mockCheckForUpdate).not.toHaveBeenCalled();
  });

  test('仍未授权时保持等待并提示去设置允许', async () => {
    await enterPermissionPhase();
    mockCanInstallPackages.mockResolvedValue(false);

    await store().handleAppActive(500);

    expect(mockInstallApk).not.toHaveBeenCalled();
    expect(store().phase).toBe('permission');
    expect(store().error).toBe(
      '尚未授权「安装未知应用」，请点击「去设置」允许后返回',
    );
  });

  test('查询授权状态异常按未授权处理', async () => {
    await enterPermissionPhase();
    mockCanInstallPackages.mockRejectedValue(new Error('binder'));

    await store().handleAppActive(500);

    expect(store().phase).toBe('permission');
    expect(store().error).toBe(
      '尚未授权「安装未知应用」，请点击「去设置」允许后返回',
    );
  });

  test('系统安装器仍要求授权时跳转设置页并保持等待，之后返回可继续', async () => {
    await enterPermissionPhase();
    mockCanInstallPackages.mockResolvedValue(true);
    mockInstallApk.mockResolvedValueOnce({ needsPermission: true, started: false });

    await store().handleAppActive(500);
    expect(mockOpenInstallPermissionSettings).toHaveBeenCalledTimes(1);
    expect(store().phase).toBe('permission');
    expect(store().error).toBeNull();

    mockInstallApk.mockResolvedValueOnce({ needsPermission: false, started: true });
    await store().handleAppActive(500);
    expect(mockInstallApk).toHaveBeenCalledTimes(2);
    expect(store().phase).toBe('installing');
  });

  test('无法打开授权设置页时保留等待并给出错误提示', async () => {
    await enterPermissionPhase();
    mockCanInstallPackages.mockResolvedValue(true);
    mockInstallApk.mockResolvedValue({ needsPermission: true, started: false });
    mockOpenInstallPermissionSettings.mockResolvedValue(false);

    await store().handleAppActive(500);

    expect(store().phase).toBe('permission');
    expect(store().error).toContain('无法打开「安装未知应用」设置页');
  });

  test('安装器调起异常时进入错误阶段并保留原始错误信息', async () => {
    await enterPermissionPhase();
    mockCanInstallPackages.mockResolvedValue(true);
    mockInstallApk.mockRejectedValue(new Error('安装器不可用'));

    await store().handleAppActive(500);

    expect(store().phase).toBe('error');
    expect(store().error).toBe('安装器不可用');
  });

  test('等待授权阶段缺少安装包路径时不会继续安装也不会静默检查', async () => {
    await loadStore();
    useUpdateStore.setState({ phase: 'permission', apkPath: null });
    mockCheckForUpdate.mockResolvedValue(makeResult());

    await store().handleAppActive(120_000);

    expect(mockCanInstallPackages).not.toHaveBeenCalled();
    expect(mockInstallApk).not.toHaveBeenCalled();
    expect(mockCheckForUpdate).not.toHaveBeenCalled();
  });
});

describe('handleAppActive：回前台的静默复查', () => {
  test('后台停留不足 60 秒不复查', async () => {
    await loadStore();
    mockCheckForUpdate.mockResolvedValue(makeResult());

    await store().handleAppActive(59_999);

    expect(mockCheckForUpdate).not.toHaveBeenCalled();
    expect(store().phase).toBe('idle');
  });

  test('后台停留满 60 秒且冷却已过时静默检查并弹窗', async () => {
    await loadStore();
    mockCheckForUpdate.mockResolvedValue(makeResult());

    await store().handleAppActive(60_000);

    expect(mockCheckForUpdate).toHaveBeenCalledTimes(1);
    expect(store().phase).toBe('prompt');
    expect(store().latest?.version).toBe('1.3.0');
    expect(mockPruneUpdateFiles).toHaveBeenCalledWith(APK_NAME);
  });

  test('尚未 hydrate 时即使后台很久也不复查', async () => {
    jest.resetModules();
    useUpdateStore = require('../src/store/updateStore').useUpdateStore;
    mockCheckForUpdate.mockResolvedValue(makeResult());

    await store().handleAppActive(120_000);

    expect(store().hydrated).toBe(false);
    expect(mockCheckForUpdate).not.toHaveBeenCalled();
  });

  test('启动自动检查后 10 分钟内回前台不重复检查，满 10 分钟后恢复复查', async () => {
    await loadStore();
    mockCheckForUpdate.mockResolvedValue(makeResult({ newer: false }));
    await store().checkAuto();
    expect(mockCheckForUpdate).toHaveBeenCalledTimes(1);
    expect(store().phase).toBe('idle');

    await store().handleAppActive(60_000);
    expect(mockCheckForUpdate).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(9 * 60 * 1000 + 59 * 1000);
    await store().handleAppActive(60_000);
    expect(mockCheckForUpdate).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(1000);
    mockCheckForUpdate.mockResolvedValue(makeResult());
    await store().handleAppActive(60_000);
    expect(mockCheckForUpdate).toHaveBeenCalledTimes(2);
    expect(store().phase).toBe('prompt');
  });

  test('一次回前台复查后重新开始 10 分钟冷却', async () => {
    await loadStore();
    mockCheckForUpdate.mockResolvedValue(makeResult({ newer: false }));

    await store().handleAppActive(60_000);
    expect(mockCheckForUpdate).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(5 * 60 * 1000);
    await store().handleAppActive(10 * 60 * 1000);
    expect(mockCheckForUpdate).toHaveBeenCalledTimes(1);
  });

  test('非空闲 / 正在检查 / 弹窗或错误流程中不被后台复查打扰', async () => {
    await loadStore();
    mockCheckForUpdate.mockResolvedValue(makeResult());

    for (const phase of [
      'prompt',
      'downloading',
      'installing',
      'error',
    ] as const) {
      useUpdateStore.setState({ phase });
      await store().handleAppActive(120_000);
      expect(mockCheckForUpdate).not.toHaveBeenCalled();
    }

    useUpdateStore.setState({ phase: 'idle', checking: true });
    await store().handleAppActive(120_000);
    expect(mockCheckForUpdate).not.toHaveBeenCalled();
  });

  test('静默复查失败保持空闲且不提示错误', async () => {
    await loadStore();
    mockCheckForUpdate.mockRejectedValue(new Error('offline'));

    await store().handleAppActive(60_000);

    expect(mockCheckForUpdate).toHaveBeenCalledTimes(1);
    expect(store().phase).toBe('idle');
    expect(store().checking).toBe(false);
    expect(store().error).toBeNull();
    expect(store().message).toBeNull();
  });

  test('退回后台前的「稍后」在回前台复查时仍抑制同一版本', async () => {
    await loadStore();
    mockCheckForUpdate.mockResolvedValue(makeResult());
    await store().handleAppActive(60_000);
    expect(store().phase).toBe('prompt');

    store().closeModal();
    // 手动检查后点稍后
    await store().checkManual();
    store().remindLater();
    expect(store().snoozedVersion).toBe('1.3.0');

    jest.advanceTimersByTime(11 * 60 * 1000);
    await store().handleAppActive(60_000);
    expect(store().phase).toBe('idle');
    expect(store().snoozedVersion).toBe('1.3.0');
  });

  test('下载进度事件仅在下载中更新进度', async () => {
    await loadStore();
    const handler = mockAddUpdateProgressListener.mock.calls[0][0];

    // 非下载阶段忽略
    useUpdateStore.setState({ phase: 'idle', downloaded: 0, total: 0, percent: 0 });
    handler({ type: 'progress', downloaded: 100, total: 400, percent: 25 });
    expect(store().downloaded).toBe(0);

    useUpdateStore.setState({ phase: 'downloading', downloaded: 0, total: 0, percent: 0 });
    handler({ type: 'progress', downloaded: 100, total: 400, percent: -1 });
    expect(store().downloaded).toBe(100);
    expect(store().total).toBe(400);
    expect(store().percent).toBe(25);

    handler({ type: 'progress', downloaded: 200, total: 0, percent: -1 });
    expect(store().downloaded).toBe(200);
    expect(store().total).toBe(400);
    expect(store().percent).toBe(50);

    handler({ type: 'progress', downloaded: -5, total: 400, percent: 150 });
    expect(store().downloaded).toBe(0);
    expect(store().percent).toBe(100);

    handler({ type: 'progress', downloaded: 50, total: 400, percent: -20 });
    expect(store().total).toBe(400);
    expect(store().percent).toBe(13);
  });
});
