// A new card of Tia's sends a push (H5-18): to the owner's address and to every paired phone, with a title and one
// plain line only, never what the card holds (its lines, its input, a command, a value). One push per card; a call
// that only reads, or one that acts at once, sends none.
import assert from 'node:assert/strict';
import test from 'node:test';
import { AuditLog } from '../../src/assistant/audit.mjs';
import { CardStore } from '../../src/assistant/cards.mjs';
import { createAssistantCore } from '../../src/assistant/core.mjs';
import { JobStore } from '../../src/assistant/jobs.mjs';
import { CARD_PUSH, createOps } from '../../src/assistant/ops.mjs';
import { sendNotification } from '../../src/server/notify.mjs';
import { FakeOps, baseState } from './fake-dashboard.mjs';

test('a staged card is pushed once, as the card itself; a read sends nothing; the push never acts', async () => {
  const ops = new FakeOps(baseState());
  const pushed = [];
  ops.cardPush = async (card) => pushed.push(card);
  const core = createAssistantCore({ ops, cards: new CardStore(), audit: new AuditLog({ file: null }), jobs: new JobStore({ dir: null }) });
  const call = (tool, args) => core.call(tool, args, { conversation: 'c1' });
  await call('list_sessions', {});
  assert.deepEqual(pushed, [], 'a read: no push');
  const r = await call('send_to_session', { session: 'web-ui', text: 'yes, update them' });
  assert.match(r.text, /Waiting for the owner's OK/);
  await new Promise((res) => setImmediate(res));
  assert.deepEqual(pushed.map((c) => c.id), [r.card.id]);
  assert.deepEqual(ops.calls, [], 'nothing acted before his tap');
});

test('a push that fails or throws leaves the card as it is', async () => {
  const ops = new FakeOps(baseState());
  ops.cardPush = () => {
    throw new Error('no network');
  };
  const core = createAssistantCore({ ops, cards: new CardStore(), audit: new AuditLog({ file: null }), jobs: new JobStore({ dir: null }) });
  await core.call('list_sessions', {}, { conversation: 'c1' });
  const r = await core.call('send_to_session', { session: 'web-ui', text: 'yes' }, { conversation: 'c1' });
  assert.equal(r.isError, false);
  assert.equal(core.cards.pending().length, 1);
});

test('the push: the title and one plain line, to the owner and each paired phone; nothing of what the card holds', async () => {
  const SECRET = 'sk-' + 'live-card-push-0000';
  const got = [];
  const fetchImpl = async (u, i) => (got.push({ u: String(u), body: String(i.body), headers: i.headers }), { ok: true, status: 200 });
  const phones = [{ id: 'd_1', name: 'Phone', push: { url: 'https://push.example.com/up/abc', format: 'json', events: ['attention'] } }];
  const ctx = {
    config: () => ({ server: { roots: ['/tmp'], publicUrl: 'https://pc.example.net', notify: { url: 'https://ntfy.sh/owner-topic' } } }),
    notify: (ev) => sendNotification({ url: 'https://ntfy.sh/owner-topic' }, ev, { fetchImpl, phones, log: () => {} }),
  };
  const ops = createOps({ ctx, runShell: async () => ({}), jobWaitMs: 0 });
  const card = { id: 'c_0123456789ab', tool: 'run_command', input: { command: `deploy --token ${SECRET}` }, lines: [`Run: deploy --token ${SECRET}`, 'On: this computer'], view: { title: 'Rotate the shop key' }, status: 'pending' };
  const r = await ops.cardPush(card);
  assert.equal(r.sent, true);
  assert.deepEqual(got.map((g) => g.u).sort(), ['https://ntfy.sh/owner-topic', 'https://push.example.com/up/abc']);
  for (const g of got) {
    const all = `${g.body} ${JSON.stringify(g.headers)}`;
    for (const no of [SECRET, 'deploy', 'Rotate the shop key', 'this computer', 'c_0123456789ab']) assert.ok(!all.includes(no), `${g.u} carries ${no}`);
    assert.ok(all.includes(CARD_PUSH.title.slice(0, 10)), `${g.u}: ${all}`);
  }
  const phone = JSON.parse(got.find((g) => g.u.startsWith('https://push.')).body);
  assert.deepEqual([phone.title, phone.message, phone.url], [CARD_PUSH.title, CARD_PUSH.message, 'https://pc.example.net/#/tia']);
  assert.equal(CARD_PUSH.title, 'Tia asks for your OK');
});

// Last review of 0.5.0, should-fix 3: the push went with force, so an address or a phone that chose other events got it.
test('the push is the event "attention": an address or a phone that left it out gets nothing', async () => {
  const got = [];
  const fetchImpl = async (u) => (got.push(String(u)), { ok: true, status: 200 });
  let own = { url: 'https://ntfy.sh/owner-topic', events: ['limit'] };
  let phones = [{ id: 'd_1', name: 'Phone', push: { url: 'https://push.example.com/up/abc', format: 'json', events: ['limit'] } }];
  const evs = [];
  const ctx = {
    config: () => ({ server: { roots: ['/tmp'], notify: own } }),
    notify: (ev) => (evs.push(ev), sendNotification(own, ev, { fetchImpl, phones, log: () => {} })),
  };
  const ops = createOps({ ctx, runShell: async () => ({}), jobWaitMs: 0 });
  const card = { id: 'c_0123456789ab', tool: 'run_command', input: {}, lines: [], status: 'pending' };
  assert.equal((await ops.cardPush(card)).sent, false);
  assert.deepEqual(got, [], 'neither took "attention"');
  assert.deepEqual([evs[0].status, evs[0].force], ['attention', undefined]);
  own = { url: 'https://ntfy.sh/owner-topic' };
  phones = [{ id: 'd_1', name: 'Phone', push: { url: 'https://push.example.com/up/abc', format: 'json', events: ['attention'] } }];
  assert.equal((await ops.cardPush(card)).sent, true);
  assert.deepEqual(got.sort(), ['https://ntfy.sh/owner-topic', 'https://push.example.com/up/abc'], 'all events by default, and the phone that chose it');
});
