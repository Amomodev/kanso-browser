import { app, safeStorage } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CredentialPreview,
  PasswordGenOptions,
  VaultEntry,
  VaultStatus,
} from '../shared/types';
import { browserStore } from './store';

interface EncryptedVaultFile {
  version: number;
  salt: string;
  iv: string;
  tag: string;
  ciphertext: string;
  entryCount: number;
  autoUnlockBlob?: string;
}

function normalizeOrigin(urlOrOrigin: string): string {
  try {
    const u = new URL(urlOrOrigin.includes('://') ? urlOrOrigin : `https://${urlOrOrigin}`);
    return u.origin;
  } catch {
    return urlOrOrigin.trim().toLowerCase();
  }
}

const TWO_PART_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'com.au',
  'com.br',
  'co.jp',
  'co.kr',
  'com.mx',
  'co.nz',
  'co.za',
  'com.tr',
  'com.cn',
  'com.tw',
]);

function isIpOrLocalhost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost') return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true;
  return h.includes(':');
}

function getRegistrableDomain(hostname: string): string {
  const clean = hostname.toLowerCase().replace(/^www\./, '');
  if (isIpOrLocalhost(clean)) return clean;
  const parts = clean.split('.').filter(Boolean);
  if (parts.length <= 2) return clean;
  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
  if (TWO_PART_SUFFIXES.has(lastTwo) && parts.length >= 3) {
    return `${parts[parts.length - 3]}.${lastTwo}`;
  }
  return lastTwo;
}

function encryptPayload(key: Buffer, entries: VaultEntry[]): { iv: string; tag: string; ciphertext: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const json = JSON.stringify(entries);
  const encrypted = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

function decryptPayload(key: Buffer, file: EncryptedVaultFile): VaultEntry[] {
  const iv = Buffer.from(file.iv, 'base64');
  const tag = Buffer.from(file.tag, 'base64');
  const ciphertext = Buffer.from(file.ciphertext, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return JSON.parse(decrypted.toString('utf8')) as VaultEntry[];
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        result.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
  }
  result.push(current);
  return result;
}

function csvCell(value: string): string {
  const s = String(value ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export class PasswordManager {
  private derivedKey: Buffer | null = null;
  private entries: VaultEntry[] = [];
  private lastActivity = Date.now();
  private lastMtime = 0;
  private autoLockTimer: NodeJS.Timeout | null = null;
  private onChangeListeners = new Set<() => void>();

  private get vaultPath(): string {
    return path.join(app.getPath('userData'), 'vault.enc.json');
  }

  init(): void {
    this.tryAutoUnlock();
    this.startAutoLockWatch();
    this.startExternalSyncWatch();
  }

  private startExternalSyncWatch(): void {
    setInterval(() => {
      try {
        if (!fs.existsSync(this.vaultPath)) return;
        const mtime = fs.statSync(this.vaultPath).mtimeMs;
        if (mtime <= this.lastMtime) return;
        if (this.derivedKey) {
          const file = this.readVaultFile();
          if (file) {
            this.entries = decryptPayload(this.derivedKey, file);
            this.lastMtime = mtime;
            this.emitChange();
          }
        } else {
          this.tryAutoUnlock();
        }
      } catch {
        // Ignore transient write lock
      }
    }, 1500);
  }

  onChange(listener: () => void): () => void {
    this.onChangeListeners.add(listener);
    return () => this.onChangeListeners.delete(listener);
  }

  reloadFromDisk(): void {
    try {
      if (!fs.existsSync(this.vaultPath)) return;
      const mtime = fs.statSync(this.vaultPath).mtimeMs;
      if (this.derivedKey) {
        const file = this.readVaultFile();
        if (file) {
          this.entries = decryptPayload(this.derivedKey, file);
          this.lastMtime = mtime;
          this.emitChange();
        }
      } else {
        this.tryAutoUnlock();
        this.emitChange();
      }
    } catch {
      // If salt/master password changed or file is temporarily locked, lock cleanly
      this.derivedKey = null;
      this.entries = [];
      this.emitChange();
    }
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

  private touchActivity(): void {
    this.lastActivity = Date.now();
  }

  private startAutoLockWatch(): void {
    if (this.autoLockTimer) clearInterval(this.autoLockTimer);
    this.autoLockTimer = setInterval(() => {
      const minutes = browserStore.getSettings().autoLockMinutes;
      if (minutes > 0 && this.derivedKey) {
        const elapsed = Date.now() - this.lastActivity;
        if (elapsed >= minutes * 60_000) {
          this.lock();
        }
      }
    }, 15_000);
  }

  private readVaultFile(): EncryptedVaultFile | null {
    try {
      if (!fs.existsSync(this.vaultPath)) return null;
      return JSON.parse(fs.readFileSync(this.vaultPath, 'utf8')) as EncryptedVaultFile;
    } catch {
      return null;
    }
  }

  private writeVaultFile(file: EncryptedVaultFile): void {
    const dir = path.dirname(this.vaultPath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.vaultPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(file, null, 2), 'utf8');
    fs.renameSync(tmp, this.vaultPath);
    try {
      this.lastMtime = fs.statSync(this.vaultPath).mtimeMs;
    } catch {
      // Ignore
    }
  }

  private tryAutoUnlock(): void {
    const file = this.readVaultFile();
    if (!file || !file.autoUnlockBlob) return;
    if (!safeStorage.isEncryptionAvailable()) return;
    try {
      const keyHex = safeStorage.decryptString(Buffer.from(file.autoUnlockBlob, 'base64'));
      const key = Buffer.from(keyHex, 'hex');
      const entries = decryptPayload(key, file);
      this.derivedKey = key;
      this.entries = entries;
      try {
        this.lastMtime = fs.statSync(this.vaultPath).mtimeMs;
      } catch {
        // Ignore
      }
      this.touchActivity();
    } catch {
      // Auto-unlock failed; user will unlock with master password
    }
  }

  getStatus(): VaultStatus {
    const file = this.readVaultFile();
    return {
      initialized: Boolean(file),
      unlocked: Boolean(this.derivedKey),
      autoUnlockEnabled: Boolean(file?.autoUnlockBlob),
      entryCount: this.derivedKey ? this.entries.length : file?.entryCount ?? 0,
    };
  }

  createVault(masterPassword: string, enableAutoUnlock: boolean): VaultStatus {
    if (this.readVaultFile()) {
      throw new Error('Vault already exists.');
    }
    if (!masterPassword || masterPassword.length < 4) {
      throw new Error('Master password must be at least 4 characters.');
    }
    const salt = crypto.randomBytes(16);
    const key = crypto.scryptSync(masterPassword, salt, 32);
    const payload = encryptPayload(key, []);

    let autoUnlockBlob: string | undefined;
    if (enableAutoUnlock && safeStorage.isEncryptionAvailable()) {
      autoUnlockBlob = safeStorage.encryptString(key.toString('hex')).toString('base64');
    }

    this.writeVaultFile({
      version: 1,
      salt: salt.toString('base64'),
      ...payload,
      entryCount: 0,
      autoUnlockBlob,
    });

    this.derivedKey = key;
    this.entries = [];
    this.touchActivity();
    this.emitChange();
    return this.getStatus();
  }

  unlock(masterPassword: string, enableAutoUnlock?: boolean): VaultStatus {
    const file = this.readVaultFile();
    if (!file) {
      throw new Error('Vault has not been initialized yet.');
    }
    const salt = Buffer.from(file.salt, 'base64');
    const key = crypto.scryptSync(masterPassword, salt, 32);
    let entries: VaultEntry[];
    try {
      entries = decryptPayload(key, file);
    } catch {
      throw new Error('Incorrect master password.');
    }

    if (enableAutoUnlock !== undefined) {
      if (enableAutoUnlock && safeStorage.isEncryptionAvailable()) {
        file.autoUnlockBlob = safeStorage.encryptString(key.toString('hex')).toString('base64');
      } else if (!enableAutoUnlock) {
        delete file.autoUnlockBlob;
      }
      this.writeVaultFile(file);
    }

    this.derivedKey = key;
    this.entries = entries;
    this.touchActivity();
    this.emitChange();
    return this.getStatus();
  }

  setAutoUnlock(enabled: boolean): VaultStatus {
    if (!this.derivedKey) {
      throw new Error('Unlock the vault first.');
    }
    const file = this.readVaultFile();
    if (!file) {
      throw new Error('Vault not found.');
    }
    if (enabled) {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('OS credential encryption is unavailable on this system.');
      }
      file.autoUnlockBlob = safeStorage
        .encryptString(this.derivedKey.toString('hex'))
        .toString('base64');
    } else {
      delete file.autoUnlockBlob;
    }
    this.writeVaultFile(file);
    this.emitChange();
    return this.getStatus();
  }

  lock(): VaultStatus {
    this.derivedKey = null;
    this.entries = [];
    this.emitChange();
    return this.getStatus();
  }

  private persistCurrentEntries(): void {
    if (!this.derivedKey) {
      throw new Error('Vault is locked.');
    }
    const file = this.readVaultFile();
    if (!file) {
      throw new Error('Vault file missing.');
    }
    const payload = encryptPayload(this.derivedKey, this.entries);
    this.writeVaultFile({
      ...file,
      ...payload,
      entryCount: this.entries.length,
    });
  }

  listEntries(query?: string): VaultEntry[] {
    if (!this.derivedKey) return [];
    this.touchActivity();
    const sorted = [...this.entries].sort((a, b) => b.updatedAt - a.updatedAt);
    if (!query || !query.trim()) return sorted;
    const q = query.trim().toLowerCase();
    return sorted.filter(
      (e) =>
        e.title.toLowerCase().includes(q) ||
        e.origin.toLowerCase().includes(q) ||
        e.username.toLowerCase().includes(q) ||
        e.url.toLowerCase().includes(q),
    );
  }

  getEntriesForOrigin(urlOrOrigin: string): VaultEntry[] {
    if (!this.derivedKey || !urlOrOrigin) return [];
    const targetOrigin = normalizeOrigin(urlOrOrigin);
    let targetHost = '';
    try {
      targetHost = new URL(targetOrigin).hostname.toLowerCase();
    } catch {
      targetHost = targetOrigin;
    }
    const targetReg = targetHost && !isIpOrLocalhost(targetHost) ? getRegistrableDomain(targetHost) : '';

    return this.entries.filter((e) => {
      const entryOrigin = normalizeOrigin(e.origin || e.url);
      if (entryOrigin === targetOrigin) return true;
      try {
        const entryHost = new URL(entryOrigin).hostname.toLowerCase();
        if (
          entryHost === targetHost ||
          entryHost.endsWith(`.${targetHost}`) ||
          targetHost.endsWith(`.${entryHost}`)
        ) {
          return true;
        }
        if (targetReg && !isIpOrLocalhost(entryHost)) {
          return getRegistrableDomain(entryHost) === targetReg;
        }
        return false;
      } catch {
        return false;
      }
    });
  }

  getCredentialPreviewsForOrigin(urlOrOrigin: string): CredentialPreview[] {
    return this.getEntriesForOrigin(urlOrOrigin).map((e) => ({
      id: e.id,
      origin: e.origin,
      title: e.title,
      username: e.username,
    }));
  }

  getEntryById(id: string): VaultEntry | null {
    if (!this.derivedKey) return null;
    this.touchActivity();
    return this.entries.find((e) => e.id === id) ?? null;
  }

  hasMatchWithExactPassword(origin: string, username: string, password: string): boolean {
    if (!this.derivedKey) return false;
    const norm = normalizeOrigin(origin);
    return this.entries.some(
      (e) =>
        normalizeOrigin(e.origin || e.url) === norm &&
        e.username === username &&
        e.password === password,
    );
  }

  hasMatchForUsername(origin: string, username: string): boolean {
    if (!this.derivedKey) return false;
    const norm = normalizeOrigin(origin);
    return this.entries.some(
      (e) => normalizeOrigin(e.origin || e.url) === norm && e.username === username,
    );
  }

  saveEntry(input: {
    id?: string;
    origin?: string;
    url: string;
    title: string;
    username: string;
    password: string;
    notes?: string;
  }): VaultEntry {
    if (!this.derivedKey) {
      throw new Error('Unlock the password vault before saving.');
    }
    this.touchActivity();
    const now = Date.now();
    const origin = normalizeOrigin(input.origin || input.url);
    const title =
      input.title?.trim() ||
      (() => {
        try {
          return new URL(origin).hostname;
        } catch {
          return origin;
        }
      })();

    if (input.id) {
      const idx = this.entries.findIndex((e) => e.id === input.id);
      if (idx !== -1) {
        const updated: VaultEntry = {
          ...this.entries[idx],
          origin,
          url: input.url || origin,
          title,
          username: input.username,
          password: input.password,
          notes: input.notes ?? this.entries[idx].notes,
          updatedAt: now,
        };
        this.entries[idx] = updated;
        this.persistCurrentEntries();
        this.emitChange();
        return updated;
      }
    }

    // Check if an entry with same origin + username already exists -> update it
    const existingIdx = this.entries.findIndex(
      (e) => normalizeOrigin(e.origin || e.url) === origin && e.username === input.username,
    );
    if (existingIdx !== -1) {
      const updated: VaultEntry = {
        ...this.entries[existingIdx],
        url: input.url || this.entries[existingIdx].url,
        title,
        password: input.password,
        notes: input.notes ?? this.entries[existingIdx].notes,
        updatedAt: now,
      };
      this.entries[existingIdx] = updated;
      this.persistCurrentEntries();
      this.emitChange();
      return updated;
    }

    const created: VaultEntry = {
      id: `pw-${now}-${Math.random().toString(36).slice(2, 8)}`,
      origin,
      url: input.url || origin,
      title,
      username: input.username,
      password: input.password,
      notes: input.notes ?? '',
      createdAt: now,
      updatedAt: now,
    };
    this.entries.unshift(created);
    this.persistCurrentEntries();
    this.emitChange();
    return created;
  }

  deleteEntry(id: string): void {
    if (!this.derivedKey) throw new Error('Vault is locked.');
    this.touchActivity();
    this.entries = this.entries.filter((e) => e.id !== id);
    this.persistCurrentEntries();
    this.emitChange();
  }

  generatePassword(options?: Partial<PasswordGenOptions>): string {
    const opts: PasswordGenOptions = {
      length: Math.max(8, Math.min(64, options?.length ?? 18)),
      uppercase: options?.uppercase ?? true,
      lowercase: options?.lowercase ?? true,
      numbers: options?.numbers ?? true,
      symbols: options?.symbols ?? true,
    };

    const pools: string[] = [];
    if (opts.uppercase) pools.push('ABCDEFGHJKLMNPQRSTUVWXYZ');
    if (opts.lowercase) pools.push('abcdefghijkmnopqrstuvwxyz');
    if (opts.numbers) pools.push('23456789');
    if (opts.symbols) pools.push('!@#$%^&*()-_=+[]{}');
    if (pools.length === 0) pools.push('abcdefghijkmnopqrstuvwxyz23456789');

    const allChars = pools.join('');
    const chars: string[] = [];

    for (const pool of pools) {
      if (chars.length < opts.length) {
        chars.push(pool[crypto.randomInt(0, pool.length)]);
      }
    }
    while (chars.length < opts.length) {
      chars.push(allChars[crypto.randomInt(0, allChars.length)]);
    }
    for (let i = chars.length - 1; i > 0; i--) {
      const j = crypto.randomInt(0, i + 1);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    return chars.join('');
  }

  exportCsv(): string {
    if (!this.derivedKey) throw new Error('Unlock the vault first.');
    this.touchActivity();
    const header = 'name,url,username,password,note';
    const rows = this.entries.map((e) =>
      [csvCell(e.title), csvCell(e.url || e.origin), csvCell(e.username), csvCell(e.password), csvCell(e.notes)].join(','),
    );
    return [header, ...rows].join('\n');
  }

  importCsv(csvText: string): number {
    if (!this.derivedKey) throw new Error('Unlock the vault first.');
    this.touchActivity();
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return 0;

    const firstRow = parseCsvLine(lines[0]).map((c) => c.trim().toLowerCase());
    const hasHeader =
      firstRow.includes('password') || firstRow.includes('username') || firstRow.includes('url');

    const colIdx = {
      name: hasHeader ? firstRow.indexOf('name') : 0,
      url: hasHeader ? firstRow.indexOf('url') : 1,
      username: hasHeader ? firstRow.indexOf('username') : 2,
      password: hasHeader ? firstRow.indexOf('password') : 3,
      note: hasHeader ? firstRow.indexOf('note') : 4,
    };

    const start = hasHeader ? 1 : 0;
    let imported = 0;

    for (let i = start; i < lines.length; i++) {
      const cols = parseCsvLine(lines[i]);
      const url = (colIdx.url >= 0 ? cols[colIdx.url] : '')?.trim() || '';
      const username = (colIdx.username >= 0 ? cols[colIdx.username] : '')?.trim() || '';
      const password = (colIdx.password >= 0 ? cols[colIdx.password] : '') || '';
      const name = (colIdx.name >= 0 ? cols[colIdx.name] : '')?.trim() || url;
      const notes = (colIdx.note >= 0 ? cols[colIdx.note] : '') || '';

      if (!url || !password) continue;
      this.saveEntry({
        url,
        origin: normalizeOrigin(url),
        title: name,
        username,
        password,
        notes,
      });
      imported++;
    }
    return imported;
  }
}

export const passwordManager = new PasswordManager();
