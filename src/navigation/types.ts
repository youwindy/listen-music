import type { PlaylistInfo, TrackSource } from '../types';

export type RootStackParamList = {
  Tabs: undefined;
  Playlist: {
    id: string;
    title?: string;
    source?: TrackSource;
    saved?: boolean;
    /** 歌单快照（导入完成后直接带入，或手动检测后更新；打开时不再重复请求） */
    snapshot?: PlaylistInfo;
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
