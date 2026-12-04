// CHATPLUS-3: a title made from the conversation. After a session's first reply the App can ask Claude Code for a short
// title (src/chat/chat.mjs askTitle, a small ask: chatplus-3-short-ask.test.mjs). On unless turned off: one switch in
// Settings → New sessions, beside the other chat switch, that says what one ask costs. Never for a title the person
// wrote, never twice (test/chat/names.test.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { texts } from './fakedom.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.location ||= { hash: '#/settings/new-sessions', pathname: '/', search: '', protocol: 'http:', host: 'localhost', hostname: 'localhost', origin: 'http://localhost' };
globalThis.history ||= { replaceState() {} };
globalThis.requestAnimationFrame ||= () => 0;
const posts = [];
globalThis.fetch = async (u, o = {}) => {
  if (o.method === 'POST') posts.push([String(u).split('?')[0], JSON.parse(o.body)]);
  if (String(u).includes('/api/models/others')) return { ok: true, status: 200, json: async () => ({ helpers: [] }) };
  return { ok: true, status: 200, json: async () => ({ tools: [], recommended: null, line: '' }) };
};
await import('../../web/sessiondefaults.js');
const { registeredSettingsPages } = await import('../../web/registry.js');
const base = { sessionChoices: { permissionModes: ['manual'], efforts: ['low'], models: [] }, sessionDefaults: {} };
const isOn = (b) => b.checked === true || (b.checked === undefined && 'checked' in b.attrs);
function draw(settings) {
  const page = registeredSettingsPages().find((p) => p.id === 'new-sessions');
  const el = document.createElement('div');
  el.append(...[page.render({ settings })].flat().filter(Boolean));
  return el;
}

test('CHATPLUS-3 Settings: one switch for short titles beside the chat set-up switch, on when absent, saying its cost', async () => {
  const el = draw({ ...base });
  const box = el.querySelector('input[data-key="sessionTitles"]');
  assert.ok(box, 'the switch is there');
  assert.equal(box.attrs.role, 'switch');
  const row = box.closest('label.switchrow');
  assert.match(texts(row.querySelector('.switchrow-label')).join(''), /^Name new sessions with a short title$/);
  assert.match(texts(row.querySelector('.hint')).join(''), /^Each new session asks once for a short title: about 270 tokens at most/);
  assert.equal(isOn(box), true, 'on when the setting is absent');
  assert.equal(isOn(draw({ ...base, sessionTitles: false }).querySelector('input[data-key="sessionTitles"]')), false);
  const rows = el.querySelectorAll('label.switchrow');
  const at = rows.indexOf(row);
  assert.ok(at > 0 && rows[at - 1].querySelector('input[data-key="chatSetup"]'), 'right after the chat set-up switch');
  posts.length = 0;
  box.checked = false;
  box.listeners.change({ target: box, currentTarget: box, preventDefault() {} });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(posts.filter(([u]) => u === '/api/settings').map(([, b]) => b), [{ sessionTitles: false }]);
});

test('CHATPLUS-3 server: a chat asks for a title unless the switch is off', () => {
  const src = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
  assert.match(src('src/chat/feature.mjs'), /titles: \(\) => cfg\(\)\.sessionTitles !== false/);
  assert.match(src('src/server/server.mjs'), /sessionTitles: cfg\(\)\.sessionTitles !== false,/);
});
