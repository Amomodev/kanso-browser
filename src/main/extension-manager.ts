import { app, BrowserWindow, dialog, net, session, type Extension } from 'electron';
import AdmZip from 'adm-zip';
import fs from 'node:fs';
import path from 'node:path';
import type { ExtensionInfo, ExtensionSource, Rect } from '../shared/types';

interface StoredExtensionRecord {
  id: string;
  runtimeId?: string;
  storeKey?: string;
  name: string;
  version: string;
  description: string;
  enabled: boolean;
  path: string;
  managed: boolean;
  source: ExtensionSource;
  pinned: boolean;
}

interface ExtensionManifest {
  manifest_version?: number;
  name?: string;
  version?: string;
  description?: string;
  author?: string;
  developer?: { name?: string; url?: string } | string;
  default_locale?: string;
  icons?: Record<string, string>;
  permissions?: string[];
  optional_permissions?: string[];
  host_permissions?: string[];
  browser_specific_settings?: { gecko?: { id?: string } };
  applications?: { gecko?: { id?: string } };
  protocol_handlers?: unknown;
  background?: {
    service_worker?: string;
    scripts?: string[];
    page?: string;
    type?: string;
    persistent?: boolean;
  };
  content_scripts?: Array<{
    matches?: string[];
    js?: string[];
    css?: string[];
    run_at?: string;
    all_frames?: boolean;
  }>;
  action?: {
    default_popup?: string;
    default_icon?: string | Record<string, string>;
    default_title?: string;
  };
  browser_action?: {
    default_popup?: string;
    default_icon?: string | Record<string, string>;
    default_title?: string;
  };
  page_action?: {
    default_popup?: string;
    default_icon?: string | Record<string, string>;
    default_title?: string;
  };
  sidebar_action?: {
    default_panel?: string;
    default_icon?: string | Record<string, string>;
    default_title?: string;
  };
  options_page?: string;
  options_ui?: {
    page?: string;
    open_in_tab?: boolean;
  };
  [key: string]: unknown;
}

const POLYFILL_FILENAME = '_kanso_browser_polyfill.js';
const MV3_SW_FILENAME = '_kanso_mv3_sw.js';

const BROWSER_WEBEXT_POLYFILL_JS = `/* Kanso Browser WebExtensions (Firefox browser.* -> Chromium chrome.*) Bridge */
(function () {
  if (typeof globalThis === 'undefined' || !globalThis.chrome) return;
  if (globalThis.browser && globalThis.browser.__kansoBridge) return;

  const rawChrome = globalThis.chrome;
  const SYNC_METHODS = new Set([
    'getURL',
    'getManifest',
    'connect',
    'connectNative',
    'getBackgroundPage',
    'getViews',
    'getExtensionTabs',
    'getMessage',
    'getUILanguage',
    'addListener',
    'removeListener',
    'hasListener',
    'hasListeners',
    'disconnect',
    'postMessage',
  ]);

  function wrapNamespace(nsName, targetNs) {
    if (!targetNs || (typeof targetNs !== 'object' && typeof targetNs !== 'function')) {
      return targetNs;
    }
    return new Proxy(targetNs, {
      get(obj, prop) {
        if (nsName === 'runtime' && prop === 'getBrowserInfo' && !(prop in obj)) {
          return () =>
            Promise.resolve({
              name: 'Kanso Browser',
              vendor: 'Kanso',
              version: '1.0.0',
              buildID: '20260101',
            });
        }
        const val = obj[prop];
        if (typeof val === 'function') {
          const propStr = String(prop);
          const isSyncCreate =
            propStr === 'create' && (nsName === 'contextMenus' || nsName === 'menus');
          if (SYNC_METHODS.has(propStr) || isSyncCreate) {
            return val.bind(obj);
          }
          return function (...args) {
            if (args.length > 0 && typeof args[args.length - 1] === 'function') {
              return val.apply(obj, args);
            }
            return new Promise((resolve, reject) => {
              try {
                let settled = false;
                const maybePromise = val.call(obj, ...args, (...cbArgs) => {
                  settled = true;
                  const err = rawChrome.runtime && rawChrome.runtime.lastError;
                  if (err) {
                    reject(new Error(err.message || String(err)));
                  } else {
                    resolve(cbArgs.length <= 1 ? cbArgs[0] : cbArgs);
                  }
                });
                if (!settled && maybePromise && typeof maybePromise.then === 'function') {
                  maybePromise.then(resolve, reject);
                }
              } catch (err) {
                try {
                  const res = val.apply(obj, args);
                  resolve(res);
                } catch (innerErr) {
                  reject(innerErr || err);
                }
              }
            });
          };
        }
        if (val && typeof val === 'object') {
          return wrapNamespace(nsName + '.' + String(prop), val);
        }
        return val;
      },
    });
  }

  const nsCache = new Map();
  globalThis.browser = new Proxy(
    { __kansoBridge: true },
    {
      get(target, prop) {
        if (prop === '__kansoBridge') return true;
        if (nsCache.has(prop)) return nsCache.get(prop);
        let underlying = rawChrome[prop];
        if (!underlying) {
          if (prop === 'menus') underlying = rawChrome.contextMenus;
          else if (prop === 'browserAction') underlying = rawChrome.action || rawChrome.browserAction;
          else if (prop === 'pageAction') underlying = rawChrome.action || rawChrome.pageAction;
        }
        if (underlying === undefined) return target[prop];
        const wrapped = wrapNamespace(String(prop), underlying);
        nsCache.set(prop, wrapped);
        return wrapped;
      },
    }
  );
})();
`;

const GECKO_ONLY_PERMISSIONS = new Set([
  'menus.overrideContext',
  'contextualIdentities',
  'dns',
  'geckoProfiler',
  'mozillaAddons',
  'normandyAddonStudy',
  'pkcs11',
  'telemetry',
  'captivePortal',
  'networkStatus',
  'browserSettings',
  'activityLog',
  'find',
  'tabHide',
]);

function isHostMatchPattern(perm: string): boolean {
  return perm === '<all_urls>' || /^(\*|https?|file|ftp|ws|wss):\/\//i.test(perm);
}

function sanitizePermissionsList(
  perms: string[] | undefined,
  mv: number,
  extractedHosts?: string[],
): string[] | undefined {
  if (!Array.isArray(perms)) return undefined;
  const out: string[] = [];
  for (const raw of perms) {
    if (typeof raw !== 'string') continue;
    const p = raw === 'menus' ? 'contextMenus' : raw;
    if (GECKO_ONLY_PERMISSIONS.has(p)) continue;
    if (mv === 3 && isHostMatchPattern(p)) {
      if (extractedHosts && !extractedHosts.includes(p)) extractedHosts.push(p);
      continue;
    }
    if (mv === 3 && p === 'webRequestBlocking') {
      // Chromium MV3 restricts webRequestBlocking outside policy extensions
      continue;
    }
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

function injectPolyfillIntoHtmlFile(extDir: string, relHtmlPath: string | undefined): void {
  if (!relHtmlPath) return;
  const cleanRel = relHtmlPath.split(/[?#]/)[0].replace(/^\/+/, '');
  if (!cleanRel) return;
  const fullPath = path.join(extDir, cleanRel);
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) return;
  try {
    const html = fs.readFileSync(fullPath, 'utf8');
    if (html.includes(POLYFILL_FILENAME)) return;
    const depth = cleanRel.split(/[\\/]/).length - 1;
    const prefix = depth > 0 ? '../'.repeat(depth) : './';
    const scriptTag = `<script src="${prefix}${POLYFILL_FILENAME}"></script>`;
    let updated: string;
    if (/<head[^>]*>/i.test(html)) {
      updated = html.replace(/<head[^>]*>/i, (m) => `${m}\n${scriptTag}`);
    } else {
      updated = `${scriptTag}\n${html}`;
    }
    fs.writeFileSync(fullPath, updated, 'utf8');
  } catch {
    // Ignore read-only or non-UTF8 HTML files
  }
}

function extractScriptsFromHtml(extDir: string, relHtmlPath: string): string[] {
  const cleanRel = relHtmlPath.split(/[?#]/)[0].replace(/^\/+/, '');
  const fullPath = path.join(extDir, cleanRel);
  if (!fs.existsSync(fullPath)) return [];
  try {
    const html = fs.readFileSync(fullPath, 'utf8');
    const htmlDir = path.posix.dirname(cleanRel.replace(/\\/g, '/'));
    const scripts: string[] = [];
    const regex = /<script[^>]+src=["']([^"']+)["']/gi;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(html)) !== null) {
      const src = m[1].trim();
      if (/^https?:\/\//i.test(src)) continue;
      const resolved =
        src.startsWith('/')
          ? src.replace(/^\/+/, '')
          : path.posix.normalize(htmlDir === '.' ? src : `${htmlDir}/${src}`);
      scripts.push(resolved);
    }
    return scripts;
  } catch {
    return [];
  }
}

function normalizeWebExtensionForChromium(
  extDir: string,
  sourceHint: ExtensionSource,
): ExtensionSource {
  const manifestPath = path.join(extDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) return sourceHint;

  // Strip Firefox XPI META-INF signature folder if present
  const metaInfDir = path.join(extDir, 'META-INF');
  if (fs.existsSync(metaInfDir)) {
    fs.rmSync(metaInfDir, { recursive: true, force: true });
  }

  const manifest = readJson<ExtensionManifest>(manifestPath, {});
  const isFirefox =
    sourceHint === 'firefox' ||
    Boolean(manifest.browser_specific_settings?.gecko || manifest.applications?.gecko);
  const resolvedSource: ExtensionSource =
    isFirefox && sourceHint === 'crx' ? 'firefox' : sourceHint;

  let modified = false;
  const mv = manifest.manifest_version || 2;

  if (manifest.browser_specific_settings !== undefined) {
    delete manifest.browser_specific_settings;
    modified = true;
  }
  if (manifest.applications !== undefined) {
    delete manifest.applications;
    modified = true;
  }
  if (manifest.protocol_handlers !== undefined) {
    delete manifest.protocol_handlers;
    modified = true;
  }
  if (manifest.developer && typeof manifest.developer === 'object') {
    if (!manifest.author && typeof manifest.developer.name === 'string') {
      manifest.author = manifest.developer.name;
    }
    delete manifest.developer;
    modified = true;
  }

  // Bridge Firefox sidebar_action to toolbar popup if no toolbar action exists
  if (manifest.sidebar_action) {
    if (!manifest.action && !manifest.browser_action && manifest.sidebar_action.default_panel) {
      const actionObj = {
        default_popup: manifest.sidebar_action.default_panel,
        ...(manifest.sidebar_action.default_icon
          ? { default_icon: manifest.sidebar_action.default_icon }
          : {}),
        ...(manifest.sidebar_action.default_title
          ? { default_title: manifest.sidebar_action.default_title }
          : {}),
      };
      if (mv === 3) manifest.action = actionObj;
      else manifest.browser_action = actionObj;
    }
    delete manifest.sidebar_action;
    modified = true;
  }

  // Normalize permissions & MV3 host_permissions
  const extraHosts: string[] = Array.isArray(manifest.host_permissions)
    ? [...manifest.host_permissions]
    : [];
  if (Array.isArray(manifest.permissions)) {
    const cleaned = sanitizePermissionsList(manifest.permissions, mv, extraHosts);
    if (JSON.stringify(cleaned) !== JSON.stringify(manifest.permissions)) {
      manifest.permissions = cleaned;
      modified = true;
    }
  }
  if (Array.isArray(manifest.optional_permissions)) {
    const cleanedOpt = sanitizePermissionsList(manifest.optional_permissions, mv);
    if (JSON.stringify(cleanedOpt) !== JSON.stringify(manifest.optional_permissions)) {
      manifest.optional_permissions = cleanedOpt;
      modified = true;
    }
  }
  if (mv === 3 && extraHosts.length > 0) {
    if (JSON.stringify(extraHosts) !== JSON.stringify(manifest.host_permissions)) {
      manifest.host_permissions = extraHosts;
      modified = true;
    }
  }

  // Write browser.* polyfill for Firefox WebExtensions
  if (isFirefox) {
    fs.writeFileSync(path.join(extDir, POLYFILL_FILENAME), BROWSER_WEBEXT_POLYFILL_JS, 'utf8');
    modified = true;
  }

  // Bridge MV3 background.scripts / background.page -> background.service_worker
  if (mv === 3 && manifest.background) {
    const isModule = manifest.background.type === 'module';
    if (!manifest.background.service_worker) {
      const bgScripts: string[] = [];
      if (Array.isArray(manifest.background.scripts)) {
        for (const s of manifest.background.scripts) {
          bgScripts.push(s.replace(/^\/+/, ''));
        }
      } else if (typeof manifest.background.page === 'string') {
        bgScripts.push(...extractScriptsFromHtml(extDir, manifest.background.page));
      }

      if (bgScripts.length > 0) {
        const swContent = isModule
          ? [
              ...(isFirefox ? [`import './${POLYFILL_FILENAME}';`] : []),
              ...bgScripts.map((s) => `import './${s}';`),
            ].join('\n') + '\n'
          : `importScripts(${[
              ...(isFirefox ? [JSON.stringify(POLYFILL_FILENAME)] : []),
              ...bgScripts.map((s) => JSON.stringify(s)),
            ].join(', ')});\n`;

        fs.writeFileSync(path.join(extDir, MV3_SW_FILENAME), swContent, 'utf8');
        manifest.background = {
          service_worker: MV3_SW_FILENAME,
          ...(isModule ? { type: 'module' } : {}),
        };
      } else {
        delete manifest.background;
      }
      modified = true;
    } else if (isFirefox && manifest.background.service_worker !== MV3_SW_FILENAME) {
      const origSw = manifest.background.service_worker.replace(/^\/+/, '');
      const swContent = isModule
        ? `import './${POLYFILL_FILENAME}';\nimport './${origSw}';\n`
        : `importScripts(${JSON.stringify(POLYFILL_FILENAME)}, ${JSON.stringify(origSw)});\n`;
      fs.writeFileSync(path.join(extDir, MV3_SW_FILENAME), swContent, 'utf8');
      manifest.background = {
        service_worker: MV3_SW_FILENAME,
        ...(isModule ? { type: 'module' } : {}),
      };
      modified = true;
    }
  } else if (isFirefox && mv === 2 && manifest.background) {
    if (
      Array.isArray(manifest.background.scripts) &&
      !manifest.background.scripts.includes(POLYFILL_FILENAME)
    ) {
      manifest.background.scripts.unshift(POLYFILL_FILENAME);
      modified = true;
    }
    if (typeof manifest.background.page === 'string') {
      injectPolyfillIntoHtmlFile(extDir, manifest.background.page);
    }
  }

  // Inject browser.* polyfill into Firefox content scripts & HTML UI pages
  if (isFirefox) {
    if (Array.isArray(manifest.content_scripts)) {
      for (const cs of manifest.content_scripts) {
        if (Array.isArray(cs.js) && cs.js.length > 0 && !cs.js.includes(POLYFILL_FILENAME)) {
          cs.js.unshift(POLYFILL_FILENAME);
          modified = true;
        }
      }
    }
    injectPolyfillIntoHtmlFile(extDir, manifest.action?.default_popup);
    injectPolyfillIntoHtmlFile(extDir, manifest.browser_action?.default_popup);
    injectPolyfillIntoHtmlFile(extDir, manifest.page_action?.default_popup);
    injectPolyfillIntoHtmlFile(extDir, manifest.options_page);
    injectPolyfillIntoHtmlFile(extDir, manifest.options_ui?.page);
  }

  if (modified) {
    // Remove CRX verified_contents.json so Chromium doesn't reject modified manifest checksums
    const verifiedContents = path.join(extDir, '_metadata', 'verified_contents.json');
    if (fs.existsSync(verifiedContents)) {
      fs.rmSync(verifiedContents, { force: true });
    }
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  }

  return resolvedSource;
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
  // Check for ZIP magic directly (already a .zip or Firefox .xpi)
  if (crxBuffer.length >= 4 && crxBuffer[0] === 0x50 && crxBuffer[1] === 0x4b) {
    return crxBuffer;
  }
  // Check for Cr24 magic (.crx / Opera .nex)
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
  throw new Error('Invalid extension archive format (.crx, .xpi, .nex, or .zip expected).');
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

function sanitizeSlug(slug: string): string {
  return slug.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || `ext-${Date.now()}`;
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
      (r) => r.id === idOrRuntimeId || r.runtimeId === idOrRuntimeId || r.storeKey === idOrRuntimeId,
    );
  }

  async loadUnpackedDialog(parentWindow: BrowserWindow): Promise<ExtensionInfo | null> {
    const res = await dialog.showOpenDialog(parentWindow, {
      title: 'Select Unpacked Extension Directory (Chrome / Opera / Firefox)',
      properties: ['openDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return this.installFromDirectory(res.filePaths[0], 'unpacked', false);
  }

  async installCrxDialog(parentWindow: BrowserWindow): Promise<ExtensionInfo | null> {
    const res = await dialog.showOpenDialog(parentWindow, {
      title: 'Select Browser Extension (.crx, .xpi, .nex, or .zip)',
      filters: [
        {
          name: 'Browser Extension Archive (.crx, .xpi, .nex, .zip)',
          extensions: ['crx', 'xpi', 'nex', 'zip'],
        },
      ],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const filePath = res.filePaths[0];
    const extName = path.extname(filePath).toLowerCase();
    const hint: ExtensionSource =
      extName === '.xpi' ? 'firefox' : extName === '.nex' ? 'opera' : 'crx';
    const buffer = fs.readFileSync(filePath);
    const slug = `${sanitizeSlug(path.basename(filePath, extName))}-${Date.now()}`;
    const targetDir = path.join(this.managedDir, slug);
    const actualDir = extractArchiveToDirectory(buffer, targetDir);
    const finalSource = normalizeWebExtensionForChromium(actualDir, hint);
    return this.installFromDirectory(actualDir, finalSource, true);
  }

  isExtensionInstalled(storeIdOrKey: string): boolean {
    const clean = storeIdOrKey.trim().toLowerCase();
    const bare = clean.replace(/^(chrome|opera|firefox):/, '');
    return this.records.some(
      (r) =>
        r.id.toLowerCase() === clean ||
        r.id.toLowerCase() === bare ||
        r.runtimeId?.toLowerCase() === clean ||
        r.runtimeId?.toLowerCase() === bare ||
        r.storeKey?.toLowerCase() === clean,
    );
  }

  private getFetchHeaders(): Record<string, string> {
    const chromeVersion = process.versions.chrome || '136.0.0.0';
    return {
      'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`,
    };
  }

  private async downloadExtensionBuffer(downloadUrl: string, label: string): Promise<Buffer> {
    const response = await net.fetch(downloadUrl, {
      redirect: 'follow',
      headers: this.getFetchHeaders(),
    });
    if (!response.ok) {
      throw new Error(`${label} returned HTTP ${response.status}`);
    }
    const arrayBuf = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    if (buffer.length < 100) {
      throw new Error(`Downloaded package from ${label} appears empty or unavailable.`);
    }
    return buffer;
  }

  async installFromWebStore(urlOrId: string): Promise<ExtensionInfo> {
    const input = urlOrId.trim();

    // 1. Opera Add-ons (opera:<slug> or addons.opera.com URL)
    const operaPrefix = input.match(/^opera:([A-Za-z0-9._-]+)$/i);
    const operaUrlMatch =
      input.match(/addons\.opera\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?extensions\/details\/([^/?#]+)/i) ||
      input.match(/addons\.opera\.com\/extensions\/download\/([^/?#]+)/i);
    if (operaPrefix || operaUrlMatch) {
      const slug = (operaPrefix ? operaPrefix[1] : operaUrlMatch![1]).toLowerCase();
      const downloadUrl = `https://addons.opera.com/extensions/download/${encodeURIComponent(slug)}/`;
      const buffer = await this.downloadExtensionBuffer(downloadUrl, 'Opera Add-ons');
      const folderId = `opera-${sanitizeSlug(slug)}`;
      const targetDir = path.join(this.managedDir, folderId);
      const actualDir = extractArchiveToDirectory(buffer, targetDir);
      normalizeWebExtensionForChromium(actualDir, 'opera');
      return this.installFromDirectory(actualDir, 'opera', true, folderId, `opera:${slug}`);
    }

    // 2. Firefox Add-ons (firefox:<slug> or addons.mozilla.org/firefox/addon/<slug>)
    const firefoxPrefix = input.match(/^firefox:([^/?#\s]+)$/i);
    const firefoxUrlMatch = input.match(
      /addons\.mozilla\.org\/(?:[a-z]{2,3}(?:-[A-Za-z]{2,4})?\/)?(?:firefox|android)\/addon\/([^/?#]+)/i,
    );
    if (firefoxPrefix || firefoxUrlMatch) {
      const slug = decodeURIComponent(firefoxPrefix ? firefoxPrefix[1] : firefoxUrlMatch![1]);
      const apiUrl = `https://addons.mozilla.org/api/v5/addons/addon/${encodeURIComponent(slug)}/`;
      const metaRes = await net.fetch(apiUrl, {
        redirect: 'follow',
        headers: this.getFetchHeaders(),
      });
      if (!metaRes.ok) {
        throw new Error(`Firefox Add-ons API returned HTTP ${metaRes.status} for "${slug}".`);
      }
      const amoData = (await metaRes.json()) as {
        slug?: string;
        current_version?: { file?: { url?: string } };
      };
      const xpiUrl = amoData?.current_version?.file?.url;
      if (!xpiUrl) {
        throw new Error('Could not find a downloadable .xpi package for this Firefox add-on.');
      }
      const buffer = await this.downloadExtensionBuffer(xpiUrl, 'Firefox Add-ons');
      const cleanSlug = (amoData.slug || slug).toLowerCase();
      const folderId = `firefox-${sanitizeSlug(cleanSlug)}`;
      const targetDir = path.join(this.managedDir, folderId);
      const actualDir = extractArchiveToDirectory(buffer, targetDir);
      normalizeWebExtensionForChromium(actualDir, 'firefox');
      return this.installFromDirectory(
        actualDir,
        'firefox',
        true,
        folderId,
        `firefox:${cleanSlug}`,
      );
    }

    // 3. Direct .xpi / .nex / .crx URL
    if (/^https?:\/\/.+\.(xpi|nex|crx)(?:[?#].*)?$/i.test(input)) {
      const extMatch = input.match(/\.(xpi|nex|crx)(?:[?#].*)?$/i)!;
      const extType = extMatch[1].toLowerCase();
      const source: ExtensionSource =
        extType === 'xpi' ? 'firefox' : extType === 'nex' ? 'opera' : 'crx';
      const buffer = await this.downloadExtensionBuffer(input, 'Direct extension URL');
      const baseName = sanitizeSlug(path.basename(new URL(input).pathname, `.${extType}`));
      const folderId = `${source}-${baseName}-${Date.now()}`;
      const targetDir = path.join(this.managedDir, folderId);
      const actualDir = extractArchiveToDirectory(buffer, targetDir);
      const finalSource = normalizeWebExtensionForChromium(actualDir, source);
      return this.installFromDirectory(actualDir, finalSource, true, folderId);
    }

    // 4. Chrome Web Store (chrome:<32id>, URL, or 32-char extension ID)
    const strippedChrome = input.replace(/^chrome:/i, '');
    const match = strippedChrome.match(/\b([a-p]{32})\b/i);
    if (!match) {
      throw new Error(
        'Paste a valid Chrome Web Store, Opera Add-ons, or Firefox Add-ons URL (or a direct .xpi / .crx link).',
      );
    }
    const storeId = match[1].toLowerCase();
    const chromeVersion = process.versions.chrome || '136.0.0.0';
    const crxUrl =
      `https://clients2.google.com/service/update2/crx` +
      `?response=redirect` +
      `&os=win&arch=x64&nacl_arch=x86-64` +
      `&prod=chromecrx&prodchannel=unknown` +
      `&prodversion=${encodeURIComponent(chromeVersion)}` +
      `&acceptformat=crx2,crx3` +
      `&x=id%3D${storeId}%26uc`;

    const buffer = await this.downloadExtensionBuffer(crxUrl, 'Chrome Web Store');
    const targetDir = path.join(this.managedDir, storeId);
    const actualDir = extractArchiveToDirectory(buffer, targetDir);
    normalizeWebExtensionForChromium(actualDir, 'webstore');
    return this.installFromDirectory(actualDir, 'webstore', true, storeId, `chrome:${storeId}`);
  }

  private async installFromDirectory(
    extDir: string,
    source: ExtensionSource,
    managed: boolean,
    preferredId?: string,
    storeKey?: string,
  ): Promise<ExtensionInfo> {
    const normalizedDir = path.resolve(extDir);
    const meta = readManifestMeta(normalizedDir);

    // If an earlier version of the same extension is already loaded, unload it before reloading
    const existingIdx = this.records.findIndex(
      (r) =>
        (preferredId && r.id === preferredId) ||
        (storeKey && r.storeKey === storeKey) ||
        path.resolve(r.path) === normalizedDir,
    );
    if (existingIdx !== -1 && this.records[existingIdx].runtimeId) {
      try {
        this.removeFromDefaultSession(this.records[existingIdx].runtimeId!);
      } catch {
        // Ignore if not loaded
      }
    }

    let loaded: Extension;
    try {
      loaded = await this.loadIntoDefaultSession(normalizedDir);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      if (source === 'firefox') {
        throw new Error(
          `Could not load Firefox add-on (${detail}). Note: extensions relying on Gecko-only native APIs cannot run in Chromium.`,
        );
      }
      throw err;
    }

    const recordId = preferredId || loaded.id;
    const matchIdx =
      existingIdx !== -1
        ? existingIdx
        : this.records.findIndex(
            (r) => r.id === recordId || r.runtimeId === loaded.id,
          );

    const record: StoredExtensionRecord = {
      id: recordId,
      runtimeId: loaded.id,
      storeKey: storeKey || (matchIdx !== -1 ? this.records[matchIdx].storeKey : undefined),
      name: meta.name,
      version: meta.version,
      description: meta.description,
      enabled: true,
      path: normalizedDir,
      managed,
      source,
      pinned: matchIdx !== -1 ? this.records[matchIdx].pinned : true,
    };

    if (matchIdx !== -1) {
      this.records[matchIdx] = record;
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
