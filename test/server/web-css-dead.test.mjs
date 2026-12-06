// Rules in web/style.css that no page draws (LBL-60): the blue word of New session's More options and the typewriter
// path of its old folder line went, their rules stayed. A class named here must be in no page file again.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const WEB = fileURLToPath(new URL('../../web/', import.meta.url));
const css = fs.readFileSync(path.join(WEB, 'style.css'), 'utf8');
const pages = fs.readdirSync(WEB, { recursive: true }).map(String).filter((f) => /\.(js|html)$/.test(f) && !f.startsWith('vendor')).map((f) => fs.readFileSync(path.join(WEB, f), 'utf8')).join('\n');

test('LBL-60: style.css has no rule for .ns-more-sum or .crumb, and no page uses them', () => {
  for (const cls of ['ns-more-sum', 'crumb']) {
    assert.doesNotMatch(css, new RegExp(`\\.${cls}[ ,{:]`), `.${cls} in style.css`);
    assert.doesNotMatch(pages, new RegExp(`[.'" ]${cls}(?![\\w-])`), `${cls} in a page file`);
  }
});

// More rules for parts no page draws any more: the page code went in earlier changes, the rules stayed.
const GONE = [
  ['the old provider rows', ['prow']],
  ['the buttons of a provider row', ['acct-signin', 'acct-more']],
  ['the old parts of the public link', ['addon-part', 'addon-part-head', 'addon-part-title', 'addon-address']],
  ['the Claude Code line of a computer row', ['mrow-claude']],
  ['the old sticky bar of New session', ['stickybar']],
  ['the scope line of Coding tools', ['ct-scope']],
  ['the small switch', ['mini-switch', 'switch.small']],
];
for (const [what, list] of GONE) {
  test(`style.css has no rule for ${what}, and no page uses it`, () => {
    for (const cls of list) {
      const name = cls.replace('.', '\\.');
      assert.doesNotMatch(css, new RegExp(`\\.${name}(?![\\w-])`), `.${cls} in style.css`);
      assert.doesNotMatch(pages, new RegExp(`[.'" ]${name}(?![\\w-])`), `${cls} in a page file`);
    }
  });
}
