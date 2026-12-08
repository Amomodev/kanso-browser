import React, { useEffect, useRef, useState } from 'react';
import { Bookmark as BookmarkIcon, Globe, KeyRound, Puzzle, Search, Settings } from 'lucide-react';
import type { Bookmark, WindowState } from '../../shared/types';

interface NewTabPageProps {
  state: WindowState;
  tabId: string;
  focusTrigger?: number;
}

export const NewTabPage: React.FC<NewTabPageProps> = ({ state, tabId, focusTrigger = 0 }) => {
  const [query, setQuery] = useState('');
  const [now, setNow] = useState(() => new Date());
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const id = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(id);
  }, [tabId, focusTrigger]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    void window.kanso.listBookmarks().then((list) => setBookmarks(list.slice(0, 4)));
  }, []);

  const timeLabel = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const dateLabel = now.toLocaleDateString([], {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  return (
    <div className="newtab-page">
      <div className="newtab-clock">{timeLabel}</div>
      <div className="newtab-date">{dateLabel}</div>

      <form
        className="newtab-search"
        onSubmit={(e) => {
          e.preventDefault();
          if (query.trim()) {
            void window.kanso.navigate(query.trim(), tabId);
          }
        }}
      >
        <Search size={17} style={{ color: 'var(--text-muted)' }} />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={`Search with ${state.settings.searchEngine} or enter address...`}
          autoFocus
        />
      </form>

      <div className="newtab-shortcuts">
        {bookmarks.map((bm) => (
          <button
            key={bm.id}
            className="quick-tile"
            onClick={() => void window.kanso.navigate(bm.url, tabId)}
          >
            {bm.favicon ? (
              <img src={bm.favicon} alt="" style={{ width: 20, height: 20, borderRadius: 4 }} />
            ) : (
              <Globe size={18} style={{ color: 'var(--text-secondary)' }} />
            )}
            <span className="quick-tile-label">{bm.title}</span>
          </button>
        ))}

        <button
          className="quick-tile"
          onClick={() => void window.kanso.navigate('kanso://passwords', tabId)}
        >
          <KeyRound size={18} style={{ color: 'var(--text-secondary)' }} />
          <span className="quick-tile-label">Passwords</span>
        </button>

        <button
          className="quick-tile"
          onClick={() => void window.kanso.navigate('kanso://extensions', tabId)}
        >
          <Puzzle size={18} style={{ color: 'var(--text-secondary)' }} />
          <span className="quick-tile-label">Extensions</span>
        </button>

        <button
          className="quick-tile"
          onClick={() => void window.kanso.navigate('kanso://bookmarks', tabId)}
        >
          <BookmarkIcon size={18} style={{ color: 'var(--text-secondary)' }} />
          <span className="quick-tile-label">Bookmarks</span>
        </button>

        <button
          className="quick-tile"
          onClick={() => void window.kanso.navigate('kanso://settings', tabId)}
        >
          <Settings size={18} style={{ color: 'var(--text-secondary)' }} />
          <span className="quick-tile-label">Settings</span>
        </button>
      </div>

      <div
        style={{
          display: 'flex',
          gap: 16,
          flexWrap: 'wrap',
          justifyContent: 'center',
          marginTop: 36,
          fontSize: 12,
          color: 'var(--text-muted)',
        }}
      >
        <span>
          <span className="kbd">Ctrl+K</span> Command Palette
        </span>
        <span>
          <span className="kbd">Ctrl+Alt+S</span> Split View
        </span>
        <span>
          <span className="kbd">Ctrl+B</span> Toggle Sidebar
        </span>
        <span>
          <span className="kbd">Ctrl+Shift+P</span> Vault
        </span>
      </div>
    </div>
  );
};
