import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark as BookmarkIcon,
  Camera,
  Compass,
  Download,
  FolderOpen,
  History,
  KeyRound,
  PictureInPicture2,
  Puzzle,
  RefreshCw,
  Search,
  Settings,
  SplitSquareHorizontal,
  SunMoon,
} from 'lucide-react';
import { THEMES } from '../../shared/themes';
import type { Bookmark, HistoryItem, WindowState } from '../../shared/types';

interface CommandPaletteProps {
  open: boolean;
  state: WindowState;
  onClose: () => void;
}

interface PaletteAction {
  id: string;
  label: string;
  badge: string;
  icon: React.ReactNode;
  run: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({ open, state, onClose }) => {
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelectedIdx(0);
    void window.kanso.listBookmarks().then(setBookmarks);
    void window.kanso.listHistory().then((h) => setHistory(h.slice(0, 60)));
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  const actions = useMemo<PaletteAction[]>(() => {
    const q = query.trim().toLowerCase();
    const list: PaletteAction[] = [];

    for (const tab of state.tabs) {
      if (!q || tab.title.toLowerCase().includes(q) || tab.url.toLowerCase().includes(q)) {
        list.push({
          id: `tab-${tab.id}`,
          label: tab.title || tab.url,
          badge: 'Tab',
          icon: <Compass size={14} />,
          run: () => void window.kanso.activateTab(tab.id),
        });
      }
    }

    for (const ws of state.workspaces) {
      if (!q || ws.name.toLowerCase().includes(q) || 'workspace'.includes(q)) {
        list.push({
          id: `ws-${ws.id}`,
          label: `Switch to Workspace: ${ws.name}`,
          badge: 'Workspace',
          icon: <Compass size={14} />,
          run: () => void window.kanso.switchWorkspace(ws.id),
        });
      }
    }

    const internalPages = [
      { url: 'kanso://passwords', label: 'Open Password Manager', icon: <KeyRound size={14} /> },
      { url: 'kanso://extensions', label: 'Open Chrome Extensions', icon: <Puzzle size={14} /> },
      { url: 'kanso://bookmarks', label: 'Open Bookmarks', icon: <BookmarkIcon size={14} /> },
      { url: 'kanso://history', label: 'Open History', icon: <History size={14} /> },
      { url: 'kanso://downloads', label: 'Open Downloads', icon: <Download size={14} /> },
      { url: 'kanso://settings', label: 'Open Settings', icon: <Settings size={14} /> },
    ];
    for (const page of internalPages) {
      if (!q || page.label.toLowerCase().includes(q) || page.url.includes(q)) {
        list.push({
          id: page.url,
          label: page.label,
          badge: 'Page',
          icon: page.icon,
          run: () => void window.kanso.newTab({ url: page.url, activate: true }),
        });
      }
    }

    const commands: PaletteAction[] = [
      {
        id: 'cmd-open-file',
        label: 'Open Local File (PDF, Image, Media, HTML)...',
        badge: 'Ctrl+O',
        icon: <FolderOpen size={14} />,
        run: () => void window.kanso.openLocalFileDialog(),
      },
      {
        id: 'cmd-screenshot',
        label: 'Capture Page Screenshot',
        badge: 'Ctrl+Shift+S',
        icon: <Camera size={14} />,
        run: () => void window.kanso.captureScreenshot(),
      },
      {
        id: 'cmd-pip',
        label: 'Toggle Picture-in-Picture Video',
        badge: 'PiP',
        icon: <PictureInPicture2 size={14} />,
        run: () => void window.kanso.togglePictureInPicture(),
      },
      {
        id: 'cmd-gh-update',
        label: 'Check GitHub Releases for Updates',
        badge: 'GitHub',
        icon: <RefreshCw size={14} />,
        run: () => void window.kanso.checkGitHubUpdates(),
      },
      {
        id: 'cmd-split',
        label: 'Toggle Split View',
        badge: 'Ctrl+Alt+S',
        icon: <SplitSquareHorizontal size={14} />,
        run: () => void window.kanso.toggleSplitView(),
      },
      {
        id: 'cmd-compact',
        label: state.settings.sidebarCompact ? 'Expand Sidebar' : 'Compact Sidebar',
        badge: 'Ctrl+Shift+B',
        icon: <Compass size={14} />,
        run: () =>
          void window.kanso.updateSettings({ sidebarCompact: !state.settings.sidebarCompact }),
      },
      {
        id: 'cmd-webstore',
        label: 'Open Chrome Web Store',
        badge: 'Store',
        icon: <Puzzle size={14} />,
        run: () =>
          void window.kanso.newTab({ url: 'https://chromewebstore.google.com', activate: true }),
      },
      {
        id: 'cmd-private-tab',
        label: 'New Private Tab (Same Window)',
        badge: 'Ctrl+Alt+N',
        icon: <Compass size={14} />,
        run: () =>
          void window.kanso.newTab({ url: 'kanso://newtab', activate: true, isPrivate: true }),
      },
      {
        id: 'cmd-private-split',
        label: 'Open Private Tab in Split View',
        badge: 'Split',
        icon: <Compass size={14} />,
        run: async () => {
          const id = await window.kanso.newTab({
            url: 'kanso://newtab',
            activate: false,
            isPrivate: true,
          });
          await window.kanso.setSplitTab(id);
        },
      },
      {
        id: 'cmd-incognito',
        label: 'New Private Window',
        badge: 'Ctrl+Shift+N',
        icon: <Compass size={14} />,
        run: () => void window.kanso.newWindow({ isIncognito: true }),
      },
      ...THEMES.map((t) => ({
        id: `cmd-theme-${t.id}`,
        label: `Theme: ${t.name}`,
        badge: state.settings.theme === t.id ? 'Active' : 'Theme',
        icon: <SunMoon size={14} />,
        run: () => void window.kanso.updateSettings({ theme: t.id }),
      })),
    ];
    for (const c of commands) {
      if (!q || c.label.toLowerCase().includes(q)) list.push(c);
    }

    for (const bm of bookmarks) {
      if (!q || bm.title.toLowerCase().includes(q) || bm.url.toLowerCase().includes(q)) {
        list.push({
          id: `bm-${bm.id}`,
          label: bm.title,
          badge: 'Bookmark',
          icon: <BookmarkIcon size={14} />,
          run: () => void window.kanso.newTab({ url: bm.url, activate: true }),
        });
      }
    }

    if (q) {
      for (const h of history) {
        if (h.title.toLowerCase().includes(q) || h.url.toLowerCase().includes(q)) {
          list.push({
            id: `hist-${h.id}`,
            label: `${h.title} — ${h.url}`,
            badge: 'History',
            icon: <History size={14} />,
            run: () => void window.kanso.newTab({ url: h.url, activate: true }),
          });
        }
        if (list.length > 22) break;
      }

      list.push({
        id: 'search-or-go',
        label: `Go to or search "${query.trim()}"`,
        badge: 'Navigate',
        icon: <Search size={14} />,
        run: () => void window.kanso.navigate(query.trim()),
      });
    }

    return list.slice(0, 20);
  }, [query, state.tabs, state.workspaces, state.settings, bookmarks, history]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [actions.length, query]);

  if (!open) return null;

  const execute = (action?: PaletteAction) => {
    if (!action) return;
    onClose();
    action.run();
  };

  return (
    <div className="overlay-backdrop" onMouseDown={onClose}>
      <div className="palette-card" onMouseDown={(e) => e.stopPropagation()}>
        <div className="palette-input-row">
          <Search size={16} style={{ color: 'var(--text-muted)' }} />
          <input
            ref={inputRef}
            className="palette-input"
            value={query}
            placeholder="Jump to tab, bookmark, command, or enter URL..."
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIdx((i) => Math.min(i + 1, Math.max(0, actions.length - 1)));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIdx((i) => Math.max(i - 1, 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                execute(actions[selectedIdx]);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              }
            }}
          />
          <span className="kbd">ESC</span>
        </div>

        <div className="palette-list">
          {actions.map((item, idx) => (
            <button
              key={item.id}
              className={`palette-item ${idx === selectedIdx ? 'selected' : ''}`}
              onClick={() => execute(item)}
            >
              <span className="palette-item-left">
                <span style={{ color: 'var(--text-muted)', display: 'inline-flex' }}>
                  {item.icon}
                </span>
                <span
                  style={{
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {item.label}
                </span>
              </span>
              <span className="palette-badge">{item.badge}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
