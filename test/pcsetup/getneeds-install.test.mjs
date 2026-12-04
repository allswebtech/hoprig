// PROJECTS-11 on the page: Get's Done step offers the install the project's page offers (the same route, the same
// words), so nobody has to find it elsewhere; a project with nothing to install shows nothing of it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { byClass, texts } from '../chat/fakedom.mjs';

const posts = [];
let projects = { workspaces: [], repos: [{ id: 'tools', rel: 'tools', ok: true, installs: ['npm install'] }, { id: 'plain', rel: 'plain', ok: true, installs: [] }] };
globalThis.fetch = async (u, o = {}) => {
  const p = String(u);
  const reply = (status, body) => ({ status, ok: status < 400, json: async () => body });
  if (p === '/api/pcsetup/project/needs') return reply(200, { lines: [] });
  if (p === '/api/pcsetup/projects') return reply(200, projects);
  if (p === '/api/pcsetup/install') return (posts.push(JSON.parse(o.body)), reply(200, { started: true }));
  if (p.startsWith('/api/pcsetup/job')) return reply(200, { kind: 'install', running: false, lines: ['→ npm install in tools'], next: 1, result: { ok: true } });
  return reply(404, { error: 'no such route' });
};
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms) => realTimeout(fn, Math.min(ms, 5));
const settle = () => new Promise((r) => realTimeout(r, 40));
const { needsAfterGet } = await import('../../web/getneeds.js');

test('PROJECTS-11: the Done step of Get offers the install, and the press installs it', async () => {
  const box = needsAfterGet('tools');
  await settle();
  assert.match(texts(box).join(' '), /Get installs nothing: its dependencies are not installed yet\./);
  const b = byClass(box, 'btn');
  assert.equal(b.length, 1);
  assert.equal(texts(b[0]).join(''), 'Install what it needs (npm install)');
  await b[0].listeners.click({ currentTarget: b[0] });
  await settle();
  assert.deepEqual(posts, [{ dir: 'tools' }]);
  assert.match(texts(box).join(' '), /Installed\./);
  assert.doesNotMatch(texts(box).join(' '), /not installed yet/, 'nothing false once it is installed');
  assert.equal(byClass(box, 'btn').length, 0, 'no button for what is done');
});

test('PROJECTS-11: nothing to install: nothing of it is shown', async () => {
  const box = needsAfterGet('plain');
  await settle();
  assert.equal(byClass(box, 'btn').length, 0);
  assert.equal(texts(box).join('').trim(), '');
});

test('PROJECTS-11: a project with code repositories: each one that needs it, by its own folder', async () => {
  projects = { workspaces: [{ id: 'acme', name: 'acme', repos: [{ rel: '.', ok: true, installs: [] }, { rel: 'code/acme-app', ok: true, installs: ['npm ci'] }] }], repos: [] };
  const box = needsAfterGet('acme');
  await settle();
  const b = byClass(box, 'btn');
  assert.deepEqual(b.map((x) => texts(x).join('')), ['Install what acme-app needs (npm ci)']);
  await b[0].listeners.click({ currentTarget: b[0] });
  await settle();
  assert.deepEqual(posts.at(-1), { dir: 'acme/code/acme-app' });
});
