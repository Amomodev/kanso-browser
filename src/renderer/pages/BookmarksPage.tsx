import React, { useEffect, useMemo, useState } from 'react';
import { Folder, Globe, Plus, Search, Trash2 } from 'lucide-react';
import type { Bookmark } from '../../shared/types';

interface BookmarksPageProps {
  tabId: string;
}

export const BookmarksPage: React.FC<BookmarksPageProps> = ({ tabId }) => {
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [query, setQuery] = useState('');
  const [activeFolder, setActiveFolder] = useState('All');
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('https://');
  const [folder, setFolder] = useState('Bookmarks');

  const load = async () => {
    setBookmarks(await window.kanso.listBookmarks());
  };

  useEffect(() => {
    void load();
  }, []);

  const folders = useMemo(() => {
    const set = new Set<string>(['All']);
    for (const b of bookmarks) set.add(b.folder || 'Bookmarks');
    return Array.from(set);
  }, [bookmarks]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return bookmarks.filter((b) => {
      if (activeFolder !== 'All' && (b.folder || 'Bookmarks') !== activeFolder) return false;
      if (!q) return true;
      return b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q);
    });
  }, [bookmarks, activeFolder, query]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    await window.kanso.addBookmark({
      title: title.trim() || url.trim(),
      url: url.trim(),
      folder: folder.trim() || 'Bookmarks',
    });
    setTitle('');
    setUrl('https://');
    setAdding(false);
    await load();
  };

  return (
    <div className="internal-page">
      <div className="page-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Bookmarks</h1>
            <p className="page-subtitle">{bookmarks.length} saved bookmark(s)</p>
          </div>
          <button className="btn btn-primary" onClick={() => setAdding((v) => !v)}>
            <Plus size={14} />
            Add Bookmark
          </button>
        </div>

        {adding && (
          <form className="card" onSubmit={handleAdd} style={{ marginBottom: 16 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 180px', gap: 8, marginBottom: 10 }}>
              <input
                className="field-input"
                placeholder="Title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <input
                className="field-input"
                placeholder="https://..."
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
              <input
                className="field-input"
                placeholder="Folder"
                value={folder}
                onChange={(e) => setFolder(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn" onClick={() => setAdding(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary">
                Save
              </button>
            </div>
          </form>
        )}

        <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap', alignItems: 'center' }}>
          <div
            style={{
              flex: 1,
              minWidth: 220,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '0 12px',
              height: 34,
              background: 'var(--bg-elevated)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 'var(--radius-md)',
            }}
          >
            <Search size={14} style={{ color: 'var(--text-muted)' }} />
            <input
              style={{ flex: 1, background: 'transparent', border: 'none' }}
              placeholder="Filter bookmarks..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {folders.map((f) => (
              <button
                key={f}
                className={`btn btn-sm ${activeFolder === f ? 'btn-primary' : ''}`}
                onClick={() => setActiveFolder(f)}
              >
                <Folder size={12} />
                {f}
              </button>
            ))}
          </div>
        </div>

        <div className="list-table">
          {filtered.length === 0 ? (
            <div className="card" style={{ textAlign: 'center', padding: 36, color: 'var(--text-muted)' }}>
              No bookmarks in this view.
            </div>
          ) : (
            filtered.map((bm) => (
              <div key={bm.id} className="list-row">
                <button
                  style={{
                    flex: 1,
                    minWidth: 0,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    textAlign: 'left',
                  }}
                  onClick={() => void window.kanso.navigate(bm.url, tabId)}
                >
                  {bm.favicon ? (
                    <img src={bm.favicon} alt="" style={{ width: 16, height: 16, borderRadius: 3 }} />
                  ) : (
                    <Globe size={15} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                  )}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 500 }}>{bm.title}</div>
                    <div
                      style={{
                        fontSize: 11.5,
                        color: 'var(--text-muted)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {bm.url}
                    </div>
                  </div>
                </button>
                <span className="badge">{bm.folder || 'Bookmarks'}</span>
                <button
                  className="icon-btn"
                  title="Remove bookmark"
                  onClick={async () => {
                    await window.kanso.removeBookmark(bm.id);
                    await load();
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
