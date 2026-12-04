// btnfeel: Settings → Version and updates, Check now with a refused answer. Before, the list kept "Looking for new
// versions…" with its spinner and the button stayed busy and disabled for good: the page looked as if it still worked.
// Now the failure is said, the list shows what it showed before the press, and Check now can be pressed again.
import assert from 'node:assert/strict';
import test from 'node:test';
import { texts } from '../chat/fakedom.mjs';

globalThis.location ||= { hash: '', search: '', pathname: '/' };
globalThis.window.dispatchEvent ||= () => true;
const item = (id) => ({ id, title: id, installed: '1.0.0', latest: '1.0.0', updateAvailable: false, canUpdate: true, action: 'update', checkedAt: Date.now(), whenRunning: 'w' });
const updates = { mode: 'manual', notify: false, itemModes: {}, running: false, items: [item('claude'), item('cloudflared')] };
let refuse = false;
globalThis.fetch = async (u) => {
  if (String(u).includes('/api/updates/check') && refuse) return { status: 502, ok: false, json: async () => ({ error: 'The computer did not answer in time.' }) };
  const data = String(u).includes('/api/field') ? { settings: {}, reports: [], waiting: [], twice: [] } : updates;
  return { status: 200, ok: true, json: async () => data };
};
await import('../../web/updates.js');
const { registeredSettingsPages } = await import('../../web/registry.js');
const all = (n, ok) => (n.children ? [...(ok(n) ? [n] : []), ...n.children.flatMap((c) => all(c, ok))] : []);
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
};

test('btnfeel: a check that fails leaves no "Looking for new versions…" and Check now works again', async () => {
  const page = registeredSettingsPages().find((p) => p.id === 'updates');
  const nodes = page.render({ here: true, settings: { platform: 'linux' }, isAlive: () => true }).filter(Boolean);
  for (const n of nodes) document.body.append(n);
  await settle();
  const check = () => nodes.flatMap((n) => all(n, (x) => x.tag === 'button' && texts(x).join('') === 'Check now'))[0];
  refuse = true;
  check().listeners.click({ preventDefault() {}, stopImmediatePropagation() {} });
  await settle();
  const said = nodes.flatMap((n) => texts(n)).join(' ') + ' ' + texts(document.body).join(' ');
  assert.doesNotMatch(said, /Looking for new versions/, 'the list does not say it still looks');
  assert.match(said, /The computer did not answer in time/, 'the failure is said');
  assert.match(said, /cloudflared/, 'the list shows its items again');
  assert.ok(!check().disabled, 'Check now can be pressed again');
  assert.ok(!check().className.split(' ').includes('busy'));
  for (const n of nodes) n.remove();
});
