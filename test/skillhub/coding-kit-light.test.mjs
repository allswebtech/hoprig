// The coding kit's light rule for browser runs (skills/coding-kit/references/prove.md): tools first, AI only where it is
// needed, with the numbers of Hoprig's measurement of 19 December 2026 (a 6-step form flow on a local page, the same
// flow through each driver, tokens as characters / 4) and where they come from. A number that changes changes here.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8').replace(/\s+/g, ' ');
const prove = read('skills/coding-kit/references/prove.md');

test('the kit says the order with the measured tokens and their source', () => {
  assert.match(prove, /\*\*Browser runs, lightest first\*\* \(Hoprig's measurement of 19 December 2026: one 6-step form flow on a local page through each driver, tokens as characters \/ 4\)\./);
  assert.match(prove, /A known flow: a Playwright script \(about 155 tokens, the script and its one result line\)\./);
  assert.match(prove, /Exploring a page: a text snapshot \(agent-browser's `snapshot -i` with its SKILL\.md: about 980 tokens; Playwright's `ariaSnapshot\(\)` in a script costs no tool definitions\)\./);
  assert.match(prove, /A browser MCP only when the user asks for one \(Playwright MCP 0\.0\.88: about 5,900 tokens, 5,460 of them its 25 tool definitions on every turn\)\./);
});

test('the kit names Lightpanda as optional for many-page text work and does not offer Obscura, with the reasons', () => {
  assert.match(prove, /\*\*Many pages, text only\*\* \(a crawl, routes that must answer with content\): Lightpanda, where it is installed, read the same text of 50 pages 1\.8 times faster \(0\.62 against 1\.12 s\) with half the browser memory; it applies no stylesheet, so visibility, layout and pictures stay on Chrome's headless shell\./);
  assert.match(prove, /Obscura is not used: it reported an uncaught page error as a console message and missed the console error of a script that did not load\./);
  // Never installed by the session: the kit's floor (SKILL.md) holds.
  assert.match(read('skills/coding-kit/SKILL.md'), /Never install a skill, a tool, Python or a package yourself/);
});
