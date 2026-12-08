import React, { useEffect, useState } from 'react';
import { Globe, Search, Trash2 } from 'lucide-react';
import type { HistoryItem } from '../../shared/types';

interface HistoryPageProps {
  tabId: string;
}

export const HistoryPage: React.FC<HistoryPageProps> = ({ tabId }) => {
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [query, setQuery] = useState('');

  const load = async (q = query) => {
    setItems(await window.kanso.listHistory(q));
  };

  useEffect(() => {
    void load(query);
  }, [query]);

  return (
    <div className="internal-page">
      <div className="page-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">History</h1>
            <p className="page-subtitle">{items.length} recorded page(s)</p>
          </div>
          <button
            className="btn btn-danger"
            onClick={async () => {
              await window.kanso.clearHistory();
              await load();
            }}
          >
            <Trash2 size={14} />
            Clear All History
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '0 12px',
            height: 36,
            background: 'var(--bg-elevated)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-md)',
            marginBottom: 16,
          }}
        >
          <Search size={14} style={{ color: 'var(--text-muted)' }} />
          <input
            style={{ flex: 1, background: 'transparent', border: 'none' }}
            placeholder="Search browsing history..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className="list-table">
          {items.length === 0 ? (
            <div className="card" style={{ textAlign: 'center', padding: 36, color: 'var(--text-muted)' }}>
              No history entries found.
            </div>
          ) : (
            items.map((item) => (
              <div key={item.id} className="list-row">
                <button
                  style={{
                    flex: 1,
                    minWidth: 0,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    textAlign: 'left',
                  }}
                  onClick={() => void window.kanso.navigate(item.url, tabId)}
                >
                  {item.favicon ? (
                    <img src={item.favicon} alt="" style={{ width: 16, height: 16, borderRadius: 3 }} />
                  ) : (
                    <Globe size={15} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                  )}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontWeight: 500,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {item.title}
                    </div>
                    <div
                      style={{
                        fontSize: 11.5,
                        color: 'var(--text-muted)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {item.url}
                    </div>
                  </div>
                </button>
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                  {new Date(item.visitedAt).toLocaleString()}
                </span>
                <button
                  className="icon-btn"
                  title="Delete entry"
                  onClick={async () => {
                    await window.kanso.deleteHistoryItem(item.id);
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
