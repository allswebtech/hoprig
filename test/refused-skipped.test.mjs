// A provider whose sign-in Claude refused (401) is skipped by every chooser until its token is renewed, and is not moved
// onto by a chat that carries on at a limit.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import path from 'node:path';
import { sandbox } from './server/helpers.mjs';

test('a refused sign-in is skipped until its token changes', async (t) => {
  const box = sandbox('refusedskip');
  t.after(() => box.cleanup());
  const { writeProfile, listProfiles } = await import('../src/profiles.mjs');
  const { profilesDir } = await import('../src/paths.mjs');
  const A = await import('../src/autoswitch.mjs');
  const S = await import('../src/routerstate.mjs');
  const R = await import('../src/router.mjs');
  writeProfile('sub', { label: 'Max' });
  writeProfile('sub2', { label: 'Max 2' });
  writeProfile('sub3', { label: 'Max 3' });
  A.setAutoSwitch({ enabled: true, order: ['sub', 'sub2', 'sub3'] });
  assert.equal(A.nextProfile('sub'), 'sub2');
  S.noteRefused('sub2', 'Claude answered 401', Date.now() + 1000);
  assert.equal(A.nextProfile('sub'), 'sub3', 'the refused provider is not the next one');
  assert.equal(A.preferredAvailable('sub3'), 'sub', 'nor is it the one to go back to');
  assert.equal(A.unavailableProfiles().sub2.reason, 'auth');
  assert.equal('sub2' in A.limitedProfiles(), false, 'a refused sign-in is never counted or shown as at its limit');
  assert.equal(R.autoIdentity(['sub2', 'sub3'], listProfiles(), A.unavailableProfiles()).name, 'sub3', 'an Auto session starts as another account');
  // The renewed token: the provider file is newer than the refusal.
  const f = path.join(profilesDir(), 'sub2.env');
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(f, later, later);
  assert.equal(A.nextProfile('sub'), 'sub2', 'a new token: usable again');
  assert.equal('sub2' in A.unavailableProfiles(), false);
  S.noteRefused('sub2', 'Claude answered 401', Date.now() + 10_000);
  assert.equal(A.nextProfile('sub'), 'sub3');
  S.clearRefused('sub2');
  assert.equal(A.nextProfile('sub'), 'sub2', 'a good answer or a new sign-in takes the refusal off');
});
