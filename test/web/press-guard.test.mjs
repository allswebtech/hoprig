// btnfeel: every press that asks the server goes through the one press rule (web/lib.js press). h() wraps each onclick
// and onsubmit by itself; a listener added by hand (addEventListener('click'), .onclick =) must wrap itself in press().
// This reads the pages' code and fails for a hand-added click or submit listener that reaches api() without press(),
// and for an h() control that opts out (press: false), unless it is in the closed list below with its reason.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web');

// file: the variable of the listener (or 'press:false' for an h() control that opts out) → why it stays outside.
const EXCEPTIONS = {
  // The App chat's Send: at the press the box empties and Stop takes its place (the message on its way is a turn);
  // a spinner on Send and a line beside it would say the same a second time. A message that does not arrive is back in
  // the box with "Not sent" and Retry (test/chat/composer-sendnow.test.mjs).
  'chat/composer.js:press:false': 'Send says its press in the box itself: emptied, with Stop in its place at once',
};

function skipString(src, i) {
  const q = src[i];
  for (i++; i < src.length && src[i] !== q; i++) {
    if (src[i] === '\\') i++;
    else if (q === '`' && src[i] === '$' && src[i + 1] === '{') i = closing(src, i + 1);
  }
  return i;
}
/** The index of the bracket that closes the one at `open`. */
function closing(src, open) {
  const o = src[open];
  const c = { '{': '}', '(': ')', '[': ']' }[o];
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (ch === "'" || ch === '"' || ch === '`') i = skipString(src, i);
    else if (ch === '/' && src[i + 1] === '/') i = src.indexOf('\n', i);
    else if (ch === '/' && src[i + 1] === '*') i = src.indexOf('*/', i) + 1;
    else if (ch === o) depth++;
    else if (ch === c && --depth === 0) return i;
  }
  return src.length;
}
/** The text of the handler given at `i` (an arrow, a function, or a name), up to its end. */
function handlerAt(src, i) {
  const rest = src.slice(i);
  const name = /^\s*([A-Za-z_$][\w$]*)\s*(?=[,)]|;|$)/.exec(rest);
  if (name) return { name: name[1] };
  const head = /^\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>\s*/.exec(rest) || /^\s*(?:async\s*)?function\s*[\w$]*\s*\([^)]*\)\s*/.exec(rest);
  if (!head) return { text: rest.slice(0, 200) };
  const j = i + head[0].length;
  if (src[j] === '{') return { text: src.slice(i, closing(src, j) + 1) };
  return { text: rest.split('\n')[0] };
}

function pageFiles(dir = WEB) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? pageFiles(path.join(dir, f.name)) : f.name.endsWith('.js') ? [path.join(dir, f.name)] : []));
}

/** The local functions of a file by name: `const x = (…) => …` and `function x(…) {…}`. */
function localFunctions(src) {
  const fns = new Map();
  for (const m of src.matchAll(/(?:const|let)\s+([\w$]+)\s*=\s*(?=(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>)/g)) fns.set(m[1], handlerAt(src, m.index + m[0].length).text || '');
  for (const m of src.matchAll(/(?:async\s+)?function\s+([\w$]+)\s*\([^)]*\)\s*\{/g)) fns.set(m[1], src.slice(m.index, closing(src, m.index + m[0].length - 1) + 1));
  return fns;
}

/** Whether `text` calls api(), itself or through a local function (two steps deep). */
function reachesApi(text, fns, depth = 0) {
  if (/\bapi\(/.test(text)) return true;
  if (depth >= 2) return false;
  for (const [k, body] of fns) if (body !== text && new RegExp(`(?<![\\w$.])${k.replace('$', '\\$')}\\(`).test(text) && reachesApi(body, fns, depth + 1)) return true;
  return false;
}

/** Every hand-added click or submit listener that reaches api(): { key, at, wrapped }. */
function handListeners() {
  const out = [];
  for (const f of pageFiles()) {
    const rel = path.relative(WEB, f).split(path.sep).join('/');
    if (rel === 'lib.js') continue; // the rule itself
    const src = fs.readFileSync(f, 'utf8');
    const fns = localFunctions(src);
    for (const m of src.matchAll(/([\w$]+)\.addEventListener\('(?:click|submit)',\s*|([\w$]+)\.on(?:click|submit)\s*=\s*/g)) {
      const start = m.index + m[0].length;
      const at = `${rel}:${src.slice(0, m.index).split('\n').length}`;
      const key = `${rel}:${m[1] || m[2]}`;
      if (/^press\(/.test(src.slice(start))) {
        out.push({ key, at, wrapped: true });
        continue;
      }
      const hd = handlerAt(src, start);
      const text = hd.name ? fns.get(hd.name) || '' : hd.text;
      if (reachesApi(text, fns)) out.push({ key, at, wrapped: false });
    }
  }
  return out;
}

test('btnfeel: no hand-added click or submit listener reaches api() outside the press rule', () => {
  const bad = handListeners().filter((l) => !l.wrapped && !EXCEPTIONS[l.key]).map((l) => l.at);
  assert.deepEqual(bad, [], 'wrap it: el.addEventListener(\'click\', press(el, async () => …))');
});

test('btnfeel: no h() control opts out of the press rule without its reason here', () => {
  const bad = [];
  for (const f of pageFiles()) {
    const rel = path.relative(WEB, f).split(path.sep).join('/');
    if (rel === 'lib.js') continue;
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/\bpress:\s*false\b/g)) if (!EXCEPTIONS[`${rel}:press:false`]) bad.push(`${rel}:${src.slice(0, m.index).split('\n').length}`);
  }
  assert.deepEqual(bad, []);
});

test('btnfeel: the list of exceptions is closed: each one is still in the code, each with its reason', () => {
  const found = new Set(handListeners().filter((l) => !l.wrapped).map((l) => l.key));
  for (const [k, why] of Object.entries(EXCEPTIONS)) {
    assert.ok(why.length > 10, `${k} says why`);
    if (!k.endsWith(':press:false')) assert.ok(found.has(k), `${k} is no longer an exception: take it out of the list`);
  }
});

test('btnfeel: the guard finds a hand-added listener (it reads the code it means to)', () => {
  const all = handListeners();
  assert.ok(all.length >= 10, `found ${all.length}`);
  assert.ok(all.some((l) => l.key === 'brain.js:go' && l.wrapped), 'the AI brain\'s Save is one, wrapped');
  for (const k of ['gateways.js:go', 'gatewaydefine.js:yes', 'gatewaydefine.js:go']) assert.ok(all.some((l) => l.key === k && l.wrapped), `${k} is wrapped`);
});

test('btnfeel: the gateway page says its own steps, so the shared rule adds no line beside them', () => {
  const acts = fs.readFileSync(path.join(WEB, 'gatewayacts.js'), 'utf8');
  // Start, Restart, Stop (press) and Install, Update, Remove (addonJob): each marks its button before its request.
  for (const fn of ['async function press(ctx', 'export async function addonJob(']) {
    const body = acts.slice(acts.indexOf(fn), acts.indexOf('await api(', acts.indexOf(fn)));
    assert.match(body, /ownSteps\(el\)/, `${fn} marks its button`);
  }
  for (const f of ['gateways.js', 'gatewaydefine.js']) {
    const src = fs.readFileSync(path.join(WEB, f), 'utf8');
    for (const m of src.matchAll(/addEventListener\('click', press\(/g)) assert.match(src.slice(m.index, m.index + 3000), /\}, \{ lines: false \}\)\);/, `${f}: its own busy words stay alone`);
  }
});
