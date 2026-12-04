// Settings → Tia names, in the choice "Tia runs on", what Automatic picked now: "Automatic (now: <its label>)".
import assert from 'node:assert/strict';
import test from 'node:test';

// Just enough of a browser for the modules to load (the same stand-in as web-automations.test.mjs).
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

test('"Automatic" says what it picked now, by the provider\'s label', () => {
  assert.equal(typeof tia.automaticWords, 'function');
  const label = (n) => ({ max: 'Claude Max', auto: 'Auto mode' })[n] || n;
  assert.equal(tia.automaticWords({ runsOn: 'max', subsLimited: null }, label), 'Automatic (now: Claude Max)');
  assert.equal(tia.automaticWords({ runsOn: 'auto', subsLimited: null }, label), 'Automatic (now: Auto mode)');
  assert.equal(tia.automaticWords({ runsOn: null, subsLimited: { names: ['max'], until: null } }, label), 'Automatic (now: none, every subscription is at its limit)');
  assert.equal(tia.automaticWords({ runsOn: null, subsLimited: null }, label), 'Automatic (now: none)');
});

test('TIA-1: the main switch of Settings → Tia says the state it is in, never "on" while it is off', async () => {
  const fs = await import('node:fs');
  assert.equal(typeof tia.onOffLabel, 'function');
  assert.equal(tia.onOffLabel(false), 'Tia is off');
  assert.equal(tia.onOffLabel(true), 'Tia is on');
  const src = fs.readFileSync(new URL('../../web/tia.js', import.meta.url), 'utf8');
  assert.match(src, /const onOff = toggle\(onOffLabel\(s\.enabled\),/, 'the switch is drawn with the label of its state');
  assert.doesNotMatch(src, /toggle\(`\$\{NAME\} is on`/, 'no fixed "Tia is on" label');
});

test('TIA-26: with every provider unticked the page says she can use none, and draws it again after the Save', async () => {
  const fs = await import('node:fs');
  assert.equal(typeof tia.allowedNowWords, 'function');
  assert.equal(tia.allowedNowWords({ accountsDefault: false, allowed: [] }), ' Now: none: Tia can use no provider.');
  assert.match(tia.allowedNowWords({ accountsDefault: true, allowed: ['plana'] }), /^ Now: the default/);
  assert.equal(tia.allowedNowWords({ accountsDefault: false, allowed: ['plana'] }), '');
  // What Automatic picks with nothing ticked (the server's `automatic`): none.
  assert.equal(tia.automaticWords({ runsOn: null, subsLimited: null }), 'Automatic (now: none)');
  const src = fs.readFileSync(new URL('../../web/tia.js', import.meta.url), 'utf8');
  assert.match(src, /const nowLine = h\('span\.hint', v\.help\.accounts \+ allowedNowWords\(s\)\)/);
  const saveAll = src.slice(src.indexOf('const saveAll = async () => {'), src.indexOf('};', src.indexOf('const saveAll = async () => {')));
  assert.match(saveAll, /nowLine\.textContent = v\.help\.accounts \+ allowedNowWords\(r\.settings\)/, 'after a Save the Now line is drawn from what the server kept');
  assert.match(saveAll, /autoOption\.textContent = automaticWords\(r\.automatic \|\| r\.settings, nameOf\)/, 'and Automatic too');
});
