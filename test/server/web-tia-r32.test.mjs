// The walk of 2 Dec 2026 on Tia's chat and Settings → Tia (web/tia.js): each test is named by its finding.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

// Just enough of a browser for the modules to load (the same stand-in as web-tia-automatic.test.mjs).
class FakeNode {}
class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    Object.assign(this, { tag, className: '', dataset: {}, style: {}, attrs: {}, children: [], on: {} });
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  addEventListener(k, fn) {
    this.on[k] = fn;
  }
  append(...n) {
    this.children.push(...n);
  }
  replaceChildren(...n) {
    this.children = n;
  }
}
globalThis.Node = FakeNode;
globalThis.document ??= {
  createElement: (t) => new FakeElement(t),
  createElementNS: (ns, t) => new FakeElement(t),
  createTextNode: (t) => ({ text: t }),
  getElementById: () => null,
  addEventListener: () => {},
  visibilityState: 'visible',
};

const tia = await import('../../web/tia.js');
const src = fs.readFileSync(new URL('../../web/tia.js', import.meta.url), 'utf8');
const all = (el) => [el, ...(el.children || []).flatMap((c) => (c instanceof FakeElement ? all(c) : []))];
const text = (el) => (el.text ?? '') + (el.children || []).map(text).join('');

test('TIA-9: a decided card says when she will know, never that she carries on now', () => {
  assert.equal(typeof tia.decidedWords, 'function');
  // What he decided reaches her with his next message (the outcome waits for her next turn).
  assert.equal(tia.decidedWords('confirm'), 'Done. Tia will know when you write to her next.');
  assert.equal(tia.decidedWords('reject'), 'Declined. Nothing was changed. Tia will know when you write to her next.');
  assert.doesNotMatch(src, /carries on\.\` \}/);
  assert.doesNotMatch(src, /Nothing was changed; \$\{NAME\} was told\./);
});

test('TIA-5: "Tia runs on" offers only the providers ticked under "Providers she may use"', () => {
  assert.equal(typeof tia.runsOnChoices, 'function');
  const choices = [{ name: 'auto', label: 'Auto mode' }, { name: 'plana', label: 'Plan A' }, { name: 'keyk', label: 'Key K', thinks: true }, { name: 'codex', label: 'Codex', thinks: false }];
  assert.deepEqual(tia.runsOnChoices(choices, ['plana']).map((a) => a.name), ['plana']);
  assert.deepEqual(tia.runsOnChoices(choices, ['plana', 'keyk', 'codex', 'auto']).map((a) => a.name), ['auto', 'plana', 'keyk'], 'only those she can think on');
  assert.deepEqual(tia.runsOnChoices(choices, []), []);
  // A tick taken off the provider she runs on: the choice goes back to Automatic, as the server would refuse it.
  assert.match(src, /if \(st\.runsOn && !allowed\.includes\(st\.runsOn\)\) st\.runsOn = '';/);
  assert.match(src, /runsOnChoices\(choices, allowed\)\.map\(\(a\) => h\('option'/);
});

test('TIA-3 and TIA-20: one plain error, once, with what to do; the raw text only under Details', () => {
  assert.equal(typeof tia.doneView, 'function');
  const links = (el) => all(el).filter((e) => e.tag === 'a' || e.tag === 'button').map((e) => [text(e), e.attrs.href || null]);
  const details = (el) => all(el).filter((e) => e.tag === 'details').map(text);
  // A refused key (the server's shape, src/assistant/feature.mjs troubleOf): no Try again, the way to another provider.
  const refused = tia.doneView({ kind: 'done', ok: false, code: 'refused', error: 'Key K refused Tia\'s request: its key or sign-in is not accepted', detail: 'the provider refused the request: 401 Failed to authenticate' }, { again: () => {} });
  assert.match(text(refused), /^Key K refused Tia's request: its key or sign-in is not accepted\. Sign in again on the Providers page, or choose another provider for Tia\./);
  assert.deepEqual(links(refused), [['Open Providers', '#/providers'], ['Choose another provider for Tia', '#/settings/tia?show=tia-runs-on']]);
  assert.deepEqual(details(refused), ['Detailsthe provider refused the request: 401 Failed to authenticate']);
  assert.doesNotMatch(text(refused).replace(/Details.*$/, ''), /401|keeps happening|Try again/);
  // A provider that could not be reached: Try again helps, and the way to another provider.
  const far = tia.doneView({ kind: 'done', ok: false, code: 'unreachable', error: 'Plan A could not be reached (tried 10 times)', detail: 'API Error: Connection refused (ECONNREFUSED)' }, { again: () => {} });
  assert.match(text(far), /^Tia could not finish her answer: Plan A could not be reached \(tried 10 times\)\. Try again later, or choose another provider for Tia\./);
  assert.ok(links(far).some(([t]) => t === 'Try again'));
  assert.doesNotMatch(text(far).replace(/Details.*$/, ''), /ECONNREFUSED/);
  // His own Stop is no error.
  const stopped = tia.doneView({ kind: 'done', ok: false, code: 'stopped', error: 'you stopped it' }, { again: () => {} });
  assert.equal(text(stopped), 'You stopped her answer.');
  // Any other end: one full stop at the end, never two.
  const other = tia.doneView({ kind: 'done', ok: false, error: 'Failed to authenticate.' }, { again: () => {} });
  assert.doesNotMatch(text(other), /\.\./);
  // While the coding tool tries again, the line says so (the server's words), not "Tia is thinking".
  assert.match(src, /if \(e\.kind === 'retry'\) return void busy\(e\.text, \{ whole: true \}\);/);
});

test('TIA-7: a Stop beside "Tia is thinking…" that ends her answer through the chat route', () => {
  const busy = src.slice(src.indexOf('const busy = (text'), src.indexOf('};', src.indexOf('const busy = (text')));
  assert.match(busy, /stopBtn/, 'the working line carries the Stop');
  assert.match(src, /const stopBtn = btn\('secondary small tia-stop', \{ icon: 'stop', label: 'Stop'/);
  assert.match(src, /await api\(`\$\{A\}\/chat`, \{ conversation: conv, stop: true \}\)/, 'the stop route of lane tiacore: { conversation, stop: true }');
  // Not while she waits for his OK on a card: there the card is the way.
  assert.match(src, /stopBtn\.hidden = !text \|\| \/\^waiting\/\.test\(text\);/);
});

test('TIA-6: the notice button says that it sets "Tia runs on" from now on, not only for this message', () => {
  const v = tia.noticeView({ kind: 'notice', code: 'paid-no-cap', text: 'x', use: { name: 'plana', label: 'Plan A' } }, { resend: () => {} });
  const b = all(v).find((e) => e.tag === 'button');
  assert.equal(text(b), 'Use Plan A from now on (included in your plan)');
});

test('TIA-8: a conversation the restart closed is said on every open until he writes again', () => {
  assert.equal(typeof tia.goneLine, 'function');
  assert.equal(tia.goneLine(), 'The dashboard restarted, so your last conversation with Tia is closed. If a question of yours was still waiting, it was not answered. What she did is under Activity; ask again to go on.');
  // The 404 branch remembers it on this device (the conversation id is cleared there), and says it.
  const gone = src.slice(src.indexOf('if (e.status === 404) {'), src.indexOf('pollTimer = setTimeout(follow, 3000);'));
  assert.match(gone, /prefs\.set\(GONE, true\)/);
  assert.match(gone, /goneLine\(\)/);
  // The next open (a reload, the chat box) says it again; his next message ends it.
  assert.match(src, /else if \(!fresh && prefs\.get\(GONE, false\)\) \{\n\s+empty\(\);\n\s+add\(list, goneNote\(\)\);/);
  const sent = src.slice(src.indexOf("const r = await api(`${A}/chat`, { text"), src.indexOf('} catch (e) {', src.indexOf("const r = await api(`${A}/chat`, { text")));
  assert.match(sent, /prefs\.set\(GONE, false\)/);
});

test('TIA-2: while she is off, Settings → Tia shows the switch and one sentence; the rest once she is on', () => {
  assert.equal(typeof tia.OFF_LINE, 'string');
  assert.equal(tia.OFF_LINE, 'Turn Tia on to choose how far she may go, which providers she may use, her administrator rights on this computer and the git sign-in of her sessions.');
  const settings = src.slice(src.indexOf('function tiaSettings({ isAlive })'), src.indexOf('export function spentWords'));
  // Administrator rights, Improve Tia and Usage sit in one part that is hidden while she is off, nothing removed.
  assert.match(settings, /const rest = h\('div\.tia-rest', \{ hidden: true \}, tiaRights\(\{ isAlive \}\),/);
  assert.match(settings, /rest\.hidden = !s\.enabled;/);
  assert.match(settings, /s\.enabled \? null : h\('p\.hint\.tia-off-line', OFF_LINE\)/);
  assert.match(settings, /return \[box, rest\];/);
});

test('TIA-21: a choice that waits for Save says so, and its Save stays in sight until it is saved', () => {
  assert.equal(tia.NOT_SAVED, 'Not saved yet: press Save.');
  const settings = src.slice(src.indexOf('function tiaSettings({ isAlive })'), src.indexOf('export function spentWords'));
  // Every field that waits for Save sits in one part; a change there (not a switch kept at once) marks it.
  assert.match(settings, /const pending = h\('div\.tia-pending'/);
  assert.match(settings, /pending\.addEventListener\(ev, \(e\) => \{ if \(!e\.target\.closest\('\.switchrow'\) \|\| e\.target\.closest\('\.lead-ticks, \[data-key\^="tia-lead"\]'\)\) dirty\(true\); \}\)/);
  assert.match(settings, /onclick: \(\) => \{ st\.level = l; paintLevel\(\); dirty\(true\); \}/, 'a level press marks it too');
  // Marked: the line and the Save stick to the bottom of the window; saved: both go back in place.
  assert.match(settings, /notSaved\.textContent = on \? NOT_SAVED : '';/);
  assert.match(settings, /saveWrap\.style\.position = on \? 'sticky' : '';/);
  const saveAll = settings.slice(settings.indexOf('const saveAll = async () => {'), settings.indexOf('};', settings.indexOf('const saveAll = async () => {')));
  assert.match(saveAll, /dirty\(false\);/);
});
