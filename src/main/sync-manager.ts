import { app } from 'electron';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Bookmark, BrowserSettings, LocalUpdateInfo, SyncStatus } from '../shared/types';
import { passwordManager } from './password-manager';
import { browserStore } from './store';

type PortableSettings = Omit<BrowserSettings, 'personalSyncDir' | 'localUpdateDir'>;

interface SyncedSettingsFile {
  updatedAt: number;
  settings: PortableSettings;
}

interface SyncMetaFile {
  lastPortableJson?: string;
  localPortableUpdatedAt?: number;
}

interface LatestManifest {
  version: string;
  installer: string;
  sha256: string;
  releasedAt?: string;
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex').toUpperCase();
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da > db ? 1 : -1;
  }
  return 0;
}

function extractPortableSettings(s: BrowserSettings): PortableSettings {
  return {
    searchEngine: s.searchEngine,
    theme: s.theme,
    sidebarPosition: s.sidebarPosition,
    sidebarCompact: s.sidebarCompact,
    sidebarHidden: s.sidebarHidden,
    restoreSession: s.restoreSession,
    adBlockEnabled: s.adBlockEnabled,
    autoLockMinutes: s.autoLockMinutes,
    hibernateMinutes: s.hibernateMinutes,
    openPdfInline: s.openPdfInline,
    githubRepo: s.githubRepo,
    githubAutoUpdate: s.githubAutoUpdate,
  };
}

export class SyncManager {
  private lastSyncAt: number | null = null;
  private lastSyncMessage = 'Not configured';
  private updateInfo: LocalUpdateInfo | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private listeners = new Set<() => void>();

  private get userDataDir(): string {
    return app.getPath('userData');
  }

  private get metaPath(): string {
    return path.join(this.userDataDir, 'sync-meta.json');
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emitChange(): void {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // Ignore listener errors
      }
    }
  }

  init(): void {
    setTimeout(() => {
      this.syncPersonalDataNow();
      this.checkForLocalUpdates();
    }, 2000);

    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = setInterval(() => {
      this.syncPersonalDataNow();
      this.checkForLocalUpdates();
    }, 60_000);
  }

  getStatus(): SyncStatus {
    const settings = browserStore.getSettings();
    return {
      personalSyncDir: settings.personalSyncDir || '',
      localUpdateDir: settings.localUpdateDir || '',
      lastSyncAt: this.lastSyncAt,
      lastSyncMessage: this.lastSyncMessage,
      updateInfo: this.updateInfo ? { ...this.updateInfo } : null,
    };
  }

  syncPersonalDataNow(): SyncStatus {
    const settings = browserStore.getSettings();
    const syncDir = (settings.personalSyncDir || '').trim();
    if (!syncDir) {
      this.lastSyncMessage = 'Personal sync disabled';
      this.emitChange();
      return this.getStatus();
    }

    try {
      if (!fs.existsSync(syncDir)) {
        fs.mkdirSync(syncDir, { recursive: true });
      }

      this.syncBookmarks(syncDir);
      this.syncPortableSettings(syncDir, settings);
      this.syncEncryptedVault(syncDir);

      this.lastSyncAt = Date.now();
      this.lastSyncMessage = 'Synced bookmarks, settings & encrypted vault';
    } catch (err) {
      this.lastSyncMessage =
        err instanceof Error ? `Sync error: ${err.message}` : 'Sync failed';
    }

    this.emitChange();
    return this.getStatus();
  }

  private syncBookmarks(syncDir: string): void {
    const remotePath = path.join(syncDir, 'bookmarks.json');
    const localList = browserStore.reloadBookmarksFromDisk();
    const remoteList = readJsonSafe<Bookmark[]>(remotePath, []);

    const byUrl = new Map<string, Bookmark>();
    for (const item of [...remoteList, ...localList]) {
      if (!item?.url) continue;
      const prev = byUrl.get(item.url);
      if (!prev || (item.createdAt ?? 0) > (prev.createdAt ?? 0)) {
        byUrl.set(item.url, {
          ...item,
          favicon: item.favicon || prev?.favicon,
        });
      }
    }

    const merged = Array.from(byUrl.values()).sort(
      (a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0),
    );
    const mergedJson = JSON.stringify(merged);

    if (JSON.stringify(localList) !== mergedJson) {
      browserStore.replaceBookmarks(merged);
    }
    if (!fs.existsSync(remotePath) || JSON.stringify(remoteList) !== mergedJson) {
      writeJsonAtomic(remotePath, merged);
    }
  }

  private syncPortableSettings(syncDir: string, currentSettings: BrowserSettings): void {
    const remotePath = path.join(syncDir, 'settings.sync.json');
    const meta = readJsonSafe<SyncMetaFile>(this.metaPath, {});
    const portable = extractPortableSettings(currentSettings);
    const portableJson = JSON.stringify(portable);
    const now = Date.now();

    let localUpdatedAt = meta.localPortableUpdatedAt ?? 0;
    if (meta.lastPortableJson !== portableJson) {
      localUpdatedAt = now;
      meta.lastPortableJson = portableJson;
      meta.localPortableUpdatedAt = localUpdatedAt;
      writeJsonAtomic(this.metaPath, meta);
    }

    const remote = readJsonSafe<SyncedSettingsFile | null>(remotePath, null);
    if (!remote || !remote.settings || localUpdatedAt > (remote.updatedAt ?? 0) + 500) {
      writeJsonAtomic(remotePath, { updatedAt: localUpdatedAt || now, settings: portable });
    } else if ((remote.updatedAt ?? 0) > localUpdatedAt + 500) {
      const mergedPortable = { ...portable, ...remote.settings };
      const mergedJson = JSON.stringify(mergedPortable);
      if (mergedJson !== portableJson) {
        browserStore.updateSettings(mergedPortable);
      }
      meta.lastPortableJson = mergedJson;
      meta.localPortableUpdatedAt = remote.updatedAt;
      writeJsonAtomic(this.metaPath, meta);
    }
  }

  private syncEncryptedVault(syncDir: string): void {
    const localPath = path.join(this.userDataDir, 'vault.enc.json');
    const remotePath = path.join(syncDir, 'vault.enc.json');

    const localExists = fs.existsSync(localPath);
    const remoteExists = fs.existsSync(remotePath);
    if (!localExists && !remoteExists) return;

    const localMtime = localExists ? fs.statSync(localPath).mtimeMs : 0;
    const remoteMtime = remoteExists ? fs.statSync(remotePath).mtimeMs : 0;

    if (localExists && (!remoteExists || localMtime > remoteMtime + 1000)) {
      const localVault = readJsonSafe<Record<string, unknown> | null>(localPath, null);
      if (!localVault) return;
      const sanitized = { ...localVault };
      delete sanitized.autoUnlockBlob; // Never leak machine-specific DPAPI blob
      writeJsonAtomic(remotePath, sanitized);
    } else if (remoteExists && (!localExists || remoteMtime > localMtime + 1000)) {
      const remoteVault = readJsonSafe<Record<string, unknown> | null>(remotePath, null);
      if (!remoteVault) return;
      const nextVault = { ...remoteVault };
      delete nextVault.autoUnlockBlob;

      if (localExists) {
        const currentLocal = readJsonSafe<Record<string, unknown> | null>(localPath, null);
        if (
          currentLocal &&
          currentLocal.salt === nextVault.salt &&
          typeof currentLocal.autoUnlockBlob === 'string'
        ) {
          nextVault.autoUnlockBlob = currentLocal.autoUnlockBlob;
        }
      }

      writeJsonAtomic(localPath, nextVault);
      passwordManager.reloadFromDisk();
    }
  }

  checkForLocalUpdates(): SyncStatus {
    const updateDir = (browserStore.getSettings().localUpdateDir || '').trim();
    const currentVersion = app.getVersion();

    if (!updateDir) {
      this.updateInfo = null;
      this.emitChange();
      return this.getStatus();
    }

    const manifestPath = path.join(updateDir, 'latest.json');
    if (!fs.existsSync(manifestPath)) {
      this.updateInfo = {
        available: false,
        currentVersion,
        latestVersion: currentVersion,
        installerPath: '',
        sha256: '',
        verified: false,
        error: 'Waiting for latest.json in update folder',
      };
      this.emitChange();
      return this.getStatus();
    }

    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as LatestManifest;
      if (!manifest.version || !manifest.installer || !manifest.sha256) {
        throw new Error('Invalid latest.json manifest');
      }
      if (path.basename(manifest.installer) !== manifest.installer) {
        throw new Error('Unsafe installer path in latest.json');
      }

      const installerPath = path.join(updateDir, manifest.installer);
      if (!fs.existsSync(installerPath)) {
        throw new Error(`Installer missing: ${manifest.installer}`);
      }

      const actualSha = sha256File(installerPath);
      const expectedSha = manifest.sha256.trim().toUpperCase();
      const verified = actualSha === expectedSha;

      const lastApplied = browserStore.getLastAppliedUpdateHash();
      let execMtime = 0;
      if (app.isPackaged) {
        try {
          execMtime = fs.statSync(process.execPath).mtimeMs;
        } catch {
          execMtime = 0;
        }
      }
      const releasedMs = manifest.releasedAt ? Date.parse(manifest.releasedAt) : 0;
      const newerBuild =
        compareSemver(manifest.version, currentVersion) > 0 ||
        (actualSha !== lastApplied &&
          ((lastApplied !== '' && actualSha !== lastApplied) ||
            (app.isPackaged && Number.isFinite(releasedMs) && releasedMs > execMtime + 60_000)));

      this.updateInfo = {
        available: verified && newerBuild,
        currentVersion,
        latestVersion: manifest.version,
        installerPath,
        sha256: actualSha,
        releasedAt: manifest.releasedAt,
        verified,
        error: verified ? undefined : 'SHA-256 checksum mismatch',
      };
    } catch (err) {
      this.updateInfo = {
        available: false,
        currentVersion,
        latestVersion: currentVersion,
        installerPath: '',
        sha256: '',
        verified: false,
        error: err instanceof Error ? err.message : 'Update check failed',
      };
    }

    this.emitChange();
    return this.getStatus();
  }

  installLocalUpdate(): { ok: boolean; error?: string } {
    this.checkForLocalUpdates();
    const info = this.updateInfo;
    if (!info || !info.installerPath || !fs.existsSync(info.installerPath)) {
      return { ok: false, error: info?.error || 'No local update installer found.' };
    }
    if (!info.verified) {
      return { ok: false, error: info.error || 'Installer SHA-256 verification failed.' };
    }

    browserStore.setLastAppliedUpdateHash(info.sha256);
    const child = spawn(info.installerPath, [], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();

    setTimeout(() => {
      app.quit();
    }, 150);

    return { ok: true };
  }
}

export const syncManager = new SyncManager();
