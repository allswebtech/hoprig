// LBL-61: web/accounts.js imported copyText and never used it. Every name the page imports is used in it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

test('LBL-61: web/accounts.js uses every name it imports', () => {
  const src = fs.readFileSync(new URL('../../web/accounts.js', import.meta.url), 'utf8');
  const heads = [...src.matchAll(/^import \{([^}]*)\} from '[^']+';/gm)];
  const body = heads.reduce((s, m) => s.replace(m[0], ''), src);
  const names = heads.flatMap((m) => m[1].split(',').map((x) => x.trim().split(/\s+as\s+/).pop()).filter(Boolean));
  assert.ok(names.length > 20, 'the imports were read');
  const unused = names.filter((n) => !new RegExp(`\\b${n}\\b`).test(body));
  assert.deepEqual(unused, []);
});
