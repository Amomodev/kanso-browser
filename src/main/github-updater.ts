import { app, net } from 'electron';
import { autoUpdater } from 'electron-updater';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { GitHubUpdateStatus } from '../shared/types';
import { browserStore } from './store';

interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

interface GitHubReleaseResponse {
  tag_name?: string;
  html_url?: string;
  assets?: GitHubReleaseAsset[];
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da > db ? 1 : -1;
  }
  return 0;
}

function parseRepoSlug(slug: string): { owner: string; repo: string } | null {
  const clean = slug
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  const parts = clean.split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  return { owner: parts[0], repo: parts[1] };
}

export class GitHubUpdater {
  private status: GitHubUpdateStatus = {
    repo: 'Amomodev/kanso-browser',
    state: 'idle',
    currentVersion: '1.0.0',
    latestVersion: '1.0.0',
    progressPercent: 0,
  };
  private usingNativeUpdater = false;
  private fallbackAssetUrl: string | null = null;
  private fallbackAssetName: string | null = null;
  private downloadedInstallerPath: string | null = null;
  private checkTimer: NodeJS.Timeout | null = null;
  private listeners = new Set<() => void>();

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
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
    const current = app.getVersion();
    const settings = browserStore.getSettings();
    this.status = {
      repo: settings.githubRepo || 'Amomodev/kanso-browser',
      state: 'idle',
      currentVersion: current,
      latestVersion: current,
      progressPercent: 0,
    };

    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.logger = null;

    autoUpdater.on('update-available', (info) => {
      this.usingNativeUpdater = true;
      const ver = String(info.version || current).replace(/^v/i, '');
      this.status = {
        ...this.status,
        state: 'available',
        latestVersion: ver,
        progressPercent: 0,
        error: undefined,
      };
      this.emitChange();
    });

    autoUpdater.on('update-not-available', (info) => {
      this.usingNativeUpdater = true;
      const ver = String(info?.version || current).replace(/^v/i, '');
      this.status = {
        ...this.status,
        state: 'up-to-date',
        latestVersion: ver,
        progressPercent: 0,
        error: undefined,
      };
      this.emitChange();
    });

    autoUpdater.on('download-progress', (prog) => {
      this.status = {
        ...this.status,
        state: 'downloading',
        progressPercent: Math.round(prog.percent || 0),
      };
      this.emitChange();
    });

    autoUpdater.on('update-downloaded', (info) => {
      const ver = String(info?.version || this.status.latestVersion).replace(/^v/i, '');
      this.status = {
        ...this.status,
        state: 'downloaded',
        latestVersion: ver,
        progressPercent: 100,
        error: undefined,
      };
      this.emitChange();
    });

    setTimeout(() => {
      if (browserStore.getSettings().githubAutoUpdate) {
        void this.checkForUpdates(true);
      }
    }, 5000);

    if (this.checkTimer) clearInterval(this.checkTimer);
    this.checkTimer = setInterval(() => {
      if (browserStore.getSettings().githubAutoUpdate) {
        void this.checkForUpdates(true);
      }
    }, 2 * 60 * 60 * 1000);
  }

  getStatus(): GitHubUpdateStatus {
    const repo = browserStore.getSettings().githubRepo || 'Amomodev/kanso-browser';
    return { ...this.status, repo, currentVersion: app.getVersion() };
  }

  async checkForUpdates(silent = false): Promise<GitHubUpdateStatus> {
    const repoStr = browserStore.getSettings().githubRepo || 'Amomodev/kanso-browser';
    const current = app.getVersion();
    const parsed = parseRepoSlug(repoStr);

    this.usingNativeUpdater = false;
    this.fallbackAssetUrl = null;
    this.fallbackAssetName = null;

    if (!parsed) {
      this.status = {
        repo: repoStr,
        state: 'error',
        currentVersion: current,
        latestVersion: current,
        progressPercent: 0,
        error: 'Invalid GitHub repository format (expected owner/repo).',
      };
      this.emitChange();
      return this.getStatus();
    }

    this.status = {
      ...this.status,
      repo: `${parsed.owner}/${parsed.repo}`,
      state: 'checking',
      currentVersion: current,
      error: undefined,
    };
    this.emitChange();

    // First query GitHub Releases REST API so we handle missing repos / 0 releases gracefully
    try {
      const apiUrl = `https://api.github.com/repos/${parsed.owner}/${parsed.repo}/releases/latest`;
      const res = await net.fetch(apiUrl, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Kanso-Browser-Updater',
        },
      });

      if (res.status === 404) {
        this.status = {
          repo: `${parsed.owner}/${parsed.repo}`,
          state: silent ? 'idle' : 'up-to-date',
          currentVersion: current,
          latestVersion: current,
          progressPercent: 0,
          error: silent ? undefined : 'No published GitHub Release yet on this repository.',
        };
        this.emitChange();
        return this.getStatus();
      }

      if (!res.ok) {
        throw new Error(`GitHub API returned HTTP ${res.status}`);
      }

      const data = (await res.json()) as GitHubReleaseResponse;
      const latestVer = String(data.tag_name || current).replace(/^v/i, '');
      const assets = Array.isArray(data.assets) ? data.assets : [];
      const hasLatestYml = assets.some((a) => a.name === 'latest.yml');
      const exeAsset = assets.find(
        (a) => a.name.toLowerCase().endsWith('.exe') && !a.name.toLowerCase().includes('uninstaller'),
      );

      if (compareSemver(latestVer, current) <= 0) {
        this.status = {
          repo: `${parsed.owner}/${parsed.repo}`,
          state: 'up-to-date',
          currentVersion: current,
          latestVersion: latestVer,
          progressPercent: 0,
          releaseUrl: data.html_url,
          error: undefined,
        };
        this.emitChange();
        return this.getStatus();
      }

      // Newer release exists on GitHub!
      if (app.isPackaged && hasLatestYml) {
        try {
          autoUpdater.setFeedURL({
            provider: 'github',
            owner: parsed.owner,
            repo: parsed.repo,
          });
          await autoUpdater.checkForUpdates();
          this.usingNativeUpdater = true;
          this.status.releaseUrl = data.html_url;
          this.emitChange();
          return this.getStatus();
        } catch {
          // Fall back to direct asset download below
        }
      }

      if (exeAsset) {
        this.usingNativeUpdater = false;
        this.fallbackAssetUrl = exeAsset.browser_download_url;
        this.fallbackAssetName = exeAsset.name;
        this.status = {
          repo: `${parsed.owner}/${parsed.repo}`,
          state: 'available',
          currentVersion: current,
          latestVersion: latestVer,
          progressPercent: 0,
          releaseUrl: data.html_url,
          error: undefined,
        };
        this.emitChange();
        return this.getStatus();
      }

      this.status = {
        repo: `${parsed.owner}/${parsed.repo}`,
        state: 'error',
        currentVersion: current,
        latestVersion: latestVer,
        progressPercent: 0,
        releaseUrl: data.html_url,
        error: `Release v${latestVer} found, but no Windows .exe installer asset is attached.`,
      };
    } catch (err) {
      this.status = {
        repo: `${parsed.owner}/${parsed.repo}`,
        state: silent ? 'idle' : 'error',
        currentVersion: current,
        latestVersion: current,
        progressPercent: 0,
        error: silent ? undefined : err instanceof Error ? err.message : 'GitHub update check failed.',
      };
    }

    this.emitChange();
    return this.getStatus();
  }

  async downloadUpdate(): Promise<GitHubUpdateStatus> {
    if (this.status.state !== 'available') {
      const refreshed = await this.checkForUpdates(false);
      if (refreshed.state !== 'available') return refreshed;
    }

    if (this.usingNativeUpdater && app.isPackaged) {
      try {
        this.status = { ...this.status, state: 'downloading', progressPercent: 0, error: undefined };
        this.emitChange();
        await autoUpdater.downloadUpdate();
        return this.getStatus();
      } catch (err) {
        if (!this.fallbackAssetUrl) {
          this.status = {
            ...this.status,
            state: 'error',
            error: err instanceof Error ? err.message : 'Download failed.',
          };
          this.emitChange();
          return this.getStatus();
        }
      }
    }

    if (!this.fallbackAssetUrl || !this.fallbackAssetName) {
      this.status = {
        ...this.status,
        state: 'error',
        error: 'No downloadable installer URL available.',
      };
      this.emitChange();
      return this.getStatus();
    }

    try {
      this.status = { ...this.status, state: 'downloading', progressPercent: 0, error: undefined };
      this.emitChange();

      const res = await net.fetch(this.fallbackAssetUrl, { redirect: 'follow' });
      if (!res.ok || !res.body) {
        throw new Error(`Download failed with HTTP ${res.status}`);
      }

      const total = Number(res.headers.get('content-length') || 0);
      const safeName = path.basename(this.fallbackAssetName).replace(/[<>:"/\\|?*]/g, '_');
      const destPath = path.join(app.getPath('temp'), `kanso-gh-${Date.now()}-${safeName}`);
      const fileStream = fs.createWriteStream(destPath);
      const reader = res.body.getReader();
      let received = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          fileStream.write(Buffer.from(value));
          received += value.byteLength;
          if (total > 0) {
            const pct = Math.min(99, Math.round((received / total) * 100));
            if (pct !== this.status.progressPercent) {
              this.status = { ...this.status, progressPercent: pct };
              this.emitChange();
            }
          }
        }
      }

      await new Promise<void>((resolve, reject) => {
        fileStream.end((err?: Error | null) => (err ? reject(err) : resolve()));
      });

      this.downloadedInstallerPath = destPath;
      this.status = { ...this.status, state: 'downloaded', progressPercent: 100 };
    } catch (err) {
      this.status = {
        ...this.status,
        state: 'error',
        error: err instanceof Error ? err.message : 'Download failed.',
      };
    }

    this.emitChange();
    return this.getStatus();
  }

  quitAndInstall(): { ok: boolean; error?: string } {
    if (this.status.state !== 'downloaded') {
      return { ok: false, error: 'Update has not been downloaded yet.' };
    }

    if (this.usingNativeUpdater && app.isPackaged && !this.downloadedInstallerPath) {
      setImmediate(() => {
        autoUpdater.quitAndInstall(false, true);
      });
      return { ok: true };
    }

    if (this.downloadedInstallerPath && fs.existsSync(this.downloadedInstallerPath)) {
      const child = spawn(this.downloadedInstallerPath, [], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      setTimeout(() => app.quit(), 150);
      return { ok: true };
    }

    return { ok: false, error: 'Downloaded installer file not found.' };
  }
}

export const githubUpdater = new GitHubUpdater();
