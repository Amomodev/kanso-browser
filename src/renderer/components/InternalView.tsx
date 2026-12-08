import React from 'react';
import type { TabInfo, WindowState } from '../../shared/types';
import { BookmarksPage } from '../pages/BookmarksPage';
import { DownloadsPage } from '../pages/DownloadsPage';
import { ExtensionsPage } from '../pages/ExtensionsPage';
import { HistoryPage } from '../pages/HistoryPage';
import { NewTabPage } from '../pages/NewTabPage';
import { PasswordsPage } from '../pages/PasswordsPage';
import { SettingsPage } from '../pages/SettingsPage';

interface InternalViewProps {
  tab: TabInfo;
  state: WindowState;
  newTabFocusTrigger?: number;
}

export const InternalView: React.FC<InternalViewProps> = ({
  tab,
  state,
  newTabFocusTrigger = 0,
}) => {
  const url = tab.url;

  if (url.startsWith('kanso://passwords')) {
    return <PasswordsPage vaultStatus={state.vaultStatus} />;
  }
  if (url.startsWith('kanso://extensions')) {
    return <ExtensionsPage extensions={state.extensions} />;
  }
  if (url.startsWith('kanso://history')) {
    return <HistoryPage tabId={tab.id} />;
  }
  if (url.startsWith('kanso://bookmarks')) {
    return <BookmarksPage tabId={tab.id} />;
  }
  if (url.startsWith('kanso://downloads')) {
    return <DownloadsPage downloads={state.downloads} />;
  }
  if (url.startsWith('kanso://settings')) {
    return (
      <SettingsPage
        settings={state.settings}
        syncStatus={state.syncStatus}
        githubUpdate={state.githubUpdate}
      />
    );
  }
  return <NewTabPage key={tab.id} state={state} tabId={tab.id} focusTrigger={newTabFocusTrigger} />;
};
