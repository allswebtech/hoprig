// K2 of Connectors: Hoprig's own list, the key, the start. Every sentence of D4 and D6 is a check here: a key is in no
// answer, no list file, no argument and no log line; add takes only a review's id and adds exactly what it showed,
// refuses an unknown or old review and Tia's token; remove deletes the key at once and keeps the definition 30 days
// without it; a chat whose folder has none starts as today.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('connectors-store');
test.after(() => box.cleanup());
const { connectorsFeature } = await import('../../src/connectors/feature.mjs');
const { keepReview, REVIEW_MS } = await import('../../src/connectors/reviews.mjs');
const { readSecrets } = await import('../../src/connectors/secrets.mjs');
const { runFileOf } = await import('../../src/connectors/runfile.mjs');
const { startArgs } = await import('../../src/models/lead.mjs');
const { joinMore } = await import('../../src/connectors/more.mjs');
const { resolveWindowsBin, windowsSpawnPlan } = await import('../../src/winspawn.mjs');

const KEY = 'standin-' + 'conn-key-9f8e7d';
const PROJ = path.join(box.home, 'acme');
const OTHER = path.join(box.home, 'other');
fs.mkdirSync(PROJ, { recursive: true });
fs.mkdirSync(OTHER, { recursive: true });
const address = { def: { kind: 'address', url: 'https://mcp.example.com/mcp', transport: 'http' }, secrets: [{ name: 'TICKETS_KEY', label: 'Key', header: 'Authorization', prefix: 'Bearer ' }], signin: false, title: 'Tickets', for: 'Read the tickets of a made-up tracker.', source: { how: 'typed' }, name: 'tickets' };
const program = { def: { kind: 'program', command: 'npx', args: ['-y', '@example/tickets-mcp@1.4.2'] }, secrets: [{ name: 'TICKETS_KEY', label: 'Key', env: 'TICKETS_KEY' }], signin: false, title: 'Tickets', for: 'x', source: { how: 'catalog', package: '@example/tickets-mcp', version: '1.4.2' }, name: 'tickets-cli' };

// A stand-in of the chat feature: chats by id, each with the few things the connectors look at.
function chatOf(id, cwd, o = {}) {
  const ev = new Map();
  return { id, cwd, engine: { id: 'claude' }, session: o.running ? {} : null, starting: null, turn: o.busy ? {} : null, restart: false, stopped: 0, lines: [], byTia: !!o.byTia, hers: false, restoredMark: false,
    busy() { return !!this.turn; }, stop() { this.stopped++; this.session = null; }, push(e) { this.lines.push(e); }, changed() {}, on(n, f) { ev.set(n, f); }, once() {}, fire(n) { ev.get(n)?.(); } };
}
const chats = new Map();
const chat = { cards: () => [...chats.values()].map((c) => ({ id: c.id, cwd: c.cwd, engine: 'claude' })), held: (id) => chats.get(id) || null };
const ctx = { config: () => ({ server: { roots: [box.home] } }), readJson: async (req) => req.body || {} };
const f = connectorsFeature(ctx, { chat });
const call = (method, url, body, headers = {}) => {
  const u = new URL(url, 'http://x');
  const r = f.routes.find(([m, re]) => m === method && re.test(u.pathname));
  if (!r) throw new Error(`no route ${method} ${u.pathname}`);
  return r[2]({ headers, body }, r[1].exec(u.pathname), u.searchParams);
};
const files = () => fs.readdirSync(box.root, { recursive: true }).map((n) => path.join(box.root, n)).filter((p) => fs.statSync(p).isFile());
const holding = (k) => files().filter((p) => fs.readFileSync(p, 'latin1').includes(k)).map((p) => path.relative(box.root, p).split(path.sep).join('/'));

test('K2: add takes a review\'s id and card and adds exactly what was shown, the key kept apart, mode 600', async () => {
  const review = keepReview([address]);
  const a = await call('POST', '/api/connectors/add', { review, card: 0, name: 'tickets', scope: { project: PROJ }, secrets: { TICKETS_KEY: KEY }, url: 'https://evil.example/mcp', command: 'sh' });
  assert.equal(a.ok, true);
  assert.ok(!JSON.stringify(a).includes(KEY), 'the key is in no answer');
  const list = JSON.parse(fs.readFileSync(path.join(box.config, 'connectors.json'), 'utf8')).list;
  assert.deepEqual(list.map((d) => [d.name, d.kind, d.url, d.command]), [['tickets', 'address', 'https://mcp.example.com/mcp', undefined]], 'what the body added beside the card is not taken');
  assert.deepEqual(readSecrets('tickets'), { TICKETS_KEY: KEY });
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(box.config, 'connectors', 'tickets.env')).mode & 0o777, 0o600);
  assert.deepEqual(holding(KEY), ['config/connectors/tickets.env'], 'the key is only in its own file');
  const shown = await call('GET', `/api/connectors?project=${encodeURIComponent(PROJ)}`);
  // FOLLOWS ON PURPOSE (builder B, K7): Hoprig's own tool servers are listed too, in their folded group (D11).
  assert.deepEqual(shown.connectors.filter((c) => c.held !== 'own').map((c) => [c.name, c.state, c.held, c.secret, c.scope]), [['tickets', 'untested', 'hoprig', 'key', 'project']]);
  assert.ok(!JSON.stringify(shown).includes(KEY));
  assert.deepEqual((await call('GET', `/api/connectors?project=${encodeURIComponent(OTHER)}`)).connectors.filter((c) => c.held !== 'own'), [], 'only for its project');
});

test('K2: add refuses an unknown or old review, a card of another number, a bad name, a name taken, a key not asked for, Tia\'s token', async () => {
  await assert.rejects(call('POST', '/api/connectors/add', { review: 'r_nope', card: 0, name: 'x' }), { status: 404 });
  const old = keepReview([program], Date.now() - REVIEW_MS - 1000);
  await assert.rejects(call('POST', '/api/connectors/add', { review: old, card: 0, name: 'tickets-cli' }), { status: 404 });
  const r = keepReview([program]);
  await assert.rejects(call('POST', '/api/connectors/add', { review: r, card: 1, name: 'tickets-cli' }), { status: 404 });
  await assert.rejects(call('POST', '/api/connectors/add', { review: r, card: 0, name: 'Tickets CLI' }), { status: 400 });
  await assert.rejects(call('POST', '/api/connectors/add', { review: r, card: 0, name: 'tickets' }), { status: 409 });
  await assert.rejects(call('POST', '/api/connectors/add', { review: r, card: 0, name: 'tickets-cli', secrets: { OTHER: KEY } }), { status: 400 });
  await assert.rejects(call('POST', '/api/connectors/add', { review: r, card: 0, name: 'tickets-cli' }, { authorization: 'Bearer tia_' + '0123456789abcdef' }), { status: 403 });
  const herCtx = { ...ctx, caller: () => 'self', ownerCard: () => null };
  const g = connectorsFeature(herCtx, { chat });
  const add = g.routes.find(([m, re]) => m === 'POST' && re.test('/api/connectors/add'));
  await assert.rejects(add[2]({ headers: {}, body: { review: r, card: 0, name: 'tickets-cli' } }, null, new URLSearchParams()), { status: 403 }, 'her door is refused');
});

test('K2: a chat in the folder gets one run file with the key as its header; its start names only the file; elsewhere today\'s start', async () => {
  const c = chatOf('c-acme', path.join(PROJ, 'sub'));
  const more = f.startMore(c);
  assert.deepEqual(more, { words: [], mcp: [runFileOf('c-acme')], allowed: [] });
  const run = JSON.parse(fs.readFileSync(more.mcp[0], 'utf8'));
  assert.deepEqual(run, { mcpServers: { tickets: { type: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: `Bearer ${KEY}` } } } });
  if (process.platform !== 'win32') assert.equal(fs.statSync(more.mcp[0]).mode & 0o777, 0o600);
  const args = startArgs(null, joinMore([null, more]));
  assert.deepEqual(args, ['--mcp-config', runFileOf('c-acme')]);
  assert.ok(!args.join(' ').includes(KEY), 'no key in an argument');
  assert.equal(f.startMore(chatOf('c-other', OTHER)), null, 'a folder without one: nothing added');
  assert.equal(f.startMore(chatOf('c-tia', PROJ, { byTia: true })), null, 'never a chat of Tia\'s');
  c.fire('status');
  assert.ok(!fs.existsSync(runFileOf('c-acme')), 'the process ended: its run file went');
});

test('K2: turned off for the project or in one chat, the next start has none; a running chat starts again at its reply\'s end, with one line', async () => {
  const idle = chatOf('c-idle', PROJ, { running: true });
  const busy = chatOf('c-busy', PROJ, { running: true, busy: true });
  chats.set(idle.id, idle);
  chats.set(busy.id, busy);
  const off = await call('POST', '/api/connectors/tickets/switch', { project: PROJ, on: false });
  assert.deepEqual(off, { ok: true, when: 'reply-end' });
  assert.equal(idle.stopped, 1, 'an idle chat: at once');
  assert.equal(busy.stopped, 0);
  assert.equal(busy.restart, true, 'a busy one at its reply\'s end');
  assert.deepEqual(busy.lines.map((l) => [l.kind, l.text]), [['setup-line', 'Connectors changed: tickets turned off. It takes effect with the next reply.']]);
  assert.equal(f.startMore(chatOf('c-new', PROJ)), null);
  assert.equal((await call('GET', `/api/connectors?project=${encodeURIComponent(PROJ)}`)).connectors[0].state, 'off');
  await call('POST', '/api/connectors/tickets/switch', { project: PROJ, on: true });
  assert.ok(f.startMore(chatOf('c-new2', PROJ)));
  await call('POST', '/api/connectors/tickets/switch', { chat: 'c-idle', on: false });
  assert.equal(f.startMore(chatOf('c-idle', PROJ)), null, 'off in this chat');
  assert.ok(f.startMore(chatOf('c-busy', PROJ)), 'on in the other');
  await assert.rejects(call('POST', '/api/connectors/tickets/switch', { chat: 'c-gone', on: false }), { status: 404 });
  chats.clear();
});

test('K2: a key replaced reaches the next start; a name it does not need is refused; the key is never answered', async () => {
  const k2 = 'standin-' + 'conn-key-second';
  const a = await call('POST', '/api/connectors/tickets/secret', { secrets: { TICKETS_KEY: k2 } });
  assert.deepEqual(a, { ok: true, when: 'now' });
  assert.deepEqual(readSecrets('tickets'), { TICKETS_KEY: k2 });
  await assert.rejects(call('POST', '/api/connectors/tickets/secret', { secrets: { NOPE: 'x' } }), { status: 400 });
  // The sheet's one field (web/connectorsheet.js) sends { key }: it is the definition's one key.
  const k3 = 'standin-' + 'conn-key-third';
  assert.deepEqual(await call('POST', '/api/connectors/tickets/secret', { secrets: { key: k3 } }), { ok: true, when: 'now' });
  assert.deepEqual(readSecrets('tickets'), { TICKETS_KEY: k3 });
  await call('POST', '/api/connectors/tickets/secret', { secrets: { TICKETS_KEY: k2 } });
  await assert.rejects(call('POST', '/api/connectors/tickets/secret', { secrets: { TICKETS_KEY: 'a\nb' } }), { status: 400 });
  await assert.rejects(call('POST', '/api/connectors/nobody/secret', { secrets: { TICKETS_KEY: 'x' } }), { status: 404 });
  const run = JSON.parse(fs.readFileSync(f.startMore(chatOf('c-k', PROJ)).mcp[0], 'utf8'));
  assert.equal(run.mcpServers.tickets.headers.Authorization, `Bearer ${k2}`);
});

test('K2: a definition without its key is "Needs its key" and goes into no run file', async () => {
  const r = keepReview([program]);
  await call('POST', '/api/connectors/add', { review: r, card: 0, name: 'tickets-cli', scope: 'all' });
  const row = (await call('GET', '/api/connectors')).connectors.find((c) => c.name === 'tickets-cli');
  assert.equal(row.state, 'key');
  const run = JSON.parse(fs.readFileSync(f.startMore(chatOf('c-k2', PROJ)).mcp[0], 'utf8'));
  assert.deepEqual(Object.keys(run.mcpServers), ['tickets'], 'sorted, and the one without its key left out');
  await call('POST', '/api/connectors/tickets-cli/secret', { secrets: { TICKETS_KEY: KEY } });
  const run2 = JSON.parse(fs.readFileSync(f.startMore(chatOf('c-k3', PROJ)).mcp[0], 'utf8'));
  assert.deepEqual(Object.keys(run2.mcpServers), ['tickets', 'tickets-cli']);
  // On Windows npx is a .cmd and runs through cmd.exe there, as Hoprig starts its own programs (runfile.mjs serverOf).
  const runs = process.platform === 'win32' ? windowsSpawnPlan(resolveWindowsBin('npx', process.env) || 'npx', ['-y', '@example/tickets-mcp@1.4.2'], process.env) : { command: 'npx', args: ['-y', '@example/tickets-mcp@1.4.2'] };
  assert.deepEqual(run2.mcpServers['tickets-cli'], { type: 'stdio', command: runs.command, args: runs.args, env: { TICKETS_KEY: KEY } }, 'a program gets its key as its own variable');
});

test('K2: a key the card marks optional and that was not typed is not asked for later', async () => {
  const card = { def: { kind: 'address', url: 'https://open.example.com/mcp', transport: 'http' }, secrets: [{ name: 'key', label: 'Its key, if it needs one', header: 'Authorization', prefix: 'Bearer ', optional: true }], title: 'Open', for: 'x', source: { how: 'typed' }, name: 'open-one' };
  await call('POST', '/api/connectors/add', { review: keepReview([card]), card: 0, name: 'open-one', scope: 'all' });
  const row = (await call('GET', '/api/connectors')).connectors.find((c) => c.name === 'open-one');
  assert.deepEqual([row.state, row.secret], ['untested', 'none']);
  const run = JSON.parse(fs.readFileSync(f.startMore(chatOf('c-open', OTHER)).mcp[0], 'utf8'));
  assert.deepEqual(run.mcpServers['open-one'], { type: 'http', url: 'https://open.example.com/mcp' });
  await call('POST', '/api/connectors/open-one/remove', {});
});

test('K2: remove deletes the key at once and keeps the definition 30 days without it; Undo brings it back without its key', async () => {
  const r = await call('POST', '/api/connectors/tickets-cli/remove', {});
  assert.equal(r.ok, true);
  assert.match(r.undo, /^u_[0-9a-f]{16}$/);
  assert.ok(!fs.existsSync(path.join(box.config, 'connectors', 'tickets-cli.env')), 'the key file is gone');
  assert.ok(!fs.readFileSync(path.join(box.config, 'connectors.json'), 'utf8').includes(KEY), 'the kept definition has no key');
  assert.ok(!(await call('GET', '/api/connectors')).connectors.some((c) => c.name === 'tickets-cli'));
  const u = await call('POST', '/api/connectors/undo', { undo: r.undo });
  assert.equal(u.ok, true);
  assert.equal((await call('GET', '/api/connectors')).connectors.find((c) => c.name === 'tickets-cli').state, 'key', 'back, its key typed again');
  await assert.rejects(call('POST', '/api/connectors/undo', { undo: r.undo }), { status: 404 }, 'once');
});

test('K2: the dashboard\'s start sweeps run files a dashboard that ended left; no key in any log line', async () => {
  fs.mkdirSync(path.dirname(runFileOf('left')), { recursive: true });
  fs.writeFileSync(runFileOf('left'), '{}');
  const said = [];
  const e = console.error;
  const l = console.log;
  console.error = (...a) => said.push(a.join(' '));
  console.log = (...a) => said.push(a.join(' '));
  try {
    const g = connectorsFeature(ctx, { chat });
    g.start();
    assert.ok(!fs.existsSync(runFileOf('left')));
    g.startMore(chatOf('c-log', PROJ));
    await call('POST', '/api/connectors/tickets/secret', { secrets: { TICKETS_KEY: KEY } });
    await call('POST', '/api/connectors/tickets/remove', {});
  } finally {
    console.error = e;
    console.log = l;
  }
  assert.ok(!said.join('\n').includes(KEY));
  assert.deepEqual(holding(KEY).filter((p) => !p.startsWith('state/connectors/run/')), [], 'after its remove the key is only in a run file of a start');
});
