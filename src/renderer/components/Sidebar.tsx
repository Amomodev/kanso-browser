import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Briefcase,
  ChevronDown,
  ChevronRight,
  Compass,
  EyeOff,
  Folder,
  FolderPlus,
  Globe,
  Home,
  Lock,
  Moon,
  Plus,
  RotateCw,
  Search,
  Star,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { Bookmark, HistoryItem, TabGroup, TabInfo, WindowState } from '../../shared/types';

interface SidebarProps {
  state: WindowState;
  addressInputRef: React.RefObject<HTMLInputElement | null>;
  onOpenCommandPalette: () => void;
  onTabContextMenu: (tab: TabInfo, x: number, y: number) => void;
  onGroupContextMenu: (group: TabGroup, x: number, y: number) => void;
  onOpenCreateGroup: (initialTabId?: string) => void;
  onOpenNewWorkspace: () => void;
}

interface AutocompleteItem {
  key: string;
  label: string;
  sub: string;
  url?: string;
  tabId?: string;
  kind: 'tab' | 'bookmark' | 'history' | 'search';
}

function WorkspaceIcon({ icon }: { icon: string }) {
  switch (icon) {
    case 'briefcase':
      return <Briefcase size={13} />;
    case 'compass':
      return <Compass size={13} />;
    case 'folder':
      return <Folder size={13} />;
    case 'home':
    default:
      return <Home size={13} />;
  }
}

export const Sidebar: React.FC<SidebarProps> = ({
  state,
  addressInputRef,
  onOpenCommandPalette,
  onTabContextMenu,
  onGroupContextMenu,
  onOpenCreateGroup,
  onOpenNewWorkspace,
}) => {
  const compact = state.settings.sidebarCompact;
  const activeTab = state.tabs.find((t) => t.id === state.activeTabId);
  const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);

  const [urlValue, setUrlValue] = useState('');
  const [urlFocused, setUrlFocused] = useState(false);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [draggedTabId, setDraggedTabId] = useState<string | null>(null);
  const dropdownTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!urlFocused && activeTab) {
      setUrlValue(activeTab.url === 'kanso://newtab' ? '' : activeTab.url);
    }
  }, [activeTab?.url, activeTab?.id, urlFocused]);

  useEffect(() => {
    void window.kanso.listBookmarks().then(setBookmarks);
  }, [activeTab?.url, state.tabs.length]);

  useEffect(() => {
    if (!urlFocused) return;
    void window.kanso.listHistory().then(setHistory);
  }, [urlFocused]);

  const isBookmarked = useMemo(() => {
    if (!activeTab || activeTab.url.startsWith('kanso://')) return false;
    return bookmarks.some((b) => b.url === activeTab.url);
  }, [bookmarks, activeTab?.url]);

  const suggestions = useMemo<AutocompleteItem[]>(() => {
    if (!urlFocused) return [];
    const q = urlValue.trim().toLowerCase();
    const out: AutocompleteItem[] = [];
    const seenUrls = new Set<string>();

    for (const t of state.tabs) {
      if (t.url.startsWith('kanso://')) continue;
      if (!q || t.title.toLowerCase().includes(q) || t.url.toLowerCase().includes(q)) {
        out.push({
          key: `tab-${t.id}`,
          label: t.title || t.url,
          sub: 'Switch to open tab',
          tabId: t.id,
          kind: 'tab',
        });
        seenUrls.add(t.url);
      }
      if (out.length >= 4) break;
    }

    for (const b of bookmarks) {
      if (seenUrls.has(b.url)) continue;
      if (!q || b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q)) {
        out.push({
          key: `bm-${b.id}`,
          label: b.title,
          sub: b.url,
          url: b.url,
          kind: 'bookmark',
        });
        seenUrls.add(b.url);
      }
      if (out.length >= 7) break;
    }

    for (const h of history) {
      if (seenUrls.has(h.url)) continue;
      if (!q || h.title.toLowerCase().includes(q) || h.url.toLowerCase().includes(q)) {
        out.push({
          key: `h-${h.id}`,
          label: h.title || h.url,
          sub: h.url,
          url: h.url,
          kind: 'history',
        });
        seenUrls.add(h.url);
      }
      if (out.length >= 9) break;
    }

    if (q) {
      out.push({
        key: 'search-fallback',
        label: urlValue.trim(),
        sub: `Navigate or search (${state.settings.searchEngine})`,
        url: urlValue.trim(),
        kind: 'search',
      });
    }

    return out;
  }, [urlFocused, urlValue, state.tabs, bookmarks, history, state.settings.searchEngine]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [urlValue, urlFocused]);

  const handleNavigateSubmit = (item?: AutocompleteItem) => {
    if (item?.tabId) {
      void window.kanso.activateTab(item.tabId);
    } else {
      const target = item?.url ?? urlValue;
      if (target.trim()) {
        void window.kanso.navigate(target.trim());
      }
    }
    setUrlFocused(false);
    addressInputRef.current?.blur();
  };

  const essentials = state.tabs.filter((t) => t.isEssential);
  const pinnedTabs = state.tabs.filter(
    (t) => !t.isEssential && t.isPinned && t.workspaceId === state.activeWorkspaceId,
  );
  const workspaceGroups = state.tabGroups.filter(
    (g) => g.workspaceId === state.activeWorkspaceId,
  );
  const activeGroupIds = new Set(workspaceGroups.map((g) => g.id));
  const ungroupedTabs = state.tabs.filter(
    (t) =>
      !t.isEssential &&
      !t.isPinned &&
      t.workspaceId === state.activeWorkspaceId &&
      (!t.groupId || !activeGroupIds.has(t.groupId)),
  );

  const toggleBookmark = async () => {
    if (!activeTab || activeTab.url.startsWith('kanso://')) return;
    if (isBookmarked) {
      await window.kanso.removeBookmark(activeTab.url);
    } else {
      await window.kanso.addBookmark({
        title: activeTab.title || activeTab.url,
        url: activeTab.url,
        favicon: activeTab.favicon,
      });
    }
    const updated = await window.kanso.listBookmarks();
    setBookmarks(updated);
  };

  const renderTabRow = (tab: TabInfo) => {
    const isActive = tab.id === state.activeTabId;
    const isSplitSecondary = tab.id === state.splitTabId;
    return (
      <div
        key={tab.id}
        className={`tab-row ${isActive ? 'active' : ''} ${isSplitSecondary ? 'split-secondary' : ''}`}
        title={tab.title || tab.url}
        draggable
        onDragStart={() => setDraggedTabId(tab.id)}
        onDragOver={(e) => e.preventDefault()}
        onDrop={() => {
          if (draggedTabId && draggedTabId !== tab.id) {
            const dragged = state.tabs.find((t) => t.id === draggedTabId);
            const targetGroupId = tab.groupId ?? null;
            if (dragged && (dragged.groupId ?? null) !== targetGroupId) {
              void window.kanso.setTabGroup(draggedTabId, targetGroupId);
            }
            void window.kanso.reorderTab(draggedTabId, tab.id);
          }
          setDraggedTabId(null);
        }}
        onClick={() => void window.kanso.activateTab(tab.id)}
        onMouseDown={(e) => {
          if (e.button === 1) {
            e.preventDefault();
            void window.kanso.closeTab(tab.id);
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          onTabContextMenu(tab, e.clientX, e.clientY);
        }}
      >
        {tab.isLoading ? (
          <div className="spinner" />
        ) : tab.favicon ? (
          <img className="tab-favicon" src={tab.favicon} alt="" />
        ) : (
          <Globe size={14} style={{ flexShrink: 0, opacity: 0.7 }} />
        )}

        {!compact && (
          <>
            <span
              className="tab-title"
              style={tab.isHibernated ? { opacity: 0.58 } : undefined}
            >
              {tab.title || 'New Tab'}
            </span>
            {tab.isPrivate && (
              <span title="Private Tab (no history, isolated session)" style={{ display: 'inline-flex', opacity: 0.72 }}>
                <EyeOff size={11} />
              </span>
            )}
            {tab.isHibernated && (
              <span title="Hibernated (click to wake)" style={{ display: 'inline-flex', opacity: 0.55 }}>
                <Moon size={11} />
              </span>
            )}
            {(tab.isAudible || tab.isMuted) && (
              <button
                className="icon-btn"
                style={{ width: 20, height: 20 }}
                title={tab.isMuted ? 'Unmute tab (Ctrl+M)' : 'Mute tab (Ctrl+M)'}
                onClick={(e) => {
                  e.stopPropagation();
                  void window.kanso.toggleMute(tab.id);
                }}
              >
                {tab.isMuted ? <VolumeX size={12} /> : <Volume2 size={12} />}
              </button>
            )}
            <button
              className="tab-close-btn"
              title="Close tab (Ctrl+W)"
              onClick={(e) => {
                e.stopPropagation();
                void window.kanso.closeTab(tab.id);
              }}
            >
              <X size={12} />
            </button>
          </>
        )}
      </div>
    );
  };

  const isHttps = activeTab?.url.startsWith('https://');
  const isInternal = !activeTab || activeTab.url.startsWith('kanso://');

  return (
    <aside
      className={`sidebar ${compact ? 'compact' : ''}`}
      style={{ '--ws-accent': activeWs?.accent || '#6366f1' } as React.CSSProperties}
    >
      {/* Navigation Row */}
      <div className="nav-row">
        <button
          className="icon-btn"
          title="Back (Alt+Left)"
          disabled={!activeTab?.canGoBack}
          onClick={() => void window.kanso.goBack()}
        >
          <ArrowLeft size={14} />
        </button>
        <button
          className="icon-btn"
          title="Forward (Alt+Right)"
          disabled={!activeTab?.canGoForward}
          onClick={() => void window.kanso.goForward()}
        >
          <ArrowRight size={14} />
        </button>
        <button
          className="icon-btn"
          title={activeTab?.isLoading ? 'Stop (Esc)' : 'Reload (Ctrl+R)'}
          onClick={() =>
            activeTab?.isLoading ? void window.kanso.stop() : void window.kanso.reload()
          }
        >
          {activeTab?.isLoading ? <X size={14} /> : <RotateCw size={14} />}
        </button>
        {!compact ? (
          <button
            className="icon-btn"
            style={{ marginLeft: 'auto' }}
            title="New Tab Page"
            onClick={() => void window.kanso.navigate('kanso://newtab')}
          >
            <Home size={14} />
          </button>
        ) : (
          <button
            className="icon-btn"
            title="Search or enter URL (Ctrl+K)"
            onClick={onOpenCommandPalette}
          >
            <Search size={14} />
          </button>
        )}
      </div>

      {/* Omnibox */}
      {!compact && (
        <div className="omnibox-wrap">
          <div className="omnibox">
            {isInternal ? (
              <Search size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
            ) : isHttps ? (
              <Lock size={12} style={{ color: 'var(--success)', flexShrink: 0 }} />
            ) : (
              <Globe size={13} style={{ color: 'var(--warning)', flexShrink: 0 }} />
            )}

            <input
              ref={addressInputRef}
              className="omnibox-input"
              value={urlValue}
              placeholder="Search or enter URL..."
              onFocus={(e) => {
                if (dropdownTimerRef.current) window.clearTimeout(dropdownTimerRef.current);
                setUrlFocused(true);
                e.currentTarget.select();
              }}
              onBlur={() => {
                dropdownTimerRef.current = window.setTimeout(() => setUrlFocused(false), 150);
              }}
              onChange={(e) => setUrlValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSelectedIdx((i) => Math.min(i + 1, Math.max(0, suggestions.length - 1)));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSelectedIdx((i) => Math.max(i - 1, 0));
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  handleNavigateSubmit(suggestions[selectedIdx]);
                } else if (e.key === 'Escape') {
                  setUrlFocused(false);
                  addressInputRef.current?.blur();
                }
              }}
            />

            {!isInternal && (
              <button
                className="icon-btn"
                style={{ width: 22, height: 22 }}
                title={isBookmarked ? 'Remove bookmark (Ctrl+D)' : 'Bookmark page (Ctrl+D)'}
                onClick={() => void toggleBookmark()}
              >
                <Star
                  size={13}
                  fill={isBookmarked ? 'currentColor' : 'none'}
                  style={{ color: isBookmarked ? 'var(--warning)' : 'var(--text-muted)' }}
                />
              </button>
            )}
          </div>

          {urlFocused && suggestions.length > 0 && (
            <div className="omnibox-dropdown">
              {suggestions.map((item, idx) => (
                <button
                  key={item.key}
                  className={`omnibox-item ${idx === selectedIdx ? 'selected' : ''}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleNavigateSubmit(item);
                  }}
                >
                  <div className="omnibox-item-text">
                    <div className="omnibox-item-title">{item.label}</div>
                    <div className="omnibox-item-sub">{item.sub}</div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Essentials Grid */}
      {essentials.length > 0 && (
        <div className="essentials-grid">
          {essentials.map((tab) => (
            <button
              key={tab.id}
              className={`essential-tile ${tab.id === state.activeTabId ? 'active' : ''}`}
              title={tab.title || tab.url}
              onClick={() => void window.kanso.activateTab(tab.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                onTabContextMenu(tab, e.clientX, e.clientY);
              }}
            >
              {tab.favicon ? (
                <img className="tab-favicon" src={tab.favicon} alt="" />
              ) : (
                <Globe size={15} />
              )}
            </button>
          ))}
        </div>
      )}

      {/* Scrollable Tabs */}
      <div className="tabs-scroll">
        {pinnedTabs.length > 0 && (
          <>
            {!compact && <div className="section-label">Pinned</div>}
            {pinnedTabs.map(renderTabRow)}
          </>
        )}

        {!compact ? (
          <div
            className="section-label-row"
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (draggedTabId) {
                void window.kanso.setTabGroup(draggedTabId, null);
              }
              setDraggedTabId(null);
            }}
          >
            <div className="section-label">{activeWs?.name || 'Tabs'}</div>
            <button
              className="icon-btn"
              style={{ width: 20, height: 20 }}
              title="New Tab Group"
              onClick={() => onOpenCreateGroup()}
            >
              <FolderPlus size={12} />
            </button>
          </div>
        ) : (
          <button
            className="icon-btn"
            style={{ width: 38, height: 26 }}
            title="New Tab Group"
            onClick={() => onOpenCreateGroup()}
          >
            <FolderPlus size={13} />
          </button>
        )}

        {workspaceGroups.map((group) => {
          const groupTabs = state.tabs.filter(
            (t) =>
              !t.isEssential &&
              !t.isPinned &&
              t.workspaceId === state.activeWorkspaceId &&
              t.groupId === group.id,
          );
          return (
            <div
              key={group.id}
              className="tab-group"
              style={{ '--group-color': group.color } as React.CSSProperties}
            >
              <div
                className="tab-group-header"
                title={group.name}
                onClick={() =>
                  void window.kanso.updateTabGroup(group.id, { collapsed: !group.collapsed })
                }
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (draggedTabId) {
                    void window.kanso.setTabGroup(draggedTabId, group.id);
                  }
                  setDraggedTabId(null);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  onGroupContextMenu(group, e.clientX, e.clientY);
                }}
              >
                <span className="tab-group-dot" style={{ background: group.color }} />
                {!compact && (
                  <>
                    {group.collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                    <span className="tab-group-name">{group.name}</span>
                    <span className="tab-group-count">{groupTabs.length}</span>
                    <button
                      className="tab-group-add"
                      title="New Tab in Group"
                      onClick={(e) => {
                        e.stopPropagation();
                        void window.kanso.newTab({
                          url: 'kanso://newtab',
                          groupId: group.id,
                          activate: true,
                        });
                      }}
                    >
                      <Plus size={12} />
                    </button>
                  </>
                )}
              </div>
              {!group.collapsed && groupTabs.length > 0 && (
                <div className="tab-group-children">{groupTabs.map(renderTabRow)}</div>
              )}
            </div>
          );
        })}

        {ungroupedTabs.map(renderTabRow)}

        <div style={{ display: 'flex', gap: 4 }}>
          <button
            className="new-tab-btn"
            style={{ flex: 1 }}
            title="New Tab (Ctrl+T)"
            onClick={() => void window.kanso.newTab({ url: 'kanso://newtab', activate: true })}
          >
            <Plus size={14} />
            {!compact && <span>New Tab</span>}
          </button>
          <button
            className="new-tab-btn"
            style={{ width: compact ? undefined : 34, padding: '7px 0', justifyContent: 'center' }}
            title="New Private Tab (Ctrl+Alt+N)"
            onClick={() =>
              void window.kanso.newTab({ url: 'kanso://newtab', activate: true, isPrivate: true })
            }
          >
            <EyeOff size={14} />
          </button>
        </div>
      </div>

      {/* Workspace Footer */}
      <div className="workspace-bar">
        {state.workspaces.map((ws) => (
          <button
            key={ws.id}
            className={`ws-btn ${ws.id === state.activeWorkspaceId ? 'active' : ''}`}
            title={ws.name}
            style={
              ws.id === state.activeWorkspaceId
                ? { borderBottom: `2px solid ${ws.accent}` }
                : undefined
            }
            onClick={() => void window.kanso.switchWorkspace(ws.id)}
          >
            <WorkspaceIcon icon={ws.icon} />
            {!compact && <span>{ws.name}</span>}
          </button>
        ))}
        {!compact && (
          <button
            className="icon-btn"
            style={{ width: 26, height: 26, flexShrink: 0 }}
            title="New Workspace"
            onClick={onOpenNewWorkspace}
          >
            <Plus size={13} />
          </button>
        )}
      </div>
    </aside>
  );
};
