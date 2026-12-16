// The running version under the logo (web/shell.js versionLine): "v0.4.18" from the version the dashboard reports,
// muted and never uppercased, an Update chip only when a look already made found a newer Hoprig, and the same line
// at the foot of More on a phone. The update read never looks anything up (GET /api/updates?known=1).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const src = (f) => fs.readFileSync(new URL(`../../web/${f}`, import.meta.url), 'utf8');

class FakeNode {}
class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    Object.assign(this, { tag, className: '', dataset: {}, style: {}, attrs: {}, children: [] });
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  addEventListener() {}
  append(...n) {
    this.children.push(...n);
  }
  replaceChildren(...n) {
    this.children = n;
  }
}
globalThis.Node ??= FakeNode;
globalThis.document ??= {
  createElement: (t) => new FakeElement(t),
  createElementNS: (ns, t) => new FakeElement(t),
  createTextNode: (t) => t,
  getElementById: () => null,
  addEventListener: () => {},
  visibilityState: 'visible',
};

const { versionLine, versionText } = await import('../../web/shell.js');
const text = (n) => (n == null ? '' : typeof n === 'string' ? n : n.text ?? (n.children || []).map(text).join(''));

test('the version reads v0.4.18, from the version the server reports', () => {
  assert.equal(versionText('0.4.18'), 'v0.4.18');
  assert.equal(versionText('v0.4.18'), 'v0.4.18', 'never vv');
  assert.equal(versionText(''), '');
  const [ver, chip] = versionLine({ version: '0.4.18' });
  assert.match(ver.className, /\bside-ver\b/);
  assert.equal(text(ver), 'v0.4.18');
  assert.equal(chip, null, 'no chip without a newer Hoprig');
  assert.deepEqual(versionLine({ version: null }).filter(Boolean), [], 'nothing when the version is not known');
});

test('a newer Hoprig already found: a chip after the version opens Version and updates', () => {
  const [, chip] = versionLine({ version: '0.4.18', update: '0.4.19' });
  assert.equal(chip.tag, 'a');
  assert.match(chip.className, /\bside-ver-chip\b/);
  assert.equal(chip.attrs.href ?? chip.href, '#/settings/updates');
  assert.equal(text(chip), 'Update');
});

test('the sidebar draws it under the name, and More ends with it on a phone', () => {
  const shell = src('shell.js');
  assert.match(shell, /h\('span\.side-name', APP_NAME\)\),\n\s*sideVersion\(\),/);
  assert.match(shell, /api\('~\/api\/settings'\)/, 'the version this dashboard reports');
  assert.match(shell, /api\('~\/api\/updates\?known=1'\)/, 'only what was looked at already');
  assert.match(src('app.js'), /moreVersion\(\)\]/);
});

test('CSS: muted, never uppercased, the row wraps; shown on a phone (More), not hidden', () => {
  const css = src('style.css');
  for (const sel of ['.side-ver {', '.more-ver .side-ver {']) {
    const at = css.indexOf(sel);
    assert.ok(at >= 0, `${sel} is there`);
    const rule = css.slice(at, css.indexOf('}', at));
    assert.match(rule, /text-transform: none/, sel);
    assert.match(rule, /color: var\(--muted\)/, sel);
  }
  assert.match(css, /\.side-sub \{[^}]*flex-wrap: wrap/);
  assert.match(css, /padding-inline: 58px var\(--sp-5\)/, 'logical padding: the same under the name right to left');
  assert.doesNotMatch(css, /\.more-ver[^{]*\{[^}]*display: none/);
});

test('GET /api/updates?known=1 answers from what was looked at, without a look', async () => {
  const { createUpdater } = await import('../../src/automation/updater.mjs');
  let looks = 0;
  const item = { id: 'hoprig', title: 'Hoprig', whenRunning: '', blocked: () => null, autoOk: () => false, installable: false,
    info: async () => (looks++, { installed: '0.4.18', latest: '0.4.19', updateAvailable: true, canUpdate: true }) };
  const u = createUpdater({ items: [item], cards: async () => [], config: () => ({}), saveConfig: () => {} });
  const before = await u.view({ known: true });
  assert.equal(looks, 0, 'nothing looked up');
  assert.equal(before.items[0].updateAvailable, false);
  await u.view();
  assert.equal(looks, 1);
  const after = await u.view({ known: true });
  assert.equal(looks, 1, 'still one look');
  assert.equal(after.items[0].updateAvailable, true);
  assert.equal(after.items[0].latest, '0.4.19');
  assert.match(fs.readFileSync(new URL('../../src/automation/feature.mjs', import.meta.url), 'utf8'), /view\(\{ known: !!\(q && q\.get\(.known.\) === .1.\) \}\)/);
});
