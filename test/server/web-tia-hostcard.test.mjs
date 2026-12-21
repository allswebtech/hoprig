// A change on a hosting panel shows one card in plain words (web/tia.js plainCard and cardView): the question names the
// panel and the account, the list says what changes, and a change that cannot be taken back says so in red words. The
// card's own On, Changes and Danger lines are not said twice under Details.
import assert from 'node:assert/strict';
import test from 'node:test';

class FakeNode {}
class FakeElement extends FakeNode {
  constructor(tag) { super(); Object.assign(this, { tag, className: '', dataset: {}, style: {}, attrs: {}, children: [] }); }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener() {}
  append(...n) { this.children.push(...n); }
  replaceChildren(...n) { this.children = n; }
  closest() { return null; }
  querySelectorAll() { return []; }
}
globalThis.Node = FakeNode;
globalThis.document ??= {
  createElement: (t) => new FakeElement(t),
  createElementNS: (ns, t) => new FakeElement(t),
  createTextNode: (t) => ({ text: t }),
  getElementById: () => null,
  addEventListener: () => {},
  visibilityState: 'visible',
  body: { contains: () => false },
};
const { plainCard } = await import('../../web/tia.js');
const { cardWords } = await import('../../src/host/change.mjs');

const LINK = { name: 'shop', panel: 'cpanel', host: 'example.com', port: 2083, user: 'bob' };
const cardOf = (act, args) => {
  const host = cardWords(act, { target: 'shop', ...args }, LINK);
  const lines = [`Changes the panel (host.${act})`, `On: ${host.panel} account bob at ${host.at}`, ...host.changes.map((l) => `Changes: ${l}`), ...(host.danger ? [`Danger: ${host.danger}`] : []), 'target: shop', 'Computer: this', 'Press: Confirm'];
  return { id: 'c_000000000001', tool: 'do_act', input: { act: `host.${act}`, args: { target: 'shop', ...args } }, lines, view: { host }, createdAt: 1, expiresAt: 2 };
};

test('a panel change: the panel and account in the question, what changes as its list, no danger', () => {
  const p = plainCard(cardOf('deploy', { dir: 'repos/site', branch: 'main' }));
  assert.equal(p.question, 'Change cPanel account bob at example.com?');
  assert.deepEqual(p.steps, ['First a full backup of the account into its home folder.', 'Then pull the branch main into the repository in repos/site and deploy it by its .cpanel.yml.']);
  assert.equal(p.danger, null);
  assert.ok(!p.details.some((l) => /^(On|Changes|Danger): /.test(l)), p.details.join('\n'));
  assert.ok(p.details.includes('target: shop'));
});

test('a removal and a new database password say their danger in their own words', () => {
  assert.match(plainCard(cardOf('cron-remove', { line: '3' })).danger, /^The cron job of line 3 stops running/);
  assert.match(plainCard(cardOf('db-reset', { user: 'bob_shop' })).danger, /cannot reach its database/);
  assert.match(plainCard(cardOf('deploy', { dir: 'site', backup: false })).danger, /No backup is made first/);
});

test('the card draws the danger in its own red line', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../../web/tia.js', import.meta.url), 'utf8');
  assert.match(src, /p\.danger \? h\('p\.tia-card-danger', \{ role: 'alert' \}/);
  const css = fs.readFileSync(new URL('../../web/page-automations.css', import.meta.url), 'utf8');
  assert.match(css, /\.tia-card-danger \{[^}]*color: var\(--danger\)/);
});
