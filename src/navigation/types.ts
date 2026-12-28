import type { PlaylistInfo, TrackSource } from '../types';

export type PlaylistImportSummaryParam = {
  total: number;
  kept: number;
  skipped: number;
};

export type RootStackParamList = {
  Tabs: undefined;
  Playlist: {
    id: string;
    title?: string;
    source?: TrackSource;
    saved?: boolean;
    /** 歌单导入预解析后的快照（仅本次导入传参，打开时不再重复请求） */
    snapshot?: PlaylistInfo;
    /** 导入预解析汇总（成功 / 跳过数量） */
    importSummary?: PlaylistImportSummaryParam;
  };
  Parse: undefined;
  Queue: undefined;
  Player: undefined;
  Settings: undefined;
};

export type TabParamList = {
  Discover: undefined;
  Library: undefined;
};
