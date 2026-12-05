// K6 of Connectors, the presses on one the tools hold. D3: a project's .mcp.json entry gets into a chat's run file
// only after his yes, pinned to what he saw, and waits again when the file changed it; Remove of one Claude Code
// holds is `claude mcp remove <name> --scope <its scope>` and nothing else touches its file; a project's file is never
// written (his yes is taken back); Move copies it with its key into Hoprig's list, then removes the tool's own.
// Every example is made up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('connectors-move');
test.after(() => box.cleanup());
const { connectorsFeature } = await import('../../src/connectors/feature.mjs');
const { readSecrets } = await import('../../src/connectors/secrets.mjs');
const { getDef } = await import('../../src/connectors/store.mjs');

const KEY = 'mv_' + 'Qz8Lw2Rx7Vn4Kp1Mb6Hj3T';
const project = path.join(box.home, 'acme');
fs.mkdirSync(project, { recursive: true });
const claudeFile = path.join(box.home, 'claude.json');
const write = (f, v) => fs.writeFileSync(f, JSON.stringify(v));
write(claudeFile, { mcpServers: { tickets: { type: 'stdio', command: 'npx', args: ['-y', '@example/tickets-mcp@1.4.2'], env: { TICKETS_KEY: KEY } } }, projects: { [project]: { mcpServers: { tracker: { type: 'http', url: 'https://mcp.example.com/tracker', headers: { Authorization: `Bearer ${KEY}` } } } } } });
const mcpJson = path.join(project, '.mcp.json');
write(mcpJson, { mcpServers: { shared: { command: 'npx', args: ['-y', '@example/shared-mcp@1.0.0'] } } });
const places = { claudeFile, claudeSettings: path.join(box.home, 'none.json'), opencodeDir: path.join(box.home, 'none') };

const calls = [];
const tool = { run: async (bin, args, o) => (calls.push([bin, ...args, o.cwd]), { code: 0, stderr: '' }) };
const chat = { cards: () => [], held: () => null };
const ctx = { config: () => ({ server: { roots: [box.home] } }), readJson: async (req) => req.body || {}, caller: () => 'page' };
const f = connectorsFeature(ctx, { chat, places, tool });
const call = async (method, url, body) => {
  const u = new URL(url, 'http://x');
  const r = f.routes.find(([m, re]) => m === method && re.test(u.pathname));
  assert.ok(r, `${method} ${u.pathname}`);
  return r[2]({ headers: {}, body }, r[1].exec(u.pathname), u.searchParams);
};
// The yes is given on its card (must-fix 1): review the entry, then Allow with that card. Followed on purpose.
const allowIt = async (name, project) => {
  const r = await call('POST', '/api/connectors/review', { from: 'outside', name, project });
  return call('POST', `/api/connectors/${name}/allow`, { project, review: r.review, card: r.cards[0].id });
};
const chatAt = (id, cwd) => ({ id, cwd, engine: { id: 'claude' }, session: null, starting: null, byTia: false, hers: false, restoredMark: false, on() {} });
const runServers = (c) => {
  const more = f.startMore(c);
  // A folder's entry that waits gives a start with it disabled and no run file (waiting.test.mjs): followed on purpose.
  return more && more.mcp.length ? Object.keys(JSON.parse(fs.readFileSync(more.mcp[0], 'utf8')).mcpServers) : [];
};

test('K6 (D3): a project\'s entry reaches a chat\'s run file only after his yes, and not after the file changed it', async () => {
  assert.deepEqual(runServers(chatAt('c1', project)), [], 'waiting for his yes: not given');
  assert.deepEqual(f.startMore(chatAt('c1b', project)).settings, { disabledMcpjsonServers: ['shared'] }, 'and kept from starting');
  await allowIt('shared', project);
  assert.deepEqual(runServers(chatAt('c2', project)), ['shared']);
  write(mcpJson, { mcpServers: { shared: { command: 'npx', args: ['-y', '@example/shared-mcp@2.0.0'] } } });
  assert.deepEqual(runServers(chatAt('c3', project)), [], 'changed in the file: waiting again');
  const list = await call('GET', `/api/connectors?project=${encodeURIComponent(project)}`);
  assert.deepEqual(list.connectors.filter((c) => c.name === 'shared').map((c) => [c.state, c.changed]), [['waiting', true]]);
  await allowIt('shared', project);
  assert.deepEqual(runServers(chatAt('c4', project)), ['shared']);
  await call('POST', '/api/connectors/shared/allow', { project, on: false });
  assert.deepEqual(runServers(chatAt('c5', project)), [], 'his yes taken back');
  await assert.rejects(call('POST', '/api/connectors/tickets/allow', { project }), { status: 409 }, 'only a project\'s file waits for a yes');
});

test('K6: Remove of a project\'s entry writes no file; of one Claude Code holds, `claude mcp remove` in its scope', async () => {
  const before = fs.readFileSync(mcpJson, 'utf8');
  await allowIt('shared', project);
  const r = await call('POST', '/api/connectors/shared/remove', { project });
  assert.match(r.note, /^This one is in the project's file \.mcp\.json, which belongs to the project\./);
  assert.equal(fs.readFileSync(mcpJson, 'utf8'), before, 'the project\'s file is never written');
  assert.deepEqual(runServers(chatAt('c6', project)), [], 'his yes was taken back');
  const cj = fs.readFileSync(claudeFile, 'utf8');
  assert.deepEqual(await call('POST', '/api/connectors/tickets/remove', {}), { ok: true, undo: null, when: 'now' });
  assert.deepEqual(calls.pop().slice(0, 6), ['claude', 'mcp', 'remove', 'tickets', '--scope', 'user']);
  assert.equal(fs.readFileSync(claudeFile, 'utf8'), cj, 'Hoprig itself never edits Claude Code\'s file');
  await assert.rejects(call('POST', '/api/connectors/nobody/remove', {}), { status: 404 });
});

test('K6: Move copies it with its key into Hoprig\'s list, then `claude mcp remove`; a name Hoprig holds is refused', async () => {
  const m = await call('POST', '/api/connectors/tracker/move', { project });
  assert.deepEqual([m.ok, m.removed], [true, true]);
  assert.deepEqual(calls.pop(), ['claude', 'mcp', 'remove', 'tracker', '--scope', 'local', project]);
  const d = getDef('tracker');
  assert.deepEqual([d.kind, d.url, d.scope, d.source.how, d.secrets], ['address', 'https://mcp.example.com/tracker', { project }, 'claude-local', [{ name: 'Authorization', header: 'Authorization', prefix: 'Bearer ' }]]);
  assert.deepEqual(readSecrets('tracker'), { Authorization: KEY }, 'its key, without the Bearer word, in Hoprig\'s key file');
  assert.ok(!JSON.stringify(m).includes(KEY), 'no key in the answer');
  await assert.rejects(call('POST', '/api/connectors/tracker/move', { project }), { status: 409 }, 'Claude Code still lists it here (the stand-in removed nothing): Hoprig\'s name wins');
  await assert.rejects(call('POST', '/api/connectors/shared/move', { project }), { status: 409 }, 'a project\'s file is not moved');
});
