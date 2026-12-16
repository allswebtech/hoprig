// The design tokens of the dashboard (round of 16 Dec 2026, redesign section 2): spacing, font sizes, radii and the
// status colours live in :root of web/style.css, the style sheets outside web/chat/ use them instead of raw pixel
// values, and the status words have one class each. The token values are the old pixel values, so the move changes
// nothing on screen.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const WEB = fileURLToPath(new URL('../../web/', import.meta.url));
const read = (f) => fs.readFileSync(path.join(WEB, f), 'utf8');
const css = read('style.css');
// The style sheets this guard covers: web/*.css, web/desktop/ and web/editor/. The chat's sheets are not touched.
const SHEETS = [
  ...fs.readdirSync(WEB).filter((f) => f.endsWith('.css')),
  ...['desktop', 'editor'].flatMap((d) => fs.readdirSync(path.join(WEB, d)).filter((f) => f.endsWith('.css')).map((f) => `${d}/${f}`)),
];
const rootBlock = /^:root \{([^}]*)\}/m.exec(css)?.[1] || '';
const tokenValue = (name) => new RegExp(`(?:^|[;\\s])--${name}:\\s*([^;]+);`).exec(rootBlock)?.[1].replace(/\s*\/\*.*$/, '').trim();

const SPACING = { 'sp-1': '2px', 'sp-2': '4px', 'sp-3': '6px', 'sp-4': '8px', 'sp-5': '10px', 'sp-6': '12px', 'sp-7': '14px', 'sp-8': '16px', 'sp-9': '18px', 'sp-10': '20px', 'sp-11': '24px' };
const FONT = { 'fs-2xs': '11px', 'fs-xs': '12px', 'fs-sm': '13px', fs: '14px', 'fs-lg': '15px', 'fs-md': '16px', 'fs-title': '19px', 'fs-xl': '22px' };
const RADIUS = { 'r-2xs': '4px', 'r-xs': '6px', 'r-sm': '8px', r: '10px', 'r-md': '12px', 'r-lg': '14px', 'r-modal': '20px', 'r-pill': '999px' };

test('spacing, font size and radius tokens are in :root with their pixel values', () => {
  for (const [name, px] of Object.entries({ ...SPACING, ...FONT, ...RADIUS })) assert.equal(tokenValue(name), px, `--${name}`);
});

test('the status tokens point at colours that exist already; no new colour', () => {
  const want = { 'st-working': 'var(--accent)', 'st-needs': 'var(--warn)', 'st-stopped': 'var(--danger)', 'st-done': 'var(--ok)', 'st-off': 'var(--muted)' };
  for (const [name, v] of Object.entries(want)) assert.equal(tokenValue(name), v, `--${name}`);
});

test('one class per status word, defined once in style.css, coloured only by the status tokens', () => {
  // Thing: Session, Computer, Provider (redesign 2.2). Sign in is a button, not a chip, so it has no class.
  const WORDS = {
    working: '--st-working', 'needs-you': '--st-needs', 'at-its-limit': '--st-needs', stopped: '--st-stopped', done: '--st-done',
    online: '--st-done', offline: '--st-off', 'setting-up': '--info', ready: '--st-done',
  };
  assert.match(css, /^\.st \{[^}]*display: inline-flex/m, 'the .st base: a word with a dot');
  assert.match(css, /^\.st::before \{[^}]*border-radius: 50%[^}]*background: var\(--st-c\)/m, 'the dot takes the status colour');
  for (const [word, token] of Object.entries(WORDS)) {
    const rules = css.match(new RegExp(`^\\.st\\.st-${word} \\{[^}]*\\}`, 'gm')) || [];
    assert.equal(rules.length, 1, `.st.st-${word} once`);
    assert.match(rules[0], new RegExp(`--st-c: var\\(${token}\\)`), `.st-${word} uses ${token}`);
    assert.doesNotMatch(rules[0], /#[0-9a-f]{3,8}\b|rgb/i, `.st-${word} writes no colour of its own`);
  }
});

// Declarations of a property in a sheet: [property, value] pairs, custom properties left out.
const decls = (text) => [...text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([a-z-]+)\s*:\s*([^;{}]+)/g)].map((m) => [m[1], m[2]]);
const rawIn = (value, list) => [...value.matchAll(/(?<![\w.-])(\d+)px\b/g)].map((m) => m[1]).filter((n) => list.includes(n));

test('no gap, padding, margin, font size or radius in these sheets uses a raw value that has a token', () => {
  const left = [];
  for (const f of SHEETS) {
    for (const [prop, value] of decls(read(f))) {
      let hit = [];
      if (/^(gap|row-gap|column-gap|padding(-[a-z]+)*|margin(-[a-z]+)*)$/.test(prop)) hit = rawIn(value, ['2', '4', '6', '8', '10', '12', '14', '16', '18', '20', '24']);
      else if (prop === 'font-size') hit = rawIn(value, ['11', '12', '13', '14', '15', '16', '19', '22']);
      else if (/^border(-[a-z]+)*-radius$/.test(prop)) hit = rawIn(value, ['4', '6', '8', '10', '12', '14', '20', '99', '999']);
      if (hit.length) left.push(`${f}: ${prop}: ${value.trim()}`);
    }
  }
  assert.deepEqual(left, []);
});

test('the raw font sizes that stay are the ones listed at the top of style.css', () => {
  const head = /^\/\*[\s\S]*?\*\//.exec(css)[0];
  const listed = new Set((/Raw font sizes that stay[^:]*:([^\n*]*)/.exec(head)?.[1] || '').match(/\d+(?:\.\d+)?px/g) || []);
  assert.ok(listed.size, 'the list at the top of style.css');
  const raw = new Set();
  for (const f of SHEETS) for (const [prop, value] of decls(read(f))) if (prop === 'font-size') for (const m of value.matchAll(/(?<![\w.-])(\d+(?:\.\d+)?)px\b/g)) raw.add(`${m[1]}px`);
  for (const px of raw) assert.ok(listed.has(px), `${px} stays raw but is not in the list`);
});

test('the stray colours are gone (redesign 2.4)', () => {
  // The empty run log line sits on the console box (.output), so it takes the console's text token, softened:
  // --muted there would be dark grey on near black.
  assert.doesNotMatch(read('page-projects.css'), /#8b95a7/i, 'no raw grey for the empty log line');
  assert.match(read('page-projects.css'), /\.pj-log:empty::before \{[^}]*color: color-mix\(in srgb, var\(--console-text\) \d+%, transparent\)/);
  const session = read('page-session.css');
  assert.doesNotMatch(session, /#0f1115|#c0392b/i);
  assert.match(session, /var\(--term-bg, var\(--console-bg\)\)/, 'the terminal falls back to the console token');
  assert.match(session, /\.upload-status\.error \{ color: var\(--danger\); \}/);
  assert.doesNotMatch(read('page-gatewaymanage.css'), /#888\b/);
});
