// A click handler that reads its event's currentTarget after an await gets null: the browser sets currentTarget
// only while the event is being handed out. Skills → Tools did that after its "Install rea?" sheet, so Run it threw
// "Cannot set properties of null (setting 'disabled')" and nothing was installed and nothing was said. Every page file
// keeps the button in a variable before the first await (or reads it before any await at all).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web');

/** The body of the function whose `{` is at `open`: up to its matching `}` (strings and templates are skipped). */
function bodyAt(src, open) {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === "'" || c === '"' || c === '`') {
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      i = src.indexOf('\n', i);
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return src.slice(open, i + 1);
  }
  return src.slice(open);
}

test('no page handler reads its event currentTarget after an await', () => {
  const bad = [];
  for (const f of fs.readdirSync(WEB).filter((x) => x.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(WEB, f), 'utf8');
    for (const m of src.matchAll(/async \((\w+)\) => \{/g)) {
      const body = bodyAt(src, m.index + m[0].length - 1);
      const first = body.indexOf('await ');
      if (first < 0) continue;
      if (new RegExp(`\\b${m[1]}\\.currentTarget\\b`).test(body.slice(first))) bad.push(`${f}:${src.slice(0, m.index).split('\n').length}`);
    }
  }
  assert.deepEqual(bad, []);
});
