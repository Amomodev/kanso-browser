import { app, BrowserWindow, dialog, net, session, type Extension } from 'electron';
import AdmZip from 'adm-zip';
import fs from 'node:fs';
import path from 'node:path';
import type { ExtensionInfo, Rect } from '../shared/types';

interface StoredExtensionRecord {
  id: string;
  runtimeId?: string;
  name: string;
  version: string;
  description: string;
  enabled: boolean;
  path: string;
  managed: boolean;
  source: 'unpacked' | 'crx' | 'webstore';
  pinned: boolean;
}

interface ExtensionManifest {
  name?: string;
  version?: string;
  description?: string;
  default_locale?: string;
  icons?: Record<string, string>;
  action?: {
    default_popup?: string;
    default_icon?: string | Record<string, string>;
  };
  browser_action?: {
    default_popup?: string;
    default_icon?: string | Record<string, string>;
  };
  page_action?: {
    default_popup?: string;
    default_icon?: string | Record<string, string>;
  };
  options_page?: string;
  options_ui?: {
    page?: string;
  };
}

function readJson<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function resolveLocalizedString(extPath: string, raw: string | undefined, defaultLocale = 'en'): string {
  if (!raw) return '';
  const match = raw.match(/^__MSG_([A-Za-z0-9_@]+)__$/);
  if (!match) return raw;
  const key = match[1];
  const candidates = [defaultLocale, 'en', 'en_US', 'fr'];
  for (const loc of candidates) {
    const msgPath = path.join(extPath, '_locales', loc, 'messages.json');
    if (fs.existsSync(msgPath)) {
      const messages = readJson<Record<string, { message?: string }>>(msgPath, {});
      if (messages[key]?.message) return messages[key].message!;
      const ciKey = Object.keys(messages).find((k) => k.toLowerCase() === key.toLowerCase());
      if (ciKey && messages[ciKey]?.message) return messages[ciKey].message!;
    }
  }
  return raw;
}

function resolveIconDataUrl(extPath: string, manifest: ExtensionManifest): string | undefined {
  const iconMap =
    manifest.icons ??
    (typeof manifest.action?.default_icon === 'object' ? manifest.action.default_icon : undefined) ??
    (typeof manifest.browser_action?.default_icon === 'object'
      ? manifest.browser_action.default_icon
      : undefined);

  let relIconPath: string | undefined;
  if (iconMap) {
    const preferredSizes = ['128', '64', '48', '32', '24', '16'];
    for (const size of preferredSizes) {
      if (iconMap[size]) {
        relIconPath = iconMap[size];
        break;
      }
    }
    if (!relIconPath) {
      const firstKey = Object.keys(iconMap)[0];
      if (firstKey) relIconPath = iconMap[firstKey];
    }
  } else if (typeof manifest.action?.default_icon === 'string') {
    relIconPath = manifest.action.default_icon;
  } else if (typeof manifest.browser_action?.default_icon === 'string') {
    relIconPath = manifest.browser_action.default_icon;
  }

  if (!relIconPath) return undefined;
  const fullPath = path.join(extPath, relIconPath.replace(/^\/+/, ''));
  if (!fs.existsSync(fullPath)) return undefined;

  const ext = path.extname(fullPath).toLowerCase();
  const mime =
    ext === '.svg'
      ? 'image/svg+xml'
      : ext === '.jpg' || ext === '.jpeg'
        ? 'image/jpeg'
        : ext === '.webp'
          ? 'image/webp'
          : 'image/png';
  const buf = fs.readFileSync(fullPath);
  return `data:${mime};base64,${buf.toString('base64')}`;
}

function readManifestMeta(extPath: string): {
  name: string;
  version: string;
  description: string;
  popupPath?: string;
  optionsPath?: string;
  iconDataUrl?: string;
} {
  const manifestPath = path.join(extPath, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error('manifest.json not found in extension directory.');
  }
  const manifest = readJson<ExtensionManifest>(manifestPath, {});
  const locale = manifest.default_locale || 'en';
  const name = resolveLocalizedString(extPath, manifest.name, locale) || path.basename(extPath);
  const description = resolveLocalizedString(extPath, manifest.description, locale);
  const popupPath =
    manifest.action?.default_popup ||
    manifest.browser_action?.default_popup ||
    manifest.page_action?.default_popup;
  const optionsPath = manifest.options_page || manifest.options_ui?.page;
  const iconDataUrl = resolveIconDataUrl(extPath, manifest);

  return {
    name,
    version: manifest.version || '1.0.0',
    description,
    popupPath,
    optionsPath,
    iconDataUrl,
  };
}

function stripCrxHeaderToZipBuffer(crxBuffer: Buffer): Buffer {
  // Check for ZIP magic directly (already a .zip)
  if (crxBuffer.length >= 4 && crxBuffer[0] === 0x50 && crxBuffer[1] === 0x4b) {
    return crxBuffer;
  }
  // Check for Cr24 magic
  if (crxBuffer.length >= 16 && crxBuffer.subarray(0, 4).toString('ascii') === 'Cr24') {
    const version = crxBuffer.readUInt32LE(4);
    if (version === 2) {
      const pubKeyLen = crxBuffer.readUInt32LE(8);
      const sigLen = crxBuffer.readUInt32LE(12);
      const zipStart = 16 + pubKeyLen + sigLen;
      if (zipStart < crxBuffer.length) {
        return crxBuffer.subarray(zipStart);
      }
    } else if (version === 3) {
      const headerSize = crxBuffer.readUInt32LE(8);
      const zipStart = 12 + headerSize;
      if (zipStart < crxBuffer.length) {
        return crxBuffer.subarray(zipStart);
      }
    }
  }
  // Fallback: locate PK\x03\x04 ZIP signature
  const pkIndex = crxBuffer.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  if (pkIndex >= 0) {
    return crxBuffer.subarray(pkIndex);
  }
  throw new Error('Invalid CRX/ZIP archive format.');
}

function extractArchiveToDirectory(archiveBuffer: Buffer, targetDir: string): string {
  const zipBuffer = stripCrxHeaderToZipBuffer(archiveBuffer);
  const zip = new AdmZip(zipBuffer);
  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(targetDir, { recursive: true });
  zip.extractAllTo(targetDir, true);

  // If archive contained a single top-level directory wrapping manifest.json, promote it
  if (!fs.existsSync(path.join(targetDir, 'manifest.json'))) {
    const entries = fs.readdirSync(targetDir, { withFileTypes: true });
    const subDirs = entries.filter((e) => e.isDirectory());
    if (subDirs.length === 1) {
      const innerDir = path.join(targetDir, subDirs[0].name);
      if (fs.existsSync(path.join(innerDir, 'manifest.json'))) {
        return innerDir;
      }
    }
  }
  return targetDir;
}

export class ExtensionManager {
  private records: StoredExtensionRecord[] = [];
  private popupWindow: BrowserWindow | null = null;
  private onChangeListeners = new Set<() => void>();

  private get statePath(): string {
    return path.join(app.getPath('userData'), 'extensions-state.json');
  }

  private get managedDir(): string {
    return path.join(app.getPath('userData'), 'extensions');
  }

  onChange(listener: () => void): () => void {
    this.onChangeListeners.add(listener);
    return () => this.onChangeListeners.delete(listener);
  }

  private emitChange(): void {
    for (const fn of this.onChangeListeners) {
      try {
        fn();
      } catch {
        // Ignore listener errors
      }
    }
  }

  private saveState(): void {
    fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
    const tmp = `${this.statePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.records, null, 2), 'utf8');
    fs.renameSync(tmp, this.statePath);
  }

  private async loadIntoDefaultSession(extPath: string): Promise<Extension> {
    const ses = session.defaultSession;
    const extApi = (ses as unknown as { extensions?: typeof ses.extensions }).extensions;
    if (extApi && typeof extApi.loadExtension === 'function') {
      return extApi.loadExtension(extPath, { allowFileAccess: true });
    }
    return (ses as unknown as { loadExtension: (p: string, o?: object) => Promise<Extension> }).loadExtension(
      extPath,
      { allowFileAccess: true },
    );
  }

  private removeFromDefaultSession(runtimeId: string): void {
    const ses = session.defaultSession;
    const extApi = (ses as unknown as { extensions?: typeof ses.extensions }).extensions;
    if (extApi && typeof extApi.removeExtension === 'function') {
      extApi.removeExtension(runtimeId);
      return;
    }
    (ses as unknown as { removeExtension: (id: string) => void }).removeExtension(runtimeId);
  }

  private getAllLoadedExtensions(): Extension[] {
    const ses = session.defaultSession;
    const extApi = (ses as unknown as { extensions?: typeof ses.extensions }).extensions;
    if (extApi && typeof extApi.getAllExtensions === 'function') {
      return extApi.getAllExtensions();
    }
    return (ses as unknown as { getAllExtensions: () => Extension[] }).getAllExtensions();
  }

  async init(): Promise<void> {
    this.records = readJson<StoredExtensionRecord[]>(this.statePath, []);
    for (const rec of this.records) {
      if (!rec.enabled) continue;
      if (!fs.existsSync(path.join(rec.path, 'manifest.json'))) continue;
      try {
        const loaded = await this.loadIntoDefaultSession(rec.path);
        rec.runtimeId = loaded.id;
      } catch (err) {
        console.error(`[Extensions] Failed to load ${rec.name}:`, err);
      }
    }
    this.saveState();
  }

  listExtensions(): ExtensionInfo[] {
    const loadedByPath = new Map<string, Extension>();
    for (const ext of this.getAllLoadedExtensions()) {
      loadedByPath.set(path.resolve(ext.path), ext);
    }

    return this.records.map((rec) => {
      let meta: ReturnType<typeof readManifestMeta> = {
        name: rec.name,
        version: rec.version,
        description: rec.description,
      };
      try {
        meta = readManifestMeta(rec.path);
      } catch {
        // Fallback to stored metadata if directory moved
      }
      const loaded = loadedByPath.get(path.resolve(rec.path));
      return {
        id: loaded?.id || rec.runtimeId || rec.id,
        name: meta.name || rec.name,
        version: meta.version || rec.version,
        description: meta.description || rec.description,
        enabled: rec.enabled && Boolean(loaded),
        path: rec.path,
        source: rec.source,
        iconDataUrl: meta.iconDataUrl,
        popupPath: meta.popupPath,
        optionsPath: meta.optionsPath,
        pinned: rec.pinned,
      };
    });
  }

  private findRecord(idOrRuntimeId: string): StoredExtensionRecord | undefined {
    return this.records.find(
      (r) => r.id === idOrRuntimeId || r.runtimeId === idOrRuntimeId,
    );
  }

  async loadUnpackedDialog(parentWindow: BrowserWindow): Promise<ExtensionInfo | null> {
    const res = await dialog.showOpenDialog(parentWindow, {
      title: 'Select Unpacked Chrome Extension Directory',
      properties: ['openDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return this.installFromDirectory(res.filePaths[0], 'unpacked', false);
  }

  async installCrxDialog(parentWindow: BrowserWindow): Promise<ExtensionInfo | null> {
    const res = await dialog.showOpenDialog(parentWindow, {
      title: 'Select Chrome Extension (.crx or .zip)',
      filters: [{ name: 'Chrome Extension Archive', extensions: ['crx', 'zip'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const filePath = res.filePaths[0];
    const buffer = fs.readFileSync(filePath);
    const slug = `${path.basename(filePath, path.extname(filePath))}-${Date.now()}`;
    const targetDir = path.join(this.managedDir, slug);
    const actualDir = extractArchiveToDirectory(buffer, targetDir);
    return this.installFromDirectory(actualDir, 'crx', true);
  }

  isExtensionInstalled(storeIdOrRuntimeId: string): boolean {
    const clean = storeIdOrRuntimeId.trim().toLowerCase();
    return this.records.some(
      (r) => r.id.toLowerCase() === clean || r.runtimeId?.toLowerCase() === clean,
    );
  }

  async installFromWebStore(urlOrId: string): Promise<ExtensionInfo> {
    const match = urlOrId.trim().match(/\b([a-p]{32})\b/i);
    if (!match) {
      throw new Error('Could not find a valid 32-character Chrome Web Store extension ID.');
    }
    const storeId = match[1].toLowerCase();
    const chromeVersion = process.versions.chrome || '134.0.0.0';
    const crxUrl =
      `https://clients2.google.com/service/update2/crx` +
      `?response=redirect` +
      `&os=win&arch=x64&nacl_arch=x86-64` +
      `&prod=chromecrx&prodchannel=unknown` +
      `&prodversion=${encodeURIComponent(chromeVersion)}` +
      `&acceptformat=crx2,crx3` +
      `&x=id%3D${storeId}%26uc`;

    const response = await net.fetch(crxUrl, {
      redirect: 'follow',
      headers: {
        'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`,
      },
    });
    if (!response.ok) {
      throw new Error(`Chrome Web Store returned HTTP ${response.status}`);
    }
    const arrayBuf = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    if (buffer.length < 100) {
      throw new Error('Downloaded CRX file appears empty or unavailable for this extension.');
    }

    const targetDir = path.join(this.managedDir, storeId);
    const actualDir = extractArchiveToDirectory(buffer, targetDir);
    return this.installFromDirectory(actualDir, 'webstore', true, storeId);
  }

  private async installFromDirectory(
    extDir: string,
    source: 'unpacked' | 'crx' | 'webstore',
    managed: boolean,
    preferredId?: string,
  ): Promise<ExtensionInfo> {
    const normalizedDir = path.resolve(extDir);
    const meta = readManifestMeta(normalizedDir);
    const loaded = await this.loadIntoDefaultSession(normalizedDir);

    const recordId = preferredId || loaded.id;
    const existingIdx = this.records.findIndex(
      (r) =>
        r.id === recordId ||
        r.runtimeId === loaded.id ||
        path.resolve(r.path) === normalizedDir,
    );

    const record: StoredExtensionRecord = {
      id: recordId,
      runtimeId: loaded.id,
      name: meta.name,
      version: meta.version,
      description: meta.description,
      enabled: true,
      path: normalizedDir,
      managed,
      source,
      pinned: existingIdx !== -1 ? this.records[existingIdx].pinned : true,
    };

    if (existingIdx !== -1) {
      this.records[existingIdx] = record;
    } else {
      this.records.unshift(record);
    }

    this.saveState();
    this.emitChange();
    return this.listExtensions().find((e) => e.id === loaded.id || e.id === recordId)!;
  }

  async toggleExtension(idOrRuntimeId: string, enabled: boolean): Promise<void> {
    const rec = this.findRecord(idOrRuntimeId);
    if (!rec) throw new Error('Extension not found.');
    rec.enabled = enabled;
    if (enabled) {
      const loaded = await this.loadIntoDefaultSession(rec.path);
      rec.runtimeId = loaded.id;
    } else if (rec.runtimeId) {
      try {
        this.removeFromDefaultSession(rec.runtimeId);
      } catch {
        // Already removed
      }
    }
    this.saveState();
    this.emitChange();
  }

  setPinned(idOrRuntimeId: string, pinned: boolean): void {
    const rec = this.findRecord(idOrRuntimeId);
    if (!rec) return;
    rec.pinned = pinned;
    this.saveState();
    this.emitChange();
  }

  removeExtension(idOrRuntimeId: string): void {
    const rec = this.findRecord(idOrRuntimeId);
    if (!rec) return;
    if (rec.runtimeId) {
      try {
        this.removeFromDefaultSession(rec.runtimeId);
      } catch {
        // Ignore if not loaded
      }
    }
    if (rec.managed) {
      try {
        fs.rmSync(rec.path, { recursive: true, force: true });
      } catch {
        // Ignore cleanup errors
      }
    }
    this.records = this.records.filter((r) => r !== rec);
    this.saveState();
    this.emitChange();
  }

  openExtensionPopup(parentWin: BrowserWindow, idOrRuntimeId: string, anchorRect: Rect): void {
    const info = this.listExtensions().find((e) => e.id === idOrRuntimeId);
    if (!info || !info.enabled || !info.popupPath) return;

    if (this.popupWindow && !this.popupWindow.isDestroyed()) {
      this.popupWindow.close();
      this.popupWindow = null;
    }

    const popupWidth = 390;
    const popupHeight = 520;
    const winBounds = parentWin.getBounds();
    const x = Math.max(
      winBounds.x + 8,
      Math.min(
        Math.round(winBounds.x + anchorRect.x + anchorRect.width - popupWidth),
        winBounds.x + winBounds.width - popupWidth - 10,
      ),
    );
    const y = Math.round(winBounds.y + anchorRect.y + anchorRect.height + 6);

    const popup = new BrowserWindow({
      parent: parentWin,
      width: popupWidth,
      height: popupHeight,
      x,
      y,
      frame: false,
      resizable: false,
      skipTaskbar: true,
      show: false,
      backgroundColor: '#18181b',
      webPreferences: {
        session: session.defaultSession,
        contextIsolation: true,
        sandbox: true,
      },
    });

    this.popupWindow = popup;
    const cleanPath = info.popupPath.replace(/^\/+/, '');
    void popup.loadURL(`chrome-extension://${info.id}/${cleanPath}`);

    popup.once('ready-to-show', () => {
      if (!popup.isDestroyed()) popup.show();
    });
    popup.on('blur', () => {
      if (!popup.isDestroyed()) popup.close();
    });
    popup.webContents.on('before-input-event', (_event, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape' && !popup.isDestroyed()) {
        popup.close();
      }
    });
    popup.on('closed', () => {
      if (this.popupWindow === popup) this.popupWindow = null;
    });
  }
}

export const extensionManager = new ExtensionManager();
