import React from 'react';
import {
  ArrowUpCircle,
  Bookmark,
  Camera,
  Columns2,
  Copy,
  Download,
  EyeOff,
  FolderOpen,
  KeyRound,
  Minus,
  PanelLeft,
  PanelRight,
  PictureInPicture2,
  Puzzle,
  Settings,
  Shield,
  ShieldAlert,
  SplitSquareHorizontal,
  Square,
  X,
} from 'lucide-react';
import type { WindowState } from '../../shared/types';

interface TopBarProps {
  state: WindowState;
  onOpenAutofill: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({ state, onOpenAutofill }) => {
  const [installingExt, setInstallingExt] = React.useState(false);
  const activeTab = state.tabs.find((t) => t.id === state.activeTabId);
  const pinnedExtensions = state.extensions.filter((e) => e.enabled && e.pinned);
  const hasActiveDownload = state.downloads.some((d) => d.state === 'progressing');
  const SidebarIcon = state.settings.sidebarPosition === 'right' ? PanelRight : PanelLeft;

  const storeExtUrl = React.useMemo(() => {
    const u = activeTab?.url || '';
    if (
      /chromewebstore\.google\.com\/.*\/detail\/.*\/[a-p]{32}/i.test(u) ||
      /addons\.opera\.com\/.*extensions\/details\/[^/?#]+/i.test(u) ||
      /addons\.mozilla\.org\/.*(?:firefox|android)\/addon\/[^/?#]+/i.test(u)
    ) {
      return u;
    }
    return null;
  }, [activeTab?.url]);

  const openInternal = (url: string) => {
    const existing = state.tabs.find(
      (t) => t.url === url && (t.workspaceId === state.activeWorkspaceId || t.isEssential),
    );
    if (existing) {
      void window.kanso.activateTab(existing.id);
    } else {
      void window.kanso.newTab({ url, activate: true });
    }
  };

  const zoomPct = activeTab ? Math.round((activeTab.zoomFactor || 1) * 100) : 100;
  const ghState = state.githubUpdate?.state;

  return (
    <header className="topbar" style={{ position: 'relative' }}>
      <div className="topbar-left no-drag">
        <button
          className={`icon-btn ${!state.settings.sidebarHidden ? 'active' : ''}`}
          title="Toggle Sidebar (Ctrl+B)"
          onClick={() =>
            void window.kanso.updateSettings({ sidebarHidden: !state.settings.sidebarHidden })
          }
        >
          <SidebarIcon size={15} />
        </button>
        <button
          className={`icon-btn ${state.settings.sidebarCompact ? 'active' : ''}`}
          title="Compact Sidebar (Ctrl+Shift+B)"
          onClick={() =>
            void window.kanso.updateSettings({ sidebarCompact: !state.settings.sidebarCompact })
          }
        >
          <Columns2 size={15} />
        </button>
        {(state.isIncognito || activeTab?.isPrivate) && (
          <span
            className="incognito-pill"
            title={state.isIncognito ? 'Private Browsing Window' : 'Private Tab (Isolated Session)'}
          >
            <EyeOff size={12} />
            Private
          </span>
        )}
      </div>

      <div className="topbar-center">
        {state.toastMessage ? (
          <span className="topbar-title" style={{ color: 'var(--accent)', fontWeight: 500 }}>
            {state.toastMessage}
          </span>
        ) : state.hoveredUrl ? (
          <span className="topbar-title" style={{ color: 'var(--text-muted)' }}>
            {state.hoveredUrl}
          </span>
        ) : (
          <span className="topbar-title">{activeTab?.title || 'Kanso Browser'}</span>
        )}
      </div>

      <div className="topbar-right no-drag">
        {(ghState === 'available' || ghState === 'downloaded') && (
          <button
            className="shield-pill enabled"
            style={{ color: 'var(--success)' }}
            title={
              ghState === 'downloaded'
                ? `GitHub update v${state.githubUpdate.latestVersion} ready — click to install`
                : `GitHub update v${state.githubUpdate.latestVersion} available — click to download`
            }
            onClick={() => openInternal('kanso://settings')}
          >
            <ArrowUpCircle size={13} />
            <span>
              {ghState === 'downloaded'
                ? `Install v${state.githubUpdate.latestVersion}`
                : `Update v${state.githubUpdate.latestVersion}`}
            </span>
          </button>
        )}

        {state.syncStatus?.updateInfo?.available && state.syncStatus.updateInfo.verified && (
          <button
            className="shield-pill enabled"
            style={{ color: 'var(--success)' }}
            title={`Local update v${state.syncStatus.updateInfo.latestVersion} verified (SHA-256) — click to review & install`}
            onClick={() => openInternal('kanso://settings')}
          >
            <ArrowUpCircle size={13} />
            <span>LAN v{state.syncStatus.updateInfo.latestVersion}</span>
          </button>
        )}

        {zoomPct !== 100 && (
          <button
            className="shield-pill"
            title="Reset Zoom to 100% (Ctrl+0)"
            onClick={() => void window.kanso.zoom('reset')}
          >
            <span>{zoomPct}%</span>
          </button>
        )}

        <button
          className="icon-btn"
          title="Open Local File / PDF in Tab (Ctrl+O)"
          onClick={() => void window.kanso.openLocalFileDialog()}
        >
          <FolderOpen size={15} />
        </button>

        <button
          className="icon-btn"
          title="Picture-in-Picture Video"
          onClick={() => void window.kanso.togglePictureInPicture()}
        >
          <PictureInPicture2 size={15} />
        </button>

        <button
          className="icon-btn"
          title="Capture Page Screenshot (Ctrl+Shift+S)"
          onClick={() => void window.kanso.captureScreenshot()}
        >
          <Camera size={15} />
        </button>

        <button
          className={`icon-btn ${state.splitTabId ? 'active' : ''}`}
          title="Toggle Split View (Ctrl+Alt+S)"
          onClick={() => void window.kanso.toggleSplitView()}
        >
          <SplitSquareHorizontal size={15} />
        </button>

        <button
          className={`shield-pill ${state.settings.adBlockEnabled ? 'enabled' : ''}`}
          title={`Ad & Tracker Blocker (${state.settings.adBlockEnabled ? 'On' : 'Off'})`}
          onClick={() =>
            void window.kanso.updateSettings({ adBlockEnabled: !state.settings.adBlockEnabled })
          }
        >
          {state.settings.adBlockEnabled ? <Shield size={13} /> : <ShieldAlert size={13} />}
          <span>{state.adBlockedCount}</span>
        </button>

        <button
          className={`icon-btn ${state.matchingCredentialsCount > 0 ? 'active' : ''}`}
          title={
            state.matchingCredentialsCount > 0
              ? `Autofill Password (${state.matchingCredentialsCount} match)`
              : 'Password Manager (Ctrl+Shift+P)'
          }
          onClick={() => {
            if (state.matchingCredentialsCount > 0) {
              onOpenAutofill();
            } else {
              openInternal('kanso://passwords');
            }
          }}
        >
          <KeyRound size={15} />
          {state.matchingCredentialsCount > 0 && (
            <span
              style={{
                position: 'absolute',
                top: 4,
                right: 4,
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: 'var(--accent)',
              }}
            />
          )}
        </button>

        {pinnedExtensions.map((ext) => (
          <button
            key={ext.id}
            className="ext-toolbar-btn"
            title={ext.name}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              if (ext.popupPath) {
                void window.kanso.openExtensionPopup(ext.id, {
                  x: rect.left,
                  y: rect.top,
                  width: rect.width,
                  height: rect.height,
                });
              } else if (ext.optionsPath) {
                void window.kanso.openExtensionOptions(ext.id);
              } else {
                openInternal('kanso://extensions');
              }
            }}
          >
            {ext.iconDataUrl ? (
              <img src={ext.iconDataUrl} alt={ext.name} />
            ) : (
              <Puzzle size={14} />
            )}
          </button>
        ))}

        {storeExtUrl && (
          <button
            className="btn btn-sm btn-primary"
            style={{ height: 24, padding: '0 9px', fontSize: 11.5, marginRight: 4 }}
            disabled={installingExt}
            title="Install this extension into Kanso Browser"
            onClick={async () => {
              if (installingExt) return;
              setInstallingExt(true);
              try {
                await window.kanso.installWebStoreExtension(storeExtUrl);
              } catch {
                // Errors are visible in kanso://extensions
                openInternal('kanso://extensions');
              } finally {
                setInstallingExt(false);
              }
            }}
          >
            <Puzzle size={12} />
            {installingExt ? 'Installing...' : '+ Add Extension'}
          </button>
        )}

        <button
          className="icon-btn"
          title="Extensions (Ctrl+Shift+E)"
          onClick={() => openInternal('kanso://extensions')}
        >
          <Puzzle size={15} />
        </button>

        <button
          className={`icon-btn ${hasActiveDownload ? 'active' : ''}`}
          title="Downloads (Ctrl+J)"
          onClick={() => openInternal('kanso://downloads')}
        >
          <Download size={15} />
        </button>

        <button
          className="icon-btn"
          title="Bookmarks (Ctrl+Shift+O)"
          onClick={() => openInternal('kanso://bookmarks')}
        >
          <Bookmark size={15} />
        </button>

        <button
          className="icon-btn"
          title="Settings (Ctrl+,)"
          onClick={() => openInternal('kanso://settings')}
        >
          <Settings size={15} />
        </button>

        <div className="win-controls">
          <button
            className="win-btn"
            title="Minimize"
            onClick={() => void window.kanso.minimize()}
          >
            <Minus size={14} />
          </button>
          <button
            className="win-btn"
            title={state.isMaximized ? 'Restore' : 'Maximize'}
            onClick={() => void window.kanso.toggleMaximize()}
          >
            {state.isMaximized ? <Copy size={12} /> : <Square size={12} />}
          </button>
          <button
            className="win-btn close"
            title="Close"
            onClick={() => void window.kanso.closeWindow()}
          >
            <X size={14} />
          </button>
        </div>
      </div>
      {activeTab?.isLoading && (
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            height: 2,
            background: 'var(--accent)',
            opacity: 0.85,
          }}
        />
      )}
    </header>
  );
};
