// C5 of "say how to work, in the chat": Settings → New sessions has one switch, "Change the set-up by saying it in a
// chat", with its one line; a tap saves chatSetup through POST /api/settings.
import assert from 'node:assert/strict';
import test from 'node:test';
import { texts } from './fakedom.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.location ||= { hash: '#/settings/new-sessions', pathname: '/', search: '', protocol: 'http:', host: 'localhost', hostname: 'localhost', origin: 'http://localhost' };
globalThis.history ||= { replaceState() {} };
globalThis.requestAnimationFrame ||= () => 0;
const posts = [];
globalThis.fetch = async (u, o = {}) => {
  if (o.method === 'POST') posts.push([String(u).split('?')[0], JSON.parse(o.body)]);
  // "Helpers run on" lists the providers that can take them (GET /api/models/others).
  if (String(u).includes('/api/models/others')) return { ok: true, status: 200, json: async () => ({ helpers: [{ name: 'gate', label: 'Gate', paid: false, limited: null, can: true, why: null }] }) };
  return { ok: true, status: 200, json: async () => ({ tools: [], recommended: null, line: '' }) };
};
await import('../../web/sessiondefaults.js');
const { registeredSettingsPages } = await import('../../web/registry.js');
const base = { sessionChoices: { permissionModes: ['manual', 'acceptEdits', 'plan'], efforts: ['low', 'high'], models: [] }, sessionDefaults: {} };

// A browser sets `checked` as the property; the stand-in keeps what h() gave as an attribute.
const isOn = (b) => b.checked === true || (b.checked === undefined && 'checked' in b.attrs);
function draw(settings) {
  const page = registeredSettingsPages().find((p) => p.id === 'new-sessions');
  const el = document.createElement('div');
  el.append(...[page.render({ settings })].flat().filter(Boolean));
  return el;
}

test('C5: one switch with its line, on when the setting is absent, and a tap saves it', async () => {
  const el = draw({ ...base });
  const box = el.querySelector('input[data-key="chatSetup"]');
  assert.ok(box, 'the switch is there');
  assert.equal(box.attrs.role, 'switch');
  // Seen in the real look: drawn as the product's switch row (words left, switch right), as Lead model above it.
  const row = box.closest('label.switchrow');
  assert.ok(row, 'the product switch row, no other style');
  assert.match(texts(row.querySelector('.switchrow-label')).join(''), /^Change the set-up by saying it in a chat/);
  assert.ok(row.querySelector('.switchrow-text .hint'), 'its line inside the row');
  assert.ok(isOn(box), 'on when absent');
  const all = texts(el).join('|');
  assert.match(all, /Change the set-up by saying it in a chat/);
  assert.match(all, /Claude Code gets one small tool of Hoprig's: write in a chat how it should work, and its settings follow\. Anything that costs money or lets more run asks you on a card first\./);
  assert.equal(isOn(draw({ ...base, chatSetup: false }).querySelector('input[data-key="chatSetup"]')), false);
  posts.length = 0;
  box.checked = false;
  box.listeners.change({ target: box, currentTarget: box, preventDefault() {} });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(posts.filter(([u]) => u === '/api/settings').map(([, b]) => b), [{ chatSetup: false }]);
});

test('C5 (the line of lane multiprov): Settings shows Helpers run on under Lead model and saves the choice with it', async () => {
  const el = draw({ ...base, sessionDefaults: { lead: true } });
  await new Promise((r) => setTimeout(r, 20));
  const sel = el.querySelector('select[data-key="lead-helpers"]');
  assert.ok(sel, 'Helpers run on is there while Lead model is on');
  posts.length = 0;
  sel.value = 'gate';
  sel.listeners.change({ target: sel, currentTarget: sel, preventDefault() {} });
  await new Promise((r) => setTimeout(r, 20));
  const saved = posts.filter(([u, b]) => u === '/api/settings' && b.sessionDefaults).map(([, b]) => b.sessionDefaults);
  assert.deepEqual(saved.at(-1).helpers, { provider: 'gate' }, 'the choice is saved');
  // Lead model off: the helpers go with it.
  const lead = el.querySelector('input[data-key="lead"]');
  lead.checked = false;
  lead.listeners.change({ target: lead, currentTarget: lead, preventDefault() {} });
  await new Promise((r) => setTimeout(r, 20));
  const after = posts.filter(([u, b]) => u === '/api/settings' && b.sessionDefaults).map(([, b]) => b.sessionDefaults);
  assert.equal(after.at(-1).lead, false);
  assert.ok(!('helpers' in after.at(-1)), 'Lead off: left out, so the saved block holds none (it is saved whole)');
});
