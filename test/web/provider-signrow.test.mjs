// P9 (F48): a provider's page has one sign-in row: one line and two buttons (Sign in again, Another account), in place
// of two rows with almost the same line. Both presses do what their rows did before.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const page = fs.readFileSync(new URL('../../web/accounts.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../../web/page-providers.css', import.meta.url), 'utf8');
const own = page.slice(page.indexOf('function viewAccount('), page.indexOf('async function modelSheet('));

test('one sign-in row with its line and two buttons', () => {
  assert.match(own, /h\('span\.row-main', h\('span\.row-title', 'Sign-in'\), h\('span\.row-sub', line\),/);
  assert.match(own, /btn\('small secondary', \{ label: 'Sign in again',/);
  assert.match(own, /btn\('small secondary', \{ label: 'Another account', title: 'Sign in with another Claude account',/);
  assert.equal((own.match(/signRow\(/g) || []).length, 1, 'drawn once');
  assert.doesNotMatch(own, /act\('user', 'Sign in again'/, 'no row of its own any more');
  assert.doesNotMatch(own, /act\('user', 'Sign in with another account'/, 'no row of its own any more');
  assert.match(css, /\.acct-signbtns \{ display: flex; flex-wrap: wrap;/, 'the buttons wrap on a phone');
});

test('the presses keep their meaning and their conditions', () => {
  const call = own.slice(own.indexOf('      signRow('), own.indexOf("stored && ps.key !== 'signin' ? act('logout'"));
  assert.match(call, /'The old sign-in stays until the new one works\.' : 'Sessions keep running, on the new account\.'/);
  assert.match(call, /a\.kind === 'subscription' && ownPage && !needsSignin && !a\.signedOut \? \(\) => signInAgain\(a, d, refresh\) : null,/);
  assert.match(call, /\(stored && ps\.key !== 'signin'\) \|\| \(a\.kind === 'subscription' && ownPage && !needsSignin\)/);
  assert.match(call, /addWizard\(d, refresh, \{ signIn: a, another: true \}\) : switchAccount\(\{ done: refresh \}\)/);
  assert.match(own, /\(!again && !other \? null :/, 'no row when neither applies');
});
