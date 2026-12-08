export interface ShortcutItem {
  keys: string;
  label: string;
  category: 'Tabs & Windows' | 'Navigation' | 'Page & Tools' | 'Zen Workspace';
}

export const SHORTCUT_ITEMS: ShortcutItem[] = [
  // Tabs & Windows
  { keys: 'Ctrl + T', label: 'New tab (focuses search)', category: 'Tabs & Windows' },
  { keys: 'Ctrl + W / Ctrl + F4', label: 'Close active tab', category: 'Tabs & Windows' },
  { keys: 'Ctrl + Shift + T', label: 'Reopen last closed tab', category: 'Tabs & Windows' },
  { keys: 'Ctrl + Tab / Ctrl + Shift + Tab', label: 'Last visited tab (MRU, like Alt+Tab)', category: 'Tabs & Windows' },
  { keys: 'Ctrl + PgDn / Ctrl + PgUp', label: 'Next / previous tab in sidebar order', category: 'Tabs & Windows' },
  { keys: 'Ctrl + 1 .. 8', label: 'Switch to tab 1–8', category: 'Tabs & Windows' },
  { keys: 'Ctrl + 9', label: 'Switch to last tab', category: 'Tabs & Windows' },
  { keys: 'Ctrl + N', label: 'New window', category: 'Tabs & Windows' },
  { keys: 'Ctrl + Shift + N', label: 'New private (incognito) window', category: 'Tabs & Windows' },
  { keys: 'Ctrl + M', label: 'Mute / unmute active tab', category: 'Tabs & Windows' },

  // Navigation
  { keys: 'Ctrl + L / Ctrl + E / Alt + D / F6', label: 'Focus & select address bar', category: 'Navigation' },
  { keys: 'Ctrl + K', label: 'Open Command Palette', category: 'Navigation' },
  { keys: 'Ctrl + R / F5', label: 'Reload page', category: 'Navigation' },
  { keys: 'Ctrl + Shift + R / Ctrl + F5', label: 'Hard reload (bypass cache)', category: 'Navigation' },
  { keys: 'Alt + A / Alt + Left', label: 'Navigate back (laptop one-hand)', category: 'Navigation' },
  { keys: 'Alt + Z / Alt + Right', label: 'Navigate forward (laptop one-hand)', category: 'Navigation' },
  { keys: '2-Finger Swipe Left / Right', label: 'Touchpad swipe back / forward', category: 'Navigation' },
  { keys: 'Escape', label: 'Stop loading / close overlay or find bar', category: 'Navigation' },

  // Page & Tools
  { keys: 'Ctrl + O', label: 'Open local file (PDF, image, media, HTML) in tab', category: 'Page & Tools' },
  { keys: 'Ctrl + Shift + S', label: 'Capture page screenshot (clipboard + file)', category: 'Page & Tools' },
  { keys: 'Ctrl + D', label: 'Bookmark current page', category: 'Page & Tools' },
  { keys: 'Ctrl + Shift + O', label: 'Open Bookmarks manager', category: 'Page & Tools' },
  { keys: 'Ctrl + Shift + B', label: 'Toggle compact sidebar', category: 'Page & Tools' },
  { keys: 'Ctrl + H', label: 'Open History', category: 'Page & Tools' },
  { keys: 'Ctrl + J', label: 'Open Downloads', category: 'Page & Tools' },
  { keys: 'Ctrl + F', label: 'Find in page', category: 'Page & Tools' },
  { keys: 'F3 / Ctrl + G', label: 'Find next match', category: 'Page & Tools' },
  { keys: 'Shift + F3 / Ctrl + Shift + G', label: 'Find previous match', category: 'Page & Tools' },
  { keys: 'Ctrl + + / Ctrl + - / Ctrl + 0', label: 'Zoom in / out / reset', category: 'Page & Tools' },
  { keys: 'F11', label: 'Toggle fullscreen', category: 'Page & Tools' },
  { keys: 'F12 / Ctrl + Shift + I', label: 'Open Developer Tools', category: 'Page & Tools' },
  { keys: 'Ctrl + U', label: 'View page source', category: 'Page & Tools' },
  { keys: 'Ctrl + P', label: 'Print page', category: 'Page & Tools' },
  { keys: 'Ctrl + S', label: 'Save page as', category: 'Page & Tools' },

  // Zen Workspace
  { keys: 'Ctrl + B / Alt + S', label: 'Show / hide vertical sidebar', category: 'Zen Workspace' },
  { keys: 'Ctrl + Alt + S', label: 'Toggle Split View', category: 'Zen Workspace' },
  { keys: 'Ctrl + Shift + P', label: 'Open Password Manager', category: 'Zen Workspace' },
  { keys: 'Ctrl + Shift + E', label: 'Open Chrome Extensions', category: 'Zen Workspace' },
  { keys: 'Ctrl + ,', label: 'Open Settings', category: 'Zen Workspace' },
];
