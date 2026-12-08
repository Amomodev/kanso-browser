import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import type { VaultEntry, VaultStatus } from '../../shared/types';

interface PasswordsPageProps {
  vaultStatus: VaultStatus;
}

export const PasswordsPage: React.FC<PasswordsPageProps> = ({ vaultStatus }) => {
  const [entries, setEntries] = useState<VaultEntry[]>([]);
  const [query, setQuery] = useState('');
  const [masterPwd, setMasterPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [autoUnlock, setAutoUnlock] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState('');

  // Add / Edit form
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [formTitle, setFormTitle] = useState('');
  const [formUrl, setFormUrl] = useState('');
  const [formUsername, setFormUsername] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formNotes, setFormNotes] = useState('');

  // Generator options
  const [genLength, setGenLength] = useState(18);
  const [genUpper, setGenUpper] = useState(true);
  const [genLower, setGenLower] = useState(true);
  const [genNumbers, setGenNumbers] = useState(true);
  const [genSymbols, setGenSymbols] = useState(true);

  const loadEntries = async (q = query) => {
    if (!vaultStatus.unlocked) {
      setEntries([]);
      return;
    }
    const list = await window.kanso.listPasswords(q);
    setEntries(list);
  };

  useEffect(() => {
    void loadEntries(query);
  }, [vaultStatus.unlocked, vaultStatus.entryCount, query]);

  const handleCreateVault = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (masterPwd.length < 4) {
      setError('Master password must be at least 4 characters.');
      return;
    }
    if (masterPwd !== confirmPwd) {
      setError('Passwords do not match.');
      return;
    }
    try {
      await window.kanso.createVault(masterPwd, autoUnlock);
      setMasterPwd('');
      setConfirmPwd('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create vault.');
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await window.kanso.unlockVault(masterPwd, autoUnlock);
      setMasterPwd('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Incorrect master password.');
    }
  };

  const openNewForm = async () => {
    setEditingId(null);
    setFormTitle('');
    setFormUrl('https://');
    setFormUsername('');
    setFormNotes('');
    const pwd = await window.kanso.generatePassword({
      length: genLength,
      uppercase: genUpper,
      lowercase: genLower,
      numbers: genNumbers,
      symbols: genSymbols,
    });
    setFormPassword(pwd);
    setFormOpen(true);
  };

  const openEditForm = (entry: VaultEntry) => {
    setEditingId(entry.id);
    setFormTitle(entry.title);
    setFormUrl(entry.url || entry.origin);
    setFormUsername(entry.username);
    setFormPassword(entry.password);
    setFormNotes(entry.notes);
    setFormOpen(true);
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!formUrl.trim() || !formPassword) {
      setError('Website URL and password are required.');
      return;
    }
    await window.kanso.savePassword({
      id: editingId ?? undefined,
      url: formUrl.trim(),
      title: formTitle.trim() || formUrl.trim(),
      username: formUsername.trim(),
      password: formPassword,
      notes: formNotes,
    });
    setFormOpen(false);
    await loadEntries();
  };

  const handleGenerateIntoForm = async () => {
    const pwd = await window.kanso.generatePassword({
      length: genLength,
      uppercase: genUpper,
      lowercase: genLower,
      numbers: genNumbers,
      symbols: genSymbols,
    });
    setFormPassword(pwd);
  };

  const copyText = async (key: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(''), 1500);
  };

  if (!vaultStatus.initialized) {
    return (
      <div className="internal-page">
        <div className="page-container" style={{ maxWidth: 460, marginTop: 48 }}>
          <div className="card" style={{ padding: 28 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
              <KeyRound size={22} />
              <h1 className="page-title" style={{ fontSize: 20 }}>
                Create Password Vault
              </h1>
            </div>
            <p className="page-subtitle" style={{ marginBottom: 20 }}>
              Your credentials are encrypted locally with AES-256-GCM and never leave your device.
            </p>
            <form onSubmit={handleCreateVault} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <input
                type="password"
                className="field-input"
                placeholder="Master password (min 4 chars)"
                value={masterPwd}
                onChange={(e) => setMasterPwd(e.target.value)}
                autoFocus
              />
              <input
                type="password"
                className="field-input"
                placeholder="Confirm master password"
                value={confirmPwd}
                onChange={(e) => setConfirmPwd(e.target.value)}
              />
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={autoUnlock}
                  onChange={(e) => setAutoUnlock(e.target.checked)}
                />
                Stay unlocked on this Windows user account (DPAPI)
              </label>
              {error && <div style={{ color: 'var(--danger)', fontSize: 12.5 }}>{error}</div>}
              <button type="submit" className="btn btn-primary" style={{ marginTop: 6 }}>
                Initialize Vault
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  if (!vaultStatus.unlocked) {
    return (
      <div className="internal-page">
        <div className="page-container" style={{ maxWidth: 420, marginTop: 60 }}>
          <div className="card" style={{ padding: 28 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
              <Lock size={20} />
              <h1 className="page-title" style={{ fontSize: 20 }}>
                Vault Locked
              </h1>
            </div>
            <p className="page-subtitle" style={{ marginBottom: 20 }}>
              Enter your master password to access {vaultStatus.entryCount} saved credential(s).
            </p>
            <form onSubmit={handleUnlock} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <input
                type="password"
                className="field-input"
                placeholder="Master password"
                value={masterPwd}
                onChange={(e) => setMasterPwd(e.target.value)}
                autoFocus
              />
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={autoUnlock}
                  onChange={(e) => setAutoUnlock(e.target.checked)}
                />
                Remember unlock on this Windows user account
              </label>
              {error && <div style={{ color: 'var(--danger)', fontSize: 12.5 }}>{error}</div>}
              <button type="submit" className="btn btn-primary" style={{ marginTop: 4 }}>
                <Unlock size={14} />
                Unlock Vault
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="internal-page">
      <div className="page-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Password Manager</h1>
            <p className="page-subtitle">
              {entries.length} encrypted credential(s) stored locally (AES-256-GCM)
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              className="btn"
              onClick={async () => {
                const count = await window.kanso.importPasswordsCsv();
                if (count > 0) {
                  setNotice(`Imported ${count} credential(s) from CSV.`);
                  await loadEntries();
                }
              }}
            >
              <Upload size={14} />
              Import CSV
            </button>
            <button
              className="btn"
              onClick={async () => {
                const ok = await window.kanso.exportPasswordsCsv();
                if (ok) setNotice('Exported vault to CSV.');
              }}
            >
              <Download size={14} />
              Export CSV
            </button>
            <button className="btn" onClick={() => void window.kanso.lockVault()}>
              <Lock size={14} />
              Lock
            </button>
            <button className="btn btn-primary" onClick={() => void openNewForm()}>
              <Plus size={14} />
              Add Password
            </button>
          </div>
        </div>

        {notice && (
          <div
            className="card"
            style={{
              marginBottom: 14,
              padding: '10px 14px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <span>{notice}</span>
            <button className="btn btn-sm" onClick={() => setNotice('')}>
              Dismiss
            </button>
          </div>
        )}

        <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 18 }}>
          <div
            style={{
              flex: 1,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '0 12px',
              height: 36,
              background: 'var(--bg-elevated)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 'var(--radius-md)',
            }}
          >
            <Search size={14} style={{ color: 'var(--text-muted)' }} />
            <input
              style={{ flex: 1, background: 'transparent', border: 'none' }}
              placeholder="Search websites or usernames..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, color: 'var(--text-secondary)' }}>
            <input
              type="checkbox"
              checked={vaultStatus.autoUnlockEnabled}
              onChange={(e) => void window.kanso.setAutoUnlock(e.target.checked)}
            />
            Windows Auto-Unlock
          </label>
        </div>

        {formOpen && (
          <form className="card" onSubmit={handleSaveEntry} style={{ marginBottom: 20 }}>
            <div style={{ fontWeight: 600, marginBottom: 12 }}>
              {editingId ? 'Edit Credential' : 'New Credential'}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
              <input
                className="field-input"
                placeholder="Site name (e.g. GitHub)"
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
              />
              <input
                className="field-input"
                placeholder="URL (e.g. https://github.com)"
                value={formUrl}
                onChange={(e) => setFormUrl(e.target.value)}
              />
              <input
                className="field-input"
                placeholder="Username or email"
                value={formUsername}
                onChange={(e) => setFormUsername(e.target.value)}
              />
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  className="field-input"
                  style={{ flex: 1, fontFamily: 'var(--font-mono)' }}
                  placeholder="Password"
                  value={formPassword}
                  onChange={(e) => setFormPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="btn"
                  title="Generate strong password"
                  onClick={() => void handleGenerateIntoForm()}
                >
                  <RefreshCw size={14} />
                </button>
              </div>
            </div>

            {/* Inline Password Generator Controls */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 14,
                flexWrap: 'wrap',
                padding: '8px 10px',
                background: 'var(--bg-input)',
                borderRadius: 'var(--radius-sm)',
                marginBottom: 10,
                fontSize: 12,
                color: 'var(--text-secondary)',
              }}
            >
              <span>Length: {genLength}</span>
              <input
                type="range"
                min={8}
                max={48}
                value={genLength}
                onChange={(e) => setGenLength(Number(e.target.value))}
              />
              <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <input type="checkbox" checked={genUpper} onChange={(e) => setGenUpper(e.target.checked)} />
                A-Z
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <input type="checkbox" checked={genLower} onChange={(e) => setGenLower(e.target.checked)} />
                a-z
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <input type="checkbox" checked={genNumbers} onChange={(e) => setGenNumbers(e.target.checked)} />
                0-9
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <input type="checkbox" checked={genSymbols} onChange={(e) => setGenSymbols(e.target.checked)} />
                !@#
              </label>
            </div>

            <input
              className="field-input"
              style={{ width: '100%', marginBottom: 12 }}
              placeholder="Notes (optional)"
              value={formNotes}
              onChange={(e) => setFormNotes(e.target.value)}
            />

            {error && <div style={{ color: 'var(--danger)', marginBottom: 8 }}>{error}</div>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={() => setFormOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary">
                Save Credential
              </button>
            </div>
          </form>
        )}

        <div className="list-table">
          {entries.length === 0 ? (
            <div className="card" style={{ textAlign: 'center', padding: 36, color: 'var(--text-muted)' }}>
              No saved passwords yet. Sign in to a website or click "Add Password" above.
            </div>
          ) : (
            entries.map((entry) => {
              const revealed = Boolean(revealedIds[entry.id]);
              return (
                <div key={entry.id} className="list-row">
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>{entry.title}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{entry.origin}</div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 190 }}>
                    <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                      {entry.username || '—'}
                    </span>
                    {entry.username && (
                      <button
                        className="icon-btn"
                        title="Copy username"
                        onClick={() => void copyText(`u-${entry.id}`, entry.username)}
                      >
                        {copiedKey === `u-${entry.id}` ? <Check size={13} /> : <Copy size={13} />}
                      </button>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <span
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: 12,
                        minWidth: 110,
                        color: 'var(--text-secondary)',
                      }}
                    >
                      {revealed ? entry.password : '••••••••••••'}
                    </span>
                    <button
                      className="icon-btn"
                      title={revealed ? 'Hide password' : 'Show password'}
                      onClick={() =>
                        setRevealedIds((prev) => ({ ...prev, [entry.id]: !prev[entry.id] }))
                      }
                    >
                      {revealed ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                    <button
                      className="icon-btn"
                      title="Copy password"
                      onClick={() => void copyText(`p-${entry.id}`, entry.password)}
                    >
                      {copiedKey === `p-${entry.id}` ? <Check size={14} /> : <Copy size={14} />}
                    </button>
                    <button className="btn btn-sm" onClick={() => openEditForm(entry)}>
                      Edit
                    </button>
                    <button
                      className="icon-btn"
                      title="Delete"
                      onClick={async () => {
                        await window.kanso.deletePassword(entry.id);
                        await loadEntries();
                      }}
                    >
                      <Trash2 size={14} style={{ color: 'var(--danger)' }} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
