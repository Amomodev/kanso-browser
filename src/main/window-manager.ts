import {
  app,
  BrowserWindow,
  clipboard,
  ClipboardItem,
  dialog,
  Menu,
  session,
  shell,
  WebContentsView,
  type DownloadItem as ElectronDownloadItem,
  type Input,
  type Session,
  type WebContents,
} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getThemeDefinition } from '../shared/themes';
import type {
  BrowserSettings,
  DownloadItem,
  FindState,
  PasswordPromptState,
  SearchEngine,
  TabGroup,
  TabInfo,
  WindowState,
  Workspace,
} from '../shared/types';
import { attachAdBlocker } from './adblocker';
import { attachSessionCompatibility } from './chrome-stealth';
import { extensionManager } from './extension-manager';
import { githubUpdater } from './github-updater';
import { passwordManager } from './password-manager';
import { browserStore, DEFAULT_WORKSPACES } from './store';
import { syncManager } from './sync-manager';
import { YOUTUBE_ADBLOCK_CSS, YOUTUBE_ADBLOCK_SCRIPT } from './youtube-adblock';

const TOPBAR_HEIGHT = 38;
const FRAME_PAD = 8;
const SIDEBAR_WIDTH_EXPANDED = 256;
const SIDEBAR_WIDTH_COMPACT = 58;
const FIND_BAR_HEIGHT = 42;
const BANNER_HEIGHT = 44;
const SPLIT_GAP = 6;

interface TabRecord extends TabInfo {
  view: WebContentsView | null;
  privateSession?: Session | null;
  lastActiveAt: number;
}

interface ClosedTabEntry {
  workspaceId: string;
  url: string;
  title: string;
  isPinned: boolean;
  isEssential: boolean;
}

interface WindowContext {
  id: number;
  win: BrowserWindow;
  ses: Session;
  isIncognito: boolean;
  workspaces: Workspace[];
  activeWorkspaceId: string;
  tabGroups: TabGroup[];
  tabs: TabRecord[];
  activeTabId: string;
  mruTabIds: string[];
  mruCycling: boolean;
  mruSnapshot: string[];
  mruIndex: number;
  splitTabId: string | null;
  splitRatio: number;
  closedStack: ClosedTabEntry[];
  findState: FindState;
  passwordPrompt: PasswordPromptState | null;
  adBlockedCount: number;
  hoveredUrl: string;
  toastMessage: string | null;
  toastTimer: NodeJS.Timeout | null;
  overlayOpen: boolean;
  rendererReady: boolean;
}

function isLikelyAuthPopup(urlStr: string, features: string): boolean {
  const hasDimensions = /width=\d+|height=\d+/i.test(features);
  if (!hasDimensions) return false;
  try {
    const u = new URL(urlStr);
    if (/\.(pdf|png|jpe?g|gif|webp|svg|mp4|webm|mp3|wav|txt|md|json|xml|csv|html?)$/i.test(u.pathname)) {
      return false;
    }
    const full = `${u.hostname}${u.pathname}`.toLowerCase();
    return /(accounts\.google\.com|login\.microsoftonline\.com|login\.live\.com|appleid\.apple\.com|auth0\.com|clerk\.|\/oauth|\/authorize|\/signin|\/login|\/auth\/)/i.test(
      full,
    );
  } catch {
    return false;
  }
}

function isInternalUrl(url: string): boolean {
  return !url || url.startsWith('kanso://');
}

function getSearchUrl(query: string, engine: SearchEngine): string {
  const q = encodeURIComponent(query);
  switch (engine) {
    case 'duckduckgo':
      return `https://duckduckgo.com/?q=${q}`;
    case 'brave':
      return `https://search.brave.com/search?q=${q}`;
    case 'startpage':
      return `https://www.startpage.com/do/search?q=${q}`;
    case 'bing':
      return `https://www.bing.com/search?q=${q}`;
    case 'qwant':
      return `https://www.qwant.com/?q=${q}`;
    case 'google':
    default:
      return `https://www.google.com/search?q=${q}`;
  }
}

export function resolveNavigationInput(raw: string, engine: SearchEngine): string {
  const input = raw.trim().replace(/^"(.*)"$/, '$1');
  if (!input) return 'kanso://newtab';

  if (
    /^(kanso|https?|file|chrome-extension|about|view-source):\/\//i.test(input) ||
    input.startsWith('about:') ||
    input.startsWith('view-source:')
  ) {
    return input;
  }

  // Local Windows drive path (e.g. C:\Users\...\doc.pdf) -> open directly as file:// URL
  if (/^[A-Za-z]:[\\/]/.test(input)) {
    try {
      if (fs.existsSync(input)) {
        return pathToFileURL(path.resolve(input)).toString();
      }
    } catch {
      // Ignore fs errors
    }
  }

  if (/^localhost(:\d+)?(\/.*)?$/i.test(input)) {
    return `http://${input}`;
  }

  if (/^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/.*)?$/.test(input)) {
    return `http://${input}`;
  }

  if (!/\s/.test(input) && /^[^\s]+\.[a-z]{2,}(:\d+)?(\/.*)?$/i.test(input)) {
    return `https://${input}`;
  }

  return getSearchUrl(input, engine);
}

function getUniqueDownloadPath(dir: string, filename: string): string {
  const safeName = filename.replace(/[<>:"/\\|?*]/g, '_') || 'download';
  const ext = path.extname(safeName);
  const base = path.basename(safeName, ext);
  let candidate = path.join(dir, safeName);
  let counter = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${base} (${counter})${ext}`);
    counter++;
  }
  return candidate;
}

export class WindowManager {
  private windows = new Map<number, WindowContext>();
  private webContentsToWindow = new Map<number, { windowId: number; tabId: string }>();
  private activeDownloads = new Map<string, ElectronDownloadItem>();
  private hookedDownloadSessions = new WeakSet<Session>();
  private nextId = 1;

  init(): void {
    extensionManager.onChange(() => this.broadcastAll());
    passwordManager.onChange(() => this.broadcastAll());
    syncManager.onChange(() => this.broadcastAll());
    githubUpdater.onChange(() => this.broadcastAll());

    // Automatic background tab hibernation (Memory Saver)
    setInterval(() => {
      const minutes = browserStore.getSettings().hibernateMinutes;
      if (!minutes || minutes <= 0) return;
      const thresholdMs = minutes * 60_000;
      const now = Date.now();
      for (const ctx of this.windows.values()) {
        let changed = false;
        for (const tab of ctx.tabs) {
          if (
            tab.id !== ctx.activeTabId &&
            tab.id !== ctx.splitTabId &&
            tab.view &&
            !tab.isHibernated &&
            !tab.isAudible &&
            !tab.isLoading &&
            !isInternalUrl(tab.url) &&
            now - tab.lastActiveAt >= thresholdMs
          ) {
            this.discardView(ctx, tab);
            tab.isHibernated = true;
            changed = true;
          }
        }
        if (changed) this.emitState(ctx);
      }
    }, 60_000);
  }

  private uid(prefix: string): string {
    return `${prefix}-${Date.now()}-${this.nextId++}`;
  }

  getWindowContext(windowId: number): WindowContext | undefined {
    return this.windows.get(windowId);
  }

  getContextBySender(sender: WebContents): WindowContext | undefined {
    const win = BrowserWindow.fromWebContents(sender);
    if (win && this.windows.has(win.id)) {
      return this.windows.get(win.id);
    }
    const mapped = this.webContentsToWindow.get(sender.id);
    if (mapped) {
      return this.windows.get(mapped.windowId);
    }
    return undefined;
  }

  getTabByWebContentsId(wcId: number): { ctx: WindowContext; tab: TabRecord } | null {
    const mapped = this.webContentsToWindow.get(wcId);
    if (!mapped) return null;
    const ctx = this.windows.get(mapped.windowId);
    if (!ctx) return null;
    const tab = ctx.tabs.find((t) => t.id === mapped.tabId);
    if (!tab) return null;
    return { ctx, tab };
  }

  createWindow(options?: { isIncognito?: boolean; restoreFromSession?: boolean; initialUrl?: string }): BrowserWindow {
    const isIncognito = Boolean(options?.isIncognito);
    const ses = isIncognito
      ? session.fromPartition(`incognito-${Date.now()}-${this.nextId++}`)
      : session.defaultSession;

    attachSessionCompatibility(ses);

    attachAdBlocker(ses, (wcId) => {
      if (wcId === undefined) return;
      const hit = this.getTabByWebContentsId(wcId);
      if (hit) {
        hit.ctx.adBlockedCount++;
        this.emitState(hit.ctx);
      }
    });
    this.hookSessionDownloads(ses);

    const settings = browserStore.getSettings();
    const iconPath = path.resolve(__dirname, '../../assets/icon.png');

    const win = new BrowserWindow({
      width: 1360,
      height: 860,
      minWidth: 820,
      minHeight: 560,
      frame: false,
      backgroundColor: getThemeDefinition(settings.theme).shellBg,
      icon: fs.existsSync(iconPath) ? iconPath : undefined,
      show: false,
      webPreferences: {
        preload: path.resolve(__dirname, '../preload/shell-preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });

    const ctx: WindowContext = {
      id: win.id,
      win,
      ses,
      isIncognito,
      workspaces: DEFAULT_WORKSPACES.map((w) => ({ ...w })),
      activeWorkspaceId: DEFAULT_WORKSPACES[0].id,
      tabGroups: [],
      tabs: [],
      activeTabId: '',
      mruTabIds: [],
      mruCycling: false,
      mruSnapshot: [],
      mruIndex: 0,
      splitTabId: null,
      splitRatio: 0.5,
      closedStack: [],
      findState: { open: false, query: '', activeMatchOrdinal: 0, matches: 0 },
      passwordPrompt: null,
      adBlockedCount: 0,
      hoveredUrl: '',
      toastMessage: null,
      toastTimer: null,
      overlayOpen: false,
      rendererReady: false,
    };

    this.windows.set(win.id, ctx);

    // Load shell UI
    const rendererHtml = path.resolve(__dirname, '../renderer/index.html');
    void win.loadFile(rendererHtml);

    // Restore session or create initial tab
    if (!isIncognito && options?.restoreFromSession && settings.restoreSession) {
      const snap = browserStore.getSession();
      if (snap && snap.tabs.length > 0 && snap.workspaces.length > 0) {
        ctx.workspaces = snap.workspaces;
        ctx.activeWorkspaceId = snap.activeWorkspaceId || snap.workspaces[0].id;
        if (Array.isArray(snap.tabGroups)) {
          ctx.tabGroups = snap.tabGroups.map((g) => ({ ...g }));
        }
        for (const t of snap.tabs) {
          this.createTabInternal(ctx, {
            url: t.url || 'kanso://newtab',
            workspaceId: t.workspaceId || ctx.activeWorkspaceId,
            groupId: t.groupId ?? null,
            isPinned: t.isPinned,
            isEssential: t.isEssential,
            title: t.title,
            favicon: t.favicon,
            activate: false,
          });
        }
        const targetTab = ctx.tabs[snap.activeTabIndex] ?? ctx.tabs[0];
        if (targetTab) {
          ctx.activeTabId = targetTab.id;
          ctx.activeWorkspaceId = targetTab.workspaceId;
          this.recordMruVisit(ctx, targetTab.id);
        }
      }
    }

    if (ctx.tabs.length === 0) {
      const first = this.createTabInternal(ctx, {
        url: options?.initialUrl || 'kanso://newtab',
        workspaceId: ctx.activeWorkspaceId,
        activate: true,
      });
      ctx.activeTabId = first.id;
    }

    // Window events
    win.once('ready-to-show', () => {
      win.show();
      this.updateViewBounds(ctx);
      this.restoreFocus(ctx);
      this.emitState(ctx);
    });

    win.on('resize', () => this.updateViewBounds(ctx));
    win.on('maximize', () => this.emitState(ctx));
    win.on('unmaximize', () => this.emitState(ctx));
    win.on('enter-full-screen', () => {
      this.updateViewBounds(ctx);
      this.emitState(ctx);
    });
    win.on('leave-full-screen', () => {
      this.updateViewBounds(ctx);
      this.emitState(ctx);
    });
    win.on('blur', () => {
      if (ctx.mruCycling) {
        this.commitMruCycle(ctx);
      }
    });

    win.webContents.on('before-input-event', (event, input) => {
      this.handleShortcutInput(ctx, event, input);
    });
    this.attachMruInputTracking(ctx, win.webContents);

    win.on('close', () => {
      if (!ctx.isIncognito) {
        this.saveCurrentSession(ctx);
      }
      for (const tab of ctx.tabs) {
        if (tab.view) {
          this.webContentsToWindow.delete(tab.view.webContents.id);
          if (!tab.view.webContents.isDestroyed()) {
            tab.view.webContents.close();
          }
        }
      }
      this.windows.delete(win.id);
    });

    return win;
  }

  saveAllSessions(): void {
    for (const ctx of this.windows.values()) {
      if (!ctx.isIncognito) {
        this.saveCurrentSession(ctx);
      }
    }
  }

  private saveCurrentSession(ctx: WindowContext): void {
    const persistable = ctx.tabs.filter((t) => !t.isPrivate);
    if (persistable.length === 0) return;
    const activeIndex = Math.max(0, persistable.findIndex((t) => t.id === ctx.activeTabId));
    browserStore.saveSession({
      workspaces: ctx.workspaces,
      activeWorkspaceId: ctx.activeWorkspaceId,
      tabGroups: ctx.tabGroups,
      tabs: persistable.map((t) => ({
        workspaceId: t.workspaceId,
        groupId: t.groupId ?? null,
        url: t.url,
        title: t.title,
        favicon: t.favicon,
        isPinned: t.isPinned,
        isEssential: t.isEssential,
      })),
      activeTabIndex: activeIndex,
    });
  }

  private hookSessionDownloads(ses: Session): void {
    if (this.hookedDownloadSessions.has(ses)) return;
    this.hookedDownloadSessions.add(ses);

    ses.on('will-download', (_event, item, webContents) => {
      const id = this.uid('dl');
      this.activeDownloads.set(id, item);

      if (!item.getSavePath()) {
        const downloadsDir = app.getPath('downloads');
        item.setSavePath(getUniqueDownloadPath(downloadsDir, item.getFilename()));
      }

      const record: DownloadItem = {
        id,
        filename: item.getFilename(),
        url: item.getURL(),
        savePath: item.getSavePath(),
        totalBytes: item.getTotalBytes(),
        receivedBytes: item.getReceivedBytes(),
        state: 'progressing',
        startedAt: Date.now(),
      };

      const hitTab = this.getTabByWebContentsId(webContents.id);
      const isPrivate = Boolean(hitTab?.ctx.isIncognito || hitTab?.tab.isPrivate);
      if (!isPrivate) browserStore.upsertDownload(record);
      this.broadcastAll();

      item.on('updated', (_ev, state) => {
        record.receivedBytes = item.getReceivedBytes();
        record.totalBytes = item.getTotalBytes();
        record.savePath = item.getSavePath() || record.savePath;
        record.state = item.isPaused()
          ? 'paused'
          : state === 'interrupted'
            ? 'interrupted'
            : 'progressing';
        if (!isPrivate) browserStore.upsertDownload(record);
        this.broadcastAll();
      });

      item.once('done', (_ev, state) => {
        this.activeDownloads.delete(id);
        record.receivedBytes = item.getReceivedBytes();
        record.totalBytes = item.getTotalBytes();
        record.savePath = item.getSavePath() || record.savePath;
        record.state = state;
        if (!isPrivate) browserStore.upsertDownload(record);
        this.broadcastAll();
      });
    });
  }

  private createTabInternal(
    ctx: WindowContext,
    opts: {
      url?: string;
      workspaceId?: string;
      groupId?: string | null;
      isPinned?: boolean;
      isEssential?: boolean;
      isPrivate?: boolean;
      title?: string;
      favicon?: string;
      activate?: boolean;
    },
  ): TabRecord {
    const id = this.uid('tab');
    const url = opts.url || 'kanso://newtab';
    const isPrivate = Boolean(opts.isPrivate || ctx.isIncognito);
    let privateSession: Session | null = null;
    if (isPrivate && !ctx.isIncognito) {
      privateSession = session.fromPartition(`private-tab-${Date.now()}-${this.nextId++}`);
      attachSessionCompatibility(privateSession);
      attachAdBlocker(privateSession, (wcId) => {
        if (wcId === undefined) return;
        const hit = this.getTabByWebContentsId(wcId);
        if (hit) {
          hit.ctx.adBlockedCount++;
          this.emitState(hit.ctx);
        }
      });
      this.hookSessionDownloads(privateSession);
    }

    const tab: TabRecord = {
      id,
      workspaceId: opts.workspaceId || ctx.activeWorkspaceId,
      groupId: opts.groupId ?? null,
      title: opts.title || (isInternalUrl(url) ? this.getInternalPageTitle(url) : url),
      url,
      favicon: opts.favicon || '',
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      isPinned: Boolean(opts.isPinned),
      isEssential: Boolean(opts.isEssential),
      isMuted: false,
      isAudible: false,
      zoomFactor: 1,
      hasLoginForm: false,
      isHibernated: false,
      isPrivate,
      privateSession,
      view: null,
      lastActiveAt: Date.now(),
    };

    ctx.tabs.push(tab);

    if (!isInternalUrl(url)) {
      this.ensureWebView(ctx, tab);
      void tab.view!.webContents.loadURL(url).catch(() => {});
    }

    if (opts.activate !== false) {
      ctx.activeTabId = tab.id;
      ctx.activeWorkspaceId = tab.workspaceId;
      this.commitMruCycle(ctx, tab.id);
    } else if (!ctx.mruTabIds.includes(tab.id)) {
      ctx.mruTabIds.push(tab.id);
    }

    return tab;
  }

  private ensureWebView(ctx: WindowContext, tab: TabRecord): WebContentsView {
    if (tab.view) return tab.view;

    const view = new WebContentsView({
      webPreferences: {
        session: tab.privateSession || ctx.ses,
        preload: path.resolve(__dirname, '../preload/web-preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        plugins: true,
      },
    });

    tab.view = view;
    view.setVisible(false);
    ctx.win.contentView.addChildView(view);
    this.webContentsToWindow.set(view.webContents.id, { windowId: ctx.id, tabId: tab.id });

    const wc = view.webContents;

    wc.on('did-start-loading', () => {
      tab.isLoading = true;
      tab.hasLoginForm = false;
      this.emitState(ctx);
    });

    wc.on('did-stop-loading', () => {
      tab.isLoading = false;
      tab.canGoBack = wc.canGoBack();
      tab.canGoForward = wc.canGoForward();
      tab.title = wc.getTitle() || tab.url;
      this.emitState(ctx);
    });

    wc.on('page-title-updated', (_e, title) => {
      tab.title = title || tab.url;
      if (!ctx.isIncognito && !tab.isPrivate) {
        browserStore.updateHistoryMeta(tab.url, tab.title, tab.favicon);
      }
      this.emitState(ctx);
    });

    wc.on('page-favicon-updated', (_e, favicons) => {
      if (favicons.length > 0) {
        tab.favicon = favicons[0];
        if (!ctx.isIncognito && !tab.isPrivate) {
          browserStore.updateHistoryMeta(tab.url, tab.title, tab.favicon);
        }
        this.emitState(ctx);
      }
    });

    const applyYouTubeAdBlock = (url: string) => {
      if (!browserStore.getSettings().adBlockEnabled || !url) return;
      try {
        const host = new URL(url).hostname.toLowerCase();
        if (/(^|\.)youtube\.com$/.test(host)) {
          void wc.insertCSS(YOUTUBE_ADBLOCK_CSS).catch(() => {});
          void wc.executeJavaScript(YOUTUBE_ADBLOCK_SCRIPT, true).catch(() => {});
        }
      } catch {
        // Ignore malformed URLs
      }
    };

    wc.on('dom-ready', () => {
      applyYouTubeAdBlock(wc.getURL());
    });

    const onNav = (url: string) => {
      tab.url = url;
      tab.canGoBack = wc.canGoBack();
      tab.canGoForward = wc.canGoForward();
      applyYouTubeAdBlock(url);
      if (!ctx.isIncognito && !tab.isPrivate) {
        browserStore.recordHistory(url, wc.getTitle() || url, tab.favicon);
      }
      if (tab.id === ctx.activeTabId && !ctx.mruCycling) {
        this.recordMruVisit(ctx, tab.id);
      }
      if (ctx.passwordPrompt && ctx.passwordPrompt.tabId === tab.id) {
        try {
          if (new URL(url).origin !== ctx.passwordPrompt.origin) {
            ctx.passwordPrompt = null;
            this.updateViewBounds(ctx);
          }
        } catch {
          // Ignore malformed URL
        }
      }
      this.emitState(ctx);
    };

    wc.on('did-navigate', (_e, url) => onNav(url));
    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      if (isMainFrame) onNav(url);
    });

    wc.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return;
      tab.isLoading = false;
      tab.title = `Failed: ${validatedURL}`;
      const safeUrl = validatedURL.replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const safeErr = errorDescription.replace(/</g, '&lt;').replace(/>/g, '&gt;');
      void wc.loadURL(
        `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html>
<html><body style="margin:0;background:#141417;color:#ececef;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;">
<div style="max-width:460px;padding:32px;background:#1c1c21;border:1px solid rgba(255,255,255,0.08);border-radius:14px;">
<div style="font-size:13px;color:#8e8e93;margin-bottom:8px;">PAGE COULD NOT BE LOADED</div>
<h2 style="margin:0 0 10px;font-size:20px;font-weight:600;">${safeErr} (${errorCode})</h2>
<div style="font-size:13px;color:#a1a1aa;word-break:break-all;margin-bottom:20px;">${safeUrl}</div>
<button onclick="location.href='${safeUrl}'" style="background:#ececef;color:#141417;border:none;padding:9px 16px;border-radius:8px;font-weight:600;cursor:pointer;">Try Again</button>
</div></body></html>`)}`,
      );
      this.emitState(ctx);
    });

    wc.on('audio-state-changed', (event) => {
      tab.isAudible = event.audible;
      this.emitState(ctx);
    });

    wc.on('found-in-page', (_e, result) => {
      if (ctx.activeTabId === tab.id) {
        ctx.findState.activeMatchOrdinal = result.activeMatchOrdinal;
        ctx.findState.matches = result.matches;
        this.emitState(ctx);
      }
    });

    wc.on('update-target-url', (_e, url) => {
      if (ctx.activeTabId === tab.id) {
        ctx.hoveredUrl = url || '';
        this.emitState(ctx);
      }
    });

    wc.on('before-input-event', (event, input) => {
      this.handleShortcutInput(ctx, event, input);
    });
    this.attachMruInputTracking(ctx, wc, tab.id);

    wc.setWindowOpenHandler((details) => {
      const f = details.features || '';
      if (isLikelyAuthPopup(details.url, f)) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 520,
            height: 680,
            autoHideMenuBar: true,
            webPreferences: {
              session: tab.privateSession || ctx.ses,
              preload: path.resolve(__dirname, '../preload/web-preload.cjs'),
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true,
              plugins: true,
            },
          },
        };
      }
      // Open PDFs, files, documents, media, and regular target="_blank" links in a new tab
      this.openTab(ctx.id, { url: details.url, activate: true, isPrivate: tab.isPrivate });
      return { action: 'deny' };
    });

    wc.on('context-menu', (_event, params) => {
      this.showWebContextMenu(ctx, tab, params);
    });

    return view;
  }

  private showWebContextMenu(
    ctx: WindowContext,
    tab: TabRecord,
    params: Electron.ContextMenuParams,
  ): void {
    const wc = tab.view?.webContents;
    if (!wc) return;

    const settings = browserStore.getSettings();
    const template: Electron.MenuItemConstructorOptions[] = [];

    if (params.linkURL) {
      template.push(
        {
          label: 'Open Link in New Tab',
          click: () => this.openTab(ctx.id, { url: params.linkURL, activate: true, isPrivate: tab.isPrivate }),
        },
        {
          label: 'Open Link in Private Tab',
          click: () => this.openTab(ctx.id, { url: params.linkURL, activate: true, isPrivate: true }),
        },
        {
          label: 'Open Link in Split View',
          click: () => {
            const newTab = this.openTab(ctx.id, { url: params.linkURL, activate: false, isPrivate: tab.isPrivate });
            this.setSplitTab(ctx.id, newTab.id);
          },
        },
        {
          label: 'Open Link in Private Split View',
          click: () => {
            const newTab = this.openTab(ctx.id, { url: params.linkURL, activate: false, isPrivate: true });
            this.setSplitTab(ctx.id, newTab.id);
          },
        },
        {
          label: 'Copy Link Address',
          click: () => clipboard.writeText(params.linkURL),
        },
        { type: 'separator' },
      );
    }

    if (params.hasImageContents && params.srcURL) {
      template.push(
        {
          label: 'Open Image in New Tab',
          click: () => this.openTab(ctx.id, { url: params.srcURL, activate: true }),
        },
        {
          label: 'Save Image As...',
          click: () => wc.downloadURL(params.srcURL),
        },
        {
          label: 'Copy Image Address',
          click: () => clipboard.writeText(params.srcURL),
        },
        { type: 'separator' },
      );
    }

    if (params.isEditable) {
      template.push(
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        { type: 'separator' },
      );
    } else if (params.selectionText.trim()) {
      const sel = params.selectionText.trim();
      const short = sel.length > 32 ? `${sel.slice(0, 32)}...` : sel;
      template.push(
        { role: 'copy' },
        {
          label: `Search "${short}"`,
          click: () =>
            this.openTab(ctx.id, {
              url: getSearchUrl(sel, settings.searchEngine),
              activate: true,
            }),
        },
        { type: 'separator' },
      );
    }

    // Password Manager autofill submenu
    if (!ctx.isIncognito && passwordManager.getStatus().unlocked) {
      const creds = passwordManager.getEntriesForOrigin(tab.url);
      if (creds.length > 0) {
        template.push({
          label: 'Autofill Password',
          submenu: creds.map((c) => ({
            label: `${c.username || '(no username)'} — ${c.title}`,
            click: () => this.autofillCredential(ctx.id, tab.id, c.id),
          })),
        });
      }
      template.push({
        label: 'Open Password Manager',
        click: () => this.openOrFocusInternalPage(ctx.id, 'kanso://passwords'),
      });
      template.push({ type: 'separator' });
    }

    template.push(
      {
        label: 'Back',
        enabled: wc.canGoBack(),
        click: () => wc.goBack(),
      },
      {
        label: 'Forward',
        enabled: wc.canGoForward(),
        click: () => wc.goForward(),
      },
      {
        label: 'Reload',
        click: () => wc.reload(),
      },
      { type: 'separator' },
      {
        label: 'Save Page As...',
        click: () => void this.savePageAs(ctx, tab),
      },
      {
        label: 'Print...',
        click: () => wc.print(),
      },
      {
        label: 'View Page Source',
        click: () => this.viewSource(ctx, tab),
      },
      {
        label: 'Inspect Element',
        click: () => wc.inspectElement(params.x, params.y),
      },
    );

    const menu = Menu.buildFromTemplate(template);
    menu.popup({ window: ctx.win });
  }

  private getInternalPageTitle(url: string): string {
    if (url.startsWith('kanso://passwords')) return 'Passwords';
    if (url.startsWith('kanso://extensions')) return 'Extensions';
    if (url.startsWith('kanso://history')) return 'History';
    if (url.startsWith('kanso://bookmarks')) return 'Bookmarks';
    if (url.startsWith('kanso://downloads')) return 'Downloads';
    if (url.startsWith('kanso://settings')) return 'Settings';
    return 'New Tab';
  }

  private discardView(ctx: WindowContext, tab: TabRecord): void {
    if (!tab.view) return;
    try {
      ctx.win.contentView.removeChildView(tab.view);
    } catch {
      // Ignore if already removed
    }
    this.webContentsToWindow.delete(tab.view.webContents.id);
    if (!tab.view.webContents.isDestroyed()) {
      tab.view.webContents.close();
    }
    tab.view = null;
  }

  updateViewBounds(ctx: WindowContext): void {
    if (ctx.win.isDestroyed()) return;
    const { width, height } = ctx.win.getContentBounds();
    const settings = browserStore.getSettings();
    const isFullscreen = ctx.win.isFullScreen();

    const topBarH = isFullscreen ? 0 : TOPBAR_HEIGHT;
    const sidebarVisible = !settings.sidebarHidden && !isFullscreen;
    const sidebarW = sidebarVisible
      ? settings.sidebarCompact
        ? SIDEBAR_WIDTH_COMPACT
        : SIDEBAR_WIDTH_EXPANDED
      : 0;
    const pad = isFullscreen ? 0 : FRAME_PAD;

    const barsH =
      (ctx.findState.open ? FIND_BAR_HEIGHT : 0) +
      (ctx.passwordPrompt ? BANNER_HEIGHT : 0);

    const viewportX = sidebarVisible
      ? settings.sidebarPosition === 'left'
        ? sidebarW
        : pad
      : pad;
    const viewportW = Math.max(200, width - sidebarW - pad - (sidebarVisible ? 0 : pad));
    const viewportY = topBarH + barsH;
    const viewportH = Math.max(120, height - viewportY - pad);

    const activeTab = ctx.tabs.find((t) => t.id === ctx.activeTabId) || null;
    const splitTab =
      ctx.splitTabId && ctx.splitTabId !== ctx.activeTabId
        ? ctx.tabs.find((t) => t.id === ctx.splitTabId) || null
        : null;

    // Hide all views first
    for (const tab of ctx.tabs) {
      if (tab.view) tab.view.setVisible(false);
    }

    if (ctx.overlayOpen) return;

    if (splitTab) {
      const leftW = Math.max(160, Math.floor((viewportW - SPLIT_GAP) * ctx.splitRatio));
      const rightW = Math.max(160, viewportW - SPLIT_GAP - leftW);
      if (activeTab?.view && !isInternalUrl(activeTab.url)) {
        activeTab.view.setBounds({ x: viewportX, y: viewportY, width: leftW, height: viewportH });
        activeTab.view.setVisible(true);
      }
      if (splitTab.view && !isInternalUrl(splitTab.url)) {
        splitTab.view.setBounds({
          x: viewportX + leftW + SPLIT_GAP,
          y: viewportY,
          width: rightW,
          height: viewportH,
        });
        splitTab.view.setVisible(true);
      }
    } else if (activeTab?.view && !isInternalUrl(activeTab.url)) {
      activeTab.view.setBounds({ x: viewportX, y: viewportY, width: viewportW, height: viewportH });
      activeTab.view.setVisible(true);
    }
  }

  private getStateSnapshot(ctx: WindowContext): WindowState {
    const activeTab = ctx.tabs.find((t) => t.id === ctx.activeTabId);
    const matchingCredentialsCount =
      activeTab && !isInternalUrl(activeTab.url) && passwordManager.getStatus().unlocked
        ? passwordManager.getEntriesForOrigin(activeTab.url).length
        : 0;

    return {
      windowId: ctx.id,
      isIncognito: ctx.isIncognito,
      isMaximized: ctx.win.isMaximized(),
      isFullscreen: ctx.win.isFullScreen(),
      workspaces: ctx.workspaces,
      activeWorkspaceId: ctx.activeWorkspaceId,
      tabGroups: ctx.tabGroups.map((g) => ({ ...g })),
      tabs: ctx.tabs.map(({ view: _view, privateSession: _ps, lastActiveAt: _lastActiveAt, ...rest }) => rest),
      activeTabId: ctx.activeTabId,
      splitTabId: ctx.splitTabId,
      splitRatio: ctx.splitRatio,
      findState: { ...ctx.findState },
      passwordPrompt: ctx.passwordPrompt ? { ...ctx.passwordPrompt } : null,
      settings: browserStore.getSettings(),
      extensions: extensionManager.listExtensions(),
      downloads: browserStore.getDownloads(),
      adBlockedCount: ctx.adBlockedCount,
      vaultStatus: passwordManager.getStatus(),
      matchingCredentialsCount,
      syncStatus: syncManager.getStatus(),
      githubUpdate: githubUpdater.getStatus(),
      hoveredUrl: ctx.hoveredUrl,
      toastMessage: ctx.toastMessage,
    };
  }

  private recordMruVisit(ctx: WindowContext, tabId: string): void {
    if (!tabId) return;
    ctx.mruTabIds = [tabId, ...ctx.mruTabIds.filter((id) => id !== tabId)];
    const tab = ctx.tabs.find((t) => t.id === tabId);
    if (tab) {
      tab.lastActiveAt = Date.now();
    }
  }

  private commitMruCycle(ctx: WindowContext, tabId?: string): void {
    const targetId = tabId || ctx.activeTabId;
    ctx.mruCycling = false;
    ctx.mruSnapshot = [];
    ctx.mruIndex = 0;
    if (targetId) {
      this.recordMruVisit(ctx, targetId);
    }
  }

  private attachMruInputTracking(ctx: WindowContext, wc: WebContents, tabId?: string): void {
    wc.on('input-event', (_event, inputEvent) => {
      const ctrlHeld = Boolean(
        inputEvent.modifiers?.some((m) => m === 'control' || m === 'ctrl'),
      );
      if (ctx.mruCycling && !ctrlHeld) {
        this.commitMruCycle(ctx);
        return;
      }
      if (
        inputEvent.type === 'mouseDown' ||
        inputEvent.type === 'pointerDown' ||
        inputEvent.type === 'mouseWheel' ||
        inputEvent.type === 'gestureScrollBegin'
      ) {
        if (ctx.mruCycling) {
          this.commitMruCycle(ctx, tabId || ctx.activeTabId);
        } else if (tabId && (tabId === ctx.activeTabId || tabId === ctx.splitTabId)) {
          this.recordMruVisit(ctx, tabId);
        }
      }
    });
  }

  private restoreFocus(ctx: WindowContext): void {
    if (ctx.win.isDestroyed()) return;
    if (ctx.overlayOpen || ctx.findState.open) {
      ctx.win.webContents.focus();
      return;
    }
    const active = ctx.tabs.find((t) => t.id === ctx.activeTabId);
    if (!active || isInternalUrl(active.url)) {
      ctx.win.webContents.focus();
      if (active?.url === 'kanso://newtab') {
        ctx.win.webContents.send('renderer:command', { type: 'focus-newtab-search' });
      }
      return;
    }
    if (active.view && !active.view.webContents.isDestroyed()) {
      active.view.webContents.focus();
    } else {
      ctx.win.webContents.focus();
    }
  }

  private showToast(ctx: WindowContext, message: string, durationMs = 3200): void {
    if (ctx.toastTimer) clearTimeout(ctx.toastTimer);
    ctx.toastMessage = message;
    this.emitState(ctx);
    ctx.toastTimer = setTimeout(() => {
      ctx.toastMessage = null;
      ctx.toastTimer = null;
      this.emitState(ctx);
    }, durationMs);
  }

  emitState(ctx: WindowContext): void {
    if (ctx.win.isDestroyed() || !ctx.rendererReady) return;
    ctx.win.webContents.send('window:state', this.getStateSnapshot(ctx));
  }

  broadcastAll(): void {
    for (const ctx of this.windows.values()) {
      this.emitState(ctx);
    }
  }

  markRendererReady(windowId: number): WindowState | null {
    const ctx = this.windows.get(windowId);
    if (!ctx) return null;
    ctx.rendererReady = true;
    this.updateViewBounds(ctx);
    return this.getStateSnapshot(ctx);
  }

  // --- Tab & Navigation Operations ---

  openTab(
    windowId: number,
    opts?: {
      url?: string;
      workspaceId?: string;
      groupId?: string | null;
      activate?: boolean;
      isPinned?: boolean;
      isEssential?: boolean;
      isPrivate?: boolean;
    },
  ): TabRecord {
    const ctx = this.windows.get(windowId);
    if (!ctx) throw new Error('Window not found');
    const resolved = opts?.url
      ? resolveNavigationInput(opts.url, browserStore.getSettings().searchEngine)
      : 'kanso://newtab';
    const tab = this.createTabInternal(ctx, {
      url: resolved,
      workspaceId: opts?.workspaceId || ctx.activeWorkspaceId,
      groupId: opts?.groupId ?? null,
      activate: opts?.activate !== false,
      isPinned: opts?.isPinned,
      isEssential: opts?.isEssential,
      isPrivate: opts?.isPrivate,
    });
    this.updateViewBounds(ctx);
    if (opts?.activate !== false) {
      this.restoreFocus(ctx);
    }
    this.emitState(ctx);
    return tab;
  }

  openOrFocusInternalPage(windowId: number, kansoUrl: string): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const existing = ctx.tabs.find(
      (t) => t.url === kansoUrl && (t.workspaceId === ctx.activeWorkspaceId || t.isEssential),
    );
    if (existing) {
      this.activateTab(windowId, existing.id);
      return;
    }
    this.openTab(windowId, { url: kansoUrl, activate: true });
  }

  activateTab(windowId: number, tabId: string, opts?: { skipMruCommit?: boolean }): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const tab = ctx.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    ctx.activeTabId = tab.id;
    ctx.hoveredUrl = '';
    if (!tab.isEssential) {
      ctx.activeWorkspaceId = tab.workspaceId;
    }
    if (!opts?.skipMruCommit) {
      this.commitMruCycle(ctx, tab.id);
    } else {
      tab.lastActiveAt = Date.now();
    }
    if (tab.isHibernated && !isInternalUrl(tab.url)) {
      tab.isHibernated = false;
      const view = this.ensureWebView(ctx, tab);
      void view.webContents.loadURL(tab.url).catch(() => {});
    }
    if (ctx.findState.open) {
      ctx.findState.open = false;
      ctx.findState.matches = 0;
      ctx.findState.activeMatchOrdinal = 0;
    }
    this.updateViewBounds(ctx);
    this.restoreFocus(ctx);
    this.emitState(ctx);
  }

  closeTab(windowId: number, tabId?: string): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const targetId = tabId || ctx.activeTabId;
    const idx = ctx.tabs.findIndex((t) => t.id === targetId);
    if (idx === -1) return;
    const tab = ctx.tabs[idx];

    if (!isInternalUrl(tab.url) && !tab.isPrivate) {
      ctx.closedStack.push({
        workspaceId: tab.workspaceId,
        url: tab.url,
        title: tab.title,
        isPinned: tab.isPinned,
        isEssential: tab.isEssential,
      });
      if (ctx.closedStack.length > 30) ctx.closedStack.shift();
    }

    if (ctx.splitTabId === tab.id) {
      ctx.splitTabId = null;
    }
    if (ctx.passwordPrompt?.tabId === tab.id) {
      ctx.passwordPrompt = null;
    }

    ctx.mruTabIds = ctx.mruTabIds.filter((id) => id !== tab.id);
    ctx.mruCycling = false;
    ctx.mruSnapshot = [];
    this.discardView(ctx, tab);
    if (tab.privateSession) {
      void tab.privateSession.clearStorageData().catch(() => {});
      void tab.privateSession.clearCache().catch(() => {});
      tab.privateSession = null;
    }
    ctx.tabs.splice(idx, 1);

    if (ctx.tabs.length === 0) {
      const replacement = this.createTabInternal(ctx, {
        url: 'kanso://newtab',
        workspaceId: ctx.activeWorkspaceId,
        activate: true,
      });
      ctx.activeTabId = replacement.id;
    } else if (ctx.activeTabId === targetId) {
      const sameWsTabs = ctx.tabs.filter(
        (t) => t.workspaceId === ctx.activeWorkspaceId || t.isEssential,
      );
      const sameWsSet = new Set(sameWsTabs.map((t) => t.id));
      const mruCandidateId = ctx.mruTabIds.find((id) => sameWsSet.has(id));
      const mruCandidate = mruCandidateId
        ? ctx.tabs.find((t) => t.id === mruCandidateId)
        : undefined;
      const next =
        mruCandidate ||
        sameWsTabs[Math.min(idx, sameWsTabs.length - 1)] ||
        ctx.tabs[Math.min(idx, ctx.tabs.length - 1)];
      ctx.activeTabId = next.id;
      this.recordMruVisit(ctx, next.id);
      if (next.isHibernated && !isInternalUrl(next.url)) {
        next.isHibernated = false;
        const view = this.ensureWebView(ctx, next);
        void view.webContents.loadURL(next.url).catch(() => {});
      }
    }

    this.updateViewBounds(ctx);
    this.restoreFocus(ctx);
    this.emitState(ctx);
  }

  closeOtherTabs(windowId: number, keepTabId: string): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const toClose = ctx.tabs.filter(
      (t) => t.id !== keepTabId && !t.isPinned && !t.isEssential && t.workspaceId === ctx.activeWorkspaceId,
    );
    for (const t of toClose) {
      this.closeTab(windowId, t.id);
    }
  }

  reopenClosedTab(windowId: number): void {
    const ctx = this.windows.get(windowId);
    if (!ctx || ctx.closedStack.length === 0) return;
    const entry = ctx.closedStack.pop()!;
    this.openTab(windowId, {
      url: entry.url,
      workspaceId: entry.workspaceId,
      isPinned: entry.isPinned,
      isEssential: entry.isEssential,
      activate: true,
    });
  }

  duplicateTab(windowId: number, tabId: string): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const tab = ctx.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    this.openTab(windowId, { url: tab.url, workspaceId: tab.workspaceId, activate: true });
  }

  navigateTab(windowId: number, tabId: string | undefined, input: string): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const tab = ctx.tabs.find((t) => t.id === (tabId || ctx.activeTabId));
    if (!tab) return;

    const targetUrl = resolveNavigationInput(input, browserStore.getSettings().searchEngine);
    tab.url = targetUrl;
    tab.hasLoginForm = false;
    tab.isHibernated = false;
    if (tab.id === ctx.activeTabId) {
      this.commitMruCycle(ctx, tab.id);
    } else {
      tab.lastActiveAt = Date.now();
    }

    if (isInternalUrl(targetUrl)) {
      tab.title = this.getInternalPageTitle(targetUrl);
      tab.isLoading = false;
      tab.canGoBack = false;
      tab.canGoForward = false;
      tab.favicon = '';
      this.discardView(ctx, tab);
    } else {
      const view = this.ensureWebView(ctx, tab);
      void view.webContents.loadURL(targetUrl).catch(() => {});
    }

    this.updateViewBounds(ctx);
    if (tab.id === ctx.activeTabId) {
      this.restoreFocus(ctx);
    }
    this.emitState(ctx);
  }

  goBack(windowId: number, tabId?: string): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const tab = ctx.tabs.find((t) => t.id === (tabId || ctx.activeTabId));
    if (tab?.view?.webContents.canGoBack()) {
      tab.view.webContents.goBack();
    }
  }

  goForward(windowId: number, tabId?: string): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const tab = ctx.tabs.find((t) => t.id === (tabId || ctx.activeTabId));
    if (tab?.view?.webContents.canGoForward()) {
      tab.view.webContents.goForward();
    }
  }

  reloadTab(windowId: number, tabId?: string, ignoreCache = false): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const tab = ctx.tabs.find((t) => t.id === (tabId || ctx.activeTabId));
    if (!tab?.view) return;
    if (tab.isLoading && !ignoreCache) {
      tab.view.webContents.stop();
    } else if (ignoreCache) {
      tab.view.webContents.reloadIgnoringCache();
    } else {
      tab.view.webContents.reload();
    }
  }

  stopTab(windowId: number, tabId?: string): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const tab = ctx.tabs.find((t) => t.id === (tabId || ctx.activeTabId));
    tab?.view?.webContents.stop();
  }

  togglePinTab(windowId: number, tabId: string): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const tab = ctx.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    tab.isPinned = !tab.isPinned;
    if (!tab.isPinned) tab.isEssential = false;
    this.emitState(ctx);
  }

  toggleEssentialTab(windowId: number, tabId: string): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const tab = ctx.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    tab.isEssential = !tab.isEssential;
    if (tab.isEssential) {
      tab.isPinned = true;
      tab.groupId = null;
    }
    this.emitState(ctx);
  }

  toggleMuteTab(windowId: number, tabId?: string): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const tab = ctx.tabs.find((t) => t.id === (tabId || ctx.activeTabId));
    if (!tab) return;
    tab.isMuted = !tab.isMuted;
    tab.view?.webContents.setAudioMuted(tab.isMuted);
    this.emitState(ctx);
  }

  reorderTab(windowId: number, draggedId: string, targetId: string): void {
    const ctx = this.windows.get(windowId);
    if (!ctx || draggedId === targetId) return;
    const fromIdx = ctx.tabs.findIndex((t) => t.id === draggedId);
    const toIdx = ctx.tabs.findIndex((t) => t.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = ctx.tabs.splice(fromIdx, 1);
    ctx.tabs.splice(toIdx, 0, moved);
    this.emitState(ctx);
  }

  setZoom(windowId: number, delta: number | 'reset'): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const tab = ctx.tabs.find((t) => t.id === ctx.activeTabId);
    if (!tab?.view) return;
    const next =
      delta === 'reset' ? 1 : Math.max(0.3, Math.min(3, Number((tab.zoomFactor + delta).toFixed(2))));
    tab.zoomFactor = next;
    tab.view.webContents.setZoomFactor(next);
    this.emitState(ctx);
  }

  // --- Split View ---

  setSplitTab(windowId: number, splitTabId: string | null): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    if (splitTabId && splitTabId === ctx.activeTabId) {
      ctx.splitTabId = null;
    } else {
      ctx.splitTabId = splitTabId;
      if (splitTabId) {
        const sTab = ctx.tabs.find((t) => t.id === splitTabId);
        if (sTab && sTab.isHibernated && !isInternalUrl(sTab.url)) {
          sTab.isHibernated = false;
          const v = this.ensureWebView(ctx, sTab);
          void v.webContents.loadURL(sTab.url).catch(() => {});
        }
      }
    }
    this.updateViewBounds(ctx);
    this.restoreFocus(ctx);
    this.emitState(ctx);
  }

  toggleSplitView(windowId: number): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    if (ctx.splitTabId) {
      ctx.splitTabId = null;
    } else {
      const visibleTabs = ctx.tabs.filter(
        (t) => t.id !== ctx.activeTabId && (t.workspaceId === ctx.activeWorkspaceId || t.isEssential),
      );
      if (visibleTabs.length > 0) {
        const chosen = visibleTabs[0];
        ctx.splitTabId = chosen.id;
        if (chosen.isHibernated && !isInternalUrl(chosen.url)) {
          chosen.isHibernated = false;
          const v = this.ensureWebView(ctx, chosen);
          void v.webContents.loadURL(chosen.url).catch(() => {});
        }
      } else {
        const second = this.createTabInternal(ctx, {
          url: 'kanso://newtab',
          workspaceId: ctx.activeWorkspaceId,
          activate: false,
        });
        ctx.splitTabId = second.id;
      }
    }
    this.updateViewBounds(ctx);
    this.restoreFocus(ctx);
    this.emitState(ctx);
  }

  setSplitRatio(windowId: number, ratio: number): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    ctx.splitRatio = Math.max(0.2, Math.min(0.8, ratio));
    this.updateViewBounds(ctx);
    this.emitState(ctx);
  }

  // --- Workspaces ---

  switchWorkspace(windowId: number, workspaceId: string): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    if (!ctx.workspaces.some((w) => w.id === workspaceId)) return;
    ctx.activeWorkspaceId = workspaceId;
    ctx.splitTabId = null;
    const wsTabs = ctx.tabs.filter((t) => t.workspaceId === workspaceId);
    if (wsTabs.length > 0) {
      const currentActive = ctx.tabs.find((t) => t.id === ctx.activeTabId);
      if (!currentActive || (!currentActive.isEssential && currentActive.workspaceId !== workspaceId)) {
        ctx.activeTabId = wsTabs[0].id;
      }
    } else {
      const newTab = this.createTabInternal(ctx, {
        url: 'kanso://newtab',
        workspaceId,
        activate: true,
      });
      ctx.activeTabId = newTab.id;
    }
    this.recordMruVisit(ctx, ctx.activeTabId);
    const active = ctx.tabs.find((t) => t.id === ctx.activeTabId);
    if (active && active.isHibernated && !isInternalUrl(active.url)) {
      active.isHibernated = false;
      const v = this.ensureWebView(ctx, active);
      void v.webContents.loadURL(active.url).catch(() => {});
    }
    this.updateViewBounds(ctx);
    this.restoreFocus(ctx);
    this.emitState(ctx);
  }

  createWorkspace(windowId: number, name: string, icon = 'folder', accent = '#6366f1'): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const ws: Workspace = {
      id: this.uid('ws'),
      name: name.trim() || 'Workspace',
      icon,
      accent,
      createdAt: Date.now(),
    };
    ctx.workspaces.push(ws);
    this.switchWorkspace(windowId, ws.id);
  }

  deleteWorkspace(windowId: number, workspaceId: string): void {
    const ctx = this.windows.get(windowId);
    if (!ctx || ctx.workspaces.length <= 1) return;
    const fallbackWs = ctx.workspaces.find((w) => w.id !== workspaceId)!;
    const toRemove = ctx.tabs.filter((t) => t.workspaceId === workspaceId && !t.isEssential);
    for (const t of toRemove) {
      this.discardView(ctx, t);
    }
    ctx.tabs = ctx.tabs.filter((t) => t.workspaceId !== workspaceId || t.isEssential);
    for (const t of ctx.tabs) {
      if (t.workspaceId === workspaceId) t.workspaceId = fallbackWs.id;
    }
    ctx.tabGroups = ctx.tabGroups.filter((g) => g.workspaceId !== workspaceId);
    ctx.workspaces = ctx.workspaces.filter((w) => w.id !== workspaceId);
    if (ctx.activeWorkspaceId === workspaceId) {
      this.switchWorkspace(windowId, fallbackWs.id);
    } else {
      this.emitState(ctx);
    }
  }

  // --- Tab Groups ---

  createTabGroup(
    windowId: number,
    payload: { name: string; color?: string; tabIds?: string[] },
  ): TabGroup | null {
    const ctx = this.windows.get(windowId);
    if (!ctx) return null;
    const group: TabGroup = {
      id: this.uid('grp'),
      workspaceId: ctx.activeWorkspaceId,
      name: payload.name.trim() || 'Group',
      color: payload.color || '#6366f1',
      collapsed: false,
    };
    ctx.tabGroups.push(group);
    if (payload.tabIds && payload.tabIds.length > 0) {
      for (const tabId of payload.tabIds) {
        const tab = ctx.tabs.find((t) => t.id === tabId);
        if (tab && !tab.isEssential) {
          tab.groupId = group.id;
          tab.isPinned = false;
        }
      }
    }
    this.emitState(ctx);
    return group;
  }

  updateTabGroup(
    windowId: number,
    groupId: string,
    patch: { name?: string; color?: string; collapsed?: boolean },
  ): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const group = ctx.tabGroups.find((g) => g.id === groupId);
    if (!group) return;
    if (patch.name !== undefined) group.name = patch.name.trim() || group.name;
    if (patch.color !== undefined) group.color = patch.color;
    if (patch.collapsed !== undefined) group.collapsed = patch.collapsed;
    this.emitState(ctx);
  }

  deleteTabGroup(windowId: number, groupId: string, closeTabs = false): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const group = ctx.tabGroups.find((g) => g.id === groupId);
    if (!group) return;

    if (closeTabs) {
      const memberIds = ctx.tabs.filter((t) => t.groupId === groupId).map((t) => t.id);
      ctx.tabGroups = ctx.tabGroups.filter((g) => g.id !== groupId);
      for (const id of memberIds) {
        this.closeTab(windowId, id);
      }
      return;
    }

    for (const tab of ctx.tabs) {
      if (tab.groupId === groupId) tab.groupId = null;
    }
    ctx.tabGroups = ctx.tabGroups.filter((g) => g.id !== groupId);
    this.emitState(ctx);
  }

  setTabGroup(windowId: number, tabId: string, groupId: string | null): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const tab = ctx.tabs.find((t) => t.id === tabId);
    if (!tab || tab.isEssential) return;
    if (groupId && !ctx.tabGroups.some((g) => g.id === groupId)) return;
    tab.groupId = groupId;
    if (groupId) tab.isPinned = false;
    this.emitState(ctx);
  }

  // --- Find in Page ---

  openFindBar(windowId: number): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    ctx.findState.open = true;
    this.updateViewBounds(ctx);
    this.emitState(ctx);
    ctx.win.webContents.send('renderer:command', { type: 'focus-find-bar' });
  }

  findInPage(windowId: number, query: string, forward = true, findNext = false): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    ctx.findState.query = query;
    const tab = ctx.tabs.find((t) => t.id === ctx.activeTabId);
    if (!tab?.view) return;
    if (!query) {
      tab.view.webContents.stopFindInPage('clearSelection');
      ctx.findState.matches = 0;
      ctx.findState.activeMatchOrdinal = 0;
      this.emitState(ctx);
      return;
    }
    tab.view.webContents.findInPage(query, { forward, findNext });
  }

  closeFindBar(windowId: number): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    ctx.findState = { open: false, query: '', activeMatchOrdinal: 0, matches: 0 };
    const tab = ctx.tabs.find((t) => t.id === ctx.activeTabId);
    tab?.view?.webContents.stopFindInPage('clearSelection');
    this.updateViewBounds(ctx);
    this.restoreFocus(ctx);
    this.emitState(ctx);
  }

  // --- Password Manager Integration ---

  notifyLoginFormDetected(wcId: number): void {
    const hit = this.getTabByWebContentsId(wcId);
    if (!hit) return;
    hit.tab.hasLoginForm = true;
    this.emitState(hit.ctx);
  }

  notifyCredentialsSubmitted(
    wcId: number,
    data: { origin: string; url: string; title: string; username: string; password: string },
  ): void {
    const hit = this.getTabByWebContentsId(wcId);
    if (!hit || hit.ctx.isIncognito) return;
    if (!data.password) return;

    if (
      passwordManager.getStatus().unlocked &&
      passwordManager.hasMatchWithExactPassword(data.origin, data.username, data.password)
    ) {
      return;
    }

    hit.ctx.passwordPrompt = {
      tabId: hit.tab.id,
      origin: data.origin,
      url: data.url,
      title: data.title || hit.tab.title || data.origin,
      username: data.username,
      password: data.password,
      isUpdate: passwordManager.hasMatchForUsername(data.origin, data.username),
    };
    this.updateViewBounds(hit.ctx);
    this.emitState(hit.ctx);
  }

  dismissPasswordPrompt(windowId: number): void {
    const ctx = this.windows.get(windowId);
    if (!ctx || !ctx.passwordPrompt) return;
    ctx.passwordPrompt = null;
    this.updateViewBounds(ctx);
    this.restoreFocus(ctx);
    this.emitState(ctx);
  }

  acceptPasswordPrompt(windowId: number): { ok: boolean; error?: string } {
    const ctx = this.windows.get(windowId);
    if (!ctx || !ctx.passwordPrompt) return { ok: false, error: 'No pending credentials.' };
    const p = ctx.passwordPrompt;
    const status = passwordManager.getStatus();
    if (!status.initialized || !status.unlocked) {
      ctx.passwordPrompt = null;
      this.updateViewBounds(ctx);
      this.openOrFocusInternalPage(windowId, 'kanso://passwords');
      return { ok: false, error: 'Unlock or create your password vault first.' };
    }
    passwordManager.saveEntry({
      origin: p.origin,
      url: p.url,
      title: p.title,
      username: p.username,
      password: p.password,
    });
    ctx.passwordPrompt = null;
    this.updateViewBounds(ctx);
    this.restoreFocus(ctx);
    this.emitState(ctx);
    return { ok: true };
  }

  autofillCredential(windowId: number, tabId: string | undefined, entryId: string): boolean {
    const ctx = this.windows.get(windowId);
    if (!ctx) return false;
    const tab = ctx.tabs.find((t) => t.id === (tabId || ctx.activeTabId));
    if (!tab?.view || isInternalUrl(tab.url)) return false;

    const entry = passwordManager.getEntryById(entryId);
    if (!entry) return false;

    // Verify origin matches before sending password to page
    const allowed = passwordManager.getEntriesForOrigin(tab.url).some((e) => e.id === entry.id);
    if (!allowed) return false;

    tab.view.webContents.send('web:autofill', {
      username: entry.username,
      password: entry.password,
    });
    return true;
  }

  // --- Downloads ---

  pauseDownload(id: string): void {
    this.activeDownloads.get(id)?.pause();
  }

  resumeDownload(id: string): void {
    const item = this.activeDownloads.get(id);
    if (item && item.canResume()) item.resume();
  }

  cancelDownload(id: string): void {
    this.activeDownloads.get(id)?.cancel();
  }

  openDownloadFile(savePath: string): void {
    if (savePath && fs.existsSync(savePath)) {
      void shell.openPath(savePath);
    }
  }

  showDownloadInFolder(savePath: string): void {
    if (savePath && fs.existsSync(savePath)) {
      shell.showItemInFolder(savePath);
    }
  }

  // --- Page Actions ---

  async savePageAs(ctx: WindowContext, tab?: TabRecord): Promise<void> {
    const target = tab || ctx.tabs.find((t) => t.id === ctx.activeTabId);
    if (!target?.view) return;
    const defaultName = `${(target.title || 'page').replace(/[<>:"/\\|?*]/g, '_').slice(0, 60)}.html`;
    const res = await dialog.showSaveDialog(ctx.win, {
      defaultPath: path.join(app.getPath('downloads'), defaultName),
      filters: [
        { name: 'Webpage, Complete', extensions: ['html', 'htm'] },
        { name: 'HTML Only', extensions: ['html'] },
      ],
    });
    if (!res.canceled && res.filePath) {
      await target.view.webContents.savePage(res.filePath, 'HTMLComplete');
    }
  }

  printActiveTab(ctx: WindowContext): void {
    const tab = ctx.tabs.find((t) => t.id === ctx.activeTabId);
    tab?.view?.webContents.print();
  }

  viewSource(ctx: WindowContext, tab?: TabRecord): void {
    const target = tab || ctx.tabs.find((t) => t.id === ctx.activeTabId);
    if (!target || isInternalUrl(target.url)) return;
    this.openTab(ctx.id, { url: `view-source:${target.url}`, activate: true });
  }

  toggleDevTools(ctx: WindowContext): void {
    const tab = ctx.tabs.find((t) => t.id === ctx.activeTabId);
    if (tab?.view) {
      if (tab.view.webContents.isDevToolsOpened()) {
        tab.view.webContents.closeDevTools();
      } else {
        tab.view.webContents.openDevTools({ mode: 'right' });
      }
    } else {
      if (ctx.win.webContents.isDevToolsOpened()) {
        ctx.win.webContents.closeDevTools();
      } else {
        ctx.win.webContents.openDevTools({ mode: 'detach' });
      }
    }
  }

  setOverlayOpen(windowId: number, open: boolean): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const wasOpen = ctx.overlayOpen;
    ctx.overlayOpen = open;
    this.updateViewBounds(ctx);
    if (wasOpen && !open) {
      this.restoreFocus(ctx);
    }
  }

  async openLocalFileDialog(windowId: number): Promise<void> {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const res = await dialog.showOpenDialog(ctx.win, {
      title: 'Open File in Kanso Browser Tab',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Browser Viewable Files (PDF, Images, Web, Media, Text)',
          extensions: [
            'pdf',
            'html',
            'htm',
            'svg',
            'png',
            'jpg',
            'jpeg',
            'gif',
            'webp',
            'bmp',
            'ico',
            'mp4',
            'webm',
            'mp3',
            'wav',
            'ogg',
            'txt',
            'md',
            'json',
            'xml',
            'csv',
          ],
        },
        { name: 'PDF Documents', extensions: ['pdf'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (res.canceled || res.filePaths.length === 0) {
      this.restoreFocus(ctx);
      return;
    }
    for (const fp of res.filePaths) {
      this.openFilePathInTab(windowId, fp);
    }
  }

  openFilePathInTab(windowId: number, filePath: string): void {
    const ctx = this.windows.get(windowId);
    if (!ctx || !filePath) return;
    try {
      const resolved = path.resolve(filePath);
      if (!fs.existsSync(resolved)) return;
      const fileUrl = pathToFileURL(resolved).toString();
      this.openTab(windowId, { url: fileUrl, activate: true });
    } catch {
      // Ignore invalid paths
    }
  }

  hibernateTab(windowId: number, tabId: string): void {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const tab = ctx.tabs.find((t) => t.id === tabId);
    if (!tab || isInternalUrl(tab.url) || tab.isHibernated) return;
    if (tab.id === ctx.activeTabId || tab.id === ctx.splitTabId) {
      this.showToast(ctx, 'Switch to another tab before hibernating this tab');
      return;
    }
    this.discardView(ctx, tab);
    tab.isHibernated = true;
    tab.isLoading = false;
    tab.isAudible = false;
    this.showToast(ctx, `Hibernated "${tab.title || 'tab'}" to free memory`);
    this.emitState(ctx);
  }

  async togglePictureInPicture(windowId: number): Promise<void> {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const tab = ctx.tabs.find((t) => t.id === ctx.activeTabId);
    if (!tab?.view || isInternalUrl(tab.url)) return;
    try {
      const result = await tab.view.webContents.executeJavaScript(
        `(() => {
          if (document.pictureInPictureElement) {
            document.exitPictureInPicture();
            return 'exited';
          }
          const videos = Array.from(document.querySelectorAll('video')).filter((v) => v.readyState >= 1);
          const playing = videos.find((v) => !v.paused) || videos[0];
          if (!playing) return 'none';
          playing.removeAttribute('disablePictureInPicture');
          playing.requestPictureInPicture();
          return 'entered';
        })();`,
        true,
      );
      if (result === 'none') {
        this.showToast(ctx, 'No active video found on this page');
      }
    } catch {
      this.showToast(ctx, 'Picture-in-Picture is unavailable on this video');
    }
  }

  async captureScreenshot(windowId: number): Promise<void> {
    const ctx = this.windows.get(windowId);
    if (!ctx) return;
    const tab = ctx.tabs.find((t) => t.id === ctx.activeTabId);
    const targetWc = tab?.view && !isInternalUrl(tab.url) ? tab.view.webContents : ctx.win.webContents;
    try {
      const image = await targetWc.capturePage();
      const pngBuffer = image.toPNG();
      await clipboard.write([
        new ClipboardItem({
          'image/png': new Blob([new Uint8Array(pngBuffer)], { type: 'image/png' }),
        }),
      ]);
      const picturesDir = path.join(app.getPath('pictures'), 'Kanso Screenshots');
      fs.mkdirSync(picturesDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const filePath = path.join(picturesDir, `kanso-${stamp}.png`);
      fs.writeFileSync(filePath, pngBuffer);
      this.showToast(ctx, `Screenshot copied to clipboard & saved (${path.basename(filePath)})`);
    } catch {
      this.showToast(ctx, 'Could not capture screenshot');
    }
  }

  toggleSetting(key: 'sidebarHidden' | 'sidebarCompact' | 'adBlockEnabled'): BrowserSettings {
    const current = browserStore.getSettings();
    const updated = browserStore.updateSettings({ [key]: !current[key] });
    for (const ctx of this.windows.values()) {
      this.updateViewBounds(ctx);
      if (ctx.win.isFocused()) {
        this.restoreFocus(ctx);
      }
      this.emitState(ctx);
    }
    return updated;
  }

  updateSettings(patch: Partial<BrowserSettings>): BrowserSettings {
    const updated = browserStore.updateSettings(patch);
    const bg = getThemeDefinition(updated.theme).shellBg;
    for (const ctx of this.windows.values()) {
      ctx.win.setBackgroundColor(bg);
      this.updateViewBounds(ctx);
      this.emitState(ctx);
    }
    if (patch.personalSyncDir !== undefined) syncManager.syncPersonalDataNow();
    if (patch.localUpdateDir !== undefined) syncManager.checkForLocalUpdates();
    return updated;
  }

  // --- Classic Keyboard Shortcuts ---

  private handleShortcutInput(ctx: WindowContext, event: Electron.Event, input: Input): void {
    const isControlKey =
      input.key === 'Control' || input.code === 'ControlLeft' || input.code === 'ControlRight';
    const isShiftKey =
      input.key === 'Shift' || input.code === 'ShiftLeft' || input.code === 'ShiftRight';

    if (input.type === 'keyUp') {
      if (ctx.mruCycling && (isControlKey || !input.control)) {
        this.commitMruCycle(ctx);
      }
      return;
    }

    if (input.type !== 'keyDown') return;

    const ctrl = input.control && !input.meta;
    const shift = input.shift;
    const alt = input.alt;
    const key = input.key.toLowerCase();
    const code = input.code;

    if (ctx.mruCycling) {
      // A Control keyDown after cycling started proves Ctrl was physically released and pressed again
      if (isControlKey) {
        this.commitMruCycle(ctx);
        return;
      }
      if (!ctrl || alt || (!isShiftKey && input.key !== 'Tab')) {
        this.commitMruCycle(ctx);
      }
    }

    const consume = (fn: () => void) => {
      event.preventDefault();
      fn();
    };

    const focusAddressBar = () => {
      ctx.win.webContents.focus();
      ctx.win.webContents.send('renderer:command', { type: 'focus-address-bar' });
    };

    // Function & hardware navigation keys (no ctrl/alt)
    if (!ctrl && !alt) {
      if (input.key === 'BrowserBack') {
        return consume(() => this.goBack(ctx.id));
      }
      if (input.key === 'BrowserForward') {
        return consume(() => this.goForward(ctx.id));
      }
      if (input.key === 'F5') {
        return consume(() => this.reloadTab(ctx.id, undefined, false));
      }
      if (input.key === 'F6') {
        return consume(focusAddressBar);
      }
      if (input.key === 'F11') {
        return consume(() => ctx.win.setFullScreen(!ctx.win.isFullScreen()));
      }
      if (input.key === 'F12') {
        return consume(() => this.toggleDevTools(ctx));
      }
      if (input.key === 'F3') {
        return consume(() => {
          if (!ctx.findState.open) {
            this.openFindBar(ctx.id);
          } else if (ctx.findState.query) {
            this.findInPage(ctx.id, ctx.findState.query, !shift, true);
          }
        });
      }
      if (input.key === 'Escape' && !shift) {
        if (ctx.findState.open) {
          return consume(() => this.closeFindBar(ctx.id));
        }
        if (ctx.passwordPrompt) {
          return consume(() => this.dismissPasswordPrompt(ctx.id));
        }
        const activeTab = ctx.tabs.find((t) => t.id === ctx.activeTabId);
        if (activeTab?.isLoading) {
          return consume(() => this.stopTab(ctx.id));
        }
        if (ctx.win.isFullScreen() && !ctx.overlayOpen) {
          return consume(() => ctx.win.setFullScreen(false));
        }
        return;
      }
    }

    // Alt shortcuts (Left-Alt only; AZERTY AltGr has ctrl=true && alt=true so it is untouched)
    if (alt && !ctrl && !shift) {
      if (input.key === 'ArrowLeft' || key === 'a') {
        return consume(() => this.goBack(ctx.id));
      }
      if (input.key === 'ArrowRight' || key === 'z') {
        return consume(() => this.goForward(ctx.id));
      }
      if (key === 'd') {
        return consume(focusAddressBar);
      }
      if (key === 's') {
        return consume(() => this.toggleSetting('sidebarHidden'));
      }
    }

    // Ctrl+Alt+S -> Split View | Ctrl+Alt+N -> New Private Tab
    if (ctrl && alt && !shift && key === 's') {
      return consume(() => this.toggleSplitView(ctx.id));
    }
    if (ctrl && alt && !shift && key === 'n') {
      return consume(() => this.openTab(ctx.id, { url: 'kanso://newtab', activate: true, isPrivate: true }));
    }

    if (!ctrl || alt) return;

    // Ctrl+Shift shortcuts
    if (shift) {
      if (key === 't') return consume(() => this.reopenClosedTab(ctx.id));
      if (key === 'n') return consume(() => this.createWindow({ isIncognito: true }));
      if (key === 'r' || input.key === 'F5') return consume(() => this.reloadTab(ctx.id, undefined, true));
      if (key === 'o') return consume(() => this.openOrFocusInternalPage(ctx.id, 'kanso://bookmarks'));
      if (key === 'b') return consume(() => this.toggleSetting('sidebarCompact'));
      if (key === 'g') {
        return consume(() => {
          if (ctx.findState.open && ctx.findState.query) {
            this.findInPage(ctx.id, ctx.findState.query, false, true);
          }
        });
      }
      if (key === 'i') return consume(() => this.toggleDevTools(ctx));
      if (key === 'p') return consume(() => this.openOrFocusInternalPage(ctx.id, 'kanso://passwords'));
      if (key === 'e') return consume(() => this.openOrFocusInternalPage(ctx.id, 'kanso://extensions'));
      if (key === 's') return consume(() => void this.captureScreenshot(ctx.id));
      if (input.key === 'Tab') return consume(() => this.cycleMruTab(ctx, -1));
      if (input.key === '+' || code === 'Equal') return consume(() => this.setZoom(ctx.id, 0.1));
      return;
    }

    // Ctrl (without Shift or Alt)
    if (key === 't') {
      return consume(() => {
        this.openTab(ctx.id, { url: 'kanso://newtab', activate: true });
      });
    }
    if (key === 'o') return consume(() => void this.openLocalFileDialog(ctx.id));
    if (key === 'w' || input.key === 'F4') return consume(() => this.closeTab(ctx.id));
    if (key === 'n') return consume(() => this.createWindow({ isIncognito: false }));
    if (key === 'l' || key === 'e') {
      return consume(focusAddressBar);
    }
    if (key === 'k') {
      return consume(() => {
        ctx.win.webContents.focus();
        ctx.win.webContents.send('renderer:command', { type: 'open-command-palette' });
      });
    }
    if (key === 'r' || input.key === 'F5') return consume(() => this.reloadTab(ctx.id, undefined, false));
    if (key === 'd') return consume(() => this.toggleBookmarkActiveTab(ctx));
    if (key === 'h') return consume(() => this.openOrFocusInternalPage(ctx.id, 'kanso://history'));
    if (key === 'j') return consume(() => this.openOrFocusInternalPage(ctx.id, 'kanso://downloads'));
    if (key === 'f') return consume(() => this.openFindBar(ctx.id));
    if (key === 'g') {
      return consume(() => {
        if (!ctx.findState.open) {
          this.openFindBar(ctx.id);
        } else if (ctx.findState.query) {
          this.findInPage(ctx.id, ctx.findState.query, true, true);
        }
      });
    }
    if (key === 'b') return consume(() => this.toggleSetting('sidebarHidden'));
    if (key === 'm') return consume(() => this.toggleMuteTab(ctx.id));
    if (key === 'u') return consume(() => this.viewSource(ctx));
    if (key === 'p') return consume(() => this.printActiveTab(ctx));
    if (key === 's') return consume(() => void this.savePageAs(ctx));
    if (key === ',') return consume(() => this.openOrFocusInternalPage(ctx.id, 'kanso://settings'));

    if (input.key === 'Tab') {
      return consume(() => this.cycleMruTab(ctx, 1));
    }
    if (input.key === 'PageDown') {
      return consume(() => this.cycleWorkspaceTab(ctx, 1));
    }
    if (input.key === 'PageUp') {
      return consume(() => this.cycleWorkspaceTab(ctx, -1));
    }

    if (key === '=' || key === '+' || code === 'Equal' || code === 'NumpadAdd') {
      return consume(() => this.setZoom(ctx.id, 0.1));
    }
    if (key === '-' || code === 'Minus' || code === 'NumpadSubtract') {
      return consume(() => this.setZoom(ctx.id, -0.1));
    }
    if (key === '0' || code === 'Digit0' || code === 'Numpad0') {
      return consume(() => this.setZoom(ctx.id, 'reset'));
    }

    // Ctrl+1..9
    const digitMatch = code.match(/^(?:Digit|Numpad)([1-9])$/);
    const num = digitMatch ? Number(digitMatch[1]) : /^[1-9]$/.test(key) ? Number(key) : 0;
    if (num >= 1 && num <= 9) {
      return consume(() => {
        const visible = ctx.tabs.filter(
          (t) => t.workspaceId === ctx.activeWorkspaceId || t.isEssential,
        );
        if (visible.length === 0) return;
        const target = num === 9 ? visible[visible.length - 1] : visible[num - 1];
        if (target) this.activateTab(ctx.id, target.id);
      });
    }
  }

  private cycleMruTab(ctx: WindowContext, direction: 1 | -1): void {
    const visible = ctx.tabs.filter(
      (t) => t.workspaceId === ctx.activeWorkspaceId || t.isEssential,
    );
    if (visible.length <= 1) return;

    const visibleIds = new Set(visible.map((t) => t.id));
    if (!ctx.mruCycling || ctx.mruSnapshot.length === 0) {
      const ordered: string[] = [];
      if (visibleIds.has(ctx.activeTabId)) {
        ordered.push(ctx.activeTabId);
      }
      for (const id of ctx.mruTabIds) {
        if (visibleIds.has(id) && !ordered.includes(id)) {
          ordered.push(id);
        }
      }
      for (const t of visible) {
        if (!ordered.includes(t.id)) {
          ordered.push(t.id);
        }
      }
      ctx.mruSnapshot = ordered;
      ctx.mruCycling = true;
      ctx.mruIndex = 0;
    }

    ctx.mruIndex =
      (ctx.mruIndex + direction + ctx.mruSnapshot.length) % ctx.mruSnapshot.length;
    const targetId = ctx.mruSnapshot[ctx.mruIndex];
    if (targetId) {
      this.activateTab(ctx.id, targetId, { skipMruCommit: true });
    }
  }

  private cycleWorkspaceTab(ctx: WindowContext, direction: 1 | -1): void {
    const visible = ctx.tabs.filter(
      (t) => t.workspaceId === ctx.activeWorkspaceId || t.isEssential,
    );
    if (visible.length <= 1) return;
    const idx = visible.findIndex((t) => t.id === ctx.activeTabId);
    const nextIdx = (idx + direction + visible.length) % visible.length;
    this.activateTab(ctx.id, visible[nextIdx].id);
  }

  private toggleBookmarkActiveTab(ctx: WindowContext): void {
    const tab = ctx.tabs.find((t) => t.id === ctx.activeTabId);
    if (!tab || isInternalUrl(tab.url)) return;
    if (browserStore.isBookmarked(tab.url)) {
      browserStore.removeBookmark(tab.url);
    } else {
      browserStore.addBookmark({
        title: tab.title || tab.url,
        url: tab.url,
        favicon: tab.favicon,
      });
    }
    this.broadcastAll();
  }
}

export const windowManager = new WindowManager();
