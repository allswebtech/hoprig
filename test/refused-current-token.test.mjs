// The Providers page and "hoprig auto status" say a sign-in was refused only for the token in the provider's file now.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from './server/helpers.mjs';

const box = sandbox('refused-current-token');
test.after(() => box.cleanup());
const P = await import('../src/profiles.mjs');
const A = await import('../src/autoswitch.mjs');
const S = await import('../src/routerstate.mjs');

test('refused while the token is the one refused; not once the provider was signed in again', () => {
  P.writeProfile('sub', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-first-signin' } });
  A.setAutoSwitch({ enabled: true, order: ['sub'] });
  S.noteRefused('sub', 'Claude answered 401');
  A.markLimited('sub', { until: Date.now() + 10 * 60_000, reason: 'auth' });
  assert.ok(S.providerFacts(P.readProfile('sub')).signinRefused, 'the page says refused');
  assert.match(A.autoStatusLines().join('\n'), /No provider can take this work now\. Max is not signed in\./);
  P.writeProfile('sub', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-second-signin' } });
  const f = S.providerFacts(P.readProfile('sub'));
  assert.equal(f.signinRefused, undefined, 'the page: not refused');
  assert.equal(f.signedIn, true);
  const lines = A.autoStatusLines().join('\n');
  assert.doesNotMatch(lines, /refused|not signed in/);
  assert.doesNotMatch(lines, /No provider can take this work now/);
});
