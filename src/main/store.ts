import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type {
  Bookmark,
  BrowserSettings,
  DownloadItem,
  HistoryItem,
  TabGroup,
  Workspace,
} from '../shared/types';

export interface SessionTabSnapshot {
  workspaceId: string;
  groupId?: string | null;
  url: string;
  title: string;
  favicon: string;
  isPinned: boolean;
  isEssential: boolean;
}

export interface SessionSnapshot {
  workspaces: Workspace[];
  activeWorkspaceId: string;
  tabGroups?: TabGroup[];
  tabs: SessionTabSnapshot[];
  activeTabIndex: number;
}

export const DEFAULT_SETTINGS: BrowserSettings = {
  searchEngine: 'google',
  theme: 'dark',
  sidebarPosition: 'left',
  sidebarCompact: false,
  sidebarHidden: false,
  restoreSession: true,
  adBlockEnabled: true,
  autoLockMinutes: 0,
  hibernateMinutes: 30,
  openPdfInline: true,
  githubRepo: 'Amomodev/kanso-browser',
  githubAutoUpdate: true,
  personalSyncDir: '',
  localUpdateDir: '',
};

export const DEFAULT_WORKSPACES: Workspace[] = [
  { id: 'ws-personal', name: 'Personal', icon: 'home', accent: '#6366f1', createdAt: 1 },
  { id: 'ws-work', name: 'Work', icon: 'briefcase', accent: '#0ea5e9', createdAt: 2 },
  { id: 'ws-research', name: 'Research', icon: 'compass', accent: '#10b981', createdAt: 3 },
];

const DEFAULT_BOOKMARKS: Bookmark[] = [
  {
    id: 'bm-github',
    title: 'GitHub',
    url: 'https://github.com',
    folder: 'Quick Links',
    createdAt: Date.now(),
  },
  {
    id: 'bm-wikipedia',
    title: 'Wikipedia',
    url: 'https://www.wikipedia.org',
    folder: 'Quick Links',
    createdAt: Date.now(),
  },
  {
    id: 'bm-mdn',
    title: 'MDN Web Docs',
    url: 'https://developer.mozilla.org',
    folder: 'Development',
    createdAt: Date.now(),
  },
];

function writeJsonAtomic(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class BrowserStore {
  private settingsCache: BrowserSettings | null = null;
  private bookmarksCache: Bookmark[] | null = null;
  private historyCache: HistoryItem[] | null = null;
  private downloadsCache: DownloadItem[] | null = null;

  private get dataDir(): string {
    return app.getPath('userData');
  }

  private get settingsPath(): string {
    return path.join(this.dataDir, 'settings.json');
  }

  private get bookmarksPath(): string {
    return path.join(this.dataDir, 'bookmarks.json');
  }

  private get historyPath(): string {
    return path.join(this.dataDir, 'history.json');
  }

  private get downloadsPath(): string {
    return path.join(this.dataDir, 'downloads.json');
  }

  private get sessionPath(): string {
    return path.join(this.dataDir, 'session.json');
  }

  private get updateStatePath(): string {
    return path.join(this.dataDir, 'update-state.json');
  }

  getLastAppliedUpdateHash(): string {
    const state = readJsonSafe<{ sha256?: string }>(this.updateStatePath, {});
    return (state.sha256 || '').toUpperCase();
  }

  setLastAppliedUpdateHash(sha256: string): void {
    writeJsonAtomic(this.updateStatePath, {
      sha256: sha256.toUpperCase(),
      updatedAt: Date.now(),
    });
  }

  getSettings(): BrowserSettings {
    if (!this.settingsCache) {
      const loaded = readJsonSafe<Partial<BrowserSettings>>(this.settingsPath, {});
      this.settingsCache = { ...DEFAULT_SETTINGS, ...loaded };
    }
    return { ...this.settingsCache };
  }

  updateSettings(patch: Partial<BrowserSettings>): BrowserSettings {
    const updated = { ...this.getSettings(), ...patch };
    this.settingsCache = updated;
    writeJsonAtomic(this.settingsPath, updated);
    return { ...updated };
  }

  getBookmarks(): Bookmark[] {
    if (!this.bookmarksCache) {
      if (!fs.existsSync(this.bookmarksPath)) {
        this.bookmarksCache = [...DEFAULT_BOOKMARKS];
        writeJsonAtomic(this.bookmarksPath, this.bookmarksCache);
      } else {
        this.bookmarksCache = readJsonSafe<Bookmark[]>(this.bookmarksPath, []);
      }
    }
    return [...this.bookmarksCache];
  }

  reloadBookmarksFromDisk(): Bookmark[] {
    this.bookmarksCache = null;
    return this.getBookmarks();
  }

  replaceBookmarks(list: Bookmark[]): void {
    this.bookmarksCache = [...list];
    writeJsonAtomic(this.bookmarksPath, this.bookmarksCache);
  }

  isBookmarked(url: string): boolean {
    if (!url || url.startsWith('kanso://')) return false;
    return this.getBookmarks().some((b) => b.url === url);
  }

  addBookmark(input: { title: string; url: string; folder?: string; favicon?: string }): Bookmark {
    const list = this.getBookmarks();
    const existing = list.find((b) => b.url === input.url);
    if (existing) {
      existing.title = input.title || existing.title;
      if (input.folder) existing.folder = input.folder;
      if (input.favicon) existing.favicon = input.favicon;
      this.bookmarksCache = list;
      writeJsonAtomic(this.bookmarksPath, list);
      return existing;
    }
    const item: Bookmark = {
      id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title: input.title || input.url,
      url: input.url,
      folder: input.folder?.trim() || 'Bookmarks',
      favicon: input.favicon,
      createdAt: Date.now(),
    };
    const next = [item, ...list];
    this.bookmarksCache = next;
    writeJsonAtomic(this.bookmarksPath, next);
    return item;
  }

  updateBookmark(id: string, patch: Partial<Pick<Bookmark, 'title' | 'url' | 'folder'>>): Bookmark | null {
    const list = this.getBookmarks();
    const target = list.find((b) => b.id === id);
    if (!target) return null;
    if (patch.title !== undefined) target.title = patch.title;
    if (patch.url !== undefined) target.url = patch.url;
    if (patch.folder !== undefined) target.folder = patch.folder || 'Bookmarks';
    this.bookmarksCache = list;
    writeJsonAtomic(this.bookmarksPath, list);
    return target;
  }

  removeBookmark(idOrUrl: string): void {
    const next = this.getBookmarks().filter((b) => b.id !== idOrUrl && b.url !== idOrUrl);
    this.bookmarksCache = next;
    writeJsonAtomic(this.bookmarksPath, next);
  }

  getHistory(query?: string): HistoryItem[] {
    if (!this.historyCache) {
      this.historyCache = readJsonSafe<HistoryItem[]>(this.historyPath, []);
    }
    const items = this.historyCache;
    if (!query || !query.trim()) return [...items];
    const q = query.trim().toLowerCase();
    return items.filter(
      (h) => h.title.toLowerCase().includes(q) || h.url.toLowerCase().includes(q),
    );
  }

  recordHistory(url: string, title: string, favicon?: string): void {
    if (!url || url.startsWith('kanso://') || url.startsWith('devtools://') || url === 'about:blank') {
      return;
    }
    const list = this.getHistory();
    const now = Date.now();
    const idx = list.findIndex((h) => h.url === url);
    if (idx !== -1) {
      const existing = list[idx];
      list.splice(idx, 1);
      list.unshift({
        ...existing,
        title: title || existing.title || url,
        favicon: favicon || existing.favicon,
        visitedAt: now,
        visitCount: existing.visitCount + 1,
      });
    } else {
      list.unshift({
        id: `hist-${now}-${Math.random().toString(36).slice(2, 7)}`,
        title: title || url,
        url,
        favicon,
        visitedAt: now,
        visitCount: 1,
      });
    }
    if (list.length > 5000) {
      list.length = 5000;
    }
    this.historyCache = list;
    writeJsonAtomic(this.historyPath, list);
  }

  updateHistoryMeta(url: string, title?: string, favicon?: string): void {
    if (!url || url.startsWith('kanso://') || !this.historyCache) return;
    const item = this.historyCache.find((h) => h.url === url);
    if (!item) return;
    let changed = false;
    if (title && title !== item.title) {
      item.title = title;
      changed = true;
    }
    if (favicon && favicon !== item.favicon) {
      item.favicon = favicon;
      changed = true;
    }
    if (changed) {
      writeJsonAtomic(this.historyPath, this.historyCache);
    }
  }

  deleteHistoryItem(id: string): void {
    const next = this.getHistory().filter((h) => h.id !== id);
    this.historyCache = next;
    writeJsonAtomic(this.historyPath, next);
  }

  clearHistory(): void {
    this.historyCache = [];
    writeJsonAtomic(this.historyPath, []);
  }

  getDownloads(): DownloadItem[] {
    if (!this.downloadsCache) {
      const raw = readJsonSafe<DownloadItem[]>(this.downloadsPath, []);
      this.downloadsCache = raw.map((d) =>
        d.state === 'progressing' || d.state === 'paused' ? { ...d, state: 'interrupted' } : d,
      );
    }
    return [...this.downloadsCache];
  }

  upsertDownload(item: DownloadItem): void {
    const list = this.getDownloads();
    const idx = list.findIndex((d) => d.id === item.id);
    if (idx !== -1) {
      list[idx] = { ...item };
    } else {
      list.unshift({ ...item });
    }
    if (list.length > 200) list.length = 200;
    this.downloadsCache = list;
    writeJsonAtomic(this.downloadsPath, list);
  }

  clearDownloads(): void {
    const activeOnly = this.getDownloads().filter(
      (d) => d.state === 'progressing' || d.state === 'paused',
    );
    this.downloadsCache = activeOnly;
    writeJsonAtomic(this.downloadsPath, activeOnly);
  }

  getSession(): SessionSnapshot | null {
    return readJsonSafe<SessionSnapshot | null>(this.sessionPath, null);
  }

  saveSession(snapshot: SessionSnapshot): void {
    writeJsonAtomic(this.sessionPath, snapshot);
  }
}

export const browserStore = new BrowserStore();
