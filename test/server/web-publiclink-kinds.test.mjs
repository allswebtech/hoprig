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
