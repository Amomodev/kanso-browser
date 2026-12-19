import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  Bookmark,
  BrowserSettings,
  ClearDataType,
  CredentialPreview,
  ExtensionInfo,
  GitHubUpdateStatus,
  HistoryItem,
  PasswordGenOptions,
  Rect,
  RendererCommand,
  SyncStatus,
  TabGroup,
  VaultEntry,
  VaultStatus,
  WindowState,
} from '../shared/types';

export const kansoApi = {
  init: (): Promise<WindowState | null> => ipcRenderer.invoke('window:init'),
  minimize: (): Promise<void> => ipcRenderer.invoke('window:minimize'),
  toggleMaximize: (): Promise<void> => ipcRenderer.invoke('window:maximize-toggle'),
  closeWindow: (): Promise<void> => ipcRenderer.invoke('window:close'),
  newWindow: (opts?: { isIncognito?: boolean; url?: string }): Promise<void> =>
    ipcRenderer.invoke('window:new', opts),
  setFullscreen: (flag: boolean): Promise<void> => ipcRenderer.invoke('window:set-fullscreen', flag),
  setOverlayOpen: (open: boolean): Promise<void> => ipcRenderer.invoke('overlay:set-open', open),

  onState: (callback: (state: WindowState) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: WindowState) => callback(state);
    ipcRenderer.on('window:state', handler);
    return () => ipcRenderer.removeListener('window:state', handler);
  },

  onCommand: (callback: (cmd: RendererCommand) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, cmd: RendererCommand) => callback(cmd);
    ipcRenderer.on('renderer:command', handler);
    return () => ipcRenderer.removeListener('renderer:command', handler);
  },

  // Tabs & Navigation
  newTab: (opts?: {
    url?: string;
    workspaceId?: string;
    groupId?: string | null;
    activate?: boolean;
    isPrivate?: boolean;
  }): Promise<string> => ipcRenderer.invoke('tab:new', opts),
  activateTab: (tabId: string): Promise<void> => ipcRenderer.invoke('tab:activate', tabId),
  closeTab: (tabId?: string): Promise<void> => ipcRenderer.invoke('tab:close', tabId),
  closeOtherTabs: (tabId: string): Promise<void> => ipcRenderer.invoke('tab:close-others', tabId),
  reopenClosedTab: (): Promise<void> => ipcRenderer.invoke('tab:reopen'),
  duplicateTab: (tabId: string): Promise<void> => ipcRenderer.invoke('tab:duplicate', tabId),
  navigate: (input: string, tabId?: string): Promise<void> =>
    ipcRenderer.invoke('tab:navigate', { tabId, input }),
  goBack: (tabId?: string): Promise<void> => ipcRenderer.invoke('tab:back', tabId),
  goForward: (tabId?: string): Promise<void> => ipcRenderer.invoke('tab:forward', tabId),
  reload: (opts?: { tabId?: string; ignoreCache?: boolean }): Promise<void> =>
    ipcRenderer.invoke('tab:reload', opts),
  stop: (tabId?: string): Promise<void> => ipcRenderer.invoke('tab:stop', tabId),
  togglePin: (tabId: string): Promise<void> => ipcRenderer.invoke('tab:toggle-pin', tabId),
  toggleEssential: (tabId: string): Promise<void> =>
    ipcRenderer.invoke('tab:toggle-essential', tabId),
  toggleMute: (tabId?: string): Promise<void> => ipcRenderer.invoke('tab:toggle-mute', tabId),
  reorderTab: (draggedId: string, targetId: string): Promise<void> =>
    ipcRenderer.invoke('tab:reorder', { draggedId, targetId }),
  zoom: (delta: number | 'reset'): Promise<void> => ipcRenderer.invoke('tab:zoom', delta),

  // Split View
  setSplitTab: (splitTabId: string | null): Promise<void> =>
    ipcRenderer.invoke('split:set', splitTabId),
  toggleSplitView: (): Promise<void> => ipcRenderer.invoke('split:toggle'),
  setSplitRatio: (ratio: number): Promise<void> => ipcRenderer.invoke('split:ratio', ratio),

  // Workspaces
  switchWorkspace: (workspaceId: string): Promise<void> =>
    ipcRenderer.invoke('workspace:switch', workspaceId),
  createWorkspace: (name: string, icon?: string, accent?: string): Promise<void> =>
    ipcRenderer.invoke('workspace:create', { name, icon, accent }),
  deleteWorkspace: (workspaceId: string): Promise<void> =>
    ipcRenderer.invoke('workspace:delete', workspaceId),

  // Tab Groups
  createTabGroup: (payload: {
    name: string;
    color?: string;
    tabIds?: string[];
  }): Promise<TabGroup | null> => ipcRenderer.invoke('tabgroup:create', payload),
  updateTabGroup: (
    groupId: string,
    patch: { name?: string; color?: string; collapsed?: boolean },
  ): Promise<void> => ipcRenderer.invoke('tabgroup:update', { groupId, ...patch }),
  deleteTabGroup: (groupId: string, closeTabs = false): Promise<void> =>
    ipcRenderer.invoke('tabgroup:delete', { groupId, closeTabs }),
  setTabGroup: (tabId: string, groupId: string | null): Promise<void> =>
    ipcRenderer.invoke('tabgroup:assign-tab', { tabId, groupId }),

  // Find in Page
  openFind: (): Promise<void> => ipcRenderer.invoke('find:open'),
  findInPage: (query: string, forward = true, findNext = false): Promise<void> =>
    ipcRenderer.invoke('find:query', { query, forward, findNext }),
  closeFind: (): Promise<void> => ipcRenderer.invoke('find:close'),

  // Bookmarks
  listBookmarks: (): Promise<Bookmark[]> => ipcRenderer.invoke('bookmarks:list'),
  addBookmark: (input: {
    title: string;
    url: string;
    folder?: string;
    favicon?: string;
  }): Promise<Bookmark> => ipcRenderer.invoke('bookmarks:add', input),
  updateBookmark: (
    id: string,
    patch: { title?: string; url?: string; folder?: string },
  ): Promise<Bookmark | null> => ipcRenderer.invoke('bookmarks:update', { id, ...patch }),
  removeBookmark: (idOrUrl: string): Promise<void> =>
    ipcRenderer.invoke('bookmarks:remove', idOrUrl),

  // History
  listHistory: (query?: string): Promise<HistoryItem[]> =>
    ipcRenderer.invoke('history:list', query),
  deleteHistoryItem: (id: string): Promise<void> => ipcRenderer.invoke('history:delete', id),
  clearHistory: (): Promise<void> => ipcRenderer.invoke('history:clear'),

  // Downloads
  pauseDownload: (id: string): Promise<void> => ipcRenderer.invoke('downloads:pause', id),
  resumeDownload: (id: string): Promise<void> => ipcRenderer.invoke('downloads:resume', id),
  cancelDownload: (id: string): Promise<void> => ipcRenderer.invoke('downloads:cancel', id),
  openDownloadFile: (savePath: string): Promise<void> =>
    ipcRenderer.invoke('downloads:open', savePath),
  showDownloadInFolder: (savePath: string): Promise<void> =>
    ipcRenderer.invoke('downloads:show-folder', savePath),
  clearDownloads: (): Promise<void> => ipcRenderer.invoke('downloads:clear'),

  // Settings & Privacy
  getSettings: (): Promise<BrowserSettings> => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch: Partial<BrowserSettings>): Promise<BrowserSettings> =>
    ipcRenderer.invoke('settings:update', patch),
  clearBrowsingData: (types: ClearDataType[]): Promise<void> =>
    ipcRenderer.invoke('privacy:clear-data', types),

  // Passwords
  getVaultStatus: (): Promise<VaultStatus> => ipcRenderer.invoke('passwords:status'),
  createVault: (masterPassword: string, autoUnlock: boolean): Promise<VaultStatus> =>
    ipcRenderer.invoke('passwords:create-vault', { masterPassword, autoUnlock }),
  unlockVault: (masterPassword: string, autoUnlock?: boolean): Promise<VaultStatus> =>
    ipcRenderer.invoke('passwords:unlock', { masterPassword, autoUnlock }),
  lockVault: (): Promise<VaultStatus> => ipcRenderer.invoke('passwords:lock'),
  setAutoUnlock: (enabled: boolean): Promise<VaultStatus> =>
    ipcRenderer.invoke('passwords:set-auto-unlock', enabled),
  listPasswords: (query?: string): Promise<VaultEntry[]> =>
    ipcRenderer.invoke('passwords:list', query),
  getMatchingCredentials: (url: string): Promise<CredentialPreview[]> =>
    ipcRenderer.invoke('passwords:matching-origin', url),
  savePassword: (entry: {
    id?: string;
    origin?: string;
    url: string;
    title: string;
    username: string;
    password: string;
    notes?: string;
  }): Promise<VaultEntry> => ipcRenderer.invoke('passwords:save', entry),
  deletePassword: (id: string): Promise<void> => ipcRenderer.invoke('passwords:delete', id),
  generatePassword: (opts?: Partial<PasswordGenOptions>): Promise<string> =>
    ipcRenderer.invoke('passwords:generate', opts),
  autofillCredential: (entryId: string, tabId?: string): Promise<boolean> =>
    ipcRenderer.invoke('passwords:autofill', { tabId, entryId }),
  acceptPasswordPrompt: (): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('passwords:prompt-accept'),
  dismissPasswordPrompt: (): Promise<void> => ipcRenderer.invoke('passwords:prompt-dismiss'),
  exportPasswordsCsv: (): Promise<boolean> => ipcRenderer.invoke('passwords:export-csv'),
  importPasswordsCsv: (): Promise<number> => ipcRenderer.invoke('passwords:import-csv'),

  // Chrome Extensions
  listExtensions: (): Promise<ExtensionInfo[]> => ipcRenderer.invoke('extensions:list'),
  loadUnpackedExtension: (): Promise<ExtensionInfo | null> =>
    ipcRenderer.invoke('extensions:load-unpacked'),
  installCrxExtension: (): Promise<ExtensionInfo | null> =>
    ipcRenderer.invoke('extensions:install-crx'),
  installWebStoreExtension: (urlOrId: string): Promise<ExtensionInfo> =>
    ipcRenderer.invoke('extensions:install-webstore', urlOrId),
  toggleExtension: (id: string, enabled: boolean): Promise<void> =>
    ipcRenderer.invoke('extensions:toggle', { id, enabled }),
  pinExtension: (id: string, pinned: boolean): Promise<void> =>
    ipcRenderer.invoke('extensions:pin', { id, pinned }),
  removeExtension: (id: string): Promise<void> => ipcRenderer.invoke('extensions:remove', id),
  openExtensionPopup: (id: string, anchorRect: Rect): Promise<void> =>
    ipcRenderer.invoke('extensions:open-popup', { id, anchorRect }),
  openExtensionOptions: (id: string): Promise<void> =>
    ipcRenderer.invoke('extensions:open-options', id),

  // Local Sync & Family Updates
  pickDirectory: (title?: string): Promise<string | null> =>
    ipcRenderer.invoke('dialog:pick-directory', title),
  syncNow: (): Promise<SyncStatus> => ipcRenderer.invoke('sync:now'),
  checkLocalUpdates: (): Promise<SyncStatus> => ipcRenderer.invoke('updates:check'),
  installLocalUpdate: (): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('updates:install'),

  // Files, Tab Hibernation, PiP, Screenshot & GitHub Auto-Updates
  openLocalFileDialog: (): Promise<void> => ipcRenderer.invoke('file:open-dialog'),
  openFileInTab: (filePath: string): Promise<void> =>
    ipcRenderer.invoke('file:open-in-tab', filePath),
  getPathForFile: (file: File): string => webUtils.getPathForFile(file),
  hibernateTab: (tabId: string): Promise<void> => ipcRenderer.invoke('tab:hibernate', tabId),
  togglePictureInPicture: (): Promise<void> => ipcRenderer.invoke('tab:pip'),
  captureScreenshot: (): Promise<void> => ipcRenderer.invoke('tab:screenshot'),
  checkGitHubUpdates: (): Promise<GitHubUpdateStatus> =>
    ipcRenderer.invoke('github-update:check'),
  downloadGitHubUpdate: (): Promise<GitHubUpdateStatus> =>
    ipcRenderer.invoke('github-update:download'),
  installGitHubUpdate: (): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('github-update:install'),
};

contextBridge.exposeInMainWorld('kanso', kansoApi);
