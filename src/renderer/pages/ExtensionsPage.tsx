import React, { useState } from 'react';
import { ExternalLink, FolderOpen, PackagePlus, Pin, PinOff, Puzzle, Settings, Trash2 } from 'lucide-react';
import type { ExtensionInfo } from '../../shared/types';

interface ExtensionsPageProps {
  extensions: ExtensionInfo[];
}

export const ExtensionsPage: React.FC<ExtensionsPageProps> = ({ extensions }) => {
  const [storeInput, setStoreInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const handleInstallStore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storeInput.trim() || busy) return;
    setError('');
    setStatusMsg('');
    setBusy(true);
    try {
      const ext = await window.kanso.installWebStoreExtension(storeInput.trim());
      setStatusMsg(`Installed "${ext.name}" (${ext.version}).`);
      setStoreInput('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to install extension.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="internal-page">
      <div className="page-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Chrome Extensions</h1>
            <p className="page-subtitle">
              Browse the Chrome Web Store directly and click "+ Add to Kanso Browser", or load .crx / .zip / unpacked folders.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              className="btn btn-primary"
              onClick={() =>
                void window.kanso.newTab({
                  url: 'https://chromewebstore.google.com',
                  activate: true,
                })
              }
            >
              <ExternalLink size={14} />
              Open Chrome Web Store
            </button>
            <button
              className="btn"
              onClick={async () => {
                setError('');
                try {
                  const ext = await window.kanso.loadUnpackedExtension();
                  if (ext) setStatusMsg(`Loaded unpacked extension "${ext.name}".`);
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Failed to load unpacked extension.');
                }
              }}
            >
              <FolderOpen size={14} />
              Load Unpacked
            </button>
            <button
              className="btn"
              onClick={async () => {
                setError('');
                try {
                  const ext = await window.kanso.installCrxExtension();
                  if (ext) setStatusMsg(`Installed "${ext.name}" from archive.`);
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Failed to install .crx/.zip.');
                }
              }}
            >
              <PackagePlus size={14} />
              Install .crx / .zip
            </button>
          </div>
        </div>

        <form className="card" onSubmit={handleInstallStore} style={{ marginBottom: 20 }}>
          <div style={{ fontWeight: 600, marginBottom: 8 }}>Install from Chrome Web Store</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              className="field-input"
              style={{ flex: 1 }}
              placeholder="Paste Chrome Web Store URL or 32-character Extension ID..."
              value={storeInput}
              onChange={(e) => setStoreInput(e.target.value)}
            />
            <button type="submit" className="btn btn-primary" disabled={busy || !storeInput.trim()}>
              {busy ? 'Downloading...' : 'Install'}
            </button>
          </div>
          {error && <div style={{ color: 'var(--danger)', marginTop: 8, fontSize: 12.5 }}>{error}</div>}
          {statusMsg && (
            <div style={{ color: 'var(--success)', marginTop: 8, fontSize: 12.5 }}>{statusMsg}</div>
          )}
        </form>

        {extensions.length === 0 ? (
          <div className="card" style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>
            No Chrome extensions installed yet.
          </div>
        ) : (
          <div className="card-grid">
            {extensions.map((ext) => (
              <div key={ext.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  {ext.iconDataUrl ? (
                    <img
                      src={ext.iconDataUrl}
                      alt=""
                      style={{ width: 36, height: 36, borderRadius: 8, objectFit: 'contain' }}
                    />
                  ) : (
                    <div
                      style={{
                        width: 36,
                        height: 36,
                        borderRadius: 8,
                        background: 'var(--bg-hover)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Puzzle size={18} />
                    </div>
                  )}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontWeight: 600,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {ext.name}
                    </div>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 2 }}>
                      <span className="badge">v{ext.version}</span>
                      <span className="badge">{ext.source}</span>
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    fontSize: 12.5,
                    color: 'var(--text-secondary)',
                    minHeight: 36,
                    overflow: 'hidden',
                  }}
                >
                  {ext.description || 'No description provided.'}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 'auto', paddingTop: 6, borderTop: '1px solid var(--border-subtle)' }}>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      className={`btn btn-sm ${ext.enabled ? 'btn-primary' : ''}`}
                      onClick={() => void window.kanso.toggleExtension(ext.id, !ext.enabled)}
                    >
                      {ext.enabled ? 'Enabled' : 'Disabled'}
                    </button>
                    <button
                      className="icon-btn"
                      title={ext.pinned ? 'Unpin from toolbar' : 'Pin to toolbar'}
                      onClick={() => void window.kanso.pinExtension(ext.id, !ext.pinned)}
                    >
                      {ext.pinned ? <Pin size={14} /> : <PinOff size={14} />}
                    </button>
                    {ext.optionsPath && ext.enabled && (
                      <button
                        className="icon-btn"
                        title="Extension Options"
                        onClick={() => void window.kanso.openExtensionOptions(ext.id)}
                      >
                        <Settings size={14} />
                      </button>
                    )}
                  </div>
                  <button
                    className="icon-btn"
                    title="Remove extension"
                    onClick={() => void window.kanso.removeExtension(ext.id)}
                  >
                    <Trash2 size={14} style={{ color: 'var(--danger)' }} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
