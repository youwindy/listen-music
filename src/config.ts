/**
 * 应用级配置。
 */

/**
 * 接口通道：
 * - auto：歌单 / 榜单 / 播放地址优先 Meting API（未冷却时），失败回退 QQ / 网易云直连；
 *   搜索优先 QQ 音乐接口，失败时回退网易云公开接口；全部失败或无结果时用 B 站搜索兜底；
 *   播放地址最终仍拿不到时用 B 站同名音频兜底
 * - meting：歌单 / 播放 / 歌词 / 封面优先 Meting API，失败回退原平台直连与 B 站同名兜底；
 *   搜索走 QQ → 网易云 → B 站搜索兜底（Meting 实例不提供搜索）
 * - qq：仅使用 QQ 音乐接口（搜索 / 歌单 / 播放 / 歌词 / 热歌榜）
 * - netease：直接请求网易云公开接口
 * - bilibili：仅使用 B 站公开接口（视频搜索 + 音频流 + 同名歌词匹配）
 */
export type ProviderMode = 'auto' | 'qq' | 'netease' | 'bilibili' | 'meting';
export const DEFAULT_PROVIDER: ProviderMode = 'auto';

/**
 * Meting API 服务地址（Meting 接口约定：BASE?server=netease|tencent&type=...&id=...）。
 * 默认主地址支持网易云搜索 / 歌单 / 播放 / 歌词与封面直链；使用默认主地址时请求失败会自动尝试内置备用地址。
 * Release 包禁止明文 HTTP，地址统一要求 HTTPS（http:// 会被自动升级）。
 */
export const DEFAULT_METING_API = 'https://met.liiiu.cn/meting/api';

/** 默认 Meting 主地址失败时依次尝试的内置备用地址。 */
export const METING_API_FALLBACKS = ['https://api.injahow.cn/meting/'];

/** 公共接口会对默认 UA 返回 503，需要携带浏览器 UA。 */
export const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** 底部 Tab 栏基础高度（不含安全区）。 */
export const TAB_BAR_HEIGHT = 58;

/** QQ 热歌榜的虚拟歌单 ID（由 qq.getHotChart 提供数据）。 */
export const QQ_HOT_CHART_ID = 'qq_hot';

export interface ChartDef {
  id: string;
  name: string;
  desc: string;
  color: string;
  glyph: string;
}

/** 网易云公开榜单目录（固定使用网易云公开接口加载与播放）。 */
export const CHARTS: ChartDef[] = [
  { id: '3778678', name: '热歌榜', desc: '全站最热单曲', color: '#FF6B6B', glyph: '热' },
  { id: '3779629', name: '新歌榜', desc: '最新上架新歌', color: '#4ECDC4', glyph: '新' },
  { id: '19723756', name: '飙升榜', desc: '近期飙升最快', color: '#FFB454', glyph: '升' },
  { id: '2884035', name: '原创榜', desc: '原创音乐人', color: '#A78BFA', glyph: '原' },
  { id: '991319590', name: '说唱榜', desc: '中文说唱', color: '#60A5FA', glyph: '说' },
  { id: '1978921795', name: '电音榜', desc: '电子舞曲', color: '#F472B6', glyph: '电' },
];

/** QQ 音乐热歌榜入口（数据由 src/api/qq.ts 的 getHotChart 提供）。 */
export const QQ_HOT_CHART: ChartDef = {
  id: QQ_HOT_CHART_ID,
  name: 'QQ 热歌榜',
  desc: 'QQ 音乐最新热歌',
  color: '#31C27C',
  glyph: 'Q',
};

/** 搜索页的热门推荐词。 */
export const HOT_KEYWORDS = [
  '周杰伦',
  '林俊杰',
  '邓紫棋',
  '陈奕迅',
  '薛之谦',
  '毛不易',
  '告五人',
  '周深',
];

/**
 * 应用版本号（需与 android/app/build.gradle 的 versionName、package.json 的 version 保持一致；
 * 运行时优先以原生 PackageInfo.versionName 为准）。
 */
export const APP_VERSION = '1.7.3';

/** 更新源策略：mirror=镜像优先，auto=官方优先失败走镜像，official=仅官方。 */
export type UpdateSourceMode = 'mirror' | 'auto' | 'official';
export const DEFAULT_UPDATE_SOURCE: UpdateSourceMode = 'mirror';

/** GitHub 仓库：应用内更新读取其最新 Release。 */
export const GITHUB_REPO = 'youwindy/listen-music';
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_REPO}`;
export const RELEASES_URL = `${GITHUB_REPO_URL}/releases`;
export const LATEST_RELEASE_API_URL = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
export const RELEASES_ATOM_URL = `${GITHUB_REPO_URL}/releases.atom`;
export const UPDATE_USER_AGENT = 'listen-music-android';

/**
 * 内置 GitHub 镜像前缀（前缀式代理：镜像地址 + 完整 GitHub 原始链接）。
 * 公共镜像可能随时间失效，集中在此处便于后续版本替换；用户也可在设置页填写自定义镜像。
 */
export const GITHUB_MIRROR_PREFIXES = [
  'https://gh-proxy.org/',
  'https://gh-proxy.com/',
  'https://ghproxy.net/',
];
