# 听歌（ListenMusic）

基于 React Native 0.89 的个人自用 Android 音乐播放器。歌曲搜索 / 榜单 / 歌单 / 歌词 / 播放地址全部来自公开接口（QQ 音乐、网易云音乐、B 站公开匿名接口），仅供个人学习与自用。

- GitHub 仓库：<https://github.com/youwindy/listen-music>
- 下载最新版：<https://github.com/youwindy/listen-music/releases/latest>
- 应用名：**听歌** ｜ 包名：`com.listenmusic.app` ｜ React Native 注册名：`ListenMusic`
- 当前版本：**v1.6.1**（`versionCode 9`），[Release v1.6.1](https://github.com/youwindy/listen-music/releases/tag/v1.6.1)
- 构建产物：`android/app/build/outputs/apk/release/app-release.apk`

## 功能

- **发现**：排行榜（自动 / QQ 模式下含「QQ 热歌榜」，以及网易云热歌榜 / 新歌榜 / 飙升榜 / 原创榜 / 说唱榜 / 电音榜）、歌单链接 / 分享文案 / 短链 / 纯数字 ID 解析（支持网易云与 QQ 音乐）
- **歌单保存与管理**：歌单页可「☆ 保存歌单 / ★ 已保存」切换；「我的 - 歌单」中查看已保存的歌单（本地快照，离线可打开列表直接播放）、点击「＋ 添加歌单」去解析新歌单、点击「删除」或长按确认后移除
- **搜索**：热门关键词、搜索历史（仅搜索页展示：点击词条搜索、长按删除单条、右上角清空）、分页加载更多（QQ / B 站每页 20 条，B 站最多 50 页）；点击歌曲会保留当前播放列表并插入到当前曲目之后立即播放（已在列表中则直接切过去，队列为空时才以该曲新建）
- **B 站音乐来源**：设置可选「仅 B 站」，搜索 B 站视频并播放其音轨（纯音频优先，失败回退 MP4）；歌词自动从视频标题提取歌名并匹配网易云同名歌词；「自动」模式下 QQ / 网易云无可用地址的歌曲自动用 B 站同名音频兜底播放
- **播放**：播放页（封面 / 进度拖动 / 上一首 / 下一首 / 播放暂停 / 列表循环 / 单曲循环 / 随机 / 顺序）、滚动歌词（点击「词」切换）、睡眠定时（15 / 30 / 45 / 60 分钟倒计时或「播完当前曲」；到点自动暂停并提示，已手动暂停时仅清除定时）、播放倍速（0.75x / 1.0x / 1.25x / 1.5x / 2.0x，原生变速保持音调，切歌 / 重试 / 服务重建后沿用）、收藏；进度条与主控制行之间的工具行实时显示定时剩余时间与当前倍速，非默认状态高亮
- **歌词体验**：歌词模式底部紧凑工具条支持四档字号（小 / 标准 / 大 / 特大，默认标准并持久化）、翻译歌词（接口提供译文时默认展示双语，可点击「译」关闭并持久化）、偏移微调（`-0.5s` / 当前值 / `+0.5s`，范围 `-5.0s ~ +5.0s`，点击当前值归零，正偏移表示歌词延后出现，按曲目持久化保存）；译文按时间戳最近匹配（容差 0.2s）合并在原文行下方，以更小字号与次级颜色展示；歌词行高自适应并根据高亮行位置居中滚动；时间轴歌词行可点击跳转到该句（自动换算当前偏移并夹取在 `[0, 时长]` 内，播放 / 暂停状态不变，纯文本歌词不可点）；手动拖动歌词后暂停自动跟随，松手 3 秒后恢复，点歌词行或切歌立即恢复跟随
- **仅本次运行的状态**：睡眠定时与播放倍速不写入会话，冷启动恢复为无定时、`1.0x`；歌词字号与翻译开关保存在设置中，歌词偏移按曲目保存在本地曲库数据中，均跨重启保留
- **播放列表**：播放页右上角「☰ 数量」进入当前播放队列：查看队列、点歌切换播放、移除单曲（移除当前曲自动接着播下一首）、清空队列；每行新增「⋯」队列整理弹层——「下一首播放」「上移」「下移」，调整顺序时当前播放曲目不中断、不重新解析地址并随会话保存；随机播放中禁用「下一首播放」，首尾禁用上移 / 下移，当前为末曲仅在列表循环下可排到队首，单曲 / 当前曲 / 仅一首 / 已是下一首时置灰并显示原因；搜索、收藏、最近播放等散列表点单曲不会覆盖现有队列（插入到当前曲目之后并播放），歌单页「播放全部 / 点歌」则把队列替换为整个歌单
- **收藏**：在「我的 - 收藏」中以歌单样式展示（封面、「我的收藏」、共 N 首、「▶ 播放全部」按钮）；支持本地搜索歌名 / 歌手 / 专辑（忽略大小写与首尾空格，不请求网络）、按「最近收藏 / 歌名 / 歌手」排序（排序偏好持久化）；「整理」进入多选模式，支持全选当前筛选结果 / 取消全选与确认后批量取消收藏（仅写回存储一次）；「播放全部」按当前搜索与排序后的可见列表从第一首替换当前队列；非编辑状态下点单曲仍按散列表规则插入当前队列，每行 ♥ 可取消收藏
- **播放会话保存与续播**：当前队列、曲目、进度、时长、循环 / 随机模式自动保存在本机；下次冷启动 App 恢复为暂停态（显示上次歌曲与进度，不自动播放），按播放键后重新解析地址并从上次进度继续播放；切后台时立即保存一次，清空队列（或移除最后一项）会立即删除持久化会话，不再等防抖写入，清空后不再恢复
- **迷你播放条**：全局悬浮，显示封面、歌名、歌手、暂停 / 继续、下一首
- **后台播放**：原生 `MusicPlaybackService` 前台服务内置 `ExoPlayer`（media3），支持后台 / 息屏连续播放、音频焦点与耳机拔出暂停、WakeLock / WifiLock；切歌 / 停止 / 清空队列 / 手动重试时会作废在途的地址解析与报错重试请求（播放令牌 + 请求序号校验），旧地址返回后不会把已停止或已切换的歌曲重新拉起
- **通知栏 / 锁屏控制**：`MediaSessionCompat` + `MediaStyle` 通知，显示当前歌曲封面、歌名、歌手、进度条，支持上一首 / 播放暂停 / 下一首（与 App 内播放状态双向同步）；Android 13+ 系统媒体卡片与锁屏控制同样生效；获取播放地址失败时通知栏保留当前歌曲（暂停态 + 失败重试提示），点播放键会重新解析当前曲
- **后台切歌**：播放引擎完全运行在原生服务中，JS 只负责队列与播放地址解析；后台 / 息屏时通知栏点下一首会立即停掉上一首、通知切到新歌，并在后台完成地址解析后直接由原生播放新歌
- **应用内更新**：启动后按「更新源」静默检查 GitHub 最新 Release（默认镜像优先，内置 `gh-proxy.org` / `gh-proxy.com` / `ghproxy.net` 并支持设置页填写自定义镜像前缀；镜像 / 官方互为备份，检查与下载均支持）；检查更新并发探测镜像与官方（镜像优先带短宽限回退、API 失败或超时自动并发 `releases.atom`）；发现新版本弹窗展示更新日志（稍后 / 跳过此版本 / 立即更新）；「稍后」只在本次运行内抑制同一版本的自动弹窗（下次冷启动或更高版本仍会提醒），「跳过此版本」持久生效；每次检查成功后自动清理更新目录里的旧安装包与过期残片（仅保留当前可更新版本的 `.part` 以便续传）；从后台回到前台且后台停留 ≥60 秒、距上次自动检查 ≥10 分钟、处于空闲且未在检查时静默复查更新（不打扰下载 / 安装权限 / 错误弹窗）；应用内下载 APK（显示当前下载源与进度、可取消、失败自动切换源并断点续传）→ 校验包名 / 版本号 / 版本名 / 签名 → 调起系统安装器；Android 8+ 首次需允许「安装未知应用」，授权返回后自动继续安装；设置页「关于」可查看版本号并手动「检查更新」
- **图标**：深色圆角方形「听歌」图标（粉色音符 + 声波），含自适应图标（Android 8+）与各密度 PNG；通知栏 / 状态栏小图标使用与桌面图标一致的白色双八分音符多密度 PNG（`stat_notify_music`，透明背景，随系统状态栏着色；改用 PNG 位图与新的资源名 / 资源 ID，避免部分 ROM 的 SystemUI 解析 VectorDrawable 失败或缓存旧图标而回退显示系统默认机器人图标）
- **我的**：歌单（已保存歌单的查看 / 添加 / 删除）、收藏（歌单式页面，可搜索 / 排序 / 批量整理 / 播放全部）、最近播放；共三个分段，搜索历史不再放在「我的」中
- **设置**：接口通道（自动（QQ 优先 + B 站兜底）/ 仅 QQ 音乐 / 仅网易云公开接口 / 仅 B 站）、连通性测试、应用更新（更新源：镜像优先 / 自动 / 仅官方；自定义镜像前缀）、关于（版本号 / 检查更新 / GitHub 仓库链接）

## 应用内更新

实现在 `src/api/update.ts`（纯 TS 并发检查逻辑、镜像前缀与候选排序、Atom 解析）、`src/utils/updateDownload.ts`（下载多源回退 / 续传标记 / 错误归并的纯逻辑）、`src/services/appUpdate.ts`、`src/store/updateStore.ts`、`src/store/settingsStore.ts`（更新源设置）、`src/components/UpdateModal.tsx`、`src/screens/SettingsScreen.tsx` 与原生 `android/.../update/UpdateModule.kt`。

| 环节 | 说明 |
| --- | --- |
| 更新源策略 | 设置页「应用更新」可选 **镜像优先（默认）** / **自动** / **仅官方**，并可在「自定义镜像前缀」填写自己的前缀式代理（仅允许 `https://`，自动规范化末尾 `/`，留空只用内置镜像）。选择与自定义镜像即时生效并持久化在 `listenmusic.settings.v1` |
| 内置镜像 | `src/config.ts` 的 `GITHUB_MIRROR_PREFIXES`：`https://gh-proxy.org/`、`https://gh-proxy.com/`、`https://ghproxy.net/`（公共镜像可能随时间失效，集中在 config 中便于后续版本替换）；自定义镜像排在内置镜像之前并自动去重。镜像仅用于公开的更新检查与 APK 下载，不携带任何账号 / Token / Cookie |
| 检查接口 | 官方：`GET https://api.github.com/repos/youwindy/listen-music/releases/latest`（`Accept: application/vnd.github+json`、`X-GitHub-Api-Version: 2022-11-28`，匿名限额 60 次/小时/IP）；失败时回退 `https://github.com/youwindy/listen-music/releases.atom`（解析最新 entry 的 tag / 标题 / 更新说明，按发布约定生成 APK 地址）。镜像候选为 `<镜像前缀><完整 GitHub 地址>`；所有候选附带随机 `_=` 防缓存参数，避免公共镜像 / CDN 返回旧版本。每个来源先发 API，失败或超过 1.2 秒未返回时并发 Atom（组内对冲），整组共享 8 秒总超时且不重试。按策略并发探测：仅官方只查官方；自动 = 官方与镜像同时探测，官方成功立即返回、官方失败用最快镜像；镜像优先 = 镜像与官方同时探测，镜像先成功用镜像，官方先成功时再给镜像 2 秒宽限窗口（窗口内镜像成功仍用镜像，否则返回官方并中止镜像请求），官方失败则继续等镜像。官方 API 404 立即中止其他请求并提示尚未发布可用版本；404 / 403·429（限流）/ 超时 / 数据格式 / 网络错误转换为中文提示 |
| 版本比较 | `tag_name` 去掉前缀 `v` 后按数字段逐段比较（`1.10.0 > 1.9.0`、`1.2 == 1.2.0`），`-beta.1` 这类预发布版本低于同核心正式版；`versionName` 以原生 `PackageInfo` 为准，读取失败时回退 `APP_VERSION` |
| 自动检查 | `App.tsx` 等设置与更新存储恢复完成后延迟 1500ms 调 `checkAuto()`，网络失败静默忽略；有新版本且未被「跳过 / 稍后」时弹出更新弹窗（检查来源遵循当前更新源策略） |
| 回前台复查 | `App.tsx` 记录进入后台的时间；回到前台时，仅当后台停留 ≥60 秒（过滤权限页 / 安装器等短暂失焦）、距上次自动检查（启动或复查）≥10 分钟、`hydrated` 且 `phase === 'idle'` 且未在检查时，才静默调用 `checkAuto()`；下载中 / 等待安装权限 / 安装中 / 错误弹窗 / 提示弹窗均不打扰。等待安装权限时回前台仍优先走安装授权流程 |
| 稍后 / 跳过 | 「稍后」仅在本次运行内记录 `snoozedVersion`，同一版本的后续自动检查（含回前台复查）不再弹窗，手动「检查更新」、更高版本或下次冷启动后仍会提醒；「跳过此版本」把版本号写入 `AsyncStorage` 的 `listenmusic.update.v1`，之后自动检查不再对该版本弹窗，但设置页手动「检查更新」仍会提示，后续更高版本仍会提醒 |
| 更新目录清理 | 每次自动 / 手动检查**成功后**调用原生 `pruneUpdateFiles(keepPartFileName)`（单线程 IO 队列，与下载串行）：有新版本且附带 APK 时保留该资产同名 `.part` 供断点续传，删除旧安装包 / 其它版本 `.part` / 过期残片；无更新或无 APK 时传 `null` 全部清理。检查失败、下载 / 安装阶段不触发清理 |
| 下载 | 按更新源策略生成候选地址并逐个尝试：镜像优先 = 自定义 / 内置镜像 → 官方；自动 = 官方 → 镜像；仅官方 = 官方；候选 URL 附带随机防缓存参数。原生后台线程使用 `HttpURLConnection`，仅允许 HTTPS，手动跟随最多 6 次重定向（重定向目标也必须是 HTTPS），连接超时 8 秒、读取超时 15 秒，请求头 `Accept-Encoding: identity` 保证 Range 偏移准确；APK 保存到 `filesDir/updates/<asset>.apk`（无需存储权限）；进度通过 `ListenMusicUpdateEvent` 上报（约 200ms 或 1% 节流，含续传起点）。失败处理：网络 / HTTP 错误保留同名 `.part`，自动切换下一个候选时携带 `Range: bytes=<已下载>-` 续传（服务端返回 200 忽略 Range、416 或 `Content-Range` 不一致时自动回退全量重下；进程被杀后重新打开 App 再次下载同一版本也会复用 `.part` 续传）；校验失败删除文件后下一个候选全量重下；全部失败才提示错误（校验类错误优先展示，并注明已尝试的更新源数量与保留的已下载进度）。下载弹窗显示当前来源；取消下载立即终止、删除 `.part` 与半成品且不再尝试后续候选；失败后弹窗提供「继续下载」从断点续传 |
| 安装包校验 | 下载完成及 `installApk` 调起安装器前均校验：包名必须为 `com.listenmusic.app`、APK `versionCode` 必须高于当前安装版本、APK `versionName` 必须与 Release 版本一致（原生 `expectedVersionName` + JS 侧二次校验）、APK 签名证书 SHA-256 必须与当前应用一致（API 28+ 使用 `SigningInfo`，24–27 使用 `signatures`）。校验失败原生删除安装包（及 `.part`）并以 `DOWNLOAD_INVALID_ARCHIVE` 错误码返回，JS 继续尝试其他源；原生错误码区分 `DOWNLOAD_CANCELLED` / `DOWNLOAD_NETWORK_FAILED` / `DOWNLOAD_HTTP_FAILED` / `DOWNLOAD_INVALID_ARCHIVE`；镜像不可信，签名校验确保无法安装被篡改的包 |
| 安装 | 通过 `androidx.core.content.FileProvider`（authority `${applicationId}.fileprovider`，仅暴露 `filesDir/updates`）生成临时 URI 调起系统安装器（`ACTION_VIEW` + `application/vnd.android.package-archive`） |
| 安装权限 | Android 8+ 未允许「安装未知应用」时 `installApk` 返回 `needsPermission`，跳转 `ACTION_MANAGE_UNKNOWN_APP_SOURCES`；`AppState` 回到 `active` 后检查 `canRequestPackageInstalls()`，已授权则自动继续安装，否则在权限弹窗中提示 |
| 签名 | Release 包沿用仓库内的 `android/app/debug.keystore`（默认调试签名），保证后续版本能覆盖升级；若改用其他签名，安装器会提示签名不一致，需要先卸载旧版（会清空本地收藏 / 歌单 / 播放会话），应用内校验也会拒绝签名不一致的安装包 |
| 发布约定 | Release tag 形如 `v1.6.1`，资产名 `listen-music-v1.6.1.apk`（即 `listen-music-<tag>.apk`）；App 优先识别 Release 附件中第一个 HTTPS `.apk` 文件并以其 `browser_download_url` 下载；Atom 兜底时按上述资产名约定拼接下载地址 |

> 公共镜像的可用性 / 速度会随运营情况变化，失效时可在设置页切换为「自动 / 仅官方」或填写自定义镜像前缀；镜像中转方能观察更新请求与下载流量，因此应用会对下载的安装包强制校验签名与版本号，任何非官方签名的包都会被拒绝安装。

> 如未来把仓库改为私有，匿名 GitHub API / atom 将无法读取 Release，需要改用其他更新源或内置只读 Token（不推荐）。当前使用公开仓库 `youwindy/listen-music`。

## 接口通道

统一门面在 `src/api/index.ts`，按设置中的通道路由：

| 通道 | 说明 |
| --- | --- |
| `auto`（默认） | 搜索优先 QQ 音乐接口（单次 6s 超时、不重试）；失败后进入 5 分钟冷却并回退到网易云公开接口；QQ 首页返回空结果时用网易云再确认。QQ 歌曲播放：先试 QQ 官方匿名 vkey（免费曲目），再按 QQ 搜索上下文 / 网易云同名歌曲 / cyapi 详情依次兜底；QQ / 网易云最终仍无可用地址（VIP / 无版权 / 超时）时，自动用 B 站搜索「歌名 歌手」匹配同名视频并播放其音频 |
| `qq` | 仅使用 QQ 音乐接口（搜索 / 歌单 / 播放 / 歌词 / 热歌榜）：播放先试 QQ 官方匿名 vkey，再按 cyapi 详情取地址 |
| `netease` | 仅使用网易云公开接口直连（搜索 / 歌单 / 播放地址 / 歌词 / 封面） |
| `bilibili` | 仅使用 B 站公开接口（视频搜索 / 音频流 / 同名歌词匹配），无需登录 |

播放地址 / 歌词 / 封面按歌曲自身的 `source` 路由，与当前通道无关，因此同一队列可以混合 QQ 音乐与网易云的歌曲；榜单与歌单解析按链接域名或榜单定义确定来源。所有请求 URL 归一为 https（Release 包 `usesCleartextTraffic=false`）。

### QQ 音乐接口（`src/api/qq.ts`）

| 能力 | 接口 |
| --- | --- |
| 搜索列表 | `cyapi.top/API/qq_music.php?apikey=...&msg=<kw>&num=N&type=json`（`num` 最大 50，按页增大 `num` 后切片实现分页） |
| 播放地址 / 歌曲详情 | 先试 QQ 官方匿名 vkey `u.y.qq.com/cgi-bin/musicu.fcg`（`vkey.GetVkeyServer` / `CgiGetVkey`，仅免费曲目返回 `purl`，http sip 自动升级 https）；不可用时再走 cyapi 追加 `&n=<序号>`，按与搜索相同的 `msg + num + n` 取详情；歌单 / 榜单曲目按「歌名 + 歌手」搜索匹配 songmid 后取详情；`url` 为空时提示暂无可用音源并自动跳过 |
| 歌词 | `oiapi.net/api/QQMusicLyric` POST `{"id":"<songmid>","format":"lrc"}`（当前仅原文 LRC，暂无翻译歌词） |
| 歌单 | `oiapi.net/api/QQMusicPlayerListInfo` POST `{"id":"<歌单 id>"}`（歌单 id 需 ≥200000，`file.media_mid` 为 songmid，封面用专辑 mid 拼接 `y.gtimg.cn` 300×300） |
| 热歌榜 | `api.yujn.cn/api/qq_music_hos.php?count=50` 取 songmid 列表，再用 `c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg` 批量补全歌名 / 歌手 / 专辑 / 时长（yujn 返回的 `name` 实为歌手名） |

- QQ 音乐歌单链接支持 `https://y.qq.com/n/ryqq/playlist/<id>`、`https://i.y.qq.com/n2/m/share/details/taoge.html?id=<id>` 等 `*.y.qq.com` 域名。
- 纯数字歌单 ID 默认按网易云解析；设置切换到「仅 QQ 音乐」后按 QQ 音乐解析。
- 播放地址 / 详情内存缓存 4 分钟，播放失败时强制刷新重试一次。

### B 站音乐来源（`src/api/bilibili.ts` + `src/api/md5.ts`）

| 能力 | 接口 |
| --- | --- |
| WBI 签名 | `x/web-interface/nav` 取 `wbi_img.img_url/sub_url` 密钥（内存缓存 6 小时），按混淆表生成 `mixinKey`，`w_rid = md5(query + mixinKey)`（纯 TS MD5，无额外依赖） |
| 搜索 | `x/web-interface/wbi/search/type?search_type=video&keyword=...&page=...`（每页 20 条）；过滤无 bvid / 无时长条目，清理标题高亮标签与 HTML 实体，`pic` 补全 `https:`；映射为 `Track{source:'bilibili', id/urlId/lyricId:bvid, name:视频标题, artists:[UP主], cover:视频封面, duration}` |
| 播放地址 | `x/web-interface/view?bvid=...` 取 `aid/cid` → WBI `x/player/wbi/playurl`：优先 `fnval=16` 的 `dash.audio` 最高码率纯音频流；缺失或失败时回退 `fnval=0` 的 `durl[0].url`（360P MP4）；地址缓存 4 分钟，`force` 重试时直接走 durl 回退 |
| 歌词 | B 站无歌词接口：从视频标题优先提取 `《…》` 歌名（否则按 `- / |` 分段），用网易云搜索同名歌曲并取歌词（含网易云返回的翻译歌词）；匹配不到显示暂无歌词 |
| 自动兜底 | 自动模式下 QQ / 网易云最终无可用地址时：用「歌名 + 歌手」搜索 B 站，按标题包含歌名、歌手 / UP 主匹配、时长接近程度、排除教程 / 翻唱 / 伴奏类关键词打分选最优视频，30 分钟内缓存匹配结果 |

- B 站音频 CDN（bilivideo / mcdn）必须携带 `Referer: https://www.bilibili.com/` 与浏览器 UA，否则返回 403；原生 `MusicPlaybackService` 在 `DefaultHttpDataSource.Factory` 中统一注入了这两个请求头，并通过 `DefaultMediaSourceFactory` 交给 `ExoPlayer`。
- 仅使用 B 站公开匿名接口，不需要登录 Cookie；支持搜索页翻页、播放列表点歌切换、收藏 / 最近播放 / 会话续播（`TrackSource` 已包含 `bilibili`）。

### 网易云公开接口（`src/api/netease.ts`）

- 搜索 `music.163.com/api/cloudsearch/pc`，歌单 `api/v6/playlist/detail`（用户歌单按 `trackIds` 分批补全），播放地址 `api/song/enhance/player/url`（VIP 返回空则跳过），歌词 `api/song/lyric`（`lv=1&kv=1&tv=-1`，同时返回原文 `lrc` 与翻译 `tlyric`），封面 `api/v3/song/detail`。
- 仅调用公开接口，不接 VIP / 付费 / 灰色音源；不可播放曲目提示「暂无可用音源」并自动跳过，连续失败 8 首后停止并提示。
- 播放地址内存缓存 4 分钟；播放失败时强制刷新重试一次。

## 目录结构

```
App.tsx                          根组件：导航 + 播放宿主 + 迷你播放条 + 更新弹窗 + 启动逻辑
index.js                         React Native 入口（注册 ListenMusic）
app.json / package.json          应用名称、脚本与依赖（仅保留实际使用的包）
.github/workflows/ci.yml         GitHub Actions CI：JS 类型检查 / ESLint / 单测 + Android Release 构建（arm64-v8a）
__tests__/                       Jest 单元测试（10 个套件 / 249 项）：
  update.test.ts                 版本比较 / Release 与 Atom 解析 / 镜像前缀 / 候选顺序 / 并发检查与宽限回退
  updateDownload.test.ts         下载多源回退 / 续传标记 / 取消 / 错误归并
  lyric.test.ts                  LRC 时间标签解析 / 排序 / 当前行二分与 0.15s 容差 / mergeLyrics 容差合并 / 偏移计算 / 翻译检测 / 点句跳转时间换算
  format.test.ts                 时长 / 倒计时 / 倍速 / 歌词偏移 / 字节 / 歌手 / 日期格式化
  library.test.ts                收藏本地搜索（歌名 / 歌手 / 专辑、忽略大小写）/ 稳定排序 / 筛选与排序组合
  libraryStore.test.ts           批量取消收藏一次写回 / 重复与不存在 key / 无变化不写存储 / 歌词偏移持久化·归一·归零删除·200 条淘汰·旧数据兼容
  settingsStore.test.ts          歌词字号与翻译开关 / 收藏排序默认值 / 旧设置兼容回落 / 持久化写回与非法值归一
  playerStore.test.ts            播放队列 / 切歌 / 模式 / 随机 / 移除 / 清空 / 队列移动与下一首播放 / seek / 会话恢复与防抖持久化 / 清空立即清除会话 / 睡眠定时与倍速校验及不持久化
  playerHost.test.tsx            原生事件同步 / 自动跳过 8 首 / 报错强制刷新重试 / 停止·切歌·清空时的在途解析竞态 / 单曲循环 / seek 与歌词点句跳转 / 倍速同步 / 睡眠定时到点与播完当前曲 / 队列整理不重新解析
  updateStore.test.ts            自动与手动检查 / 稍后与跳过语义 / 回前台复查门槛与冷却 / 清理目录参数 / 安装权限返回 / 进度事件
src/
  api/                           接口层：http / qq / netease / bilibili / md5 / playlist / update / 统一门面 index（歌词统一返回原文 + 翻译 LRC）
  playback/PlayerHost.tsx        播放控制器（解析地址 → 原生播放；监听原生事件同步 playerStore；重试与自动跳过；睡眠定时检查与倍速同步）
  services/                      storage.ts（AsyncStorage）/ musicPlayer.ts（原生播放桥）/ appUpdate.ts（原生更新桥）
  store/                         zustand：settingsStore（通道、更新源、歌词字号与翻译开关、收藏排序）/ libraryStore（收藏、最近、搜索历史、已保存歌单、批量取消收藏、歌词偏移持久化）/ playerStore（队列、播放状态、会话持久化、队列移动与下一首播放、运行期睡眠定时与倍速）/ updateStore（更新状态机与多下载源回退）
  screens/                       Discover / Search / Playlist / Parse / Queue / Player / Library / Settings
  components/                    Cover / SongRow / StateView / MiniPlayer / LyricView / ProgressSlider / PlayPauseIcon / UpdateModal / OptionSheet
  navigation/                    底部 Tab + 原生 Stack
  theme/                         颜色 / 圆角 / 间距
  utils/                         时长与字节格式化、LRC 解析 / 译文合并 / 偏移计算 / 点句跳转时间换算、收藏搜索排序（library.ts）、下载多源回退逻辑（updateDownload.ts）
  config.ts / types.ts           应用配置（版本号、GitHub 仓库与内置镜像列表、通道、热词）与共享类型
android/app/src/main/
  AndroidManifest.xml            权限（网络 / 前台服务 / 通知 / 安装未知应用）与 FileProvider 注册
  java/com/listenmusic/app/
    MainActivity.kt              单 Activity 入口
    MainApplication.kt           RN 宿主、特性开关与原生包注册
    playback/                    MusicPlaybackService（ExoPlayer + MediaSessionCompat + 前台通知）
                                 MusicPlaybackModule / MusicPlaybackPackage / MusicPlaybackState
    update/                      UpdateModule（版本信息 / 下载 APK 与 Range 续传 / 包名·版本码·版本名·签名校验 / 安装权限 / 调起安装器 / 清理更新目录旧文件） / UpdatePackage
  res/xml/update_paths.xml       FileProvider 可共享路径（仅 filesDir/updates）
  res/                           图标（mipmap / drawable）、通知图标、字符串与主题
```

> 项目仅面向 Android：已移除模板自带的 `ios/` 工程与 CocoaPods 文件，以及未在 JS 中引用的 `react-native-video`、`@react-native/new-app-screen` 依赖。

## 队列与曲库整理

- **队列调整**：`QueueScreen` 每行「⋯」打开共用 `OptionSheet`（新增 `disabled / hint / danger` 支持）：下一首播放、上移、下移；`playerStore.moveQueueItem(from, to)` 校验下标后移动并以当前曲目 `key` 重新定位 `index`，`playNext(index)` 把目标曲移到当前曲之后（当前曲在末位且列表循环时排到队首）。随机播放 / 仅一首 / 当前曲 / 末曲且非列表循环 / 已是下一首时禁用并显示原因；两者不递增 `requestSeq`、不清空进度与 `sourceUrl`、不取消定时与倍速，仅通过既有 150ms 结构防抖保存会话。
- **收藏整理**：`src/utils/library.ts` 提供纯函数 `filterFavorites` / `sortFavorites` / `filterAndSortFavorites`（本地搜索歌名 / 歌手 / 专辑，忽略大小写与首尾空格；歌名 / 歌手排序稳定且不修改原数组）；排序偏好 `favoriteSort` 保存在 `settingsStore`（旧设置缺字段回落 `recent`）；`libraryStore.removeFavorites(keys)` 去重过滤后单次写回存储；编辑模式支持全选当前筛选结果 / 取消全选与确认后批量取消收藏，取消编辑或切换分段时清空选中项。

## 播放引擎与后台切歌

- 播放完全由原生 `MusicPlaybackService`（`ExoPlayer` / media3）负责；`PlayerHost.tsx` 不渲染播放视图，只负责监听 `playerStore`、解析播放地址并调用 `NativeModules.MusicPlayback`：
  - `prepare(track)`：切换曲目时立即让原生停止上一首并把通知切到新歌（暂停 / 加载中态）；
  - `play(url)`：地址解析完成后交给原生 `ExoPlayer` 播放；
  - 原生通过 `DeviceEventEmitter` 的 `ListenMusicPlayerEvent` 上报 `state / ready / progress / ended / error / action` 事件，JS 同步到 `playerStore`（通知栏 / 耳机 / 音频焦点的暂停与恢复也会回传）。
- 通知栏与锁屏的 播放/暂停 由原生直接处理（`playWhenReady=false` 才会同步成暂停，缓冲 / 拖动进度不会被误判成暂停）；上一首 / 下一首交给 JS 队列逻辑处理后再调用 `prepare + play`。
- 解析地址的副标题状态：`prepare` 时显示「正在解析播放地址…」，`play(url)` 后恢复显示歌手；最终失败（超时 / 暂无可用音源 / 播放失败 / 连续 8 首失败）时不停止原生服务，而是通过 `MusicPlayback.setStatus(...)` 在通知栏与媒体卡片显示「… · 点播放重试」，此时点通知栏播放键或 App 内播放键会走 `playerStore.toggle()` → `retry()` 重新解析当前曲；仅在从最近任务划掉应用时才停止服务并移除通知。
- 会话续播：`playerStore` 把 `queue / index / progress / duration / repeat / shuffle` 持久化到 `AsyncStorage`（`listenmusic.player.v1`：结构 / 模式 / 暂停 / seek 变化合并后 150ms 写入，播放进度每 3s 节流写入，切后台时立即写入）。冷启动 `hydrate()` 后恢复为暂停态（`requestSeq=0`，不自动解析），按播放键走 `toggle() → retry()` 保留进度并触发重新解析，`PlayerHost` 解析到地址后调用 `MusicPlayback.play(url, startMs)`，原生 `ExoPlayer` 在 `prepare()` 后 `seekTo(startMs)` 再播放，实现从上次进度继续。
- `progress` 事件只在当前曲目已有 `sourceUrl` 时接受，避免切歌瞬间上一首的残留进度污染新歌。
- 在途解析竞态：`PlayerHost` 用播放令牌（`playbackTokenRef`）与请求序号校验异步结果；切歌（App 内或通知栏）、清空队列、通知栏停止、原生报错后的强制刷新重试期间停止 / 切歌时，旧请求即使晚到也会被丢弃，不会回调 `play(url)` 或覆盖新歌的地址与状态；列表到底停住 / 单曲队列回到开头不会切换曲目，不作废当前解析。
- 清空会话：`clearQueue()` 与移除最后一项导致的清空会在同一状态变更中立即写入 `null` 删除 `listenmusic.player.v1`，不再等待 150ms 合并防抖，避免「清空后立刻杀进程」冷启动又恢复旧队列。
- `MainApplication` 在 `loadReactNative` 之后使用 `ReactNativeFeatureFlags.dangerouslyForceOverride` 开启 `keepTimersRunningWhileHostPausedAndroid`，使 App 在后台时 JS 定时器（`AbortController` 超时、重试间隔）继续运行，后台解析播放地址不会挂起。
- 睡眠定时：`playerStore` 的 `sleepTimerMode / sleepTimerEndsAt / playbackRate` 仅本次运行有效、不写入会话；时长模式由 `PlayerHost` 每秒检查到期时间，到点正在播放 / 加载时暂停、作废在途解析、清除定时并提示，用户此前已手动暂停时仅清除定时不提示；「播完当前曲」模式在原生 `ended` 事件中最先拦截，优先于单曲循环 / 列表循环 / 随机，不切歌、不重播并清除定时；清空队列、通知栏停止、移除最后一项会取消定时，手动暂停 / 切歌 / 开始新队列保留定时。冷启动重置为无定时、`1.0x`。
- 播放倍速：原生 `MusicPlayback.setRate(rate)`（0.5x ~ 2.0x）更新 `MusicPlaybackState.playbackRate` 并经 `ACTION_SET_RATE` 调用 ExoPlayer `PlaybackParameters`（保持音调）；`handlePlayUrl` 每次重新应用当前倍速，保证切歌 / 重试 / 服务重建后不丢失；JS 在倍速变化及地址解析完成后同步原生。
- 歌词显示：`getLyric` 统一返回 `{ lrc, translation }`（网易云取 `lrc + tlyric`，B 站复用网易云结果带出翻译，QQ 翻译留空）；`LyricView` 用 `mergeLyrics`（0.2s 容差）按时间戳最近匹配合并译文；字号四档与翻译开关来自 `settingsStore`（默认标准 / 开启并持久化），偏移按曲目持久化在 `libraryStore.lyricOffsets`（最多 200 首，归一 ±5s / 0.5s 步进，归零删除），高亮判断使用 `progress - offsetSec`，行高由 `onLayout` 实测并按高亮行中心滚动；时间轴歌词行可点击跳转，目标时间由 `resolveLyricSeekTime(line.time, offsetSec, duration)` 换算并夹取到 `[0, duration]`，复用 `playerStore.seekTo`（暂停时只同步原生位置、不自动播放，未解析地址时更新进度，纯文本歌词不可点）；用户拖动歌词时暂停自动跟随，松手后 3 秒恢复，点歌词行或切歌立即恢复并居中。

## 测试与持续集成

- **单元测试**：Jest 共 10 个套件 / 249 项，`npm test -- --ci` 运行；覆盖版本比较、Release 与 Atom 解析、镜像检查并发与宽限回退、下载多源回退与续传标记、LRC 解析与译文合并 / 偏移 / 点句跳转换算、格式化、收藏搜索排序与批量取消收藏、设置默认值与持久化、播放队列与会话持久化、队列整理、播放宿主事件同步与竞态、歌词点句跳转、睡眠定时与倍速、更新状态机与回前台复查。
  - `playerStore.test.ts`：队列 / 点歌 / 上下首 / 随机与单曲循环 / 移除 / 清空 / 队列移动与下一首播放（索引跟随、禁用规则、不重新解析、会话保存）/ seek / 冷启动恢复与会话过滤 / 150ms 结构防抖 / 3 秒进度节流 / 清空队列立即写入 `null` / 睡眠定时与倍速范围校验及不写入持久化会话。
  - `playerHost.test.tsx`：mock 原生播放桥与 `getSongUrl`，验证解析→播放→进度 / ready / 暂停同步、通知栏控制、单曲循环、自动跳过 8 首、原生报错先强制刷新重试一次；解析途中通知栏停止 / 切歌 / 清空队列 / 报错重试途中停止或切歌时，旧地址返回后不会重新拉起播放；倍速同步与切歌后重新应用；睡眠定时到点暂停 / 加载途中到点作废解析 / 手动暂停时到点不提示 / 播完当前曲优先于单曲循环；队列整理不重新解析、不切换原生播放状态；歌词点句跳转在暂停时只同步原生 seek，不重新解析也不恢复播放。
  - `lyric.test.ts`：LRC 解析与排序、当前行二分与 0.15s 容差、偏移方向、`mergeLyrics` 容差与最近匹配、翻译检测、偏移范围与步进、点句跳转时间换算（±偏移 / 上下界 / 未知时长 / 非法值）。
  - `library.test.ts` / `libraryStore.test.ts`：收藏按歌名 / 歌手 / 专辑搜索（忽略大小写与首尾空格）、歌名 / 歌手稳定排序、筛选排序组合；批量取消收藏单次写回、重复 / 不存在 key 与无变化不写存储；歌词偏移保存 / 更新 / 归零删除、非法值归一、旧数据缺字段或非法字段兼容、200 条上限淘汰最久记录、变化时单次写回完整快照。
  - `settingsStore.test.ts`：歌词字号 / 翻译 / 收藏排序默认值、旧版设置缺字段回落、非法值归一与持久化快照。
  - `updateStore.test.ts`：自动 / 手动检查、稍后与跳过语义、更高版本与冷启动行为、回前台 60 秒停留 / 10 分钟冷却 / 空闲门槛、清理目录参数（保留目标 `.part` 或全清）、安装权限返回与安装器异常、下载进度事件。
- **静态检查**：`npm run typecheck`（`tsc --noEmit`）与 `npm run lint`（ESLint；当前 0 error / 0 warning）。
- **GitHub Actions**（`.github/workflows/ci.yml`）：`push main`、`pull_request`、`workflow_dispatch` 触发，两个并行 job：
  - **JS**：Node 24 → `npm ci` → `npm run typecheck` → `npm run lint` → `npm test -- --ci`。
  - **Android**：Node 24 + JDK 17（Temurin）+ Android SDK（`platforms;android-37.0`、`build-tools;37.0.0`、`ndk;28.2.13676358`、`cmake;3.22.1`）→ `npm ci` → `chmod +x android/gradlew` 后执行 `./gradlew assembleRelease --no-daemon -PreactNativeArchitectures=arm64-v8a` → 通过 `actions/upload-artifact` 上传构建产物 `app-release.apk`（保留 7 天，仅作验证）。
- CI 只做验证与构建，不创建 tag / GitHub Release；正式发布仍按下方「发布新版本」手动进行。

## 本地开发

环境：Node.js ≥ 22.11（开发机使用 Node 24）、JDK 17、Android SDK（compileSdk / targetSdk 37，minSdk 24）。

```bash
npm install
npm start            # Metro
npm run android      # 调试运行（需连接设备 / 模拟器）
npm run typecheck    # tsc --noEmit
npm run lint         # eslint .（0 error / 0 warning）
npm test             # Jest 单元测试（10 个套件 / 249 项）
npm test -- --ci     # 与 CI 相同的非交互模式
```

## 构建 Release APK

```powershell
cd android
$env:JAVA_HOME = "<JDK 17 路径>"   # 例如 D:\env\JDK
.\gradlew.bat assembleRelease
```

- 产物：`android/app/build/outputs/apk/release/app-release.apk`（默认仅打包 `arm64-v8a`）。
- 若系统默认 `JAVA_HOME` 指向其他 JDK 版本，可追加 `-Porg.gradle.java.installations.paths=<JDK 17 路径>` 指定编译用 JDK。
- 网络无法访问 `repo.reactnative.dev` / Maven Central 时，可自行准备 Gradle init script 通过 `--init-script <path>` 指向可用镜像（本仓库不包含环境相关脚本）。
- 在 x86_64 模拟器上测试 Release 包时追加 `-PreactNativeArchitectures=arm64-v8a,x86_64`（约 16.1 MB），测完请重新构建仅 `arm64-v8a` 的正式包。
- 构建期间不要同时运行 Android 模拟器（16GB 内存机器容易 OOM / Gradle 等待文件锁）。

## 发布新版本

1. 同步修改版本号：
   - `android/app/build.gradle`：`versionCode` 递增（必须大于上个版本，否则无法覆盖安装）、`versionName` 更新为新版本号；
   - `src/config.ts`：`APP_VERSION`；
   - `package.json` / `package-lock.json`：`npm version X.Y.Z --no-git-tag-version`。
2. 运行 `npm run typecheck && npm run lint && npm test -- --ci`，并构建正式 arm64 包；推送后确认 GitHub Actions 的 JS 与 Android 两个 job 通过。
3. 提交并推送源码；把 APK 复制为 `dist/listen-music-vX.Y.Z.apk` 后创建 GitHub Release（tag 以 `v` 开头）：

   ```powershell
   git add -A
   git commit -m "release: vX.Y.Z"
   git tag vX.Y.Z
   git push origin main --tags
   mkdir dist -Force
   Copy-Item android/app/build/outputs/apk/release/app-release.apk dist/listen-music-vX.Y.Z.apk
   gh release create vX.Y.Z dist/listen-music-vX.Y.Z.apk --title "听歌 vX.Y.Z" --notes "更新说明..."
   ```

4. 用 `gh release view vX.Y.Z` 确认已上传 `.apk` 附件；App 启动后或设置页「检查更新」即可检测到该版本。
5. 约定：tag 以 `v` 开头、资产名为 `listen-music-<tag>.apk`，这是镜像 Atom 兜底时拼接下载地址的依据；更新完成后可删除临时测试用的 Release / tag。若内置镜像失效，更新 `src/config.ts` 的 `GITHUB_MIRROR_PREFIXES` 后发新版本即可（用户也可在设置页填写自定义镜像前缀临时切换）。

### 体积优化（Release）

- 默认只打包 `arm64-v8a`（`android/gradle.properties` 中 `reactNativeArchitectures=arm64-v8a`；现代 Android 手机均为 arm64，已移除 x86 / x86_64 / armeabi-v7a）。如需在 x86_64 模拟器上安装测试，命令行追加 `-PreactNativeArchitectures=arm64-v8a,x86_64`（约 16.1 MB）。
- `minifyEnabled` + `shrinkResources`：R8 代码压缩、混淆与资源裁剪（`android/app/proguard-rules.pro` 保留了原生模块与第三方库规则）。
- `packaging.jniLibs.useLegacyPackaging = true`：`.so` 在 APK 内压缩存储（安装时解压）。
- 已移除未使用的 `react-native-video` 与模板示例依赖，进一步精简依赖与安装包。
- 对比：优化前通用包约 72.3 MB → 当前 v1.6.1 正式包 10,463,994 字节（约 10.0 MiB，减少约 86%）。
- v1.6.1 正式包 SHA-256：`E5CBA1CB75EEADF3BDA7648A5F5D21EFFE069FF31B83B3E4F6701FC78291D737`（仅 `arm64-v8a`，使用 `android/app/debug.keystore` 签名）。

## 合规说明

- 仅调用公开匿名接口，不接入 VIP / 付费 / 灰色音源破解；遇到无版权或需付费的歌曲会提示「暂无可用音源」/「获取播放地址失败」并自动跳过（连续失败 8 首后停止）。
- 应用与 GitHub 仓库仅供个人学习与自用，不分发任何音乐内容；接口可能随上游变化而失效。
