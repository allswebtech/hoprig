// Settings → Public link: the Temporary card says who carries the link and what changes, without "cloudflared",
// "quick tunnel" or "helper"; the Custom card keeps the server's words.
import assert from 'node:assert/strict';
import test from 'node:test';
import '../chat/fakedom.mjs';

globalThis.location = { hash: '#/', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
const { kindWords } = await import('../../web/publiclink.js');

test('the Temporary card: a small free program from Cloudflare; SETTINGS-17: one sentence for when the address changes', async () => {
  const t = kindWords({ id: 'temporary', title: 'Temporary', text: 'x', needs: 'Nothing. Hoprig installs Cloudflare\'s free helper (cloudflared) the first time you turn it on.', gives: 'An https://….trycloudflare.com address through Cloudflare\'s free quick tunnel.' });
  assert.equal(t.needs, 'Nothing. The first time, Hoprig downloads a small free program from Cloudflare (the company that carries the link).');
  assert.equal(t.gives, 'An https address that opens this page from anywhere.', 'the card above it says when it changes: said once');
  const page = (await import('node:fs')).readFileSync(new URL('../../web/publiclink.js', import.meta.url), 'utf8');
  assert.match(page, /'A new address each time Hoprig or this computer restarts \(an update of Hoprig too\)\. The new one shows here and goes to your notifications\.'/);
  assert.doesNotMatch(`${t.needs} ${t.gives}`, /cloudflared|quick tunnel|helper/);
  assert.equal(t.title, 'Temporary');
  const c = { id: 'custom', title: 'Custom', needs: 'A domain', gives: 'The same' };
  assert.deepEqual(kindWords(c), c, 'Custom: as the server says');
});

// A job of the page (here: Stop of the second temporary address) whose output could not be read once (a network blip,
// a busy dashboard): the page asks again and ends as the job ends. It stopped following at the first miss, and with
// its own look stopped too, Stop stayed greyed out until the page was opened again.
test('a job whose output could not be read once is followed to its end, and the page is drawn again', async () => {
  const { byClass, texts } = await import('../chat/fakedom.mjs');
  const { registeredSettingsPages } = await import('../../web/registry.js');
  globalThis.window.dispatchEvent ??= () => true;
  const state = {
    on: true, kind: 'temporary', state: 'on', url: 'https://shop-example.trycloudflare.com', progress: [], error: null, need: null,
    visitor: 'They see the sign-in page.', password: { state: 'strong' }, custom: { state: 'none' }, service: { url: 'https://gw-example.trycloudflare.com', port: 20999 },
    kinds: [{ id: 'temporary', title: 'Temporary', text: 'x', needs: 'Nothing.', gives: 'An address.', ready: true }],
  };
  let jobAsks = 0;
  globalThis.fetch = async (u, o = {}) => {
    const p = String(u).split('?')[0];
    const ok = (body) => ({ ok: true, status: 200, json: async () => body });
    if (p === '/api/public-link' && (o.method || 'GET') === 'GET') return ok(state);
    if (p === '/api/public-link/temporary/remove-service') return ok({ started: true });
    if (p === '/api/public-link/job') {
      jobAsks += 1;
      if (jobAsks === 1) return { ok: false, status: 503, json: async () => ({ error: 'Busy' }) };
      return ok({ running: false, lines: [], next: 0, result: { ok: true } });
    }
    return new Promise(() => {});
  };
  let alive = true;
  const page = registeredSettingsPages().find((x) => x.id === 'public-link');
  const [root] = page.render({ here: true, isAlive: () => alive });
  const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
  const stop = () => byClass(root, 'btn').find((b) => texts(b).join('').trim() === 'Stop');
  try {
    for (let i = 0; i < 20 && !stop(); i++) await tick();
    assert.ok(stop(), 'the second address has its Stop');
    stop().listeners.click({ preventDefault() {}, stopImmediatePropagation() {} });
    for (let i = 0; i < 300 && !(jobAsks >= 2 && stop() && !('disabled' in stop().attrs)); i++) await tick();
    assert.ok(jobAsks >= 2, `the job's output is asked again after a miss (asked ${jobAsks} times)`);
    assert.ok(stop() && !('disabled' in stop().attrs), 'Stop can be pressed again once the job ended');
  } finally {
    alive = false;
    globalThis.fetch = () => new Promise(() => {});
  }
});
