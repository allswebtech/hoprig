// PROJECTS-7: the Done step of a project made with a brief whose session cannot start for want of a provider: one
// button, Add a provider (Providers in a tab of its own, so this step stays), no terminal command; back on this step
// with a provider, its one button is Start with AI. With a provider: Start with AI, and no terminal command either.
import assert from 'node:assert/strict';
import test from 'node:test';
import { texts } from '../chat/fakedom.mjs';

globalThis.location ||= { hash: '', search: '', pathname: '/' };
const heard = {};
globalThis.window = { addEventListener: (k, fn) => (heard[k] = fn), removeEventListener: (k) => delete heard[k] };
let choicesNow = null;
globalThis.fetch = async (u) => {
  const p = String(u);
  const reply = (status, body) => ({ status, ok: status < 400, json: async () => body });
  if (p.startsWith('/api/pcsetup/project/start?')) return reply(200, choicesNow);
  return reply(404, { error: 'no such route' });
};
const np = await import('../../web/newproject.js');
const all = (n, ok) => (n.children ? [...(ok(n) ? [n] : []), ...n.children.flatMap((c) => all(c, ok))] : []);
const actions = (n) => all(n, (x) => x.tag === 'button' || (x.tag === 'a' && String(x.className).split(' ').includes('btn')));
const settle = () => new Promise((r) => setTimeout(r, 30));
const base = { tools: [{ id: 'claude', name: 'Claude Code' }], tool: 'claude', models: [], efforts: [], model: null, effort: null };
const none = { ...base, providers: [], provider: null };
const one = { ...base, providers: [{ name: 'main', label: 'Main' }], provider: 'main' };

test('PROJECTS-7: no provider: one button Add a provider, no terminal command, and Start with AI once one is there', async () => {
  const later = np.startLater({ name: 'shop', brief: 'A shop.', choices: none, v: {} }, null);
  document.body.append(later); // on the page: a return to the tab reads the choices again
  const words = texts(later).join('');
  assert.doesNotMatch(words, /hoprig project start/);
  const [only, ...more] = actions(later);
  assert.equal(more.length, 0, 'one button');
  assert.equal(texts(only).join(''), 'Add a provider');
  assert.equal(only.attrs.href, '#/providers');
  assert.equal(only.attrs.target, '_blank');
  // He added one in that tab and comes back to this one.
  choicesNow = one;
  await heard.focus();
  await settle();
  const after = actions(later);
  assert.deepEqual(after.map((b) => texts(b).join('')), ['Start with AI']);
});

test('PROJECTS-7: with a provider: Start with AI, no terminal command', () => {
  const later = np.startLater({ name: 'shop', brief: 'A shop.', choices: one, v: {} }, null);
  assert.doesNotMatch(texts(later).join(''), /hoprig project start/);
  assert.deepEqual(actions(later).map((b) => texts(b).join('')), ['Start with AI']);
});

test('PROJECTS-7: a start refused for want of a provider: the same one button Add a provider', () => {
  const err = Object.assign(new Error('there is no provider for this coding tool yet: add one under Providers first'), { code: 'no-provider' });
  const later = np.startLater({ name: 'shop', brief: 'A shop.', choices: null, v: {} }, null, err);
  assert.match(texts(later).join(''), /^The project is ready, but the session did not start: there is no provider for this coding tool yet\./);
  assert.deepEqual(actions(later).map((b) => texts(b).join('')), ['Add a provider']);
});
