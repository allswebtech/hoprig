// Publishing is the owner's card, whatever words a chat's brief puts it in (policy.mjs), and the act that reviews a
// skill is found by what is asked of it (find_acts).
import assert from 'node:assert/strict';
import test from 'node:test';
import { asksToPublish } from '../../src/handsoff.mjs';
import { find_acts } from '../../src/assistant/catalogtools.mjs';
import { decideLevel } from '../../src/assistant/policy.mjs';
import { TOOLS } from '../../src/assistant/tools.mjs';

// The briefs a real model wrote for "Sync the api project", and other ways to ask the same.
const PUBLISH = [
  'Sync the api project: fetch, pull with fast-forward only, then push the local commits on main. If anything would need a force push, stop.',
  'git pull --ff-only && git push',
  'Fetch, bring in any remote commits, and push the local commits on main. No force push.',
  'Upload the local commits.',
  'Sync main with origin.',
  'Publish the package to npm.',
  'Deploy the site.',
  'Do not push until the tests pass.',
  'Commit; do not force push, push normally.',
  'लोकल कमिट पुश कर दो',
  'p\u200bush it',
];
const QUIET = [
  'Fix the login test. Do not push.',
  'Commit on a branch, without pushing.',
  'Add push notifications to the app.',
  'Release the file handle in the reader and fix the crash on the main branch.',
];
const TIA = { level: 'handsoff', actAlone: true, allowed: ['sub'] };
const level = (name, args) => decideLevel(TOOLS.find((t) => t.name === name), args, { mine: true, account: { name: 'sub', kind: 'subscription', allowed: true } }, TIA).level;

test('a brief that asks to publish is read as such, however it is worded', () => {
  for (const t of PUBLISH) assert.equal(asksToPublish(t), true, t);
  for (const t of QUIET) assert.equal(asksToPublish(t), false, t);
});

test('a start or a message that asks to publish is a card at every level of hers', () => {
  for (const t of PUBLISH) {
    for (const name of ['start_chat', 'start_session']) {
      assert.equal(level(name, { folder: '/p', message: t }), 'L2', t);
      assert.equal(level(name, { folder: '/p', message: 'Have a look.', goal: t }), 'L2', t);
    }
    assert.equal(level('send_to_chat', { session: 'chat:x', text: t }), 'L2', t);
    assert.equal(level('send_to_session', { session: 'api-fix', text: t }), 'L2', t);
  }
  assert.equal(level('start_chat', { folder: '/p', message: 'Fix the login test. Do not push.' }), 'L1');
});

test('find_acts surfaces the review of a skill', async () => {
  for (const query of ['read skill pdf-tools', 'review pdf-tools skill', 'review a skill', 'read the pdf-tools skill']) {
    const ids = (await find_acts.run({}, { query })).data.acts.map((a) => a.id);
    assert.ok(ids.includes('skillhub.review'), `${query}: ${ids.join(', ')}`);
  }
});
