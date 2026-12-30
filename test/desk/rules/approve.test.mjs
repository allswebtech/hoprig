// Desk's approvals (src/desk/approve.mjs), only what the owner approved first: a rule is a draft until the owner's Approve of
// exactly the version and text he saw; any edit makes it a draft again; only the owner approves, switches, sets a mode;
// on a QR number a rule stays off until he turns it on; the outbox lets a rule's send go only while the rule is still
// approved, on and hashes the same, the row's text equal to the rule's; a card of Tia's is never a send (its send is a
// person's press: the server's route card-send, walked in server.test.mjs).
// Made-up numbers, people and texts only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deskHome, deskStore } from './helpers.mjs';

const H = deskHome('approve');
test.after(() => H.cleanup());
const A = await import('../../../src/desk/approve.mjs');
const R = await import('../../../src/desk/rules.mjs');
const { ownerViewer, memberViewer, SYSTEM } = await import('../../../src/desk/store.mjs');

const OWNER = ownerViewer('owner');
const RAVI = memberViewer('p_ravi');
const ruleIn = (over = {}) => ({ name: 'Price list', when: { kind: 'words', words: ['price list'] }, toWhom: 'everyone', numbers: [], text: 'Our price list: made-up prices.', ...over });

test('a new rule is a draft, off, and only the owner may add one', async () => {
  const d = await deskStore(H.tmp);
  assert.throws(() => A.addRule(d.store, RAVI, ruleIn(), { now: d.now() }), /owner/);
  assert.throws(() => A.addRule(d.store, SYSTEM, ruleIn(), { now: d.now() }), /owner/);
  const r = A.addRule(d.store, OWNER, ruleIn(), { now: d.now() });
  assert.equal(r.state, 'draft');
  assert.equal(r.on, false);
  assert.equal(r.version, 1);
  assert.equal(r.textHash, R.textHash('Our price list: made-up prices.', null), 'the hash the owner will approve');
  assert.equal(A.liveRules(d.store).filter((x) => x.state === 'approved').length, 0);
  assert.throws(() => A.addRule(d.store, OWNER, { ...ruleIn(), extra: 1 }, { now: d.now() }), /not a known key/);
  assert.throws(() => A.addRule(d.store, OWNER, ruleIn({ numbers: ['n_nosuch0001'] }), { now: d.now() }), /no such number/);
  assert.throws(() => A.addRule(d.store, OWNER, ruleIn({ when: { kind: 'pick', words: [] }, text: 'x' }), { now: d.now() }), /picks among/);
  assert.throws(() => A.addRule(d.store, OWNER, ruleIn({ when: { kind: 'words', words: ['!!'] } }), { now: d.now() }), /a word/);
  assert.throws(() => A.addRule(d.store, OWNER, ruleIn({ text: null }), { now: d.now() }), /does nothing/);
  assert.throws(() => A.addRule(d.store, OWNER, ruleIn({ file: 'u_file00001' }), { now: d.now() }), /file on a rule/);
});

test('approve: only the owner, only the version and the text hash he saw', async () => {
  const d = await deskStore(H.tmp);
  const r = A.addRule(d.store, OWNER, ruleIn({ numbers: [d.api] }), { now: d.now() });
  assert.throws(() => A.approveRule(d.store, RAVI, r.id, { version: 1, hash: r.textHash }, { now: d.now() }), /owner/);
  assert.throws(() => A.approveRule(d.store, OWNER, r.id, { version: 2, hash: r.textHash }, { now: d.now() }), /changed since/);
  assert.throws(() => A.approveRule(d.store, OWNER, r.id, { version: 1, hash: R.textHash('another text', null) }, { now: d.now() }), /changed since/);
  const ok = A.approveRule(d.store, OWNER, r.id, { version: 1, hash: r.textHash }, { now: d.now() });
  assert.equal(ok.state, 'approved');
  assert.equal(ok.on, true, 'a rule of API numbers only is on once approved');
  assert.ok(ok.approvedAt);
  const ev = d.sys.all("SELECT kind, actor FROM event WHERE kind = 'approve'").map((e) => ({ ...e }));
  assert.deepEqual(ev, [{ kind: 'approve', actor: 'owner' }]);
});

test('on a QR number a rule stays off until the owner turns it on; a member cannot switch it', async () => {
  const d = await deskStore(H.tmp);
  for (const numbers of [[], ['QR']]) {
    const r = A.addRule(d.store, OWNER, ruleIn({ numbers: numbers.map(() => d.qr) }), { now: d.now() });
    const ok = A.approveRule(d.store, OWNER, r.id, { version: 1, hash: r.textHash }, { now: d.now() });
    assert.equal(ok.on, false, JSON.stringify(numbers));
    assert.throws(() => A.switchRule(d.store, RAVI, r.id, true, { now: d.now() }), /owner/);
    assert.equal(A.switchRule(d.store, OWNER, r.id, true, { now: d.now() }).on, true);
  }
  const draft = A.addRule(d.store, OWNER, ruleIn(), { now: d.now() });
  assert.throws(() => A.switchRule(d.store, OWNER, draft.id, true, { now: d.now() }), /approve it first/);
});

test('any edit makes it a draft again: off, mode ask, picks counted from 0, nothing sends until approved again', async () => {
  const d = await deskStore(H.tmp);
  const r = A.addRule(d.store, OWNER, ruleIn({ numbers: [d.api] }), { now: d.now() });
  A.approveRule(d.store, OWNER, r.id, { version: 1, hash: r.textHash }, { now: d.now() });
  const e = A.editRule(d.store, OWNER, r.id, ruleIn({ numbers: [d.api], text: 'Our new price list.' }), { now: d.now() });
  assert.equal(e.state, 'draft');
  assert.equal(e.on, false);
  assert.equal(e.version, 2);
  assert.equal(e.approvedAt, null);
  assert.throws(() => A.editRule(d.store, RAVI, r.id, ruleIn(), { now: d.now() }), /owner/);
  assert.throws(() => A.approveRule(d.store, OWNER, r.id, { version: 1, hash: r.textHash }, { now: d.now() }), /changed since/, 'the approval of version 1 does not carry over');
  const again = A.approveRule(d.store, OWNER, r.id, { version: 2, hash: e.textHash }, { now: d.now() });
  assert.equal(again.state, 'approved');
});

test('the outbox: a rule send goes only while its rule is approved, on and the same, byte for byte', async () => {
  const d = await deskStore(H.tmp);
  const r = A.addRule(d.store, OWNER, ruleIn({ numbers: [d.api] }), { now: d.now() });
  A.approveRule(d.store, OWNER, r.id, { version: 1, hash: r.textHash }, { now: d.now() });
  const m = await d.inbound(d.tApi, { text: 'price list?' });
  const rule = A.liveRules(d.store).find((x) => x.id === r.id);
  const o = A.queueRuleSend(d.store, { rule, chatId: m.chatId, messageId: m.messageId, now: d.now(), delayMs: 0 });
  assert.equal(A.queueRuleSend(d.store, { rule, chatId: m.chatId, messageId: m.messageId, now: d.now(), delayMs: 0 }), o, 'one send per rule and message');
  const row = d.sys.get('SELECT body, author, author_id, next_at, created_at FROM outbox WHERE id = ? AND number_id IN (SELECT id FROM seen)', o);
  assert.deepEqual({ body: row.body, author: row.author, author_id: row.author_id }, { body: 'Our price list: made-up prices.', author: 'rule', author_id: r.id });
  assert.equal(A.outboxAllowed(d.store, o, d.now()), null);
  // Someone changes the queued text in the file: refused.
  d.sys.run('UPDATE outbox SET body = ? WHERE id = ? AND number_id IN (SELECT id FROM seen)', 'Pay to this other account.', o);
  assert.equal(A.outboxAllowed(d.store, o, d.now()), 'text-changed');
  d.sys.run('UPDATE outbox SET body = ? WHERE id = ? AND number_id IN (SELECT id FROM seen)', 'Our price list: made-up prices.', o);
  A.switchRule(d.store, OWNER, r.id, false, { now: d.now() });
  assert.equal(A.outboxAllowed(d.store, o, d.now()), 'off');
  A.switchRule(d.store, OWNER, r.id, true, { now: d.now() });
  A.editRule(d.store, OWNER, r.id, ruleIn({ numbers: [d.api], text: 'Changed.' }), { now: d.now() });
  assert.equal(A.outboxAllowed(d.store, o, d.now()), 'draft');
});

test('the outbox: a rule send waits on a held chat, an opted-out contact and a closed window', async () => {
  const d = await deskStore(H.tmp);
  const r = A.addRule(d.store, OWNER, ruleIn({ numbers: [d.api] }), { now: d.now() });
  A.approveRule(d.store, OWNER, r.id, { version: 1, hash: r.textHash }, { now: d.now() });
  const m = await d.inbound(d.tApi, { text: 'price list?' });
  const rule = A.liveRules(d.store).find((x) => x.id === r.id);
  const o = A.queueRuleSend(d.store, { rule, chatId: m.chatId, messageId: m.messageId, now: d.now(), delayMs: 0 });
  d.sys.run('UPDATE contact SET holder = ?, hold_until = ? WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', 'p_ravi', d.now() + 60_000, m.contactId);
  assert.equal(A.outboxAllowed(d.store, o, d.now()), 'held');
  d.sys.run('UPDATE contact SET holder = NULL, hold_until = NULL, opted_out = 1 WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', m.contactId);
  assert.equal(A.outboxAllowed(d.store, o, d.now()), 'opted-out');
  d.sys.run('UPDATE contact SET opted_out = 0 WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', m.contactId);
  assert.equal(A.outboxAllowed(d.store, o, d.now() + 25 * 3600_000), 'replies-only');
});

test('a card of Tia\'s is never a send; a new card of a chat replaces the one before; none in a group', async () => {
  const d = await deskStore(H.tmp);
  const m = await d.inbound(d.tApi, { text: 'do you deliver?' });
  const c1 = A.makeCard(d.store, { kind: 'draft', chatId: m.chatId, body: 'Yes.', madeBy: 'tia', now: d.now() });
  const c2 = A.makeCard(d.store, { kind: 'pick', chatId: m.chatId, body: 'Yes!', madeBy: A.TIA_PERSON, now: d.now() });
  assert.equal(d.sys.get('SELECT count(*) AS n FROM outbox WHERE number_id IN (SELECT id FROM seen)').n, 0, 'a card is not a send');
  const states = d.sys.all('SELECT id, state, before_id FROM card WHERE chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen)) ORDER BY created_at, id').map((r) => ({ ...r }));
  const by = Object.fromEntries(states.map((x) => [x.id, x]));
  assert.deepEqual([by[c1.id].state, by[c2.id].state], ['discarded', 'pending']);
  assert.equal(by[c2.id].before_id, m.messageId, 'made on the chat\'s newest message');
  assert.equal(c2.person, true);
  assert.equal(c2.madeBy, 'tia');
  const g = await d.inbound(d.tApi, { text: 'hello all', group: true });
  assert.throws(() => A.makeCard(d.store, { kind: 'draft', chatId: g.chatId, body: 'x', now: d.now() }), /group/);
});

test('Tia picks: Send by itself only for an approved Tia-picks rule after 10 unchanged; an edit starts again', async () => {
  const d = await deskStore(H.tmp);
  const ans = A.addRule(d.store, OWNER, ruleIn({ numbers: [d.api] }), { now: d.now() });
  A.approveRule(d.store, OWNER, ans.id, { version: 1, hash: ans.textHash }, { now: d.now() });
  const pick = A.addRule(d.store, OWNER, ruleIn({ name: 'Tia picks', when: { kind: 'pick', words: [] }, numbers: [d.api], text: null }), { now: d.now() });
  assert.throws(() => A.setRuleMode(d.store, OWNER, pick.id, 'auto', { now: d.now() }), /10 of her picks/, 'a draft');
  A.approveRule(d.store, OWNER, pick.id, { version: 1, hash: pick.textHash }, { now: d.now() });
  d.sys.run('UPDATE rule SET picks_unchanged = 9 WHERE id = ?', pick.id);
  assert.throws(() => A.setRuleMode(d.store, OWNER, pick.id, 'auto', { now: d.now() }), /10 of her picks/);
  d.sys.run('UPDATE rule SET picks_unchanged = 10 WHERE id = ?', pick.id);
  assert.throws(() => A.setRuleMode(d.store, RAVI, pick.id, 'auto', { now: d.now() }), /owner/);
  assert.equal(A.setRuleMode(d.store, OWNER, pick.id, 'auto', { now: d.now() }).mode, 'auto');
  assert.throws(() => A.setRuleMode(d.store, OWNER, ans.id, 'auto', { now: d.now() }), /10 of her picks/, 'only a Tia-picks rule has a mode');
  const e = A.editRule(d.store, OWNER, pick.id, ruleIn({ name: 'Tia picks', when: { kind: 'pick', words: [] }, numbers: [d.api], text: null }), { now: d.now() });
  assert.equal(e.mode, 'ask');
  assert.equal(e.picksUnchanged, 0);
});

test('proposals: a draft rule the owner accepts or dismisses; never approved by itself', async () => {
  const d = await deskStore(H.tmp);
  const p = A.makeProposal(d.store, { words: R.normalize('home delivery hai'), count: 6, sample: 'Home delivery hai?', text: 'Yes, within 5 km.', now: d.now() });
  assert.equal(A.makeProposal(d.store, { words: R.normalize('home delivery hai'), count: 7, sample: 'x', text: null, now: d.now() }), null, 'one proposal per question');
  const list = A.listRules(d.store, OWNER, { now: d.now() });
  assert.equal(list.proposals.length, 1);
  assert.equal(list.rules.find((r) => r.id === p.rule).state, 'draft');
  assert.equal(list.rules.find((r) => r.id === p.rule).proposed, true);
  assert.throws(() => A.listRules(d.store, RAVI), /owner/);
  assert.throws(() => A.acceptProposal(d.store, RAVI, p.card, { now: d.now() }), /owner/);
  const r = A.acceptProposal(d.store, OWNER, p.card, { now: d.now() });
  assert.equal(r.state, 'draft');
  assert.equal(r.proposed, false);
  assert.equal(A.listRules(d.store, OWNER, { now: d.now() }).proposals.length, 0);
  const q = A.makeProposal(d.store, { words: R.normalize('open on sunday'), count: 5, sample: 'Open on Sunday?', text: null, now: d.now() });
  A.dismissProposal(d.store, OWNER, q.card, { now: d.now() });
  assert.equal(A.listRules(d.store, OWNER, { now: d.now() }).rules.some((x) => x.id === q.rule), false);
});
