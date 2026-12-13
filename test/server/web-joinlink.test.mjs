// The line to paste on the other computer: the page way first, Hoprig's install page named in the first step, and the
// terminal command with the fingerprint's note folded under a closed "For the terminal".
import assert from 'node:assert/strict';
import test from 'node:test';

class FakeNode {}
class FakeText extends FakeNode {
  constructor(t) {
    super();
    this.text = t;
  }
}
class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    Object.assign(this, { tag, className: '', dataset: {}, style: {}, attrs: {}, children: [], listeners: {} });
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  addEventListener(k, fn) {
    this.listeners[k] = fn;
  }
  append(...nodes) {
    for (const n of nodes) this.children.push(n instanceof FakeNode ? n : new FakeText(String(n)));
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  get classList() {
    return { add() {}, remove() {}, toggle() {} };
  }
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  remove() {}
}
globalThis.Node = FakeNode;
globalThis.document = { createElement: (t) => new FakeElement(t), createElementNS: (ns, t) => new FakeElement(t), createTextNode: (t) => new FakeText(t), getElementById: () => null, addEventListener: () => {}, visibilityState: 'visible' };

const texts = (n) => (n instanceof FakeText ? [n.text] : (n.children || []).flatMap(texts));
const all = (n) => (n instanceof FakeElement ? [n, ...n.children.flatMap(all)] : []);
const { pasteSteps, INSTALL_PAGE, joinState, leftWords } = await import('../../web/joinlink.js');
const { SITE } = await import('../../site/lib/sources.mjs');

const c = { line: 'https://pc.example.com#join=K7QM-4XP2', note: 'The fingerprint is that of this hub\'s own certificate authority.' };
const cmd = 'hoprig join https://pc.example.com K7QM-4XP2 --fingerprint AB:CD';

test('the first step installs Hoprig on the other computer, with a link to the install page', () => {
  const [first] = pasteSteps(c, cmd, '10:30');
  const words = first.flatMap(texts).join('');
  assert.match(words, /^Install Hoprig on the other computer first/);
  const a = first.flatMap(all).find((e) => e.tag === 'a');
  assert.ok(a, 'a link in the first step');
  assert.equal(a.attrs.href, INSTALL_PAGE);
  assert.equal(INSTALL_PAGE, `${SITE}/docs/install/`, 'the site\'s one address (site/lib/sources.mjs)');
});

test('the terminal command and the fingerprint note are only under a closed "For the terminal"', () => {
  const list = pasteSteps(c, cmd, '10:30');
  const nodes = list.flat().flatMap(all);
  const fold = nodes.find((e) => e.tag === 'details');
  assert.ok(fold, 'a details fold');
  assert.ok(!fold.open && !('open' in fold.attrs), 'closed at first');
  assert.equal(texts(fold.children[0]).join(''), 'For the terminal');
  const inside = texts(fold).join(' ');
  assert.match(inside, /hoprig join/);
  assert.match(inside, /certificate authority/);
  // Outside the fold: the line to paste, and neither the command nor the note.
  const withoutFold = (n) => (n === fold ? [] : n instanceof FakeText ? [n.text] : (n.children || []).flatMap(withoutFold));
  const seen = list.flat().flatMap(withoutFold).join(' ');
  assert.doesNotMatch(seen, /hoprig join|certificate authority|terminal/);
  assert.match(seen, /#join=K7QM-4XP2/);
});

test('with no note the fold holds the command alone', () => {
  const fold = pasteSteps({ line: c.line }, cmd, '10:30').flat().flatMap(all).find((e) => e.tag === 'details');
  assert.doesNotMatch(texts(fold).join(' '), /certificate/);
  assert.match(texts(fold).join(' '), /hoprig join/);
});

test('MACHINESREST-10: a link stopped by the main computer\'s certificate says Stopped and the step, never Reconnecting', () => {
  const stopped = joinState({ via: 'link', state: 'waiting', stopped: 'certificate', error: '127.0.0.1\'s certificate is no longer signed by the authority this computer pinned' });
  assert.equal(stopped.pill, 'Stopped');
  assert.equal(stopped.kind, 'bad');
  assert.match(stopped.sub, /^Direct link · Stopped: the main computer\'s certificate changed/);
  assert.match(stopped.sub, /Link again/);
  assert.doesNotMatch(stopped.sub + stopped.pill, /Reconnecting/);
  assert.equal(stopped.again, true, 'the step is a button');
  // A cut that comes back by itself: Reconnecting, with its reason.
  const cut = joinState({ via: 'link', state: 'waiting', stopped: null, error: 'connection closed (1006)' });
  assert.equal(cut.pill, 'Reconnecting');
  assert.match(cut.sub, /^Direct link · Reconnecting… \(connection closed \(1006\)\)$/);
  assert.equal(cut.again, false);
  const up = joinState({ via: 'ssh', state: 'up', upSince: null, name: 'pc' });
  assert.equal(up.pill, 'Connected');
  assert.equal(up.kind, 'ok');
});

test('MACHINESREST-11: a line the main computer cannot vouch for says so beside the line, with a field that adds the fingerprint', () => {
  const unsure = { line: 'https://192.0.2.7#join=K7QM-4XP2', certificate: 'unknown', via: 'set', fingerprint: null, why: 'its certificate is not publicly trusted' };
  const list = pasteSteps(unsure, 'hoprig join https://192.0.2.7 K7QM-4XP2', '10:30');
  const fold = list.flat().flatMap(all).find((e) => e.tag === 'details');
  const outside = (n) => (n === fold ? [] : n instanceof FakeElement ? [n, ...n.children.flatMap(outside)] : []);
  const step2 = list[1].flatMap(outside);
  const words = step2.flatMap(texts).join(' ');
  assert.match(words, /could not check its own certificate \(its certificate is not publicly trusted\)/);
  const input = step2.find((e) => e.tag === 'input');
  assert.ok(input, 'a field for the fingerprint, in step 2 itself');
  const pin = `sha256:${'a'.repeat(43)}`;
  input.value = 'sha256:abc';
  input.listeners.input();
  assert.match(step2.flatMap(texts).join(' '), /43 letters/, 'a cut fingerprint is said');
  input.value = ` ${pin} `;
  input.listeners.input();
  const codes = list.flat().flatMap(all).filter((e) => e.tag === 'code').map((e) => texts(e).join(''));
  assert.ok(codes.includes(`https://192.0.2.7#join=K7QM-4XP2&fingerprint=${pin}`), codes.join(' | '));
  assert.ok(codes.includes(`hoprig join https://192.0.2.7 K7QM-4XP2 --fingerprint ${pin}`), codes.join(' | '));
  // A line with its fingerprint, or a public link's address: no warning, no field.
  for (const ok of [c, { ...unsure, via: 'temporary' }]) {
    const seen = pasteSteps(ok, cmd, '10:30')[1].flatMap(all);
    assert.equal(seen.some((e) => e.tag === 'input'), false);
  }
});

test('MACHINESREST-15: a Leave the main computer did not hear of says so, and names Remove there; one it heard of is a toast', () => {
  const told = leftWords({ hub: 'Main PC', hubForgot: true, name: 'study' });
  assert.equal(told.sheet, false);
  assert.match(told.text, /^Left Main PC\.$/);
  const not = leftWords({ hub: 'Main PC', hubForgot: false, name: 'study' });
  assert.equal(not.sheet, true);
  assert.match(not.text, /Main PC could not be told/);
  assert.match(not.text, /still lists this computer as "study"/);
  assert.match(not.text, /On Main PC: Computers → study → Advanced → Remove from this list/);
  // The Leave sheet of a stopped link names the way that keeps one entry there.
  assert.match(joinState({ via: 'link', state: 'waiting', stopped: 'certificate' }).leave, /Link again instead/);
  assert.equal(joinState({ via: 'link', state: 'up', name: 'study' }).leave, null);
});
