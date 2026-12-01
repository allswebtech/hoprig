// R1 at a terminal's reply end (design E, E6): an Auto session on a subscription near its wall is restarted as the next
// subscription of the order at its reply's end (its run's stopAt), not cut at the wall later; a next one the router can
// serve itself (a key, a gateway) is left to the router's next turn start; the way back never goes onto a provider that
// was left at its wall until that window resets. The chat asks the same function (replyEndFor). Labels Max, Max 2.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-rules-launcher-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
delete process.env.HOPRIG_PROFILES_DIR;
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const P = await import('../../src/profiles.mjs');
const A = await import('../../src/autoswitch.mjs');
const S = await import('../../src/routerstate.mjs');
const B = await import('../../src/router/back.mjs');

P.writeProfile('max', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-subscription-token-1' } });
P.writeProfile('max2', { label: 'Max 2', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-subscription-token-2' } });
P.writeProfile('plank', { label: 'Plan K', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9/', ANTHROPIC_AUTH_TOKEN: 'made-up-k' } });
const SID = '77777777-7777-4777-8777-777777777777';
const used = (name, pct) => S.saveProfileUsage(name, { at: Date.now(), fiveHour: { pct, resetsAt: Date.now() + 2 * 3600_000 } });

test('near the wall at a reply end: the terminal is restarted as the next subscription, with the line and its reason', () => {
  A.setAutoSwitch({ enabled: true, order: ['max', 'max2'], mode: 'order' });
  used('max', 97);
  used('max2', 20);
  const end = B.replyEndFor('max', SID);
  assert.equal(end.to, 'max2');
  assert.equal(end.why, 'Moved to Max 2 at the end of this reply: Max had 3% of its 5-hour limit left.');
  const seen = { limit: 0, stop: 0 };
  assert.equal(B.terminalStep({ stopAt: 10, sessionId: SID, background: [], bgCommands: 0 }, seen, 'max'), 'wall');
  assert.equal(seen.end.to, 'max2', 'the launcher reads what to say from the look');
  assert.equal(B.terminalStep({ stopAt: 10, sessionId: SID, background: [], bgCommands: 0 }, seen, 'max'), null, 'once per reply end');
  assert.ok(S.wallsNow().max, 'the wall is kept');
});

test('background work does not hold the wall move back (the wall would end it anyway): the step says work runs', () => {
  const seen = { limit: 0, stop: 0 };
  assert.equal(B.terminalStep({ stopAt: 20, sessionId: SID, background: ['agent'], bgCommands: 0 }, seen, 'max'), 'wall');
  assert.equal(seen.work, true, 'the continue prompt goes with it');
});

test('the way back never onto the provider left at its wall, until its window resets', () => {
  assert.equal(B.autoMove('max2', 'return'), null, 'Max is free but at its wall');
  const seen = { limit: 0, stop: 0 };
  assert.equal(B.terminalStep({ stopAt: 30, sessionId: SID, background: [], bgCommands: 0 }, seen, 'max2'), null);
});

test('the identity the restart takes leaves the wall out', async () => {
  const L = await import('../../src/launch.mjs');
  const id = await L.autoIdentityFor({ loginStatus: async () => ({ loggedIn: true }), avoid: ['max'] });
  assert.equal(id.name, 'max2');
});

test('the next one is a key the router serves: no restart here, the router moves the next turn', () => {
  fs.rmSync(path.join(process.env.HOPRIG_STATE_DIR, 'walls.json'), { force: true });
  A.setAutoSwitch({ order: ['max', 'plank', 'max2'] });
  assert.equal(B.replyEndFor('max', SID), null);
  assert.equal(B.terminalStep({ stopAt: 40, sessionId: SID, background: [], bgCommands: 0 }, { limit: 0, stop: 0 }, 'max'), null);
});

test('room left: no move, and a session that is not near its wall keeps the 0.4.4 way back', () => {
  fs.rmSync(path.join(process.env.HOPRIG_STATE_DIR, 'walls.json'), { force: true });
  A.setAutoSwitch({ order: ['max', 'max2'] });
  used('max', 40);
  assert.equal(B.replyEndFor('max', SID), null);
  assert.equal(B.terminalStep({ stopAt: 50, sessionId: SID, background: [], bgCommands: 0 }, { limit: 0, stop: 0 }, 'max2'), 'return');
});

test('a measured reserve from the router (the session shares) moves a big conversation earlier', () => {
  used('max', 89); // 11% left
  S.saveRouterSessions({ [SID]: { profile: 'max', at: Date.now(), shares: [6, 6, 6] } });
  assert.equal(B.replyEndFor('max', SID).to, 'max2', '12% reserve');
  S.saveRouterSessions({ [SID]: { profile: 'max', at: Date.now(), shares: [1, 1, 1] } });
  fs.rmSync(path.join(process.env.HOPRIG_STATE_DIR, 'walls.json'), { force: true });
  assert.equal(B.replyEndFor('max', SID), null, '2% reserve');
});
