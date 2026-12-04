// MACHINESREST-13: Health → Restart the dashboard of another computer asks for no reload: the tab waits until that
// computer answers again, reads its health by itself and says "<name> is back".
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, texts } from '../chat/fakedom.mjs';

FakeElement.prototype.showModal = function showModal() {
  this.open = true;
};
FakeElement.prototype.close = function close() {
  this.open = false;
  if (this.listeners.close) this.listeners.close({ target: this });
};
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.location = { hash: '#/m/box2/computer/health', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', replace() {} };
// The waits of the page run at once here.
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => {
  const t = realTimeout(fn, ms >= 1000 ? 1 : ms, ...a);
  t.unref?.();
  return t;
};

const health = (at) => ({ reached: true, seenAt: at, label: 'Box 2', health: { computer: 'box2', service: { status: 'ok', detail: 'running (systemd user service)' }, versions: { hoprig: at === 1 ? '0.4.10' : '0.4.11' }, checks: [] } });
let polls = 0;
let restarted = false;
let up = false; // the test lets it answer again once it has read the restarting line
globalThis.fetch = async (u, o = {}) => {
  const p = String(u).split('?')[0];
  let a = { __status: 404, error: 'not here' };
  if (p === '/api/machines/box2/health') {
    if (!restarted) a = health(1);
    else a = (++polls, !up) ? { reached: false, state: 'offline', label: 'Box 2', seenAt: 1, error: 'Box 2 does not answer' } : health(2);
  } else if (p === '/m/box2/api/automation') a = {};
  else if (p === '/m/box2/api/health/restart' && o.method === 'POST') {
    restarted = true;
    a = { ok: true, restarting: true };
  }
  const { __status, ...rest } = a;
  return { ok: !__status, status: __status || 200, json: async () => rest };
};

const { healthSection } = await import('../../web/health.js');
const { machine } = await import('../../web/lib.js');
const all = (n) => (n instanceof FakeElement ? [n, ...n.children.flatMap(all)] : []);
const text = (n) => texts(n).join(' ').replace(/\s+/g, ' ');
const settle = async (until, n = 200) => {
  for (let i = 0; i < n && !until(); i++) await new Promise((r) => realTimeout(r, 5));
};
const button = (root, label) => all(root).find((e) => e.tag === 'button' && text(e).trim() === label) || null;
const press = (el) => el.listeners.click({ currentTarget: el, target: el, preventDefault() {}, stopPropagation() {} });

test('MACHINESREST-13: after Restart the dashboard, the tab reads it again by itself and says it is back', async () => {
  machine.set('box2');
  try {
    const el = healthSection({ label: () => 'Box 2' });
    await settle(() => /Hoprig 0\.4\.10/.test(text(el)));
    press(button(el, 'Restart the dashboard'));
    await settle(() => document.body.children.some((c) => c.tag === 'dialog' && c.open));
    const sheet = document.body.children.find((c) => c.tag === 'dialog' && c.open);
    press(button(sheet, 'Restart the dashboard'));
    await settle(() => /restarting/.test(text(el)));
    assert.match(text(el), /The dashboard of Box 2 is restarting\. This page reads it again once it answers\./);
    assert.doesNotMatch(text(el), /Reload this page/);
    await settle(() => polls >= 2);
    assert.match(text(el), /Hoprig 0\.4\.10/, 'the old reading stays while it is down');
    up = true;
    await settle(() => /Box 2 is back/.test(text(el)));
    assert.match(text(el), /Box 2 is back\./);
    assert.match(text(el), /Hoprig 0\.4\.11/, 'its health is read again: the new answer is shown');
    assert.ok(polls >= 3, 'it asked until it answered');
    assert.doesNotMatch(text(el), /is restarting/, 'the restarting line is replaced');
  } finally {
    machine.set(null);
  }
});
