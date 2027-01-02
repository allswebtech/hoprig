// The Tools core (src/tools): the catalog, Add with its checked download, Remove, the one-job queue and the routes.
// No real download: the getter is a stand-in that answers with bytes of this test.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { taskkillStandIn } from '../server/taskkill-standin.mjs';

const box = sandbox('tools');
const S = await import('../../src/tools/store.mjs');
const J = await import('../../src/tools/job.mjs');
const { addTool } = await import('../../src/tools/fetch.mjs');
const { saveConfig } = await import('../../src/config.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');
test.after(() => box.cleanup());
// Windows: a stopped job's tree is ended with taskkill, the runner's trap, so a stand-in of the test's own ends the child.
taskkillStandIn(box.root);
// Windows: an archive is unpacked by the system's own tar, started by its full path (unpack.mjs tarCommand).
if (process.platform === 'win32') process.env.HOPRIG_SEAL_REAL = [process.env.HOPRIG_SEAL_REAL, 'tar'].filter(Boolean).join(','); // seal: the system's own tar unpacks the test's tiny archive

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const served = new Map(); // url → bytes
const get = async (url) => {
  const body = served.get(url);
  return body ? { status: 200, headers: { 'content-length': String(body.length) }, body: Readable.from([body]) } : { status: 404, headers: {}, body: Readable.from([]) };
};
function file(name, bytes, extra = {}) {
  const url = `https://files.example.test/${name}`;
  served.set(url, bytes);
  return { name, url, sha256: sha(bytes), size: bytes.length, ...extra };
}
const MODEL = file('model.bin', Buffer.from('the model'), { serve: true });
const TOOL = { id: 'echo', title: 'Echo', does: 'Says it back.', page: 'echo', module: 'echo/index.mjs', version: '1', files: [MODEL] };
const until = async (fn) => {
  for (let i = 0; i < 500; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('it did not happen');
};

test('the shipped catalog is clean, and each page and module it names is a file', () => {
  const tools = S.readCatalog();
  assert.deepEqual(S.catalogProblems(tools), []);
  for (const t of tools) {
    assert.ok(fs.existsSync(new URL(`../../web/tools/${t.page}.js`, import.meta.url)), `${t.id}: web/tools/${t.page}.js`);
    if (t.module) assert.ok(fs.existsSync(new URL(`../../src/tools/${t.module}`, import.meta.url)), `${t.id}: ${t.module}`);
  }
});

test('the catalog check fails on a file with no checksum, an http address and a module outside src/tools', () => {
  const bad = { ...TOOL, module: '../x.mjs', files: [{ name: '../a', url: 'http://x', size: 0 }] };
  const out = S.catalogProblems([bad]).join('\n');
  for (const w of [/module is/, /plain name/, /https/, /sha256/, /size in bytes/]) assert.match(out, w);
});

test('whether this computer can run a tool', () => {
  const sys = { platform: 'linux', arch: 'x64', memory: 4 * 1024 ** 3, has: () => false };
  assert.deepEqual(S.canRun(TOOL, sys), { ok: true });
  assert.match(S.canRun({ needs: { platforms: ['darwin'] } }, sys).why, /system/);
  assert.match(S.canRun({ needs: { arch: ['arm64'] } }, sys).why, /processor/);
  assert.match(S.canRun({ needs: { memoryMB: 8000 } }, sys).why, /8 GB/);
  assert.match(S.canRun({ needs: { commands: ['ffmpeg'] } }, sys).why, /Install ffmpeg/);
  assert.match(S.canRun({ files: [{ platform: 'win32' }] }, sys).why, /no download/);
});

test('add checks the download, unpacks and marks the tool; remove frees it', async () => {
  const src = path.join(box.root, 'pack');
  fs.mkdirSync(path.join(src, 'voice'), { recursive: true });
  fs.writeFileSync(path.join(src, 'voice', 'a.txt'), 'hello');
  execFileSync('tar', ['-czf', path.join(box.root, 'voice.tgz'), '-C', src, 'voice']);
  const tool = { ...TOOL, id: 'packed', setup: true, files: [MODEL, file('voice.tgz', fs.readFileSync(path.join(box.root, 'voice.tgz')), { unpack: { kind: 'tar', top: 'voice', most: 1000 } })] };
  let setupIn = null;
  const done = await addTool(tool, { get, signal: new AbortController().signal, exec: J.exec, setup: async ({ dir }) => { setupIn = dir; } });
  assert.equal(done.version, '1');
  assert.ok(setupIn.endsWith('.new'));
  assert.equal(fs.readFileSync(path.join(S.toolDir('packed'), 'voice', 'a.txt'), 'utf8'), 'hello');
  assert.equal(fs.existsSync(path.join(S.toolDir('packed'), 'voice.tgz')), false, 'the archive is not kept');
  assert.equal(S.installed('packed').version, '1');
  assert.ok(S.remove('packed') >= MODEL.size + 5);
  assert.equal(S.installed('packed'), null);
  assert.equal(fs.existsSync(S.toolDir('packed')), false);
});

test('a download that is not the pinned one leaves nothing', async () => {
  const tool = { ...TOOL, id: 'wrong', files: [{ ...MODEL, sha256: '0'.repeat(64) }] };
  await assert.rejects(addTool(tool, { get, signal: new AbortController().signal }), /sha256/);
  assert.equal(fs.existsSync(S.toolDir('wrong')), false);
  assert.equal(fs.existsSync(`${S.toolDir('wrong')}.new`), false);
});

test('jobs run one at a time, can be stopped, and a program gets no key of this environment', async () => {
  const jobs = J.createJobs();
  let release;
  const gate = new Promise((r) => (release = r));
  const order = [];
  const a = jobs.add('echo', async () => { order.push('a'); await gate; return { text: 'A' }; });
  const b = jobs.add('echo', async () => { order.push('b'); });
  const c = jobs.add('echo', async ({ exec }) => { await exec([process.execPath, '-e', 'setInterval(() => {}, 1000)']); });
  assert.equal(jobs.get(b.id).state, 'waiting');
  assert.equal(jobs.get(b.id).ahead, 1);
  assert.deepEqual(order, ['a']);
  release();
  await until(() => jobs.get(c.id).state === 'running');
  assert.equal(jobs.get(a.id).result.text, 'A');
  jobs.stop(c.id);
  await until(() => jobs.get(c.id).state === 'stopped');
  assert.equal(jobs.busy('echo'), false);
  jobs.close();

  // The rule itself: the test runner's seal adds its own variables to every child, so the child is not asked.
  const kept = J.toolEnv({ PATH: 'p', HOME: 'h', LC_ALL: 'C', ANTHROPIC_API_KEY: 'sk-test-x', GH_TOKEN: 't', HOPRIG_STATE_DIR: 's', NODE_OPTIONS: '-r x' }); // seal: a made-up environment, no program is started with it
  assert.deepEqual(Object.keys(kept), ['PATH', 'HOME', 'LC_ALL']);
  process.env.ANTHROPIC_API_KEY = 'sk-test-not-for-tools';
  const out = await J.exec([process.execPath, '-e', 'process.stdout.write(String(process.env.ANTHROPIC_API_KEY))']);
  delete process.env.ANTHROPIC_API_KEY;
  assert.equal(out.stdout, 'undefined');
  await assert.rejects(J.exec([process.execPath, '-e', 'console.error("no such format"); process.exit(2)']), /no such format/);
});

test('results and uploads older than 24 hours are deleted', () => {
  const dir = path.join(box.root, 'res');
  for (const p of ['old/x', 'new/x', 'in-echo/old', 'in-echo/new']) {
    fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
    fs.writeFileSync(path.join(dir, p), 'x');
  }
  const then = new Date(Date.now() - J.KEEP_MS - 60_000);
  fs.utimesSync(path.join(dir, 'old'), then, then);
  fs.utimesSync(path.join(dir, 'in-echo', 'old'), then, then);
  J.sweep(dir);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['in-echo', 'new']);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'in-echo')), ['new']);
});

test('the routes: add, upload, run, read the result, remove; nothing without the login', async (t) => {
  saveConfig({ server: { passwordHash: await hashPassword('right-password') } });
  const module = {
    check: ({ options }) => {
      if (!['plain', 'loud'].includes(options.style)) throw Object.assign(new Error('unknown style'), { status: 400 });
      return { style: options.style };
    },
    run: async ({ options, input, outDir }) => {
      const words = fs.readFileSync(input, 'utf8');
      fs.writeFileSync(path.join(outDir, 'out.txt'), options.style === 'loud' ? words.toUpperCase() : words);
      return { text: 'done', files: ['out.txt'] };
    },
  };
  const backend = { list: async () => [], capture: async () => '', kind: 'pty', capabilities: {} };
  let loaded = 0;
  const app = createServer({ backend, watch: false, tools: { catalog: [TOOL], get, load: async () => { loaded++; return module; } } });
  const { port } = await app.listen(0, '127.0.0.1');
  t.after(() => app.close());
  const base = `http://127.0.0.1:${port}`;
  const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: '{"password":"right-password"}' });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const ask = (p, body, headers = {}) => fetch(base + p, { method: body === undefined ? 'GET' : 'POST', headers: { Origin: base, Cookie: cookie, 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const json = async (p, body, headers) => {
    const r = await ask(p, body, headers);
    return { status: r.status, json: await r.json() };
  };

  assert.equal((await fetch(`${base}/api/tools`)).status, 401);
  const list = (await json('/api/tools')).json.tools;
  assert.deepEqual([list[0].installed, list[0].size, list[0].runs.ok], [null, MODEL.size, true]);
  assert.equal(loaded, 0, 'listing imports no module');
  assert.equal((await json('/api/tools/echo/run', { options: { style: 'loud' } })).status, 409, 'not added yet');
  assert.equal((await json('/api/tools/echo/upload', 'x', { 'Content-Type': 'application/octet-stream' })).status, 409);
  assert.equal((await ask('/api/tools/echo/files/model.bin')).status, 404);

  assert.deepEqual((await json('/api/tools/echo/add', {})).json, { started: true });
  await until(async () => (await json('/api/tools')).json.tools[0].installed);
  assert.equal(await (await ask('/api/tools/echo/files/model.bin?v=1')).text(), 'the model');
  for (const p of ['/api/tools/echo/files/installed.json', '/api/tools/echo/files/..%2Finstalled.json', '/api/tools/nope/files/model.bin']) {
    assert.ok((await ask(p)).status >= 400, p);
  }

  const up = await json('/api/tools/echo/upload', 'hello', { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent('../../a b.txt') });
  assert.equal(up.status, 200);
  assert.doesNotMatch(up.json.file, /[/\\ ]/);
  assert.equal((await json('/api/tools/echo/run', { options: { style: 'quiet' }, file: up.json.file })).status, 400);
  assert.equal((await json('/api/tools/echo/run', { options: { style: 'loud' }, file: '../installed.json' })).status, 400);
  const job = (await json('/api/tools/echo/run', { options: { style: 'loud' }, file: up.json.file })).json;
  const done = await until(async () => {
    const j = (await json(`/api/tools/jobs/${job.id}`)).json;
    return j.state === 'done' ? j : null;
  });
  assert.deepEqual(done.result, { text: 'done', files: [{ name: 'out.txt', size: 5 }] });
  const got = await ask(`/api/tools/jobs/${job.id}/files/out.txt`);
  assert.match(got.headers.get('content-disposition'), /attachment/);
  assert.equal(await got.text(), 'HELLO');
  assert.equal((await ask(`/api/tools/jobs/${job.id}/files/other.txt`)).status, 404);
  assert.equal((await json('/api/tools/echo/run', { options: { style: 'loud' }, file: up.json.file })).status, 404, 'the upload went with its job');

  assert.ok((await json('/api/tools/echo/remove', {})).json.freed >= MODEL.size);
  assert.equal(S.installed('echo'), null);
});
