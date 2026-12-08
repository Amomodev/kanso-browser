import React, { useEffect, useRef, useState } from 'react';
import { KeyRound } from 'lucide-react';
import type { CredentialPreview, TabGroup, TabInfo, WindowState } from '../shared/types';
import { CommandPalette } from './components/CommandPalette';
import { FindBar } from './components/FindBar';
import { InternalView } from './components/InternalView';
import { PasswordBanner } from './components/PasswordBanner';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';

function isInternalUrl(url: string): boolean {
  return !url || url.startsWith('kanso://');
}

export const App: React.FC = () => {
  const [state, setState] = useState<WindowState | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [findFocusTrigger, setFindFocusTrigger] = useState(0);
  const [newTabFocusTrigger, setNewTabFocusTrigger] = useState(0);
  const [tabMenu, setTabMenu] = useState<{ tab: TabInfo; x: number; y: number } | null>(null);
  const [groupMenu, setGroupMenu] = useState<{ group: TabGroup; x: number; y: number } | null>(null);
  const [groupModal, setGroupModal] = useState<{
    mode: 'create' | 'edit';
    groupId?: string;
    initialTabId?: string;
    name: string;
    color: string;
  } | null>(null);
  const [autofillCreds, setAutofillCreds] = useState<CredentialPreview[] | null>(null);
  const [newWsOpen, setNewWsOpen] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [newWsAccent, setNewWsAccent] = useState('#6366f1');

  const addressInputRef = useRef<HTMLInputElement>(null);
  const viewportHostRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<WindowState | null>(null);
  stateRef.current = state;

  useEffect(() => {
    void window.kanso.init().then((initial) => {
      if (initial) setState(initial);
    });
    const unsubState = window.kanso.onState((next) => setState(next));
    const unsubCmd = window.kanso.onCommand((cmd) => {
      if (cmd.type === 'open-command-palette') {
        setPaletteOpen((v) => !v);
      } else if (cmd.type === 'focus-find-bar') {
        setFindFocusTrigger((n) => n + 1);
      } else if (cmd.type === 'focus-newtab-search') {
        setNewTabFocusTrigger((n) => n + 1);
      } else if (cmd.type === 'focus-address-bar') {
        const cur = stateRef.current;
        if (cur?.settings.sidebarHidden || cur?.settings.sidebarCompact) {
          setPaletteOpen(true);
        } else {
          addressInputRef.current?.focus();
          addressInputRef.current?.select();
          window.requestAnimationFrame(() => addressInputRef.current?.select());
        }
      }
    });
    return () => {
      unsubState();
      unsubCmd();
    };
  }, []);

  useEffect(() => {
    const anyOverlay =
      paletteOpen ||
      Boolean(tabMenu) ||
      Boolean(groupMenu) ||
      Boolean(groupModal) ||
      autofillCreds !== null ||
      newWsOpen;
    void window.kanso.setOverlayOpen(anyOverlay);
  }, [paletteOpen, tabMenu, groupMenu, groupModal, autofillCreds, newWsOpen]);

  useEffect(() => {
    if (state) {
      document.documentElement.setAttribute('data-theme', state.settings.theme);
    }
  }, [state?.settings.theme]);

  useEffect(() => {
    if (!tabMenu && !groupMenu) return;
    const close = () => {
      setTabMenu(null);
      setGroupMenu(null);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [tabMenu, groupMenu]);

  if (!state) return null;

  const activeTab = state.tabs.find((t) => t.id === state.activeTabId) || state.tabs[0];
  const splitTab =
    state.splitTabId && state.splitTabId !== state.activeTabId
      ? state.tabs.find((t) => t.id === state.splitTabId) || null
      : null;

  const handleOpenAutofill = async () => {
    if (!activeTab || isInternalUrl(activeTab.url)) return;
    const creds = await window.kanso.getMatchingCredentials(activeTab.url);
    if (creds.length === 1) {
      await window.kanso.autofillCredential(creds[0].id, activeTab.id);
    } else if (creds.length > 1) {
      setAutofillCreds(creds);
    }
  };

  const startSplitResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const host = viewportHostRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      const ratio = (ev.clientX - rect.left) / rect.width;
      void window.kanso.setSplitRatio(ratio);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const mainRowClasses = [
    'main-row',
    state.settings.sidebarPosition === 'right' ? 'sidebar-right' : '',
    state.settings.sidebarHidden ? 'sidebar-hidden' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={`app-shell ${state.isIncognito ? 'incognito' : ''} ${state.isFullscreen ? 'fullscreen' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
        }
      }}
      onDrop={(e) => {
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          e.preventDefault();
          for (const file of Array.from(e.dataTransfer.files)) {
            const fp = window.kanso.getPathForFile(file);
            if (fp) {
              void window.kanso.openFileInTab(fp);
            }
          }
        }
      }}
    >
      {!state.isFullscreen && (
        <TopBar state={state} onOpenAutofill={() => void handleOpenAutofill()} />
      )}

      <div className={mainRowClasses}>
        {!state.settings.sidebarHidden && !state.isFullscreen && (
          <Sidebar
            state={state}
            addressInputRef={addressInputRef}
            onOpenCommandPalette={() => setPaletteOpen(true)}
            onTabContextMenu={(tab, x, y) => {
              setGroupMenu(null);
              setTabMenu({ tab, x, y });
            }}
            onGroupContextMenu={(group, x, y) => {
              setTabMenu(null);
              setGroupMenu({ group, x, y });
            }}
            onOpenCreateGroup={(initialTabId) =>
              setGroupModal({
                mode: 'create',
                initialTabId,
                name: '',
                color: '#6366f1',
              })
            }
            onOpenNewWorkspace={() => {
              setNewWsName('');
              setNewWsOpen(true);
            }}
          />
        )}

        <main className="content-column">
          <FindBar findState={state.findState} focusTrigger={findFocusTrigger} />
          <PasswordBanner prompt={state.passwordPrompt} vaultStatus={state.vaultStatus} />

          <div className="viewport-host" ref={viewportHostRef}>
            {splitTab ? (
              <>
                <div
                  className="viewport-pane"
                  style={{ width: `calc(${state.splitRatio * 100}% - 3px)` }}
                >
                  {activeTab && isInternalUrl(activeTab.url) && (
                    <InternalView
                      tab={activeTab}
                      state={state}
                      newTabFocusTrigger={newTabFocusTrigger}
                    />
                  )}
                </div>
                <div className="split-divider" onMouseDown={startSplitResize} />
                <div className="viewport-pane" style={{ flex: 1 }}>
                  {isInternalUrl(splitTab.url) && (
                    <InternalView
                      tab={splitTab}
                      state={state}
                      newTabFocusTrigger={newTabFocusTrigger}
                    />
                  )}
                </div>
              </>
            ) : (
              <div className="viewport-pane" style={{ width: '100%' }}>
                {activeTab && isInternalUrl(activeTab.url) && (
                  <InternalView
                    tab={activeTab}
                    state={state}
                    newTabFocusTrigger={newTabFocusTrigger}
                  />
                )}
              </div>
            )}
          </div>
        </main>
      </div>

      {/* Command Palette Overlay */}
      <CommandPalette open={paletteOpen} state={state} onClose={() => setPaletteOpen(false)} />

      {/* Autofill Picker Overlay */}
      {autofillCreds && (
        <div className="overlay-backdrop" onMouseDown={() => setAutofillCreds(null)}>
          <div className="palette-card" style={{ width: 400 }} onMouseDown={(e) => e.stopPropagation()}>
            <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border-subtle)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
              <KeyRound size={15} />
              Choose Account to Autofill
            </div>
            <div className="palette-list">
              {autofillCreds.map((c) => (
                <button
                  key={c.id}
                  className="palette-item"
                  onClick={() => {
                    void window.kanso.autofillCredential(c.id, activeTab?.id);
                    setAutofillCreds(null);
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 500 }}>{c.username || '(no username)'}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{c.title}</div>
                  </div>
                  <span className="palette-badge">Fill</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* New Workspace Modal */}
      {newWsOpen && (
        <div className="overlay-backdrop" onMouseDown={() => setNewWsOpen(false)}>
          <form
            className="palette-card"
            style={{ width: 380, padding: 20 }}
            onMouseDown={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              if (newWsName.trim()) {
                void window.kanso.createWorkspace(newWsName.trim(), 'folder', newWsAccent);
                setNewWsOpen(false);
              }
            }}
          >
            <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 12 }}>Create Workspace</div>
            <input
              className="field-input"
              style={{ width: '100%', marginBottom: 12 }}
              placeholder="Workspace name (e.g. Design, Gaming)..."
              value={newWsName}
              onChange={(e) => setNewWsName(e.target.value)}
              autoFocus
            />
            <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
              {['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#a1a1aa'].map((color) => (
                <button
                  key={color}
                  type="button"
                  onClick={() => setNewWsAccent(color)}
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: '50%',
                    background: color,
                    border: newWsAccent === color ? '2px solid var(--text-primary)' : 'none',
                  }}
                />
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn" onClick={() => setNewWsOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary">
                Create
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Tab Context Menu */}
      {tabMenu && (
        <div
          className="context-menu"
          style={{
            left: Math.min(tabMenu.x, window.innerWidth - 220),
            top: Math.min(tabMenu.y, window.innerHeight - 280),
          }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            className="context-item"
            onClick={() => {
              void window.kanso.newTab({ url: 'kanso://newtab', activate: true });
              setTabMenu(null);
            }}
          >
            New Tab
          </button>
          <button
            className="context-item"
            onClick={() => {
              void window.kanso.duplicateTab(tabMenu.tab.id);
              setTabMenu(null);
            }}
          >
            Duplicate Tab
          </button>
          <button
            className="context-item"
            onClick={() => {
              if (state.splitTabId === tabMenu.tab.id) {
                void window.kanso.setSplitTab(null);
              } else {
                void window.kanso.setSplitTab(tabMenu.tab.id);
              }
              setTabMenu(null);
            }}
          >
            {state.splitTabId === tabMenu.tab.id ? 'Exit Split View' : 'Open in Split View'}
          </button>
          <div className="context-sep" />
          <button
            className="context-item"
            onClick={() => {
              void window.kanso.togglePin(tabMenu.tab.id);
              setTabMenu(null);
            }}
          >
            {tabMenu.tab.isPinned ? 'Unpin Tab' : 'Pin Tab'}
          </button>
          <button
            className="context-item"
            onClick={() => {
              void window.kanso.toggleEssential(tabMenu.tab.id);
              setTabMenu(null);
            }}
          >
            {tabMenu.tab.isEssential ? 'Remove from Essentials' : 'Add to Essentials'}
          </button>
          <button
            className="context-item"
            onClick={() => {
              void window.kanso.toggleMute(tabMenu.tab.id);
              setTabMenu(null);
            }}
          >
            {tabMenu.tab.isMuted ? 'Unmute Tab' : 'Mute Tab'}
          </button>
          {tabMenu.tab.id !== state.activeTabId &&
            !isInternalUrl(tabMenu.tab.url) &&
            !tabMenu.tab.isHibernated && (
              <button
                className="context-item"
                onClick={() => {
                  void window.kanso.hibernateTab(tabMenu.tab.id);
                  setTabMenu(null);
                }}
              >
                Hibernate Tab (Free RAM)
              </button>
            )}
          {!tabMenu.tab.isEssential && (
            <>
              <div className="context-sep" />
              <button
                className="context-item"
                onClick={() => {
                  const targetTab = tabMenu.tab;
                  setTabMenu(null);
                  setGroupModal({
                    mode: 'create',
                    initialTabId: targetTab.id,
                    name: '',
                    color: '#6366f1',
                  });
                }}
              >
                Add to New Group...
              </button>
              {state.tabGroups
                .filter(
                  (g) =>
                    g.workspaceId === state.activeWorkspaceId && g.id !== tabMenu.tab.groupId,
                )
                .map((g) => (
                  <button
                    key={g.id}
                    className="context-item"
                    onClick={() => {
                      void window.kanso.setTabGroup(tabMenu.tab.id, g.id);
                      setTabMenu(null);
                    }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          background: g.color,
                        }}
                      />
                      Move to "{g.name}"
                    </span>
                  </button>
                ))}
              {tabMenu.tab.groupId && (
                <button
                  className="context-item"
                  onClick={() => {
                    void window.kanso.setTabGroup(tabMenu.tab.id, null);
                    setTabMenu(null);
                  }}
                >
                  Remove from Group
                </button>
              )}
            </>
          )}
          <div className="context-sep" />
          <button
            className="context-item"
            onClick={() => {
              void window.kanso.closeOtherTabs(tabMenu.tab.id);
              setTabMenu(null);
            }}
          >
            Close Other Tabs
          </button>
          <button
            className="context-item"
            style={{ color: 'var(--danger)' }}
            onClick={() => {
              void window.kanso.closeTab(tabMenu.tab.id);
              setTabMenu(null);
            }}
          >
            Close Tab
          </button>
        </div>
      )}

      {/* Tab Group Context Menu */}
      {groupMenu && (
        <div
          className="context-menu"
          style={{
            left: Math.min(groupMenu.x, window.innerWidth - 220),
            top: Math.min(groupMenu.y, window.innerHeight - 220),
          }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            className="context-item"
            onClick={() => {
              void window.kanso.newTab({
                url: 'kanso://newtab',
                groupId: groupMenu.group.id,
                activate: true,
              });
              setGroupMenu(null);
            }}
          >
            New Tab in Group
          </button>
          <button
            className="context-item"
            onClick={() => {
              const g = groupMenu.group;
              setGroupMenu(null);
              setGroupModal({
                mode: 'edit',
                groupId: g.id,
                name: g.name,
                color: g.color,
              });
            }}
          >
            Rename / Recolor Group
          </button>
          <div className="context-sep" />
          <button
            className="context-item"
            onClick={() => {
              void window.kanso.deleteTabGroup(groupMenu.group.id, false);
              setGroupMenu(null);
            }}
          >
            Ungroup All Tabs
          </button>
          <button
            className="context-item"
            style={{ color: 'var(--danger)' }}
            onClick={() => {
              void window.kanso.deleteTabGroup(groupMenu.group.id, true);
              setGroupMenu(null);
            }}
          >
            Close Group & Tabs
          </button>
        </div>
      )}

      {/* Create / Edit Tab Group Modal */}
      {groupModal && (
        <div className="overlay-backdrop" onMouseDown={() => setGroupModal(null)}>
          <form
            className="palette-card"
            style={{ width: 380, padding: 20 }}
            onMouseDown={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              const cleanName = groupModal.name.trim() || 'Group';
              if (groupModal.mode === 'create') {
                void window.kanso.createTabGroup({
                  name: cleanName,
                  color: groupModal.color,
                  tabIds: groupModal.initialTabId ? [groupModal.initialTabId] : undefined,
                });
              } else if (groupModal.groupId) {
                void window.kanso.updateTabGroup(groupModal.groupId, {
                  name: cleanName,
                  color: groupModal.color,
                });
              }
              setGroupModal(null);
            }}
          >
            <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 12 }}>
              {groupModal.mode === 'create' ? 'New Tab Group' : 'Edit Tab Group'}
            </div>
            <input
              className="field-input"
              style={{ width: '100%', marginBottom: 12 }}
              placeholder="Group name (e.g. Docs, Research, Video)..."
              value={groupModal.name}
              onChange={(e) =>
                setGroupModal((prev) => (prev ? { ...prev, name: e.target.value } : null))
              }
              autoFocus
            />
            <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
              {[
                '#6366f1',
                '#38bdf8',
                '#4fd1c5',
                '#84cc96',
                '#f4a4b8',
                '#e5a95c',
                '#00e5ff',
                '#ef4444',
              ].map((color) => (
                <button
                  key={color}
                  type="button"
                  onClick={() =>
                    setGroupModal((prev) => (prev ? { ...prev, color } : null))
                  }
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: '50%',
                    background: color,
                    border: groupModal.color === color ? '2px solid var(--text-primary)' : 'none',
                  }}
                />
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn" onClick={() => setGroupModal(null)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary">
                {groupModal.mode === 'create' ? 'Create Group' : 'Save'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
