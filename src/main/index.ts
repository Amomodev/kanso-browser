import { app, BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getCleanChromeUserAgent } from './chrome-stealth';
import { extensionManager } from './extension-manager';
import { githubUpdater } from './github-updater';
import { registerIpcHandlers } from './ipc-handlers';
import { passwordManager } from './password-manager';
import { syncManager } from './sync-manager';
import { windowManager } from './window-manager';

// Standard Chrome compatibility, MV2+MV3 extension support & laptop 2-finger touchpad swipe navigation
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');
app.commandLine.appendSwitch(
  'disable-features',
  'ExtensionManifestV2Unsupported,ExtensionManifestV2Disabled',
);
app.commandLine.appendSwitch('overscroll-history-navigation', '1');
app.userAgentFallback = getCleanChromeUserAgent();

function resolveCliArgToUrl(argv: string[]): string | undefined {
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg || arg.startsWith('-') || arg === '.') continue;
    if (/^(https?|file|kanso):\/\//i.test(arg)) return arg;
    try {
      const resolved = path.resolve(arg);
      const lower = resolved.toLowerCase();
      if (
        lower.endsWith('.exe') ||
        lower.endsWith('.cjs') ||
        lower.endsWith('.mjs') ||
        lower === path.resolve(process.execPath).toLowerCase()
      ) {
        continue;
      }
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        return pathToFileURL(resolved).toString();
      }
    } catch {
      // Ignore invalid CLI arguments
    }
  }
  return undefined;
}

const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const existing = BrowserWindow.getAllWindows()[0];
    const urlArg = resolveCliArgToUrl(argv);
    if (existing) {
      if (existing.isMinimized()) existing.restore();
      existing.focus();
      if (urlArg) {
        windowManager.openTab(existing.id, { url: urlArg, activate: true });
      }
    }
  });

  app.whenReady().then(async () => {
    app.setAppUserModelId('com.kanso.browser');

    passwordManager.init();
    await extensionManager.init();
    syncManager.init();
    githubUpdater.init();
    windowManager.init();
    registerIpcHandlers();

    const urlArg = resolveCliArgToUrl(process.argv);
    windowManager.createWindow({
      isIncognito: false,
      restoreFromSession: !urlArg,
      initialUrl: urlArg,
    });

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        windowManager.createWindow({ isIncognito: false, restoreFromSession: true });
      }
    });
  });

  app.on('before-quit', () => {
    windowManager.saveAllSessions();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
