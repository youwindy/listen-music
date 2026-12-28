/** 歌曲来源平台。 */
export type TrackSource = 'netease' | 'qq' | 'bilibili' | 'meting';

/** Meting API 数据源平台（netease=网易云音乐，tencent=QQ 音乐）。 */
export type MetingServer = 'netease' | 'tencent';

/** 解析失败发生的阶段：歌单检测 / 导入无效条目 / 播放地址解析。 */
export type ParseFailureStage = 'import' | 'playback';

/** 本地持久化的解析失败记录（导入与播放共用，按 key + stage 去重）。 */
export interface ParseFailure {
  /** 曲目唯一键（与 Track.key 一致；元数据无效的导入条目使用 import: 前缀） */
  key: string;
  name: string;
  artists: string[];
  source: TrackSource;
  stage: ParseFailureStage;
  reason: string;
  /** 记录时间（毫秒时间戳） */
  at: number;
}

export interface Track {
  /** 唯一键：`${source}:${id}` */
  key: string;
  id: string;
  /** 解析播放地址时使用的 id（网易云 songid / QQ songmid） */
  urlId: string;
  /** 解析歌词时使用的 id */
  lyricId: string;
  /** 解析封面时使用的 id（网易云 songid / QQ 专辑 mid） */
  picId: string;
  source: TrackSource;
  name: string;
  artists: string[];
  album: string;
  /** 时长（毫秒），未知为 0 */
  duration: number;
  /** 网易云 fee 字段（0 免费 / 1 VIP / 4 付费专辑 / 8 低音质免费），仅作展示参考 */
  fee?: number;
  /** 已解析的封面地址（https） */
  cover?: string;
  /** QQ 音乐搜索上下文：解析播放地址时按同一关键词 / 序号取详情 */
  qqQuery?: string;
  qqIndex?: number;
  qqNum?: number;
  /** Meting 曲目的数据源平台（source 为 meting 时使用） */
  metingServer?: MetingServer;
}

/** 解析播放地址时需要的歌曲信息（搜索结果带 QQ 上下文，歌单曲目按歌名 + 歌手匹配）。 */
export type TrackUrlInput = Pick<Track, 'source' | 'urlId'> &
  Partial<
    Pick<
      Track,
      | 'name'
      | 'artists'
      | 'qqQuery'
      | 'qqIndex'
      | 'qqNum'
      | 'duration'
      | 'metingServer'
    >
  >;

export interface PlaylistInfo {
  id: string;
  source: TrackSource;
  name: string;
  cover?: string;
  description?: string;
  creator?: string;
  trackCount: number;
  tracks: Track[];
}

/** 保存在本地的歌单快照（解析后保存 / 我的歌单） */
export interface SavedPlaylist extends PlaylistInfo {
  /** 唯一键：`${source}:${id}` */
  key: string;
  /** 保存时间（毫秒） */
  savedAt: number;
}

export interface LyricLine {
  time: number;
  text: string;
  /** 翻译歌词（无匹配译文时缺省） */
  translation?: string;
}

/** 歌词接口统一返回：原文 LRC 与可选的翻译 LRC。 */
export interface LyricResult {
  lrc: string;
  translation: string;
}
