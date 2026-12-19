import { BrowserWindow, dialog, ipcMain, session } from 'electron';
import fs from 'node:fs';
import type { BrowserSettings, ClearDataType, PasswordGenOptions, Rect } from '../shared/types';
import { extensionManager } from './extension-manager';
import { githubUpdater } from './github-updater';
import { passwordManager } from './password-manager';
import { browserStore } from './store';
import { syncManager } from './sync-manager';
import { windowManager } from './window-manager';

function getWindowId(sender: Electron.WebContents): number {
  const ctx = windowManager.getContextBySender(sender);
  if (ctx) return ctx.id;
  const focused = BrowserWindow.getFocusedWindow();
  if (focused) return focused.id;
  throw new Error('Could not resolve browser window.');
}

export function registerIpcHandlers(): void {
  // Window & Bootstrap
  ipcMain.handle('window:init', (event) => {
    const winId = getWindowId(event.sender);
    return windowManager.markRendererReady(winId);
  });

  ipcMain.handle('window:minimize', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize();
  });

  ipcMain.handle('window:maximize-toggle', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });

  ipcMain.handle('window:close', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close();
  });

  ipcMain.handle('window:new', (_event, opts?: { isIncognito?: boolean; url?: string }) => {
    windowManager.createWindow({
      isIncognito: Boolean(opts?.isIncognito),
      initialUrl: opts?.url,
    });
  });

  ipcMain.handle('window:set-fullscreen', (event, flag: boolean) => {
    BrowserWindow.fromWebContents(event.sender)?.setFullScreen(flag);
  });

  ipcMain.handle('overlay:set-open', (event, open: boolean) => {
    windowManager.setOverlayOpen(getWindowId(event.sender), open);
  });

  // Tabs & Navigation
  ipcMain.handle(
    'tab:new',
    (
      event,
      opts?: {
        url?: string;
        workspaceId?: string;
        groupId?: string | null;
        activate?: boolean;
        isPrivate?: boolean;
      },
    ) => {
      const tab = windowManager.openTab(getWindowId(event.sender), opts);
      return tab.id;
    },
  );

  ipcMain.handle('tab:activate', (event, tabId: string) => {
    windowManager.activateTab(getWindowId(event.sender), tabId);
  });

  ipcMain.handle('tab:close', (event, tabId?: string) => {
    windowManager.closeTab(getWindowId(event.sender), tabId);
  });

  ipcMain.handle('tab:close-others', (event, tabId: string) => {
    windowManager.closeOtherTabs(getWindowId(event.sender), tabId);
  });

  ipcMain.handle('tab:reopen', (event) => {
    windowManager.reopenClosedTab(getWindowId(event.sender));
  });

  ipcMain.handle('tab:duplicate', (event, tabId: string) => {
    windowManager.duplicateTab(getWindowId(event.sender), tabId);
  });

  ipcMain.handle('tab:navigate', (event, payload: { tabId?: string; input: string }) => {
    windowManager.navigateTab(getWindowId(event.sender), payload.tabId, payload.input);
  });

  ipcMain.handle('tab:back', (event, tabId?: string) => {
    windowManager.goBack(getWindowId(event.sender), tabId);
  });

  ipcMain.handle('tab:forward', (event, tabId?: string) => {
    windowManager.goForward(getWindowId(event.sender), tabId);
  });

  ipcMain.handle('tab:reload', (event, payload?: { tabId?: string; ignoreCache?: boolean }) => {
    windowManager.reloadTab(getWindowId(event.sender), payload?.tabId, Boolean(payload?.ignoreCache));
  });

  ipcMain.handle('tab:stop', (event, tabId?: string) => {
    windowManager.stopTab(getWindowId(event.sender), tabId);
  });

  ipcMain.handle('tab:toggle-pin', (event, tabId: string) => {
    windowManager.togglePinTab(getWindowId(event.sender), tabId);
  });

  ipcMain.handle('tab:toggle-essential', (event, tabId: string) => {
    windowManager.toggleEssentialTab(getWindowId(event.sender), tabId);
  });

  ipcMain.handle('tab:toggle-mute', (event, tabId?: string) => {
    windowManager.toggleMuteTab(getWindowId(event.sender), tabId);
  });

  ipcMain.handle('tab:reorder', (event, payload: { draggedId: string; targetId: string }) => {
    windowManager.reorderTab(getWindowId(event.sender), payload.draggedId, payload.targetId);
  });

  ipcMain.handle('tab:zoom', (event, delta: number | 'reset') => {
    windowManager.setZoom(getWindowId(event.sender), delta);
  });

  // Split View
  ipcMain.handle('split:set', (event, splitTabId: string | null) => {
    windowManager.setSplitTab(getWindowId(event.sender), splitTabId);
  });

  ipcMain.handle('split:toggle', (event) => {
    windowManager.toggleSplitView(getWindowId(event.sender));
  });

  ipcMain.handle('split:ratio', (event, ratio: number) => {
    windowManager.setSplitRatio(getWindowId(event.sender), ratio);
  });

  // Workspaces
  ipcMain.handle('workspace:switch', (event, workspaceId: string) => {
    windowManager.switchWorkspace(getWindowId(event.sender), workspaceId);
  });

  ipcMain.handle('workspace:create', (event, payload: { name: string; icon?: string; accent?: string }) => {
    windowManager.createWorkspace(getWindowId(event.sender), payload.name, payload.icon, payload.accent);
  });

  ipcMain.handle('workspace:delete', (event, workspaceId: string) => {
    windowManager.deleteWorkspace(getWindowId(event.sender), workspaceId);
  });

  // Tab Groups
  ipcMain.handle(
    'tabgroup:create',
    (event, payload: { name: string; color?: string; tabIds?: string[] }) => {
      return windowManager.createTabGroup(getWindowId(event.sender), payload);
    },
  );

  ipcMain.handle(
    'tabgroup:update',
    (event, payload: { groupId: string; name?: string; color?: string; collapsed?: boolean }) => {
      windowManager.updateTabGroup(getWindowId(event.sender), payload.groupId, payload);
    },
  );

  ipcMain.handle(
    'tabgroup:delete',
    (event, payload: { groupId: string; closeTabs?: boolean }) => {
      windowManager.deleteTabGroup(
        getWindowId(event.sender),
        payload.groupId,
        Boolean(payload.closeTabs),
      );
    },
  );

  ipcMain.handle(
    'tabgroup:assign-tab',
    (event, payload: { tabId: string; groupId: string | null }) => {
      windowManager.setTabGroup(getWindowId(event.sender), payload.tabId, payload.groupId);
    },
  );

  // Find in Page
  ipcMain.handle('find:open', (event) => {
    windowManager.openFindBar(getWindowId(event.sender));
  });

  ipcMain.handle('find:query', (event, payload: { query: string; forward?: boolean; findNext?: boolean }) => {
    windowManager.findInPage(
      getWindowId(event.sender),
      payload.query,
      payload.forward !== false,
      Boolean(payload.findNext),
    );
  });

  ipcMain.handle('find:close', (event) => {
    windowManager.closeFindBar(getWindowId(event.sender));
  });

  // Bookmarks
  ipcMain.handle('bookmarks:list', () => browserStore.getBookmarks());

  ipcMain.handle('bookmarks:add', (_event, input: { title: string; url: string; folder?: string; favicon?: string }) => {
    const bm = browserStore.addBookmark(input);
    windowManager.broadcastAll();
    return bm;
  });

  ipcMain.handle('bookmarks:update', (_event, payload: { id: string; title?: string; url?: string; folder?: string }) => {
    const bm = browserStore.updateBookmark(payload.id, payload);
    windowManager.broadcastAll();
    return bm;
  });

  ipcMain.handle('bookmarks:remove', (_event, idOrUrl: string) => {
    browserStore.removeBookmark(idOrUrl);
    windowManager.broadcastAll();
  });

  // History
  ipcMain.handle('history:list', (_event, query?: string) => browserStore.getHistory(query));

  ipcMain.handle('history:delete', (_event, id: string) => {
    browserStore.deleteHistoryItem(id);
  });

  ipcMain.handle('history:clear', () => {
    browserStore.clearHistory();
  });

  // Downloads
  ipcMain.handle('downloads:pause', (_event, id: string) => windowManager.pauseDownload(id));
  ipcMain.handle('downloads:resume', (_event, id: string) => windowManager.resumeDownload(id));
  ipcMain.handle('downloads:cancel', (_event, id: string) => windowManager.cancelDownload(id));
  ipcMain.handle('downloads:open', (_event, savePath: string) => windowManager.openDownloadFile(savePath));
  ipcMain.handle('downloads:show-folder', (_event, savePath: string) =>
    windowManager.showDownloadInFolder(savePath),
  );
  ipcMain.handle('downloads:clear', () => {
    browserStore.clearDownloads();
    windowManager.broadcastAll();
  });

  // Settings & Privacy
  ipcMain.handle('settings:get', () => browserStore.getSettings());

  ipcMain.handle('settings:update', (_event, patch: Partial<BrowserSettings>) => {
    return windowManager.updateSettings(patch);
  });

  ipcMain.handle('privacy:clear-data', async (_event, types: ClearDataType[]) => {
    if (types.includes('history')) browserStore.clearHistory();
    if (types.includes('downloads')) {
      browserStore.clearDownloads();
      windowManager.broadcastAll();
    }
    if (types.includes('cookies')) {
      await session.defaultSession.clearStorageData({ storages: ['cookies', 'localstorage'] });
    }
    if (types.includes('cache')) {
      await session.defaultSession.clearCache();
    }
  });

  // Password Manager
  ipcMain.handle('passwords:status', () => passwordManager.getStatus());

  ipcMain.handle('passwords:create-vault', (_event, payload: { masterPassword: string; autoUnlock: boolean }) => {
    return passwordManager.createVault(payload.masterPassword, payload.autoUnlock);
  });

  ipcMain.handle('passwords:unlock', (_event, payload: { masterPassword: string; autoUnlock?: boolean }) => {
    return passwordManager.unlock(payload.masterPassword, payload.autoUnlock);
  });

  ipcMain.handle('passwords:lock', () => passwordManager.lock());

  ipcMain.handle('passwords:set-auto-unlock', (_event, enabled: boolean) => {
    return passwordManager.setAutoUnlock(enabled);
  });

  ipcMain.handle('passwords:list', (_event, query?: string) => passwordManager.listEntries(query));

  ipcMain.handle('passwords:matching-origin', (_event, url: string) => {
    return passwordManager.getCredentialPreviewsForOrigin(url);
  });

  ipcMain.handle('passwords:save', (_event, entry) => passwordManager.saveEntry(entry));

  ipcMain.handle('passwords:delete', (_event, id: string) => {
    passwordManager.deleteEntry(id);
  });

  ipcMain.handle('passwords:generate', (_event, opts?: Partial<PasswordGenOptions>) => {
    return passwordManager.generatePassword(opts);
  });

  ipcMain.handle('passwords:autofill', (event, payload: { tabId?: string; entryId: string }) => {
    return windowManager.autofillCredential(getWindowId(event.sender), payload.tabId, payload.entryId);
  });

  ipcMain.handle('passwords:prompt-accept', (event) => {
    return windowManager.acceptPasswordPrompt(getWindowId(event.sender));
  });

  ipcMain.handle('passwords:prompt-dismiss', (event) => {
    windowManager.dismissPasswordPrompt(getWindowId(event.sender));
  });

  ipcMain.handle('passwords:export-csv', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return false;
    const csv = passwordManager.exportCsv();
    const res = await dialog.showSaveDialog(win, {
      defaultPath: 'kanso-passwords.csv',
      filters: [{ name: 'CSV File', extensions: ['csv'] }],
    });
    if (res.canceled || !res.filePath) return false;
    fs.writeFileSync(res.filePath, csv, 'utf8');
    return true;
  });

  ipcMain.handle('passwords:import-csv', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return 0;
    const res = await dialog.showOpenDialog(win, {
      filters: [{ name: 'CSV File', extensions: ['csv'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return 0;
    const content = fs.readFileSync(res.filePaths[0], 'utf8');
    return passwordManager.importCsv(content);
  });

  // Web Preload Events
  ipcMain.on('web:login-form-detected', (event) => {
    windowManager.notifyLoginFormDetected(event.sender.id);
  });

  ipcMain.on(
    'web:credentials-submitted',
    (
      event,
      data: { origin: string; url: string; title: string; username: string; password: string },
    ) => {
      windowManager.notifyCredentialsSubmitted(event.sender.id, data);
    },
  );

  ipcMain.on('web:request-autofill-suggestions', (event, url: string) => {
    if (event.sender.isDestroyed()) return;
    const hit = windowManager.getTabByWebContentsId(event.sender.id);
    if (!hit || hit.ctx.isIncognito || hit.tab.isPrivate) {
      event.sender.send('web:autofill-suggestions', { url, unlocked: false, credentials: [] });
      return;
    }
    const status = passwordManager.getStatus();
    const targetUrl = url || hit.tab.url;
    const credentials = status.unlocked
      ? passwordManager.getCredentialPreviewsForOrigin(targetUrl)
      : [];
    event.sender.send('web:autofill-suggestions', {
      url: targetUrl,
      unlocked: status.unlocked,
      credentials,
    });
  });

  ipcMain.on('web:apply-autofill', (event, payload: { entryId: string }) => {
    const hit = windowManager.getTabByWebContentsId(event.sender.id);
    if (!hit || !payload?.entryId) return;
    windowManager.autofillCredential(hit.ctx.id, hit.tab.id, payload.entryId);
  });

  ipcMain.on('web:check-extension-installed', (event, extId: string) => {
    if (event.sender.isDestroyed()) return;
    event.sender.send('web:extension-installed-status', {
      extId,
      installed: extensionManager.isExtensionInstalled(extId),
    });
  });

  ipcMain.on('web:install-webstore-extension', async (event, extId: string) => {
    try {
      const ext = await extensionManager.installFromWebStore(extId);
      if (!event.sender.isDestroyed()) {
        event.sender.send('web:install-webstore-result', {
          extId,
          ok: true,
          name: ext.name,
        });
      }
    } catch (err) {
      if (!event.sender.isDestroyed()) {
        event.sender.send('web:install-webstore-result', {
          extId,
          ok: false,
          error: err instanceof Error ? err.message : 'Installation failed.',
        });
      }
    }
  });

  // Chrome Extensions
  ipcMain.handle('extensions:list', () => extensionManager.listExtensions());

  ipcMain.handle('extensions:load-unpacked', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return null;
    return extensionManager.loadUnpackedDialog(win);
  });

  ipcMain.handle('extensions:install-crx', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return null;
    return extensionManager.installCrxDialog(win);
  });

  ipcMain.handle('extensions:install-webstore', async (_event, urlOrId: string) => {
    return extensionManager.installFromWebStore(urlOrId);
  });

  ipcMain.handle('extensions:toggle', async (_event, payload: { id: string; enabled: boolean }) => {
    await extensionManager.toggleExtension(payload.id, payload.enabled);
  });

  ipcMain.handle('extensions:pin', (_event, payload: { id: string; pinned: boolean }) => {
    extensionManager.setPinned(payload.id, payload.pinned);
  });

  ipcMain.handle('extensions:remove', (_event, id: string) => {
    extensionManager.removeExtension(id);
  });

  ipcMain.handle('extensions:open-popup', (event, payload: { id: string; anchorRect: Rect }) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    extensionManager.openExtensionPopup(win, payload.id, payload.anchorRect);
  });

  ipcMain.handle('extensions:open-options', (event, id: string) => {
    const ext = extensionManager.listExtensions().find((e) => e.id === id);
    if (!ext || !ext.enabled || !ext.optionsPath) return;
    const clean = ext.optionsPath.replace(/^\/+/, '');
    windowManager.openTab(getWindowId(event.sender), {
      url: `chrome-extension://${ext.id}/${clean}`,
      activate: true,
    });
  });

  // Local Sync & Family Updates
  ipcMain.handle('dialog:pick-directory', async (event, title?: string) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return null;
    const res = await dialog.showOpenDialog(win, {
      title: title || 'Select Folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('sync:now', () => syncManager.syncPersonalDataNow());
  ipcMain.handle('updates:check', () => syncManager.checkForLocalUpdates());
  ipcMain.handle('updates:install', () => syncManager.installLocalUpdate());

  // Files, Tab Hibernation, PiP, Screenshot & GitHub Auto-Updates
  ipcMain.handle('file:open-dialog', (event) => {
    return windowManager.openLocalFileDialog(getWindowId(event.sender));
  });

  ipcMain.handle('file:open-in-tab', (event, filePath: string) => {
    windowManager.openFilePathInTab(getWindowId(event.sender), filePath);
  });

  ipcMain.handle('tab:hibernate', (event, tabId: string) => {
    windowManager.hibernateTab(getWindowId(event.sender), tabId);
  });

  ipcMain.handle('tab:pip', (event) => {
    return windowManager.togglePictureInPicture(getWindowId(event.sender));
  });

  ipcMain.handle('tab:screenshot', (event) => {
    return windowManager.captureScreenshot(getWindowId(event.sender));
  });

  ipcMain.handle('github-update:check', () => githubUpdater.checkForUpdates(false));
  ipcMain.handle('github-update:download', () => githubUpdater.downloadUpdate());
  ipcMain.handle('github-update:install', () => githubUpdater.quitAndInstall());
}
