// Tia in Desk, Desk's side (src/desk/tia.mjs): what she is sent (the business note, the approved
// answers, this chat's last 20 messages, never another contact), the strict parse of her one JSON object (anything
// else is "none"), drafts as cards a person sends, picks as cards with the APPROVED text, a pick sent by itself only
// on a rule in mode auto after 10 picks went out unchanged, and "needs a person" giving the chat by the routing rule.
// Tia is a stand-in that answers what each test says: no model, no dashboard. Made-up values only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deskHome, deskStore } from './helpers.mjs';

const H = deskHome('tia');
test.after(() => H.cleanup());
const TIA = await import('../../../src/desk/tia.mjs');
const A = await import('../../../src/desk/approve.mjs');
const { ownerViewer, memberViewer, SYSTEM } = await import('../../../src/desk/store.mjs');

const OWNER = ownerViewer('owner');
const RAVI = memberViewer('p_ravi');
const J = (o) => JSON.stringify(o);
/** A stand-in of the dashboard's Tia route: records each body, answers `text` (or a state). */
const her = (answer) => {
  const calls = [];
  const call = async (route, body) => {
    calls.push({ route, body });
    const a = typeof answer === 'function' ? await answer(body, calls.length) : answer;
    return typeof a === 'string' ? { state: 'ok', text: a } : a;
  };
  return { call, calls };
};
const ruleIn = (over = {}) => ({ name: 'Price list', when: { kind: 'words', words: ['price list'] }, toWhom: 'everyone', numbers: [], text: 'Our price list: made-up prices.', ...over });
async function withRules(d, { auto = false } = {}) {
  const ans = A.addRule(d.store, OWNER, ruleIn({ numbers: [d.api] }), { now: d.now() });
  A.approveRule(d.store, OWNER, ans.id, { version: 1, hash: ans.textHash }, { now: d.now() });
  const draft = A.addRule(d.store, OWNER, ruleIn({ name: 'Bank', when: { kind: 'words', words: ['bank'] }, text: 'Bank: made-up account.' }), { now: d.now() });
  const pick = A.addRule(d.store, OWNER, ruleIn({ name: 'Tia picks', when: { kind: 'pick', words: [] }, numbers: [d.api], text: null }), { now: d.now() });
  A.approveRule(d.store, OWNER, pick.id, { version: 1, hash: pick.textHash }, { now: d.now() });
  if (auto) {
    d.sys.run('UPDATE rule SET picks_unchanged = 10 WHERE id = ?', pick.id);
    A.setRuleMode(d.store, OWNER, pick.id, 'auto', { now: d.now() });
  }
  return { ans, draft, pick, rule: A.liveRules(d.store).find((r) => r.id === pick.id) };
}
const pending = (d, chatId) => d.sys.all("SELECT id FROM card WHERE chat_id = ? AND state = 'pending' AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))", chatId).map((c) => c.id);
const outboxCount = (d) => Number(d.sys.get('SELECT count(*) AS n FROM outbox WHERE number_id IN (SELECT id FROM seen)').n);

test('the parse: one JSON object of the five keys, for her door, or none', () => {
  const ids = ['r_price0001'];
  const p = (raw, door = 'draft') => TIA.parseTia(raw, { door, ids });
  assert.deepEqual({ ...p(J({ kind: 'draft', text: 'Haan ji, delivery hai.', person: false, why: 'he asked' })) }, { kind: 'draft', text: 'Haan ji, delivery hai.', person: false, why: 'he asked' });
  assert.equal(p(J({ kind: 'pick', answer: 'r_price0001', person: false, why: 'price' }), 'pick').answer, 'r_price0001');
  assert.equal(p(J({ kind: 'none', person: true, why: 'not in the note' })).person, true);
  assert.equal(p('```json\n' + J({ kind: 'none', person: false, why: 'x' }) + '\n```').bad, undefined, 'one code fence is forgiven');
  for (const [raw, door, bad] of [
    [J({ kind: 'draft', text: 'x', person: false, why: 'x', send: 'everyone' }), 'draft', 'unknown-key'],
    [J({ kind: 'pick', answer: 'r_draft0001', person: false, why: 'x' }), 'pick', 'answer-not-shown'],
    [J({ kind: 'pick', answer: 'r_price0001', person: false, why: 'x' }), 'draft', 'kind'],
    [J({ kind: 'draft', text: 'x', person: false, why: 'x' }), 'pick', 'kind'],
    [J({ kind: 'draft', text: 'x'.repeat(1001), person: false, why: 'x' }), 'draft', 'text'],
    [J({ kind: 'draft', text: '   ', person: false, why: 'x' }), 'draft', 'text'],
    [J({ kind: 'draft', text: 'x', answer: 'r_price0001', person: false, why: 'x' }), 'draft', 'answer-in-draft'],
    [J({ kind: 'pick', answer: 'r_price0001', text: 'my own words', person: false, why: 'x' }), 'pick', 'text-in-pick'],
    [J({ kind: 'none', text: 'x', person: false, why: 'x' }), 'draft', 'text-in-none'],
    [J({ kind: 'draft', text: 'x', person: 'yes', why: 'x' }), 'draft', 'person'],
    [J({ kind: 'draft', text: 'x', person: false }), 'draft', 'why'],
    [J({ kind: 'draft', text: { a: 1 }, person: false, why: 'x' }), 'draft', 'text'],
    [J([{ kind: 'none' }]), 'draft', 'not-an-object'],
    ['Sure! Here is the reply: hello', 'draft', 'not-json'],
    [J({ kind: 'none', person: false, why: 'x' }) + ' and more', 'draft', 'not-json'],
    ['', 'draft', 'empty'],
    [J({ kind: 'none', person: false, why: 'x' }), 'nosuchdoor', 'door'],
  ]) {
    const r = p(raw, door);
    assert.equal(r.kind, 'none', raw);
    assert.equal(r.bad, bad, raw);
    assert.equal(r.person, false);
  }
});

test('the parse: hidden characters and secrets come out of her text', () => {
  const key = ['sk-ant-', 'api03-', 'abcdefghijklmnopqrstuvwxyz'].join('');
  const r = TIA.parseTia(J({ kind: 'draft', text: `Hello\u200b there, the key is ${key}`, person: false, why: 'x' }), { door: 'draft' });
  assert.equal(r.text, 'Hello there, the key is ***');
});

test('what she is sent: the business note, the answers, this chat only, its last 20 messages', async () => {
  const d = await deskStore(H.tmp);
  d.sys.run("INSERT INTO setting (key, value) VALUES ('business', ?)", J('Open 10 to 7. Delivery within 5 km.'));
  await d.inbound(d.tApi, { text: 'secret of another customer', person: 2 });
  let last;
  for (let i = 1; i <= 25; i += 1) last = await d.inbound(d.tApi, { text: `line ${i}` });
  const b = TIA.tiaBody(d.store, last.chatId, 'pick', { answers: [{ id: 'r_price0001', text: 'Our price list.' }] });
  assert.equal(b.door, 'pick');
  assert.equal(b.business, 'Open 10 to 7. Delivery within 5 km.');
  assert.deepEqual(b.answers, [{ id: 'r_price0001', text: 'Our price list.' }]);
  assert.equal(b.chat.length, 20);
  assert.equal(b.chat[0].text, 'line 6');
  assert.equal(b.chat[19].text, 'line 25');
  assert.ok(b.chat.every((l) => l.who === 'contact'));
  assert.equal(JSON.stringify(b).includes('another customer'), false, 'never another contact');
  const g = await d.inbound(d.tApi, { text: 'hello all', group: true });
  assert.throws(() => TIA.tiaBody(d.store, g.chatId, 'draft'), /group/);
});

test('a draft is a card a person sends; resting, failing, or nothing: no card', async () => {
  const d = await deskStore(H.tmp);
  const m = await d.inbound(d.tApi, { text: 'do you deliver?' });
  const t = her(J({ kind: 'draft', text: 'Yes, within 5 km.', person: false, why: 'note says so' }));
  const r = await TIA.draftFor(d.store, RAVI, m.chatId, { call: t.call, now: d.now() });
  assert.equal(r.card.kind, 'draft');
  assert.equal(r.card.body, 'Yes, within 5 km.');
  assert.equal(outboxCount(d), 0, 'a draft is never a send');
  assert.equal(t.calls[0].route, 'POST /api/desk/tia');
  assert.deepEqual((await TIA.draftFor(d.store, RAVI, m.chatId, { call: her({ state: 'resting' }).call, now: d.now() })), { card: null, resting: true, routed: null });
  assert.equal((await TIA.draftFor(d.store, RAVI, m.chatId, { call: async () => { throw new Error('down'); }, now: d.now() })).card, null);
  assert.equal((await TIA.draftFor(d.store, RAVI, m.chatId, { call: her('not json at all').call, now: d.now() })).card, null);
  assert.deepEqual(pending(d, m.chatId), [r.card.id], 'the first card is still the chat\'s card');
  const rows = d.sys.all("SELECT detail FROM event WHERE kind = 'tia' ORDER BY id").map((e) => JSON.parse(e.detail));
  assert.deepEqual(rows.map((x) => x.state), ['ok', 'resting', 'failed', 'ok']);
  assert.equal(rows[3].bad, 'not-json');
  assert.equal(JSON.stringify(rows).includes('deliver'), false, 'the audit holds no text');
});

test('a draft asked by a member who does not see the number is refused', async () => {
  const d = await deskStore(H.tmp, { seenBy: 'owner' });
  const m = await d.inbound(d.tApi, { text: 'hi' });
  await assert.rejects(TIA.draftFor(d.store, RAVI, m.chatId, { call: her('{}').call, now: d.now() }), /no such chat/);
});

test('the customer wrote again while she thought: no card (the next message asks anew)', async () => {
  const d = await deskStore(H.tmp);
  const m = await d.inbound(d.tApi, { text: 'do you deliver?' });
  const t = her(async () => {
    await d.inbound(d.tApi, { text: 'and on sunday?' });
    return { state: 'ok', text: J({ kind: 'draft', text: 'Yes.', person: false, why: 'x' }) };
  });
  const r = await TIA.draftFor(d.store, RAVI, m.chatId, { call: t.call, now: d.now() });
  assert.equal(r.card, null);
});

test('needs a person: the chat goes to a person by the routing rule', async () => {
  const d = await deskStore(H.tmp);
  d.sys.run("INSERT INTO setting (key, value) VALUES ('routing', ?)", J('in-turn'));
  d.sys.run('UPDATE person SET available = 0 WHERE id = ?', 'owner');
  const m = await d.inbound(d.tApi, { text: 'my order came broken, I want my money back' });
  const r = await TIA.draftFor(d.store, SYSTEM, m.chatId, { call: her(J({ kind: 'none', person: true, why: 'a refund' })).call, now: d.now() });
  assert.equal(r.card, null);
  assert.equal(r.routed.assignee, 'p_ravi');
});

test('a pick: she sees only approved answers that are on; the card holds the approved text, never hers', async () => {
  const d = await deskStore(H.tmp);
  const { ans, draft, rule } = await withRules(d);
  const m = await d.inbound(d.tApi, { text: 'rates batao' });
  const t = her(J({ kind: 'pick', answer: ans.id, person: false, why: 'rates' }));
  const r = await TIA.pickFor(d.store, m.chatId, rule, { call: t.call, now: d.now(), messageId: m.messageId });
  assert.deepEqual(t.calls[0].body.answers.map((a) => a.id), [ans.id], 'not the draft, not the pick rule');
  assert.equal(t.calls[0].body.answers.some((a) => a.id === draft.id), false);
  assert.equal(r.card.kind, 'pick');
  assert.equal(r.card.body, 'Our price list: made-up prices.');
  assert.equal(r.card.rule, rule.id);
  assert.equal(outboxCount(d), 0, 'Ask first: a person sends it');
});

test('a pick of an id she was not shown makes nothing', async () => {
  const d = await deskStore(H.tmp);
  const { draft, rule } = await withRules(d);
  const m = await d.inbound(d.tApi, { text: 'bank details?' });
  const r = await TIA.pickFor(d.store, m.chatId, rule, { call: her(J({ kind: 'pick', answer: draft.id, person: false, why: 'bank' })).call, now: d.now(), messageId: m.messageId });
  assert.equal(r.card, undefined);
  assert.equal(outboxCount(d), 0);
  assert.deepEqual(pending(d, m.chatId), []);
});

test('an answer edited while she thought is not picked', async () => {
  const d = await deskStore(H.tmp);
  const { ans, rule } = await withRules(d);
  const m = await d.inbound(d.tApi, { text: 'rates?' });
  const call = async () => {
    A.editRule(d.store, OWNER, ans.id, ruleIn({ numbers: [d.api], text: 'Changed.' }), { now: d.now() });
    return { state: 'ok', text: J({ kind: 'pick', answer: ans.id, person: false, why: 'x' }) };
  };
  const r = await TIA.pickFor(d.store, m.chatId, rule, { call, now: d.now(), messageId: m.messageId });
  assert.equal(r.card, undefined);
});

test('Send by itself: only in mode auto after 10 unchanged, the approved text through the outbox, never with a guard in the way', async () => {
  const d = await deskStore(H.tmp);
  const { ans, rule } = await withRules(d, { auto: true });
  const m = await d.inbound(d.tApi, { text: 'rates?' });
  const pickAns = her(J({ kind: 'pick', answer: ans.id, person: false, why: 'x' }));
  const r = await TIA.pickFor(d.store, m.chatId, rule, { call: pickAns.call, now: d.now(), messageId: m.messageId });
  assert.match(r.outbox, /^o_/);
  const row = d.sys.get('SELECT author, author_id, body FROM outbox WHERE id = ? AND number_id IN (SELECT id FROM seen)', r.outbox);
  assert.deepEqual({ ...row }, { author: 'rule', author_id: ans.id, body: 'Our price list: made-up prices.' });
  assert.equal(A.outboxAllowed(d.store, r.outbox, d.now()), null);
  const m2 = await d.inbound(d.tApi, { text: 'rates?', person: 3 });
  const blocked = await TIA.pickFor(d.store, m2.chatId, rule, { call: pickAns.call, now: d.now(), messageId: m2.messageId, autoBlocked: 'once-in-12h' });
  assert.equal(blocked.outbox, undefined);
  assert.equal(blocked.card.kind, 'pick', 'a guard in the way: a card for a person instead');
  const m3 = await d.inbound(d.tApi, { text: 'rates?', person: 4 });
  const flagged = await TIA.pickFor(d.store, m3.chatId, rule, { call: her(J({ kind: 'pick', answer: ans.id, person: true, why: 'x' })).call, now: d.now(), messageId: m3.messageId });
  assert.equal(flagged.outbox, undefined, 'a chat she says needs a person is never answered by itself');
});

test('join: an empty text or answer counts as left out (the real model writes every key); one with content is still refused', () => {
  const none = TIA.parseTia(J({ kind: 'none', text: '', answer: '', person: true, why: 'needs the team' }), { door: 'pick', ids: ['r_price0001'] });
  assert.deepEqual({ ...none }, { kind: 'none', person: true, why: 'needs the team' });
  const pick = TIA.parseTia(J({ kind: 'pick', answer: 'r_price0001', text: '', person: false, why: 'fits' }), { door: 'pick', ids: ['r_price0001'] });
  assert.equal(pick.kind, 'pick');
  assert.equal(TIA.parseTia(J({ kind: 'none', text: ' ', person: false, why: 'x' }), { door: 'draft' }).bad, 'text-in-none');
  assert.equal(TIA.parseTia(J({ kind: 'pick', answer: '', person: false, why: 'x' }), { door: 'pick', ids: ['r_price0001'] }).bad, 'answer-not-shown');
  assert.equal(TIA.parseTia(J({ kind: 'draft', text: '', person: false, why: 'x' }), { door: 'draft' }).bad, 'text');
});
