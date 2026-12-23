// The hub image (Dockerfile) holds what the code reads beside itself: every top-level part the npm package ships
// (package.json "files"), except the people's docs, the README, the Windows installer and the eval's test files. The
// image had no install.sh (the hub's "install it there for me" was skipped), no roles/ (loadRoles threw) and no
// templates/.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const docker = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');

/** The sources of every COPY line (all words but the last, without a trailing slash). */
const copied = new Set(docker.split('\n').filter((l) => /^COPY\s/.test(l)).flatMap((l) => l.trim().split(/\s+/).slice(1, -1).map((s) => s.replace(/\/$/, ''))));

test('every part the package ships for the code to read is copied into the hub image', () => {
  const NOT_READ = (f) => f.startsWith('docs/') || f.startsWith('test/') || ['README.md', 'install.ps1'].includes(f);
  const want = pkg.files.filter((f) => !NOT_READ(f));
  assert.ok(want.includes('install.sh') && want.includes('roles') && want.includes('templates'), want.join(' '));
  for (const f of want) assert.ok(copied.has(f), `the Dockerfile does not copy ${f}`);
});
