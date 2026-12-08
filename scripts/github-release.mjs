import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pkgPath = path.join(rootDir, 'package.json');

const bumpArg = (process.argv[2] || 'patch').trim();

function bumpVersion(current, spec) {
  if (/^\d+\.\d+\.\d+$/.test(spec)) return spec;
  const parts = current.split('.').map((n) => parseInt(n, 10) || 0);
  while (parts.length < 3) parts.push(0);
  if (spec === 'major') return `${parts[0] + 1}.0.0`;
  if (spec === 'minor') return `${parts[0]}.${parts[1] + 1}.0`;
  return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
}

const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const prevVersion = pkg.version || '1.0.0';
const nextVersion = bumpVersion(prevVersion, bumpArg);
const tag = `v${nextVersion}`;

if (nextVersion !== prevVersion) {
  pkg.version = nextVersion;
  fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
  console.log(`[release:github] Updated package.json to ${nextVersion}`);
  execFileSync('git', ['add', 'package.json'], { cwd: rootDir, stdio: 'inherit' });
  execFileSync('git', ['commit', '-m', `chore(release): ${tag}`], { cwd: rootDir, stdio: 'inherit' });
} else {
  console.log(`[release:github] Using current version ${nextVersion}`);
}

execFileSync('git', ['tag', '-a', tag, '-m', `Release ${tag}`], { cwd: rootDir, stdio: 'inherit' });

console.log(`[release:github] Created commit and tag ${tag}. Pushing to origin...`);
execFileSync('git', ['push', 'origin', 'HEAD', '--tags'], { cwd: rootDir, stdio: 'inherit' });
console.log(`[release:github] Pushed ${tag}! GitHub Actions will now build and publish the release.`);
