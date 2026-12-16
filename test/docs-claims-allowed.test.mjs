// README's "Is this allowed?" (the site's /docs/is-this-allowed/ is built from it): Anthropic's words quoted exactly,
// with the page and the day they were read, and every claim about Hoprig held to the code that makes it true. The one
// place Hoprig keeps a Claude token (a provider made with `claude setup-token`) is said as it is, so no sentence may
// say Hoprig never stores one while such providers exist.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.join(import.meta.dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const flat = (t) => t.replace(/\s*\n\s*(> )?/g, ' ');
const section = () => {
  const s = read('README.md');
  const from = s.indexOf('## Is this allowed?\n');
  assert.ok(from > 0, 'the section is there');
  return s.slice(from, s.indexOf('\n## ', from + 5));
};

const LINK = 'https://code.claude.com/docs/en/legal-and-compliance';
const QUOTES = [
  'Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users. Moreover, developers may not collect, store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic\'s own flow.',
  'Nor does it prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription, including where a platform hosts Claude Code as described under *Can customers offer Claude Code in their products?* above.',
  'Advertised usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the Agent SDK.',
  'Anthropic reserves the right to take measures to enforce these restrictions and may do so without prior notice.',
];

test('Is this allowed: Anthropic\'s page, the day it was read, and its words exactly', () => {
  const s = flat(section());
  assert.ok(s.includes(`[Claude Code: legal and compliance](${LINK}) says (read on 16 Dec 2026):`), 'the page and the day');
  for (const q of QUOTES) assert.ok(s.includes(`"${q}"`), q.slice(0, 60));
  assert.ok(s.includes('Read the sources yourself (read on 16 Dec 2026):'), 'the sources keep their day');
});

test('Is this allowed: what it says of Hoprig is what the code does', () => {
  const s = flat(section());
  // Sign-in through Claude Code's own flow, in a terminal of the dashboard's own.
  assert.ok(s.includes('the dashboard runs `claude auth login` in a terminal of its own'));
  assert.match(read('src/server/claudelogin.mjs'), /The server holds `claude auth login` in a terminal of its own/);
  // The router never sends a plan's token as a key, and keeps only a short fingerprint of the sign-in header.
  assert.ok(s.includes('a plan\'s token pasted as an API key is refused'));
  assert.match(read('src/router.mjs'), /isSubscriptionToken\(profile\.env\.ANTHROPIC_API_KEY\)/);
  assert.match(read('src/routerstate.mjs'), /createHash\('sha256'\)\.update\(t\)\.digest\('hex'\)\.slice\(0, 12\)/);
  // The one place a token is kept: the provider's file, readable only by the user; the own-folder way keeps none.
  assert.ok(s.includes('**The one place Hoprig keeps a Claude token.**'));
  assert.ok(s.includes('a provider with a Claude folder of its own: there Claude Code keeps its own sign-in, and Hoprig keeps no token.'));
  assert.match(read('src/profiles.mjs'), /fs\.writeFileSync\(tmp, lines\.join\('\\n'\) \+ '\\n', \{ mode: 0o600 \}\);/);
  assert.match(read('src/profiles.mjs'), /export const ownFolder = \(p\) => !!\(p && p\.env && p\.env\.CLAUDE_CONFIG_DIR\);/);
  // Moving the sign-in file to another computer is off unless chosen.
  assert.ok(s.includes('It is off unless you choose it.'));
  assert.match(read('src/move/bundle.mjs'), /DEFAULT_OPTIONS = Object\.freeze\(\{ signIn: false,/);
});

test('no sentence says Hoprig never stores a Claude token while setup-token providers exist', () => {
  assert.match(read('src/menu.mjs'), /\['setup-token'\]/, 'a provider can still be made with setup-token');
  for (const f of ['README.md', ...fs.readdirSync(path.join(ROOT, 'docs')).filter((n) => n.endsWith('.md')).map((n) => `docs/${n}`)]) {
    assert.doesNotMatch(flat(read(f)), /never (stores|keeps|saves) (a|any|your) (Claude )?(token|sign-in|credentials?)/i, f);
  }
});
