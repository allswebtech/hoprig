// Bring into project: a chat's own branch merged into the project folder's branch on this computer, without GitHub.
// Real git in temporary repositories: a clean bring makes one merge commit and touches no remote; a project folder with
// changed files, a clash, and a chat with changes not committed are refused with nothing changed; Undo goes back to the
// commit before only while that merge is the last commit. Then the routes through the real dashboard.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ASK_COMMIT, bring, bringState, gitIn, takeBack } from '../../src/chat/bring.mjs';
import { makeWorktree } from '../../src/chat/worktree.mjs';
import { sandbox } from '../server/helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const run = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8' }).trim();
const write = (dir, name, text) => fs.writeFileSync(path.join(dir, name), text);

/** A project on main with a bare remote it pushed to, and a chat's own worktree with one commit. */
async function setUp(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-bring-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const remote = path.join(root, 'remote.git');
  const proj = path.join(root, 'proj');
  fs.mkdirSync(proj);
  execFileSync('git', ['init', '-q', '--bare', remote]);
  run(proj, 'init', '-q', '-b', 'main');
  run(proj, 'config', 'user.name', 'Tester');
  run(proj, 'config', 'user.email', 'tester@example.com');
  write(proj, 'a.txt', 'one\ntwo\nthree\n');
  write(proj, 'b.txt', 'bee\n');
  run(proj, 'add', '.');
  run(proj, 'commit', '-q', '-m', 'first');
  run(proj, 'remote', 'add', 'origin', remote);
  run(proj, 'push', '-q', 'origin', 'main');
  const w = await makeWorktree(proj);
  assert.ok(!w.why, w.why);
  write(w.dir, 'new.txt', 'from the chat\n');
  run(w.dir, 'add', '.');
  run(w.dir, 'commit', '-q', '-m', 'chat work');
  const calls = [];
  const git = (cwd, args) => {
    calls.push(args.join(' '));
    return gitIn(cwd, args);
  };
  const remoteRefs = () => run(remote, 'for-each-ref');
  return { root, remote, proj, w, git, calls, remoteRefs, refsBefore: remoteRefs() };
}
const snapshot = (dir) => ({ head: run(dir, 'rev-parse', 'HEAD'), status: run(dir, 'status', '--porcelain'), branch: run(dir, 'symbolic-ref', '--short', 'HEAD') });
const noRemote = (s) => {
  assert.deepEqual(s.calls.filter((c) => /\b(push|fetch|pull|remote)\b/.test(c)), [], 'no remote is ever asked or touched');
  assert.equal(s.remoteRefs(), s.refsBefore, 'the remote is as it was');
};

test('a clean bring: one merge commit on the project branch, the chat commit in it, nothing pushed, Undo goes back', async (t) => {
  const s = await setUp(t);
  const before = snapshot(s.proj);
  const state = await bringState(s.w.dir, { git: s.git });
  assert.deepEqual([state.ok, state.branch, state.into, state.commits], [true, s.w.branch, 'main', 1]);
  const r = await bring(s.w.dir, { git: s.git });
  assert.ok(r.ok, r.error);
  assert.deepEqual([r.into, r.branch, r.commits, r.before], ['main', s.w.branch, 1, before.head]);
  assert.equal(run(s.proj, 'rev-parse', 'HEAD'), r.after);
  assert.equal(run(s.proj, 'rev-parse', 'HEAD^1'), before.head, 'the commit before is the merge first parent');
  assert.equal(fs.readFileSync(path.join(s.proj, 'new.txt'), 'utf8'), 'from the chat\n', 'the chat work is in the project folder');
  assert.equal(run(s.proj, 'status', '--porcelain'), '', 'the project folder is clean after it');
  assert.equal(run(s.proj, 'symbolic-ref', '--short', 'HEAD'), 'main');
  noRemote(s);
  // Nothing more to bring now.
  const again = await bringState(s.w.dir, { git: s.git });
  assert.equal(again.ok, false);
  assert.match(again.error, /Nothing to bring/);
  // Undo: back to the commit before, the chat branch and its commit kept.
  const back = await takeBack(s.w.dir, { before: r.before, after: r.after, git: s.git });
  assert.ok(back.ok, back.error);
  assert.equal(run(s.proj, 'rev-parse', 'HEAD'), before.head);
  assert.ok(!fs.existsSync(path.join(s.proj, 'new.txt')));
  assert.equal(run(s.w.dir, 'log', '-1', '--format=%s'), 'chat work', 'the chat branch keeps its work');
  const twice = await takeBack(s.w.dir, { before: r.before, after: r.after, git: s.git });
  assert.equal(twice.ok, false, 'a second Undo finds the merge gone and changes nothing');
  assert.equal(run(s.proj, 'rev-parse', 'HEAD'), before.head);
  noRemote(s);
});

test('a project folder with changed files is refused, named, and nothing changes', async (t) => {
  const s = await setUp(t);
  write(s.proj, 'b.txt', 'mine, not committed\n');
  const before = snapshot(s.proj);
  const r = await bring(s.w.dir, { git: s.git });
  assert.equal(r.ok, false);
  assert.match(r.error, /project folder has changes not committed: b\.txt/);
  assert.deepEqual(snapshot(s.proj), before);
  assert.equal(fs.readFileSync(path.join(s.proj, 'b.txt'), 'utf8'), 'mine, not committed\n');
  assert.ok(!s.calls.some((c) => c.startsWith('merge')), 'no merge was tried');
  noRemote(s);
});

test('a clash is refused and left untouched: the merge taken back, the chat asked to settle it', async (t) => {
  const s = await setUp(t);
  write(s.proj, 'a.txt', 'one\nTWO in main\nthree\n');
  run(s.proj, 'commit', '-q', '-am', 'main changes line two');
  write(s.w.dir, 'a.txt', 'one\nTWO in the chat\nthree\n');
  run(s.w.dir, 'commit', '-q', '-am', 'chat changes line two');
  const before = snapshot(s.proj);
  const r = await bring(s.w.dir, { git: s.git });
  assert.equal(r.ok, false);
  assert.match(r.error, /both changed a\.txt\. Nothing was changed\./);
  assert.match(r.ask, /Merge main into this branch/);
  assert.deepEqual(snapshot(s.proj), before, 'HEAD, branch and files exactly as before');
  assert.equal(fs.readFileSync(path.join(s.proj, 'a.txt'), 'utf8'), 'one\nTWO in main\nthree\n');
  assert.throws(() => run(s.proj, 'rev-parse', '-q', '--verify', 'MERGE_HEAD'), 'no merge is left half done');
  noRemote(s);
});

test('a chat with changes not committed is refused with the message that asks it to commit', async (t) => {
  const s = await setUp(t);
  write(s.w.dir, 'later.txt', 'not committed\n');
  const before = snapshot(s.proj);
  const r = await bring(s.w.dir, { git: s.git });
  assert.equal(r.ok, false);
  assert.match(r.error, /has not committed yet/);
  assert.equal(r.ask, ASK_COMMIT);
  assert.deepEqual(snapshot(s.proj), before);
  // The project folder itself is no branch of its own.
  const self = await bringState(s.proj);
  assert.equal(self.ok, false);
  assert.match(self.error, /project folder itself/);
});

test('the bring routes: GET says what it would do, POST needs the confirmation, then brings it in', { timeout: 60_000, skip: process.platform === 'win32' && 'the stand-ins are POSIX' }, async (t) => {
  const box = sandbox('bringsrv');
  const work = path.join(box.root, 'work');
  fs.mkdirSync(work, { recursive: true });
  const proj = path.join(work, 'proj');
  fs.mkdirSync(proj);
  run(proj, 'init', '-q', '-b', 'main');
  run(proj, 'config', 'user.name', 'Tester');
  run(proj, 'config', 'user.email', 'tester@example.com');
  write(proj, 'a.txt', 'one\n');
  run(proj, 'add', '.');
  run(proj, 'commit', '-q', '-m', 'first');
  const w = await makeWorktree(proj);
  write(w.dir, 'new.txt', 'chat\n');
  run(w.dir, 'add', '.');
  run(w.dir, 'commit', '-q', '-m', 'chat work');
  const { saveConfig } = await import('../../src/config.mjs');
  const { writeProfile } = await import('../../src/profiles.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  const { createServer } = await import('../../src/server/server.mjs');
  saveConfig({ launcher: [process.execPath, path.join(HERE, '..', 'assistant', 'fixtures', 'fake-session.mjs')], server: { backend: 'pty', roots: [work], passwordHash: await hashPassword('pw-for-tests') } });
  writeProfile('sub', { label: 'Main' });
  const app = createServer({ watchTickMs: 300, dashboardFile: false, chat: { command: { command: process.execPath, args: [path.join(HERE, 'fixtures', 'fake-claude.mjs')] }, resolveEnv: async () => ({ ...process.env }), idleMs: 400 } });
  const { port } = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  t.after(async () => {
    await app.close();
    box.cleanup();
  });
  const send = (method, p, body, cookie) => new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request(new URL(p, base), { method, headers: { ...(data ? { 'Content-Type': 'application/json', Origin: base } : {}), ...(cookie ? { Cookie: cookie } : {}) } }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, json: (() => { try { return JSON.parse(text); } catch { return null; } })() }));
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
  const cookie = (await send('POST', '/api/login', { password: 'pw-for-tests' })).headers['set-cookie'][0].split(';')[0];
  const owner = (method, p, body) => send(method, p, body, cookie);
  const id = (await owner('POST', '/api/chats', { dir: w.dir, profile: 'sub' })).json.id;
  const A = `/api/chats/${id}`;
  const state = await owner('GET', `${A}/bring`);
  assert.deepEqual([state.status, state.json.ok, state.json.into, state.json.commits], [200, true, 'main', 1]);
  assert.equal((await owner('POST', `${A}/bring`, {})).status, 400, 'no confirmation: refused');
  assert.equal(run(proj, 'log', '-1', '--format=%s'), 'first', 'nothing brought without it');
  assert.equal((await send('POST', `${A}/bring`, { confirm: true })).status, 401, 'no sign-in');
  const done = await owner('POST', `${A}/bring`, { confirm: true });
  assert.equal(done.status, 200, JSON.stringify(done.json));
  assert.deepEqual([done.json.ok, done.json.commits, done.json.into], [true, 1, 'main']);
  assert.ok(fs.existsSync(path.join(proj, 'new.txt')));
  const nothing = await owner('POST', `${A}/bring`, { confirm: true });
  assert.equal(nothing.status, 409);
  assert.match(nothing.json.error, /Nothing to bring/);
  assert.equal((await owner('POST', `${A}/bring/undo`, { confirm: true, before: 'x', after: 'y' })).status, 409, 'Undo names the bring it takes back');
  const back = await owner('POST', `${A}/bring/undo`, { confirm: true, before: done.json.before, after: done.json.after });
  assert.equal(back.status, 200, JSON.stringify(back.json));
  assert.ok(!fs.existsSync(path.join(proj, 'new.txt')), 'Undo took it back');
});

test('a new file in the project folder that the branch would overwrite: git refuses, nothing changes, the file is kept', async (t) => {
  const s = await setUp(t);
  write(s.proj, 'new.txt', 'my own notes\n');
  const before = snapshot(s.proj);
  const r = await bring(s.w.dir, { git: s.git });
  assert.equal(r.ok, false);
  assert.match(r.error, /^The project folder has new\.txt, which git does not track, and this branch brings its own new\.txt: move it aside first\.$/);
  assert.ok(!s.calls.some((c) => c.startsWith('merge')), 'no merge was tried');
  assert.deepEqual(snapshot(s.proj), before);
  assert.equal(fs.readFileSync(path.join(s.proj, 'new.txt'), 'utf8'), 'my own notes\n');
  noRemote(s);
});

test('a file git ignores in the project folder that the branch brings its own of: refused before any merge, the owner\'s file kept', async (t) => {
  const s = await setUp(t);
  fs.appendFileSync(path.join(s.proj, '.git', 'info', 'exclude'), '.env\n');
  write(s.proj, '.env', 'OWNER=only here\n');
  write(s.w.dir, '.env', 'CHAT=its own\n');
  run(s.w.dir, 'add', '-f', '.env');
  run(s.w.dir, 'commit', '-q', '-m', 'chat tracks .env');
  const before = snapshot(s.proj);
  const state = await bringState(s.w.dir, { git: s.git });
  assert.equal(state.ok, false);
  assert.equal(state.error, 'The project folder has .env, which git does not track, and this branch brings its own .env: move it aside first.');
  const r = await bring(s.w.dir, { git: s.git });
  assert.equal(r.ok, false);
  assert.deepEqual(snapshot(s.proj), before, 'nothing merged');
  assert.equal(fs.readFileSync(path.join(s.proj, '.env'), 'utf8'), 'OWNER=only here\n', 'the owner\'s .env is unchanged');
  assert.ok(!s.calls.some((c) => c.startsWith('merge')), 'no merge was tried');
  noRemote(s);
});
