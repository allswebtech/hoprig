// The sign-in page's head speaks to a person, not a programmer: what Hoprig holds, in plain words.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const page = fs.readFileSync(new URL('../../web/login.html', import.meta.url), 'utf8');

test('the sign-in page says what it opens in plain words', () => {
  const sub = /<p class="login-sub">([^<]*)<\/p>/.exec(page);
  assert.ok(sub, 'the page has its subtitle');
  assert.equal(sub[1], 'Your coding sessions, on this computer and your other computers', 'the name Home uses for them');
  assert.doesNotMatch(sub[1], /Claude Code sessions|linked to it/);
});

// G1 (fresh-install look, 2 Dec 2026): the page said "Password" and nothing more, so a person who did not keep the
// installer's last lines could not know where it is. One line, always shown, says only what the person who installed it
// can do on that computer: where set-up wrote it, and the command that sets a new one.
test('G1: the sign-in page says where the password is and what to do when it is forgotten', () => {
  const where = /<p class="hint login-where">([\s\S]*?)<\/p>/.exec(page);
  assert.ok(where, 'the line is on the page itself, also before any script runs');
  const said = where[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  assert.equal(said, 'Your password is in the file dashboard-password.txt on the computer Hoprig runs on (unless you chose your own); to choose a new one, type hoprig passwd there.');
  const setup = fs.readFileSync(new URL('../../src/setup/setup.mjs', import.meta.url), 'utf8');
  assert.match(setup, /defaultPasswordFile = \(\) => path\.join\(configDir\(\), 'dashboard-password\.txt'\)/, 'the file set-up writes');
  const cli = fs.readFileSync(new URL('../../src/server/cli.mjs', import.meta.url), 'utf8');
  assert.match(cli, /\$\{A\} passwd +set the dashboard password/, 'the command it names');
  assert.ok(page.indexOf('login-where') > page.indexOf('id="error"'), 'under the form, after what a wrong password says');
});

// SETTINGS-2 (walk of 2 Dec 2026): the page said Log in, the README and Settings say sign in. One word.
test('SETTINGS-2: the sign-in page says sign in, never log in', () => {
  const js = fs.readFileSync(new URL('../../web/login.js', import.meta.url), 'utf8');
  assert.match(page, /<title>Sign in<\/title>/);
  assert.match(page, /<button class="btn primary block" type="submit">Sign in<\/button>/);
  assert.match(js, /document\.title = `\$\{APP_NAME\} – sign in`/);
  // What a person reads: the page's text without its tags, and the script's strings that are not an API path.
  const seen = [page.replace(/<[^>]+>/g, ' '), ...(js.match(/'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g) || []).filter((x) => !/^['`]api\//.test(x))];
  for (const text of seen) assert.doesNotMatch(text, /\blog ?in\b/i, text);
});

// M2 of the round of 16 Dec 2026 (walk F14): a person on a phone at this page had no word on how to get in without
// the password. One line under the password's line, always shown, also before any script runs.
test('M2: the sign-in page says how a phone gets in: Settings → Phones on the computer, and the code', () => {
  const line = /<p class="hint login-phone">([^<]*)<\/p>/.exec(page);
  assert.ok(line, 'the line is on the page itself');
  assert.equal(line[1], 'On a phone? Open Hoprig on the computer, go to Settings → Phones, and scan the code.');
  assert.ok(page.indexOf('login-phone') > page.indexOf('login-where'), 'under the line about the password');
});
