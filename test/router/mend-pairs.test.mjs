// Every pair of provider kinds of the design table (1.1): from S (a Claude subscription), K (an Anthropic key), C (a
// Claude-compatible address with a key) and G (a gateway), to each of the four. The first provider is at its limit, then
// a session of Claude Code (thinking, tool calls, cache marks with a time, a beta header) is asked. Where the work goes
// on without a stop, no error reaches Claude Code, at most two extra requests are sent at the first refusal and none after
// it is remembered, and Anthropic never sees a changed latest assistant message of its own. Where it restarts, Claude Code
// is told "limit reached, do not retry". Nothing here is a real account: every provider is a stand-in.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conversation, rig, standIn } from './standins.mjs';

const BETAS = 'claude-code-20250219,context-management-2025-06-27';
const KINDS = ['S', 'K', 'C', 'G'];
const NAMES = { S: 'sub', K: 'key', C: 'kimi', G: 'gw' };

// What each provider kind is made of. S and K go to the Anthropic stand-in (their limit is said once); C and G have a
// stand-in of their own. A kind that appears twice (from and to) gets a second stand-in.
function parts(from, to) {
  const servers = { anthropic: standIn('anthropic') };
  const profiles = {};
  const names = {};
  for (const [side, kind] of [['from', from], ['to', to]]) {
    const n = `${NAMES[kind]}${side === 'to' && from === to ? '2' : ''}`;
    names[side] = n;
    if (kind === 'S') profiles[n] = side === 'from' ? 'login' : 'token';
    else if (kind === 'K') profiles[n] = 'key';
    else {
      const server = `${kind}${side}`;
      servers[server] = standIn(kind === 'C' ? 'kimi' : 'gateway');
      profiles[n] = server;
    }
  }
  return { servers, profiles, names };
}

for (const from of KINDS) {
  for (const to of KINDS) {
    const goesOn = to !== 'S';
    test(`${from} to ${to}: ${goesOn ? 'goes on without a stop' : 'restarts as the other subscription'}`, async () => {
      const { servers, profiles, names } = parts(from, to);
      const r = await rig({ servers, profiles, order: [names.from, names.to], label: `pair-${from}${to}` });
      try {
        const source = from === 'S' || from === 'K' ? servers.anthropic : servers[`${from}from`];
        const target = to === 'K' ? servers.anthropic : servers[`${to}to`];
        source.state.mode = from === 'S' || from === 'K' ? 'limit-once' : 'limit';
        const out = await r.ask(conversation(), { as: names.from, betas: BETAS });
        if (!goesOn) {
          assert.equal(out.status, 429);
          assert.equal(out.headers['x-should-retry'], 'false', 'Claude Code ends at once and is started again as the other subscription');
          return;
        }
        assert.equal(out.status, 200, `no error reaches Claude Code: ${out.text}`);
        assert.ok(out.json.content[0].text.startsWith('made by'));
        assert.deepEqual(servers.anthropic.state.violations, []);
        const refused = target.refused();
        assert.ok(refused <= 2, `at most two extra requests at the first refusal (${refused})`);
        // The first provider is at its limit now, so the next requests go straight on, mended at once: nothing is refused.
        for (let i = 0; i < 2; i++) assert.equal((await r.ask(conversation(), { as: names.from, betas: BETAS })).status, 200);
        assert.equal(target.refused(), refused, 'none after it is remembered');
        assert.deepEqual(servers.anthropic.state.violations, []);
      } finally { r.close(); }
    });
  }
}
