import type { TrackSource } from '../types';

export type RootStackParamList = {
  Tabs: undefined;
  Playlist: { id: string; title?: string; source?: TrackSource; saved?: boolean };
  Parse: undefined;
  Queue: undefined;
  Player: undefined;
  Settings: undefined;
};

export type TabParamList = {
  Discover: undefined;
  Search: { keyword?: string; ts?: number } | undefined;
  Library: undefined;
};
