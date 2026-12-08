import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const configPath = path.join(rootDir, 'deploy.lan.json');
const exampleConfigPath = path.join(rootDir, 'deploy.lan.example.json');
const pkgPath = path.join(rootDir, 'package.json');

const rawArgs = process.argv.slice(2);
const flags = new Set();
let profileArg = null;

for (let i = 0; i < rawArgs.length; i++) {
  const a = rawArgs[i];
  if (a.startsWith('--profile=')) {
    profileArg = a.slice('--profile='.length).trim();
  } else if (a === '--profile' && rawArgs[i + 1]) {
    profileArg = rawArgs[i + 1].trim();
    i++;
  } else {
    flags.add(a);
  }
}

function printHelp() {
  console.log(`
Kanso Browser — Private LAN Deploy (Perso & Parents)

Usage:
  npm run deploy:lan:init     Create deploy.lan.json from deploy.lan.example.json
  npm run deploy:perso        Build & deploy to personal laptop (app + optional personal data)
  npm run deploy:parents      Build & deploy to parents' PC (UPDATES ONLY, zero personal data)
  npm run deploy:all          Build once & deploy to all configured profiles
  npm run deploy:lan          Deploy default profile ("perso" or flat config)
  npm run deploy:lan:push     Push existing build without rebuilding (--skip-build)

Flags:
  --profile=<name>   Target profile name ("perso", "parents", "all")
  --init             Create deploy.lan.json template if missing and exit
  --skip-build       Skip running npm run dist:win before transferring
  --dry-run          Validate config, private IP guard, and print actions only
  --with-data        Push personal data (blocked automatically on updates-only/parents profiles)
  --help             Show this help message
`);
}

if (flags.has('--help') || flags.has('-h')) {
  printHelp();
  process.exit(0);
}

if (flags.has('--init')) {
  if (fs.existsSync(configPath)) {
    console.log(`[deploy:lan] Config already exists: ${configPath}`);
  } else {
    fs.copyFileSync(exampleConfigPath, configPath);
    console.log(`[deploy:lan] Created ${configPath}`);
    console.log('Edit this file with your laptop/parents LAN IP, Windows username, and target folder.');
  }
  process.exit(0);
}

function isPrivateLanHost(host, allowNonPrivateIp) {
  if (!host || typeof host !== 'string') return false;
  const trimmed = host.trim();
  const ipv4Match = trimmed.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number);
    if (octets.some((o) => o < 0 || o > 255)) return false;
    const [a, b] = octets;
    const isPrivate =
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254);
    if (!isPrivate && !allowNonPrivateIp) {
      throw new Error(
        `Refusing non-private IPv4 address "${trimmed}". Keep traffic on your private LAN or set "allowNonPrivateIp": true if using a private VPN.`,
      );
    }
    return true;
  }

  if (trimmed.includes(':')) {
    const lower = trimmed.toLowerCase();
    const isPrivV6 =
      lower === '::1' ||
      lower.startsWith('fe80:') ||
      lower.startsWith('fc') ||
      lower.startsWith('fd');
    if (!isPrivV6 && !allowNonPrivateIp) {
      throw new Error(`Refusing non-private IPv6 address "${trimmed}".`);
    }
  }
  return true;
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex').toUpperCase();
}

function escapePsSingle(val) {
  return String(val).replace(/'/g, "''");
}

function runRemotePs(sshArgsBase, target, psScript) {
  const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
  const res = execFileSync(
    'ssh',
    [...sshArgsBase, target, `powershell -NoProfile -NonInteractive -EncodedCommand ${encoded}`],
    { encoding: 'utf8', stdio: ['inherit', 'pipe', 'pipe'] },
  );
  return res.trim();
}

function stagePersonalDataFiles() {
  const appDataDir = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const kansoDataDir = path.join(appDataDir, 'kanso-browser');
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanso-sync-stage-'));
  const stagedFiles = [];

  const bookmarksSrc = path.join(kansoDataDir, 'bookmarks.json');
  if (fs.existsSync(bookmarksSrc)) {
    const dest = path.join(stageDir, 'bookmarks.json');
    fs.copyFileSync(bookmarksSrc, dest);
    stagedFiles.push(dest);
  }

  const settingsSrc = path.join(kansoDataDir, 'settings.json');
  if (fs.existsSync(settingsSrc)) {
    try {
      const s = JSON.parse(fs.readFileSync(settingsSrc, 'utf8'));
      const portable = {
        searchEngine: s.searchEngine,
        theme: s.theme,
        sidebarPosition: s.sidebarPosition,
        sidebarCompact: s.sidebarCompact,
        sidebarHidden: s.sidebarHidden,
        restoreSession: s.restoreSession,
        adBlockEnabled: s.adBlockEnabled,
        autoLockMinutes: s.autoLockMinutes,
      };
      const dest = path.join(stageDir, 'settings.sync.json');
      fs.writeFileSync(
        dest,
        JSON.stringify({ updatedAt: Date.now(), settings: portable }, null, 2),
        'utf8',
      );
      stagedFiles.push(dest);
    } catch {
      // Ignore malformed local settings
    }
  }

  const vaultSrc = path.join(kansoDataDir, 'vault.enc.json');
  if (fs.existsSync(vaultSrc)) {
    try {
      const vault = JSON.parse(fs.readFileSync(vaultSrc, 'utf8'));
      delete vault.autoUnlockBlob; // Never leak machine-specific DPAPI blob
      const dest = path.join(stageDir, 'vault.enc.json');
      fs.writeFileSync(dest, JSON.stringify(vault, null, 2), 'utf8');
      stagedFiles.push(dest);
    } catch {
      // Ignore malformed vault
    }
  }

  return {
    stageDir,
    stagedFiles,
    cleanup: () => fs.rmSync(stageDir, { recursive: true, force: true }),
  };
}

function resolveTargets(config) {
  if (config.profiles && typeof config.profiles === 'object') {
    const names = Object.keys(config.profiles);
    if (names.length === 0) {
      throw new Error('deploy.lan.json "profiles" object is empty.');
    }
    if (profileArg === 'all') {
      return names.map((name) => ({ name, profile: config.profiles[name] }));
    }
    const chosen = profileArg || (config.profiles.perso ? 'perso' : names[0]);
    if (!config.profiles[chosen]) {
      throw new Error(`Profile "${chosen}" not found in deploy.lan.json (available: ${names.join(', ')}).`);
    }
    return [{ name: chosen, profile: config.profiles[chosen] }];
  }

  // Backwards compatibility with legacy flat config
  return [
    {
      name: profileArg || 'default',
      profile: {
        type: 'personal',
        mode: config.mode || 'ssh',
        withData: false,
        ssh: config.ssh,
        smb: config.smb,
        folder: config.folder,
      },
    },
  ];
}

function deployProfile({
  name,
  profile,
  allowNonPrivateIp,
  installerPath,
  installerName,
  installerHash,
  shaFilePath,
  latestFilePath,
  dryRun,
}) {
  const mode = (profile.mode || 'ssh').toLowerCase();
  const isUpdatesOnly =
    profile.type === 'updates-only' || name.toLowerCase() === 'parents';

  const requestedData = flags.has('--with-data') || Boolean(profile.withData);
  let withData = requestedData;
  if (isUpdatesOnly && requestedData) {
    console.log(
      `[deploy:lan] Security guard: profile "${name}" is updates-only — personal data (vault/bookmarks/settings) is strictly excluded.`,
    );
    withData = false;
  } else if (isUpdatesOnly) {
    withData = false;
  }

  console.log(`\n[deploy:lan] === Profile: ${name} (${isUpdatesOnly ? 'updates-only' : 'personal'}, mode=${mode}) ===`);

  if (mode === 'ssh') {
    if (!profile.ssh?.host || !profile.ssh?.user || !profile.ssh?.remoteDir) {
      throw new Error(`Profile "${name}" ssh config must specify "host", "user", and "remoteDir".`);
    }
    isPrivateLanHost(profile.ssh.host, Boolean(allowNonPrivateIp));

    const port = String(profile.ssh.port || 22);
    const target = `${profile.ssh.user}@${profile.ssh.host}`;
    const remoteDir = String(profile.ssh.remoteDir).replace(/\\/g, '/').replace(/\/+$/, '');
    const remoteInstaller = `${remoteDir}/${installerName}`;

    const sshBase = ['-p', port, '-o', 'StrictHostKeyChecking=accept-new'];
    const scpBase = ['-P', port, '-o', 'StrictHostKeyChecking=accept-new'];
    if (profile.ssh.identityFile) {
      const idPath = path.resolve(profile.ssh.identityFile);
      sshBase.push('-i', idPath);
      scpBase.push('-i', idPath);
    }

    if (dryRun) {
      console.log(`  Target: ${target}`);
      console.log(`  Remote dir: ${remoteDir}`);
      console.log(`  Payload: ${installerName}, latest.json, sha256sums.txt`);
      console.log(`  Personal data sync: ${withData ? 'ENABLED' : 'EXCLUDED (updates only)'}`);
      return;
    }

    console.log(`[deploy:lan:${name}] Preparing remote directory on ${target}...`);
    runRemotePs(
      sshBase,
      target,
      `$d = '${escapePsSingle(remoteDir)}'; New-Item -ItemType Directory -Force -Path $d | Out-Null`,
    );

    console.log(`[deploy:lan:${name}] Transferring installer, latest.json, and sha256sums.txt...`);
    execFileSync(
      'scp',
      [...scpBase, installerPath, latestFilePath, shaFilePath, `${target}:${remoteDir}/`],
      { stdio: 'inherit' },
    );

    console.log(`[deploy:lan:${name}] Verifying remote SHA-256 checksum...`);
    const remoteHash = runRemotePs(
      sshBase,
      target,
      `(Get-FileHash -Path '${escapePsSingle(remoteInstaller)}' -Algorithm SHA256).Hash.ToUpper()`,
    );

    if (remoteHash !== installerHash) {
      throw new Error(
        `Checksum mismatch for "${name}"! Local=${installerHash} Remote=${remoteHash}`,
      );
    }
    console.log(`[deploy:lan:${name}] Remote SHA-256 verified (100% match).`);

    if (withData) {
      const staged = stagePersonalDataFiles();
      try {
        if (staged.stagedFiles.length > 0) {
          const remoteDataDir = `${remoteDir}/data`;
          runRemotePs(
            sshBase,
            target,
            `$d = '${escapePsSingle(remoteDataDir)}'; New-Item -ItemType Directory -Force -Path $d | Out-Null`,
          );
          execFileSync(
            'scp',
            [...scpBase, ...staged.stagedFiles, `${target}:${remoteDataDir}/`],
            { stdio: 'inherit' },
          );
          console.log(
            `[deploy:lan:${name}] Pushed ${staged.stagedFiles.length} personal sync file(s) to ${remoteDataDir}.`,
          );
        }
      } finally {
        staged.cleanup();
      }
    }

    if (profile.ssh.autoInstall) {
      console.log(`[deploy:lan:${name}] Running silent installer on ${target}...`);
      runRemotePs(
        sshBase,
        target,
        `Get-Process 'Kanso Browser' -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep -Seconds 1; Start-Process -FilePath '${escapePsSingle(remoteInstaller)}' -ArgumentList '/S' -Wait`,
      );
      console.log(`[deploy:lan:${name}] Remote silent installation completed.`);
    } else {
      console.log(`[deploy:lan:${name}] Ready! Remote update staged in "${remoteDir}".`);
    }
  } else if (mode === 'smb' || mode === 'folder') {
    const rawDest = mode === 'smb' ? profile.smb?.targetDir : profile.folder?.targetDir;
    if (!rawDest) {
      throw new Error(`Profile "${name}" (${mode}) must specify targetDir.`);
    }
    if (/^https?:\/\//i.test(rawDest)) {
      throw new Error(`Profile "${name}" targetDir cannot be an HTTP/HTTPS URL.`);
    }
    const destDir = path.resolve(rawDest);
    const destInstaller = path.join(destDir, installerName);

    if (dryRun) {
      console.log(`  Target dir (${mode}): ${destDir}`);
      console.log(`  Payload: ${installerName}, latest.json, sha256sums.txt`);
      console.log(`  Personal data sync: ${withData ? 'ENABLED' : 'EXCLUDED (updates only)'}`);
      return;
    }

    fs.mkdirSync(destDir, { recursive: true });
    console.log(`[deploy:lan:${name}] Copying ${installerName}, latest.json & sha256sums.txt to ${destDir}...`);
    fs.copyFileSync(installerPath, destInstaller);
    fs.copyFileSync(latestFilePath, path.join(destDir, 'latest.json'));
    fs.copyFileSync(shaFilePath, path.join(destDir, 'sha256sums.txt'));

    const copiedHash = sha256File(destInstaller);
    if (copiedHash !== installerHash) {
      throw new Error(`Checksum mismatch on "${destDir}"! Local=${installerHash} Remote=${copiedHash}`);
    }
    console.log(`[deploy:lan:${name}] Destination SHA-256 verified (100% match).`);

    if (withData) {
      const staged = stagePersonalDataFiles();
      try {
        if (staged.stagedFiles.length > 0) {
          const destDataDir = path.join(destDir, 'data');
          fs.mkdirSync(destDataDir, { recursive: true });
          for (const f of staged.stagedFiles) {
            fs.copyFileSync(f, path.join(destDataDir, path.basename(f)));
          }
          console.log(
            `[deploy:lan:${name}] Copied ${staged.stagedFiles.length} personal sync file(s) to ${destDataDir}.`,
          );
        }
      } finally {
        staged.cleanup();
      }
    }
  } else {
    throw new Error(`Unsupported deploy mode "${mode}" in profile "${name}". Use "ssh", "smb", or "folder".`);
  }
}

function main() {
  if (!fs.existsSync(configPath)) {
    console.error(`[deploy:lan] Missing ${configPath}.`);
    console.error('Run "npm run deploy:lan:init" first, then fill in your laptop/parents settings.');
    process.exit(1);
  }

  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const productName = 'Kanso Browser';
  const version = pkg.version || '1.0.0';
  const installerName = `${productName} Setup ${version}.exe`;
  const installerPath = path.join(rootDir, 'release', installerName);
  const unpackedExePath = path.join(rootDir, 'release', 'win-unpacked', `${productName}.exe`);
  const shaFilePath = path.join(rootDir, 'release', 'sha256sums.txt');
  const latestFilePath = path.join(rootDir, 'release', 'latest.json');

  const dryRun = flags.has('--dry-run');
  const skipBuild = flags.has('--skip-build');
  const targets = resolveTargets(config);

  // Validate all target configs & IP guards up front before building
  for (const { name, profile } of targets) {
    if ((profile.mode || 'ssh').toLowerCase() === 'ssh') {
      if (!profile.ssh?.host || !profile.ssh?.user || !profile.ssh?.remoteDir) {
        throw new Error(`Profile "${name}" ssh config must specify "host", "user", and "remoteDir".`);
      }
      isPrivateLanHost(profile.ssh.host, Boolean(config.allowNonPrivateIp));
    }
  }

  if (!skipBuild && !dryRun) {
    console.log('[deploy:lan] Stopping any running Kanso Browser instance before build...');
    spawnSync(
      'powershell',
      ['-NoProfile', '-Command', `Get-Process '${productName}' -ErrorAction SilentlyContinue | Stop-Process -Force`],
      { stdio: 'ignore' },
    );

    console.log('[deploy:lan] Building and packaging Windows installer (npm run dist:win)...');
    const buildRes = spawnSync('npm.cmd', ['run', 'dist:win'], {
      cwd: rootDir,
      stdio: 'inherit',
      env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
    });
    if (buildRes.status !== 0) {
      process.exit(buildRes.status || 1);
    }
  }

  if (!fs.existsSync(installerPath)) {
    throw new Error(
      `Installer not found at ${installerPath}. Run without --skip-build to generate it first.`,
    );
  }

  const installerHash = sha256File(installerPath);
  const shaLines = [`${installerHash}  ${installerName}`];
  if (fs.existsSync(unpackedExePath)) {
    shaLines.push(`${sha256File(unpackedExePath)}  win-unpacked/${productName}.exe`);
  }
  fs.writeFileSync(shaFilePath, `${shaLines.join('\n')}\n`, 'utf8');

  const latestManifest = {
    version,
    installer: installerName,
    sha256: installerHash,
    releasedAt: new Date().toISOString(),
  };
  fs.writeFileSync(latestFilePath, JSON.stringify(latestManifest, null, 2), 'utf8');
  console.log(`[deploy:lan] Installer SHA-256: ${installerHash}`);

  for (const { name, profile } of targets) {
    deployProfile({
      name,
      profile,
      allowNonPrivateIp: Boolean(config.allowNonPrivateIp),
      installerPath,
      installerName,
      installerHash,
      shaFilePath,
      latestFilePath,
      dryRun,
    });
  }
}

try {
  main();
} catch (err) {
  console.error(`[deploy:lan] Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
