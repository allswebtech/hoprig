// Connectors K11: Add connector (web/connectoradd.js): the three ways of one's own, the review card "Add <name>?" in
// its words, the key field (a password field, cleared after sending, never in the address or the page's kept state),
// the name's check, Copy its config and Copy to another computer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { byClass, texts } from '../chat/fakedom.mjs';

globalThis.localStorage ??= { getItem: () => null, setItem() {} };
globalThis.location ??= { hostname: '127.0.0.1', pathname: '/', hash: '', origin: 'http://127.0.0.1' };
const sent = [];
globalThis.fetch = async (u, o = {}) => {
  sent.push({ u: String(u), body: o.body ? JSON.parse(o.body) : undefined });
  return { status: 200, ok: true, json: async () => ({ ok: true }) };
};
const add = await import('../../web/connectoradd.js');
const source = fs.readFileSync(new URL('../../web/connectoradd.js', import.meta.url), 'utf8');

const program = { id: 'k1', name: 'tickets', title: 'tickets', for: 'Read the tickets of a made-up tracker.', kind: 'program', runs: { command: 'npx -y @example/tickets-mcp@1.4.2' },
  package: { registry: 'npm', name: '@example/tickets-mcp', version: '1.4.2', repo: 'github.com/example/tickets-mcp' }, pinned: true, needs: 'key',
  secrets: [{ name: 'TICKETS_KEY', label: 'Key', where: 'https://tickets.example.com/keys' }], source: { how: 'typed' } };
const address = { id: 'k2', name: 'tickets-web', kind: 'address', runs: { address: 'https://mcp.example.com/tickets' }, needs: 'signin', secrets: [], source: { how: 'catalog' } };

test('K11: the review card says what will run, from where, at which version, and what it can do', () => {
  const parts = Object.fromEntries(add.reviewParts(program).map(([k, ...v]) => [k, v]));
  assert.deepEqual(Object.keys(parts), ['What it does', 'What will run', 'What it needs']);
  assert.deepEqual(parts['What will run'], ['npx -y @example/tickets-mcp@1.4.2', 'It runs as you, with what the coding tool can read. It starts with every chat that uses it and can do what you can: read files, use the network, start programs.',
    'The program is downloaded from npm: @example/tickets-mcp, version 1.4.2 (github.com/example/tickets-mcp). Hoprig keeps this version; a newer one is never taken by itself.']);
  assert.deepEqual(parts['What it needs'], [], 'a key: its field says it');
  assert.equal(add.packageWords({ ...program, pinned: false }), 'This command takes the newest version at every start, so what runs can change without you seeing it. Add a version (name@1.4.2) to keep it fixed.');
  const web = Object.fromEntries(add.reviewParts(address).map(([k, ...v]) => [k, v]));
  assert.deepEqual(web['What is called'], ['https://mcp.example.com/tickets', 'Your coding tool sends this service what a task needs. It runs on someone else\'s computers and cannot read this computer by itself.']);
  assert.deepEqual(web['What it needs'], ['A sign-in: after adding, press Sign in.']);
  assert.ok(add.reviewParts({ ...address, plain: true })[0].includes('This address is not encrypted: anyone on the way can read what is sent, the key too.'));
  assert.deepEqual(add.reviewParts({ ...address, needs: 'none' }).at(-1), ['What it needs', 'Nothing.']);
});

test('K11: the name is checked: its letters, its length, a name the coding tool holds already', () => {
  assert.equal(add.nameCheck('tickets', program), '');
  assert.equal(add.nameCheck('Tickets', program), 'A name of a-z, 0-9, hyphen, 32 at most: it is part of every tool\'s name.');
  assert.equal(add.nameCheck('a'.repeat(33), program), 'A name of a-z, 0-9, hyphen, 32 at most: it is part of every tool\'s name.');
  assert.equal(add.nameCheck('tickets', { ...program, taken: 'tickets' }), 'A connector named tickets is already set up in Claude Code itself.');
});

test('K11: the key is a password field, sent once with the review\'s id, then cleared; Add sends exactly the card shown', async () => {
  const key = 'made-up-' + 'value-7';
  let added = null;
  const el = add.reviewBody('rev-1', program, { project: '/w/acme', projectName: 'acme', values: new Map([['TICKETS_KEY', key]]), added: (n) => (added = n), close() {} });
  const field = el.querySelectorAll('input').find((i) => i.attrs.type === 'password');
  assert.ok(field, 'a password field');
  assert.equal(field.value, key, 'the key typed in step 1 is in the card\'s field');
  const all = texts(el).join(' ');
  for (const w of ['What it does', 'What will run', 'What it needs', 'For', 'Name', 'Every project', 'Only acme', add.KEY_WORDS, 'Where to get it', 'Add', 'Cancel']) assert.ok(all.includes(w), w);
  const addBtn = el.querySelectorAll('button').find((b) => texts(b).join('') === 'Add');
  sent.length = 0;
  await addBtn.listeners.click();
  assert.equal(added, 'tickets');
  assert.deepEqual(sent.map((s) => [s.u, s.body]), [['/api/connectors/add', { review: 'rev-1', card: 'k1', name: 'tickets', scope: 'all', secrets: { TICKETS_KEY: key } }]]);
  assert.equal(field.value, '', 'cleared after sending');
});

test('K11: no key typed: Add says so and sends nothing; a registry result says it was not reviewed', async () => {
  const el = add.reviewBody('rev-2', program, { project: null, values: new Map(), added() {}, close() {} });
  sent.length = 0;
  await el.querySelectorAll('button').find((b) => texts(b).join('') === 'Add').listeners.click();
  assert.equal(sent.length, 0);
  assert.ok(texts(el).join(' ').includes('Type its key first.'));
  assert.ok(texts(add.reviewBody('r', { ...address, source: { how: 'registry' } }, { values: new Map(), added() {}, close() {} })).join(' ').includes('Not reviewed for Hoprig\'s list.'));
});

test('K11: the three ways of one\'s own send to the review; a pasted text is cleared at once; a key is never sent to it', async () => {
  const bodies = [];
  const el = add.ownWays(async (b, values) => bodies.push([b, values && [...values.keys()]]));
  assert.deepEqual(byClass(el, 'cn-way').map((d) => texts(d.children[0]).join('')), ['From an address', 'From a command', 'Paste a config']);
  const all = texts(el).join(' ');
  for (const w of [add.COMMAND_HINT, add.PASTE_HINT, 'https://… and, if it needs one, its key']) assert.ok(all.includes(w), w);
  const ways = byClass(el, 'cn-way');
  const review = (d) => d.querySelectorAll('button').find((b) => texts(b).join('') === 'Review').listeners.click();
  ways[0].querySelector('input').value = ' https://mcp.example.com/t ';
  await review(ways[0]);
  ways[1].querySelector('input').value = 'npx -y @example/tickets-mcp@1.4.2';
  ways[1].querySelectorAll('button').find((b) => texts(b).join('') === 'A key it needs').listeners.click();
  const [n, v] = byClass(ways[1], 'cn-envrow')[0].children;
  n.value = 'TICKETS_KEY';
  v.value = 'made-up-' + 'value-8';
  await review(ways[1]);
  assert.equal(v.value, '', 'the value is taken out of the field');
  const area = ways[2].querySelector('textarea');
  area.value = '{"mcpServers":{"tickets":{"command":"npx"}}}';
  await review(ways[2]);
  assert.equal(area.value, '', 'the pasted text is cleared at once');
  assert.deepEqual(bodies.map(([b]) => b), [{ from: 'address', address: 'https://mcp.example.com/t' }, { from: 'command', line: 'npx -y @example/tickets-mcp@1.4.2', env: ['TICKETS_KEY'] }, { from: 'paste', text: '{"mcpServers":{"tickets":{"command":"npx"}}}' }]);
  assert.deepEqual(bodies[1][1], ['TICKETS_KEY'], 'held for the card');
  assert.ok(!JSON.stringify(bodies.map(([b]) => b)).includes('value-8'), 'a key never goes to the review');
});

test('K11: the key never goes into the address, the page\'s kept state or a log', () => {
  assert.doesNotMatch(source, /prefs\.set|localStorage|sessionStorage|history\.(push|replace)State|location\.(hash|replace)|console\./);
  assert.equal(add.COPIED, 'Copied, without its key.');
  assert.equal(add.COPY_THERE, 'Its key is not copied: type it there once.');
});

test('must-fix 1: a card to allow says what will run and posts /allow with its review and card; no name, no Add', async () => {
  const card = { id: 0, name: 'shared', title: 'shared', kind: 'program', runs: { command: 'node tickets-server.mjs' }, needs: 'none', secrets: [], source: { how: 'project-file' }, allow: true, taken: 'shared' };
  let done = null;
  const el = add.reviewBody('rev-9', card, { project: '/w/acme', projectName: 'acme', added: (n) => (done = n), close() {} });
  const words = texts(el).join(' ');
  assert.ok(words.includes('What will run') && words.includes('node tickets-server.mjs'));
  assert.ok(!el.querySelectorAll('button').some((b) => texts(b).join('') === 'Add'), 'no Add');
  assert.ok(!el.querySelectorAll('input').some((i) => i.attrs['aria-label'] === 'Name'), 'no name to type');
  sent.length = 0;
  await el.querySelectorAll('button').find((b) => texts(b).join('') === 'Allow').listeners.click();
  assert.deepEqual(sent.map((s) => [s.u, s.body]), [['/api/connectors/shared/allow', { project: '/w/acme', review: 'rev-9', card: 0 }]]);
  assert.equal(done, 'shared');
});
