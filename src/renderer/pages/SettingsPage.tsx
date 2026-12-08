import React, { useState } from 'react';
import { Download, FolderOpen, RefreshCw, ShieldCheck } from 'lucide-react';
import { SHORTCUT_ITEMS } from '../../shared/shortcuts';
import { THEMES } from '../../shared/themes';
import type {
  BrowserSettings,
  ClearDataType,
  GitHubUpdateStatus,
  SearchEngine,
  SyncStatus,
} from '../../shared/types';

interface SettingsPageProps {
  settings: BrowserSettings;
  syncStatus: SyncStatus;
  githubUpdate: GitHubUpdateStatus;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  settings,
  syncStatus,
  githubUpdate,
}) => {
  const [clearSelected, setClearSelected] = useState<Record<ClearDataType, boolean>>({
    history: true,
    cache: true,
    cookies: false,
    downloads: false,
  });
  const [clearedMsg, setClearedMsg] = useState('');
  const [updateError, setUpdateError] = useState('');
  const [repoInput, setRepoInput] = useState(settings.githubRepo || 'Amomodev/kanso-browser');
  const [ghError, setGhError] = useState('');

  const update = (patch: Partial<BrowserSettings>) => {
    void window.kanso.updateSettings(patch);
  };

  const handleClearData = async () => {
    const types = (Object.keys(clearSelected) as ClearDataType[]).filter((k) => clearSelected[k]);
    if (types.length === 0) return;
    await window.kanso.clearBrowsingData(types);
    setClearedMsg(`Cleared: ${types.join(', ')}`);
    window.setTimeout(() => setClearedMsg(''), 2500);
  };

  const categories = Array.from(new Set(SHORTCUT_ITEMS.map((s) => s.category)));

  return (
    <div className="internal-page">
      <div className="page-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Settings</h1>
            <p className="page-subtitle">Appearance, privacy, search engine, and keyboard shortcuts</p>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>General & Appearance</div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Search engine</span>
              <select
                className="field-select"
                value={settings.searchEngine}
                onChange={(e) => update({ searchEngine: e.target.value as SearchEngine })}
              >
                <option value="google">Google</option>
                <option value="duckduckgo">DuckDuckGo</option>
                <option value="brave">Brave Search</option>
                <option value="startpage">Startpage</option>
                <option value="bing">Bing</option>
                <option value="qwant">Qwant</option>
              </select>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <span>Theme</span>
              <div className="theme-swatch-grid">
                {THEMES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`theme-swatch-card ${settings.theme === t.id ? 'active' : ''}`}
                    onClick={() => update({ theme: t.id })}
                  >
                    <div
                      className="theme-swatch-preview"
                      style={{ background: t.shellBg }}
                    >
                      <div
                        className="theme-swatch-surface"
                        style={{ background: t.surfaceBg }}
                      >
                        <span
                          className="theme-swatch-dot"
                          style={{ background: t.accent }}
                        />
                      </div>
                    </div>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 12.5 }}>{t.name}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        {t.description}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Sidebar position</span>
              <select
                className="field-select"
                value={settings.sidebarPosition}
                onChange={(e) => update({ sidebarPosition: e.target.value as 'left' | 'right' })}
              >
                <option value="left">Left</option>
                <option value="right">Right</option>
              </select>
            </div>

            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Compact sidebar (icons only)</span>
              <input
                type="checkbox"
                checked={settings.sidebarCompact}
                onChange={(e) => update({ sidebarCompact: e.target.checked })}
              />
            </label>

            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Restore tabs & workspaces on startup</span>
              <input
                type="checkbox"
                checked={settings.restoreSession}
                onChange={(e) => update({ restoreSession: e.target.checked })}
              />
            </label>

            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Open PDFs & documents directly in browser tabs</span>
              <input
                type="checkbox"
                checked={settings.openPdfInline}
                onChange={(e) => update({ openPdfInline: e.target.checked })}
              />
            </label>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Auto-hibernate inactive background tabs (Memory Saver)</span>
              <select
                className="field-select"
                value={settings.hibernateMinutes}
                onChange={(e) => update({ hibernateMinutes: Number(e.target.value) })}
              >
                <option value={0}>Disabled</option>
                <option value={15}>After 15 minutes</option>
                <option value={30}>After 30 minutes</option>
                <option value={60}>After 1 hour</option>
              </select>
            </div>
          </div>

          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>Privacy & Security</div>

            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Built-in Ad & Tracker Blocker</span>
              <input
                type="checkbox"
                checked={settings.adBlockEnabled}
                onChange={(e) => update({ adBlockEnabled: e.target.checked })}
              />
            </label>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Auto-lock Password Vault after inactivity</span>
              <select
                className="field-select"
                value={settings.autoLockMinutes}
                onChange={(e) => update({ autoLockMinutes: Number(e.target.value) })}
              >
                <option value={0}>Never</option>
                <option value={5}>5 minutes</option>
                <option value={15}>15 minutes</option>
                <option value={30}>30 minutes</option>
                <option value={60}>1 hour</option>
              </select>
            </div>

            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}>
              <div style={{ fontWeight: 500, marginBottom: 8 }}>Clear Browsing Data</div>
              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 10 }}>
                {(['history', 'cache', 'cookies', 'downloads'] as ClearDataType[]).map((t) => (
                  <label key={t} style={{ display: 'flex', alignItems: 'center', gap: 6, textTransform: 'capitalize' }}>
                    <input
                      type="checkbox"
                      checked={clearSelected[t]}
                      onChange={(e) =>
                        setClearSelected((prev) => ({ ...prev, [t]: e.target.checked }))
                      }
                    />
                    {t}
                  </label>
                ))}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <button className="btn btn-danger" onClick={() => void handleClearData()}>
                  Clear Selected Data
                </button>
                {clearedMsg && <span style={{ color: 'var(--success)', fontSize: 12.5 }}>{clearedMsg}</span>}
              </div>
            </div>
          </div>

          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>GitHub Automatic Updates</div>
                <p className="page-subtitle" style={{ marginTop: 3 }}>
                  Checks GitHub Releases automatically for new versions (v{githubUpdate.currentVersion} installed).
                </p>
              </div>
              <button
                className="btn btn-sm"
                disabled={githubUpdate.state === 'checking' || githubUpdate.state === 'downloading'}
                onClick={async () => {
                  setGhError('');
                  if (repoInput.trim() && repoInput.trim() !== settings.githubRepo) {
                    await window.kanso.updateSettings({ githubRepo: repoInput.trim() });
                  }
                  await window.kanso.checkGitHubUpdates();
                }}
              >
                <RefreshCw size={12} />
                {githubUpdate.state === 'checking' ? 'Checking...' : 'Check GitHub Updates'}
              </button>
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="field-input"
                style={{ flex: 1 }}
                placeholder="owner/repo (e.g. Amomodev/kanso-browser)"
                value={repoInput}
                onChange={(e) => setRepoInput(e.target.value)}
              />
              <button
                className="btn"
                disabled={!repoInput.trim() || repoInput.trim() === settings.githubRepo}
                onClick={() => update({ githubRepo: repoInput.trim() })}
              >
                Save Repo
              </button>
            </div>

            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Automatically check for updates on startup</span>
              <input
                type="checkbox"
                checked={settings.githubAutoUpdate}
                onChange={(e) => update({ githubAutoUpdate: e.target.checked })}
              />
            </label>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '10px 12px',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--bg-input)',
                border: '1px solid var(--border-subtle)',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                {githubUpdate.state === 'idle' && `Repository: ${githubUpdate.repo}`}
                {githubUpdate.state === 'checking' && 'Checking GitHub Releases...'}
                {githubUpdate.state === 'up-to-date' &&
                  (githubUpdate.error || `Up to date (v${githubUpdate.currentVersion})`)}
                {githubUpdate.state === 'available' &&
                  `New version v${githubUpdate.latestVersion} is available on GitHub!`}
                {githubUpdate.state === 'downloading' &&
                  `Downloading v${githubUpdate.latestVersion}... (${githubUpdate.progressPercent}%)`}
                {githubUpdate.state === 'downloaded' &&
                  `Update v${githubUpdate.latestVersion} downloaded and ready to install.`}
                {githubUpdate.state === 'error' && (
                  <span style={{ color: 'var(--danger)' }}>
                    {githubUpdate.error || 'Update check failed.'}
                  </span>
                )}
              </div>

              {githubUpdate.state === 'available' && (
                <button
                  className="btn btn-sm btn-primary"
                  onClick={() => void window.kanso.downloadGitHubUpdate()}
                >
                  <Download size={12} />
                  Download v{githubUpdate.latestVersion}
                </button>
              )}

              {githubUpdate.state === 'downloaded' && (
                <button
                  className="btn btn-sm btn-primary"
                  onClick={async () => {
                    const res = await window.kanso.installGitHubUpdate();
                    if (!res.ok) setGhError(res.error || 'Could not install update.');
                  }}
                >
                  Restart &amp; Install
                </button>
              )}
            </div>

            {githubUpdate.state === 'downloading' && (
              <div
                style={{
                  height: 4,
                  borderRadius: 4,
                  background: 'var(--bg-input)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${githubUpdate.progressPercent}%`,
                    height: '100%',
                    background: 'var(--accent)',
                    transition: 'width 0.15s ease',
                  }}
                />
              </div>
            )}

            {ghError && <div style={{ color: 'var(--danger)', fontSize: 12 }}>{ghError}</div>}
          </div>

          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>Local Sync & Family Updates</div>
              <p className="page-subtitle" style={{ marginTop: 3 }}>
                Two strictly separated local channels — no public web server required.
              </p>
            </div>

            {/* Channel 1: Personal Sync */}
            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>Personal Data Sync (Your Devices Only)</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    Syncs bookmarks, portable settings, and encrypted password vault (AES-256-GCM) via a private folder.
                  </div>
                </div>
                <button
                  className="btn btn-sm"
                  disabled={!settings.personalSyncDir}
                  onClick={() => void window.kanso.syncNow()}
                >
                  <RefreshCw size={12} />
                  Sync Now
                </button>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="field-input"
                  style={{ flex: 1 }}
                  readOnly
                  placeholder="No personal sync folder selected..."
                  value={settings.personalSyncDir}
                />
                <button
                  className="btn"
                  onClick={async () => {
                    const dir = await window.kanso.pickDirectory('Select Personal Sync Folder');
                    if (dir) update({ personalSyncDir: dir });
                  }}
                >
                  <FolderOpen size={14} />
                  Choose
                </button>
                {settings.personalSyncDir && (
                  <button className="btn" onClick={() => update({ personalSyncDir: '' })}>
                    Clear
                  </button>
                )}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Status: {syncStatus.lastSyncMessage}
                {syncStatus.lastSyncAt
                  ? ` (${new Date(syncStatus.lastSyncAt).toLocaleTimeString()})`
                  : ''}
              </div>
            </div>

            {/* Channel 2: Updates-only (Personal & Parents' PCs) */}
            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>Local App Updates (Personal & Parents&apos; PCs)</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    Checks this folder for SHA-256 verified Kanso Browser updates only. Zero personal data is shared.
                  </div>
                </div>
                <button
                  className="btn btn-sm"
                  disabled={!settings.localUpdateDir}
                  onClick={() => void window.kanso.checkLocalUpdates()}
                >
                  <RefreshCw size={12} />
                  Check Updates
                </button>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="field-input"
                  style={{ flex: 1 }}
                  readOnly
                  placeholder="No local updates folder selected (e.g. C:\Users\...\KansoUpdates)..."
                  value={settings.localUpdateDir}
                />
                <button
                  className="btn"
                  onClick={async () => {
                    const dir = await window.kanso.pickDirectory('Select Local Updates Folder');
                    if (dir) update({ localUpdateDir: dir });
                  }}
                >
                  <FolderOpen size={14} />
                  Choose
                </button>
                {settings.localUpdateDir && (
                  <button className="btn" onClick={() => update({ localUpdateDir: '' })}>
                    Clear
                  </button>
                )}
              </div>

              {syncStatus.updateInfo && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-input)',
                    border: '1px solid var(--border-subtle)',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                    <ShieldCheck
                      size={15}
                      style={{
                        color: syncStatus.updateInfo.verified ? 'var(--success)' : 'var(--warning)',
                      }}
                    />
                    {syncStatus.updateInfo.verified ? (
                      <span>
                        {syncStatus.updateInfo.available
                          ? `Update available: v${syncStatus.updateInfo.latestVersion} (SHA-256 verified)`
                          : `Verified package v${syncStatus.updateInfo.latestVersion} ready (current: v${syncStatus.updateInfo.currentVersion})`}
                      </span>
                    ) : (
                      <span style={{ color: 'var(--text-secondary)' }}>
                        {syncStatus.updateInfo.error || 'No verified update found'}
                      </span>
                    )}
                  </div>

                  {syncStatus.updateInfo.verified && syncStatus.updateInfo.installerPath && (
                    <button
                      className={`btn btn-sm ${syncStatus.updateInfo.available ? 'btn-primary' : ''}`}
                      onClick={async () => {
                        setUpdateError('');
                        const res = await window.kanso.installLocalUpdate();
                        if (!res.ok) setUpdateError(res.error || 'Failed to launch update.');
                      }}
                    >
                      {syncStatus.updateInfo.available ? 'Install Update' : 'Reinstall Package'}
                    </button>
                  )}
                </div>
              )}
              {updateError && (
                <div style={{ color: 'var(--danger)', fontSize: 12 }}>{updateError}</div>
              )}
            </div>
          </div>

          <div className="card">
            <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 14 }}>
              Keyboard Shortcuts Reference
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 18 }}>
              {categories.map((cat) => (
                <div key={cat}>
                  <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 8 }}>
                    {cat}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {SHORTCUT_ITEMS.filter((s) => s.category === cat).map((s) => (
                      <div
                        key={s.keys}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 8,
                          fontSize: 12.5,
                        }}
                      >
                        <span style={{ color: 'var(--text-secondary)' }}>{s.label}</span>
                        <span className="kbd">{s.keys}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
