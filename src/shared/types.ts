import type { ThemeId } from './themes';
export type { ThemeId } from './themes';

export type SearchEngine =
  | 'google'
  | 'duckduckgo'
  | 'brave'
  | 'startpage'
  | 'bing'
  | 'qwant';

export interface Workspace {
  id: string;
  name: string;
  icon: string;
  accent: string;
  createdAt: number;
}

export interface TabGroup {
  id: string;
  workspaceId: string;
  name: string;
  color: string;
  collapsed: boolean;
}

export interface TabInfo {
  id: string;
  workspaceId: string;
  groupId?: string | null;
  title: string;
  url: string;
  favicon: string;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  isPinned: boolean;
  isEssential: boolean;
  isMuted: boolean;
  isAudible: boolean;
  zoomFactor: number;
  hasLoginForm: boolean;
  isHibernated?: boolean;
  isPrivate?: boolean;
}

export interface Bookmark {
  id: string;
  title: string;
  url: string;
  folder: string;
  favicon?: string;
  createdAt: number;
}

export interface HistoryItem {
  id: string;
  title: string;
  url: string;
  favicon?: string;
  visitedAt: number;
  visitCount: number;
}

export interface DownloadItem {
  id: string;
  filename: string;
  url: string;
  savePath: string;
  totalBytes: number;
  receivedBytes: number;
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted' | 'paused';
  startedAt: number;
}

export interface VaultEntry {
  id: string;
  origin: string;
  url: string;
  title: string;
  username: string;
  password: string;
  notes: string;
  createdAt: number;
  updatedAt: number;
}

export interface VaultStatus {
  initialized: boolean;
  unlocked: boolean;
  autoUnlockEnabled: boolean;
  entryCount: number;
}

export interface PasswordGenOptions {
  length: number;
  uppercase: boolean;
  lowercase: boolean;
  numbers: boolean;
  symbols: boolean;
}

export type ExtensionSource = 'unpacked' | 'crx' | 'webstore' | 'opera' | 'firefox';

export interface ExtensionInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  enabled: boolean;
  path: string;
  source: ExtensionSource;
  iconDataUrl?: string;
  popupPath?: string;
  optionsPath?: string;
  pinned: boolean;
}

export interface BrowserSettings {
  searchEngine: SearchEngine;
  theme: ThemeId;
  sidebarPosition: 'left' | 'right';
  sidebarCompact: boolean;
  sidebarHidden: boolean;
  restoreSession: boolean;
  adBlockEnabled: boolean;
  autoLockMinutes: number;
  hibernateMinutes: number;
  openPdfInline: boolean;
  githubRepo: string;
  githubAutoUpdate: boolean;
  personalSyncDir: string;
  localUpdateDir: string;
}

export interface GitHubUpdateStatus {
  repo: string;
  state:
    | 'idle'
    | 'checking'
    | 'available'
    | 'downloading'
    | 'downloaded'
    | 'up-to-date'
    | 'error';
  currentVersion: string;
  latestVersion: string;
  progressPercent: number;
  releaseUrl?: string;
  error?: string;
}

export interface LocalUpdateInfo {
  available: boolean;
  currentVersion: string;
  latestVersion: string;
  installerPath: string;
  sha256: string;
  releasedAt?: string;
  verified: boolean;
  error?: string;
}

export interface SyncStatus {
  personalSyncDir: string;
  localUpdateDir: string;
  lastSyncAt: number | null;
  lastSyncMessage: string;
  updateInfo: LocalUpdateInfo | null;
}

export interface FindState {
  open: boolean;
  query: string;
  activeMatchOrdinal: number;
  matches: number;
}

export interface PasswordPromptState {
  tabId: string;
  origin: string;
  url: string;
  title: string;
  username: string;
  password: string;
  isUpdate: boolean;
}

export interface WindowState {
  windowId: number;
  isIncognito: boolean;
  isMaximized: boolean;
  isFullscreen: boolean;
  workspaces: Workspace[];
  activeWorkspaceId: string;
  tabGroups: TabGroup[];
  tabs: TabInfo[];
  activeTabId: string;
  splitTabId: string | null;
  splitRatio: number;
  findState: FindState;
  passwordPrompt: PasswordPromptState | null;
  settings: BrowserSettings;
  extensions: ExtensionInfo[];
  downloads: DownloadItem[];
  adBlockedCount: number;
  vaultStatus: VaultStatus;
  matchingCredentialsCount: number;
  syncStatus: SyncStatus;
  githubUpdate: GitHubUpdateStatus;
  hoveredUrl: string;
  toastMessage: string | null;
}

export type RendererCommand =
  | { type: 'focus-address-bar' }
  | { type: 'open-command-palette' }
  | { type: 'focus-find-bar' }
  | { type: 'focus-newtab-search' };

export interface CredentialPreview {
  id: string;
  origin: string;
  title: string;
  username: string;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ClearDataType = 'history' | 'cookies' | 'cache' | 'downloads';
