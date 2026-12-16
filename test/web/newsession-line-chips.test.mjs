// N2 (R-10, F22) and N3 (F23) of 16 Dec: New session says what a tap uses in one line under the projects
// ("Claude Code · Claude Max · Workstation · App"), which replaced the More options link and opens the options under
// it, Open in a terminal among them; the computer tabs are Home's computer chips.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { texts } from '../chat/fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} };
globalThis.location = { hash: '#/', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
const O = await import('../../web/newsession-options.js');
const C = await import('../../web/newsession-choice.js');
const popup = fs.readFileSync(new URL('../../web/newsession-popup.js', import.meta.url), 'utf8');
const home = fs.readFileSync(new URL('../../web/home.js', import.meta.url), 'utf8');
const say = (n) => texts(n).join(' ').replace(/\s+/g, ' ').trim();

test('the line: the coding tool, the provider, the computer, App or Terminal, and a one-time choice that is on', () => {
  const uses = { tool: 'Claude Code', provider: 'Claude Max', computer: 'Workstation' };
  assert.equal(O.startLine({ openAs: 'app', tool: 'claude' }, uses), 'Claude Code · Claude Max · Workstation · App');
  assert.equal(O.startLine({ openAs: 'app', tool: 'claude', earlier: true, worktree: true, also: ['blog', 'kits'] }, uses),
    'Claude Code · Claude Max · Workstation · App · An earlier conversation · On a branch of its own · Reads 2 other projects');
  assert.equal(O.startLine({ openAs: 'terminal', tool: 'claude', worktree: true }, uses), 'Claude Code · Claude Max · Workstation · Terminal', 'a branch is for the App only');
  assert.equal(O.startLine({ openAs: 'app' }, { computer: 'Workstation' }), 'Workstation · App', 'a part not known yet is left out, never guessed');
});

test('the line is the button: no More options word, a name for a screen reader, it opens the options', () => {
  const b = O.moreButton({ open: false, line: 'Claude Code · Claude Max · Workstation · App', onclick() {} });
  assert.equal(say(b), 'Claude Code · Claude Max · Workstation · App');
  assert.doesNotMatch(say(b), /More options/);
  assert.equal(b.attrs['aria-expanded'], 'false');
  assert.equal(b.attrs['aria-label'], 'Claude Code · Claude Max · Workstation · App. Change how it starts');
  const keys = O.optionsFor({ st: { openAs: 'app', tool: 'claude' }, tools: [], toolName: () => 'Claude Code', onchange() {} })
    .flatMap((n) => [n, ...(n.children || []).flatMap((c) => [c, ...(c.children || [])])]).map((x) => x.attrs && x.attrs['data-key']).filter(Boolean);
  assert.ok(keys.includes('terminal'), 'Open in a terminal stays in the options');
});

test('under the projects: the line and its options come after the projects, the provider is the one a start gets', () => {
  assert.match(popup, /h\('div\.ns-root', intro, pcSlot, status, projSlot, moreSlot, opts, actions\)/);
  assert.match(popup, /if \(here\) return providerWords\(ownIn\(here\) \|\| d\.recommended\);\n {4}return ownShown \? null : providerWords\(d\.recommended\);/, 'never a provider a tap will not use (review 3, M2)');
  assert.doesNotMatch(popup, /'More options'/);
});

test('the computer tabs are Home\'s chips: .chip, on when chosen, the computer mark and its name', () => {
  const row = C.computerChips({ chosen: '~', computers: [{ id: '~', name: 'Workstation' }, { id: 'lap', name: 'Laptop', disabled: true }], choose() {} });
  const [a, b] = row.children;
  assert.equal(a.className.trim(), 'chip on');
  assert.equal(b.className.trim(), 'chip');
  assert.equal(say(a), 'Workstation');
  assert.ok(a.children.some((c) => c.tag === 'svg' || /icon/.test(String(c.className || c.attrs?.class || ''))), 'the computer mark');
  assert.equal(a.attrs.role, 'radio', 'still a choice of one');
  assert.match(home, /h\(`button\.chip\$\{only === keyOf\(m\.machine\) \? '\.on' : ''\}/, "Home's own chip");
  assert.match(home, /icon\('cpu', \{ size: 15 \}\)/);
  const css = fs.readFileSync(new URL('../../web/style.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.ns-chip[ .:{]/, 'no chip of its own any more');
});
