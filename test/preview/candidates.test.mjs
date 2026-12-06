// C1, what can be previewed from a chat (src/preview/candidates.mjs): the session's own folder and its project's
// repositories under code/, only those that can be previewed. Pure: files are read, nothing runs. Made-up names only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('preview-candidates');
test.after(() => box.cleanup());
const { candidates } = await import('../../src/preview/candidates.mjs');
const { idOf } = await import('../../src/preview/runner.mjs');
const { store } = await import('../../src/preview/store.mjs');

const write = (dir, files) => {
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), typeof body === 'string' ? body : JSON.stringify(body));
  }
};
const pkg = (deps, scripts = { dev: 'x' }) => ({ 'package.json': { name: 'x', scripts, dependencies: deps } });
const real = (p) => fs.realpathSync(p);

// The project shop: shop-web (Next.js), shop-admin (Vite), shop-app (Flutter), shop-docs (nothing to start).
const shop = path.join(box.workspace, 'shop');
write(shop, { 'project.json': { repos: [{ dir: 'code/shop-web', url: 'https://example.com/shop-web.git' }] }, 'AGENTS.md': 'x' });
write(path.join(shop, 'code/shop-web'), pkg({ next: '^15' }));
write(path.join(shop, 'code/shop-admin'), pkg({ vite: '^6' }));
write(path.join(shop, 'code/shop-app'), { 'pubspec.yaml': 'name: shop_app\nflutter:\n  uses-material-design: true\n' });
write(path.join(shop, 'code/shop-docs'), { 'README.md': '# docs' });

test('C1: a session in the project lists its previewable repositories, one not previewable absent', () => {
  const c = candidates(shop);
  assert.equal(c.project, real(shop));
  assert.equal(c.show, true);
  assert.deepEqual(c.list.map((x) => x.name), ['shop-web', 'shop-admin', 'shop-app']);
  const web = c.list[0];
  assert.deepEqual(web, { id: idOf(real(path.join(shop, 'code/shop-web'))), dir: real(path.join(shop, 'code/shop-web')), rel: path.join('code', 'shop-web'), name: 'shop-web', kind: 'next', label: 'Next.js', mobile: false });
  assert.equal(c.list[1].label, 'Vite');
  assert.deepEqual([c.list[2].kind, c.list[2].label, c.list[2].mobile], ['flutter', 'Flutter app', true]);
  for (const x of c.list) assert.ok(!Object.hasOwn(x, 'state'), 'pure: no state here');
});

test('C1: a session inside code/shop-web lists itself first and the other repositories of its project', () => {
  const c = candidates(path.join(shop, 'code/shop-web'));
  assert.equal(c.project, real(shop));
  assert.deepEqual(c.list.map((x) => x.rel), ['shop-web', 'shop-admin', 'shop-app'].map((n) => path.join('code', n)));
});

test('C1: a folder that is no project is its own only candidate, or none', () => {
  const lone = path.join(box.workspace, 'lone');
  write(lone, pkg({ vite: '^6' }));
  const c = candidates(lone);
  assert.equal(c.project, real(lone));
  assert.deepEqual(c.list.map((x) => [x.rel, x.label]), [['.', 'Vite']]);
  const bare = path.join(box.workspace, 'bare');
  write(bare, { 'notes.md': 'x' });
  assert.deepEqual(candidates(bare), { project: real(bare), show: false, list: [] });
});

test('C1: a link out of the project is never a candidate, nor a project.json entry that leads out', () => {
  const p = path.join(box.workspace, 'linked');
  const away = path.join(box.root, 'away-web');
  write(away, pkg({ next: '^15' }));
  write(p, { 'project.json': { repos: [{ dir: '../away-web' }, { dir: 'code/../../away-web' }] } });
  fs.mkdirSync(path.join(p, 'code'), { recursive: true });
  fs.symlinkSync(away, path.join(p, 'code/out'));
  write(path.join(p, 'code/in'), pkg({ vite: '^6' }));
  assert.deepEqual(candidates(p).list.map((x) => x.name), ['in']);
});

test('C1: a kept command, a preview block and the labels of each kind; Expo or React Native without web is no web app', () => {
  const p = path.join(box.workspace, 'kinds');
  const rows = {
    cra: [pkg({ 'react-scripts': '5' }, { start: 'x' }), 'Create React App'],
    lara: [{ artisan: 'x', 'composer.json': '{}' }, 'Laravel'],
    dj: [{ 'manage.py': 'x' }, 'Django'],
    plain: [pkg({}, { serve: 'x' }), 'Web app'],
    block: [{ 'project.json': { preview: { run: ['make', 'serve'] } } }, 'Your command'],
    expoweb: [pkg({ expo: '52', 'react-dom': '18', 'react-native-web': '0.19' }, { start: 'expo start' }), 'Expo app'],
    expo: [pkg({ expo: '52' }, { start: 'expo start' }), null],
    rn: [pkg({ 'react-native': '0.76' }, { start: 'react-native start' }), null],
  };
  for (const [name, [files]] of Object.entries(rows)) write(path.join(p, 'code', name), files);
  write(path.join(p, 'code/mine'), { 'notes.md': 'x' });
  store.setCommand(real(path.join(p, 'code/mine')), { run: ['./serve.sh'], port: 'auto' });
  const got = Object.fromEntries(candidates(p).list.map((x) => [x.name, x.label]));
  for (const [name, [, label]] of Object.entries(rows)) assert.equal(got[name] ?? null, label, name);
  assert.equal(got.mine, 'Your command');
  assert.equal(candidates(p).list.find((x) => x.name === 'expoweb').mobile, true);
});

test('C1: show stays on for a folder with a record of Preview or a kept APK, though none can be previewed now', () => {
  const p = path.join(box.workspace, 'gone');
  write(path.join(p, 'code/was'), { 'notes.md': 'x' });
  const was = real(path.join(p, 'code/was'));
  assert.equal(candidates(p).show, false);
  store.put({ id: idOf(was), dir: was, state: 'stopped' });
  const c = candidates(p);
  assert.deepEqual([c.show, c.list.length], [true, 0]);
  store.drop(idOf(was));
  assert.equal(candidates(p).show, false);
  const apk = path.join(box.state, 'previews', 'apk', idOf(was));
  write(apk, { 'apk.json': { name: 'app-debug.apk', at: 1, size: 1 } });
  assert.equal(candidates(p).show, true);
  fs.rmSync(apk, { recursive: true });
  assert.equal(candidates(p, { has: (d) => d === was }).show, true, 'an app on the emulator, told by the caller');
});

test('C1: at most 40 repositories are read from code/', () => {
  const p = path.join(box.workspace, 'many');
  for (let i = 0; i < 45; i++) write(path.join(p, 'code', `r${String(i).padStart(2, '0')}`), pkg({ vite: '^6' }));
  assert.equal(candidates(p).list.length, 40);
});
