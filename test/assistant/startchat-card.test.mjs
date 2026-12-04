// TIAACTS-16: the card of a paid start read "Start a Claude Code chat in <the whole path> on this under keyk (paid API
// provider), as Settings → New-session defaults say". It names the project and the provider's label now.
import assert from 'node:assert/strict';
import test from 'node:test';
import { start_chat } from '../../src/assistant/chats.mjs';

const lines = async (a, ctx) => start_chat.cardLines(a, await start_chat.before({}, a, ctx));

test('TIAACTS-16: a start names the project and the provider by its label, the full folder apart', async () => {
  const a = { folder: '/home/owner/projects/app', account: 'keyk', message: 'fix it' };
  const l = await lines(a, { accountKind: 'api', accountLabel: 'Key K', accountPaid: true });
  assert.equal(l[0], 'Start a Claude Code chat in app on Key K (billed by use)');
  assert.ok(l.includes('Folder: /home/owner/projects/app'));
  assert.ok(l.includes('First message: fix it'));
  assert.doesNotMatch(l.join('\n'), /on this under|New-session defaults|keyk/);
  // A key marked as a plan is not billed by use; another computer is named; no label: the provider's name.
  assert.equal((await lines(a, { accountKind: 'api', accountLabel: 'Key P', accountPaid: false }))[0], 'Start a Claude Code chat in app on Key P');
  assert.equal((await lines({ ...a, computer: 'office' }, { accountKind: 'subscription', accountLabel: 'Plan A', accountPaid: false }))[0], 'Start a Claude Code chat in app on Plan A, on the computer office');
  assert.equal((await lines(a, {}))[0], 'Start a Claude Code chat in app on keyk');
});
