// How Hoprig knows how to start a project (src/preview/detect.mjs): every row of the table, from the project's own files
// to the exact argv and environment. Nothing is started here: the detector only reads files and returns words.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { detect } from '../../src/preview/detect.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-preview-detect-')));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
let n = 0;
function project(files) {
  const dir = path.join(root, `p${n++}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), typeof body === 'string' ? body : JSON.stringify(body));
  }
  return dir;
}
const pkg = (deps, scripts = { dev: 'x' }) => ({ 'package.json': { name: 'shop', scripts, dependencies: deps } });
const LOCAL = '127.0.0.1';

test('each framework gets its own port and host words, after -- for npm', () => {
  const rows = [
    ['vite', { vite: '^6' }, ['--port', '5000', '--strictPort', '--host', LOCAL]],
    ['next', { next: '^15' }, ['-p', '5000', '-H', LOCAL]],
    ['astro', { astro: '^5' }, ['--port', '5000', '--host', LOCAL]],
    ['nuxt', { nuxt: '^3' }, ['--port', '5000', '--host', LOCAL]],
    ['angular', { '@angular/cli': '^19' }, ['--port', '5000', '--host', LOCAL]],
    ['gatsby', { gatsby: '^5' }, ['-p', '5000', '-H', LOCAL]],
  ];
  for (const [kind, deps, flags] of rows) {
    const d = detect(project(pkg(deps)), 5000);
    assert.equal(d.kind, kind, kind);
    assert.deepEqual(d.argv, ['npm', 'run', 'dev', '--', ...flags], kind);
    assert.equal(d.readPort, false, kind);
    assert.equal(d.env.PORT, '5000');
    assert.equal(d.env.BROWSER, 'none');
  }
});

test('a framework that sits on Vite is found by its own name first', () => {
  const d = detect(project(pkg({ next: '15', vite: '6' })), 5000);
  assert.equal(d.kind, 'next');
  assert.equal(detect(project(pkg({ '@sveltejs/kit': '2', vite: '6' })), 5000).kind, 'vite');
});

test('react-scripts takes its port and host from the environment, no words added', () => {
  const d = detect(project(pkg({ 'react-scripts': '5' })), 5000);
  assert.equal(d.kind, 'react-scripts');
  assert.deepEqual(d.argv, ['npm', 'run', 'dev']);
  assert.deepEqual(d.env, { PORT: '5000', HOST: LOCAL, BROWSER: 'none' });
});

test('any other script gets PORT only, and its port is read from its output', () => {
  const d = detect(project(pkg({ express: '4' }, { start: 'node server.js' })), 5000);
  assert.equal(d.kind, 'script');
  assert.deepEqual(d.argv, ['npm', 'run', 'start']);
  assert.equal(d.readPort, true);
  assert.equal(d.env.PORT, '5000');
});

test('the script is dev, else start, else serve; none of them means a question', () => {
  assert.deepEqual(detect(project(pkg({ vite: '6' }, { serve: 'x', start: 'y' })), 5000).argv.slice(0, 3), ['npm', 'run', 'start']);
  assert.deepEqual(detect(project(pkg({ vite: '6' }, { serve: 'x' })), 5000).argv.slice(0, 3), ['npm', 'run', 'serve']);
  assert.equal(detect(project(pkg({ vite: '6' }, { build: 'x' })), 5000), null);
  assert.equal(detect(project({ 'package.json': '{ not json' }), 5000), null);
});

test('the package manager follows the lockfile; only npm needs --', () => {
  const rows = [
    ['pnpm-lock.yaml', ['pnpm', 'run', 'dev', '--port', '5000', '--strictPort', '--host', LOCAL]],
    ['yarn.lock', ['yarn', 'run', 'dev', '--port', '5000', '--strictPort', '--host', LOCAL]],
    ['bun.lock', ['bun', 'run', 'dev', '--port', '5000', '--strictPort', '--host', LOCAL]],
    ['bun.lockb', ['bun', 'run', 'dev', '--port', '5000', '--strictPort', '--host', LOCAL]],
    ['package-lock.json', ['npm', 'run', 'dev', '--', '--port', '5000', '--strictPort', '--host', LOCAL]],
  ];
  for (const [lock, argv] of rows) {
    const d = detect(project({ ...pkg({ vite: '6' }), [lock]: '' }), 5000);
    assert.deepEqual(d.argv, argv, lock);
  }
});

test('Flutter, Laravel and Django', () => {
  const f = detect(project({ 'pubspec.yaml': 'name: shop\nflutter:\n  uses-material-design: true\n' }), 5000);
  assert.equal(f.kind, 'flutter');
  assert.deepEqual(f.argv, ['flutter', 'run', '-d', 'web-server', '--web-hostname', LOCAL, '--web-port', '5000']);
  assert.equal(detect(project({ 'pubspec.yaml': 'name: only_dart\n' }), 5000), null, 'a Dart package without flutter: is not an app');
  const l = detect(project({ artisan: '', 'composer.json': '{}', ...pkg({ vite: '6' }) }), 5000);
  assert.equal(l.kind, 'laravel', 'Laravel also has a package.json: artisan wins');
  assert.deepEqual(l.argv, ['php', 'artisan', 'serve', `--host=${LOCAL}`, '--port=5000']);
  const dj = detect(project({ 'manage.py': '' }), 5000, { platform: 'linux' });
  assert.equal(dj.kind, 'django');
  assert.deepEqual(dj.argv, ['python3', 'manage.py', 'runserver', `${LOCAL}:5000`]);
  const dw = detect(project({ 'manage.py': '' }), 5000, { platform: 'win32' });
  assert.deepEqual(dw.argv, ['python', 'manage.py', 'runserver', `${LOCAL}:5000`], 'Windows has no python3 command: its python is python');
});

test('Django takes the project virtual environment python when there is one', () => {
  const d = detect(project({ 'manage.py': '', '.venv/bin/python': '' }), 5000, { platform: 'linux' });
  assert.equal(d.argv[0], path.join(d.dir, '.venv', 'bin', 'python'));
});

test('a folder that tells nothing is a question', () => {
  assert.equal(detect(project({ 'README.md': 'hi' }), 5000), null);
  assert.equal(detect(path.join(root, 'nothing-here'), 5000), null);
});

test('the words are shown as one line', () => {
  const d = detect(project(pkg({ vite: '6' })), 5000);
  assert.equal(d.text, `npm run dev -- --port 5000 --strictPort --host ${LOCAL}`);
});
