// The router's mend ladder, behaviour by behaviour, against stand-in providers (test/router/standins.mjs).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conversation, rig, standIn } from './standins.mjs';

const BETAS = 'claude-code-20250219,context-management-2025-06-27';
const types = (m) => (Array.isArray(m.content) ? m.content.map((b) => b.type) : ['text']);

test('a provider that refuses only what another provider made: nothing is sent changed before it refuses, then two mends and the same every time after', async () => {
  const anthropic = standIn('anthropic');
  const kimi = standIn('kimi');
  const r = await rig({ servers: { anthropic, kimi }, profiles: { sub: 'login', kimi: 'kimi' }, order: ['sub', 'kimi'] });
  try {
    anthropic.state.mode = 'limit-once';
    const out = await r.ask(conversation(), { betas: BETAS });
    assert.equal(out.status, 200);
    assert.equal(out.json.content[0].text, 'made by kimi');
    assert.equal(kimi.seen.length, 3, 'the first send as Claude Code made it, then two mends, each sent once');
    assert.equal('signature' in kimi.seen[0].json.messages[1].content[0], true, 'the first request is untouched');
    assert.equal(kimi.seen[0].headers['anthropic-beta'], BETAS);
    const last = kimi.seen[2];
    assert.equal(JSON.stringify(last.json.messages).includes('signature'), false);
    assert.equal(JSON.stringify(last.json.messages).includes('redacted_thinking'), false);
    assert.equal(last.headers['anthropic-beta'], 'claude-code-20250219', 'only the beta kimi named is gone');
    assert.equal(last.json.thinking.type, 'enabled', 'still thinking: only what was refused went');
    assert.match(r.lines.at(-1), /kimi:200~signature:1,beta$/);
    // Removing only: every block that is left was in the original, in the same place.
    const orig = conversation().messages;
    last.json.messages.forEach((m, i) => assert.ok(types(m).every((t) => types(orig[i]).includes(t))));
    // The next requests go mended at once: nothing is refused, and the bytes are the same every time (the cache stays warm).
    const refusedBefore = kimi.refused();
    const second = await r.ask(conversation(), { betas: BETAS });
    const third = await r.ask(conversation(), { betas: BETAS });
    assert.deepEqual([second.status, third.status, kimi.refused()], [200, 200, refusedBefore]);
    assert.equal(kimi.seen.at(-1).raw, kimi.seen.at(-2).raw);
    assert.equal(kimi.seen.at(-1).raw, last.raw, 'the same bytes as the request that worked');
  } finally { r.close(); }
});

test('a provider that wants reasoning for a tool call: the second step drops the thinking blocks and the thinking field', async () => {
  const anthropic = standIn('anthropic');
  const kimi = standIn('kimi');
  const r = await rig({ servers: { anthropic, kimi }, profiles: { sub: 'login', kimi: 'kimi' }, order: ['sub', 'kimi'] });
  try {
    anthropic.state.mode = 'limit-once';
    const body = conversation();
    body.messages[1].content = [{ type: 'redacted_thinking', data: 'anth-2' }, { type: 'tool_use', id: 't1', name: 'read', input: {} }];
    const out = await r.ask(body);
    assert.equal(out.status, 200);
    // On a failure only: every request the stand-in got (its time, answer, thinking field) and the router's own lines.
    assert.equal(kimi.seen.length, 3, `trace: ${JSON.stringify({ seen: kimi.seen.map((e) => ({ at: e.at, status: e.status, thinking: 'thinking' in e.json })), lines: r.lines })}`);
    const last = kimi.seen[2].json;
    assert.equal('thinking' in last, false);
    assert.equal(JSON.stringify(last.messages).includes('thinking'), false);
  } finally { r.close(); }
});

test('a request the provider accepts is passed on exactly as Claude Code made it', async () => {
  const anthropic = standIn('anthropic');
  const gw = standIn('gateway');
  const r = await rig({ servers: { anthropic, gw }, profiles: { sub: 'login', gw: 'gw' }, order: ['sub', 'gw'] });
  try {
    anthropic.state.mode = 'limit-once';
    const out = await r.ask(conversation(), { betas: BETAS });
    assert.equal(out.status, 200);
    assert.equal(gw.seen.length, 1);
    assert.deepEqual(gw.seen[0].json, conversation());
    assert.equal(gw.seen[0].headers['anthropic-beta'], BETAS);
  } finally { r.close(); }
});

test('a cache time the provider refuses: the time goes, then the marks; a third refusal reaches Claude Code unchanged', async () => {
  const anthropic = standIn('anthropic');
  const kimi = standIn('kimi', { refuseTtl: true });
  const r = await rig({ servers: { anthropic, kimi }, profiles: { sub: 'login', kimi: 'kimi' }, order: ['sub', 'kimi'] });
  try {
    anthropic.state.mode = 'limit-once';
    const body = conversation();
    body.thinking = undefined;
    body.messages = [{ role: 'user', content: 'hi' }];
    const out = await r.ask(body);
    assert.equal(out.status, 200);
    assert.equal(kimi.seen.length, 2, 'one mend was enough: the time went');
    assert.equal(JSON.stringify(kimi.seen[1].json.system).includes('ttl'), false);
    assert.equal(kimi.seen[1].json.system[0].cache_control.type, 'ephemeral');
  } finally { r.close(); }
  // Three things refused at once: only two mends per request, the rest of the refusal is Claude Code's.
  const a2 = standIn('anthropic');
  const k2 = standIn('kimi', { refuseTtl: true });
  const r2 = await rig({ servers: { anthropic: a2, kimi: k2 }, profiles: { sub: 'login', kimi: 'kimi' }, order: ['sub', 'kimi'], label: 'mend2' });
  try {
    a2.state.mode = 'limit-once';
    const out = await r2.ask(conversation(), { betas: BETAS });
    assert.equal(out.status, 400);
    assert.match(out.json.error.message, /ttl/);
    assert.equal(k2.seen.length, 3, 'the first send and two mends, no more');
  } finally { r2.close(); }
});

test('a refusal no mend knows goes to Claude Code as it is, with no second request', async () => {
  const anthropic = standIn('anthropic');
  const gw = standIn('gateway');
  const r = await rig({ servers: { anthropic, gw }, profiles: { sub: 'login', gw: 'gw' }, order: ['sub', 'gw'] });
  try {
    anthropic.state.mode = 'limit-once';
    gw.server.removeAllListeners('request');
    gw.server.on('request', (req, res) => {
      gw.seen.push({ url: req.url });
      req.resume();
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end('{"type":"error","error":{"type":"invalid_request_error","message":"the model name is not served here"}}');
    });
    const out = await r.ask(conversation());
    assert.equal(out.status, 400);
    assert.match(out.json.error.message, /model name is not served here/);
    assert.equal(gw.seen.length, 1);
  } finally { r.close(); }
});

test('toward Anthropic after a stretch served elsewhere: only the messages made elsewhere lose their thinking, never the latest one Anthropic made', async () => {
  const anthropic = standIn('anthropic');
  const gw = standIn('gateway');
  const r = await rig({ servers: { anthropic, gw }, profiles: { sub: 'login', gw: 'gw' }, order: ['sub', 'gw'] });
  try {
    anthropic.state.mode = 'limit-once';
    const first = conversation();
    assert.equal((await r.ask(first)).status, 200); // served by the gateway: the next assistant message (place 5) is its
    r.A.clearLimited('sub');
    const body = conversation();
    body.messages.push(
      { role: 'assistant', content: [{ type: 'thinking', thinking: 'foreign', signature: 'gw-sig' }, { type: 'text', text: 'made elsewhere' }] },
      { role: 'user', content: 'and then?' },
      { role: 'assistant', content: [{ type: 'thinking', thinking: 'own', signature: 'anth-9' }, { type: 'tool_use', id: 't3', name: 'run', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't3', content: 'done' }] },
      // a new turn: a conversation stays on its provider inside a loop of tool calls and goes back to Anthropic only here
      { role: 'assistant', content: [{ type: 'text', text: 'all done' }] },
      { role: 'user', content: 'thanks, one more thing' },
    );
    anthropic.state.ownLatest = { index: 7, thinking: 'own' };
    const before = anthropic.seen.length;
    const out = await r.ask(body);
    assert.equal(out.status, 200);
    assert.equal(anthropic.seen.length - before, 2, 'one refusal, one mended send');
    const mended = anthropic.seen.at(-1).json.messages;
    assert.deepEqual(types(mended[5]), ['text'], 'the thinking made elsewhere is gone');
    assert.deepEqual(types(mended[7]), ['thinking', 'tool_use'], 'what Anthropic made is untouched');
    assert.deepEqual(types(mended[1]), ['thinking', 'redacted_thinking', 'tool_use']);
    assert.deepEqual(anthropic.state.violations, []);
    // Remembered for this session: the next request goes mended at once.
    const refused = anthropic.refused();
    await r.ask(body);
    assert.equal(anthropic.refused(), refused);
  } finally { r.close(); }
});

test('toward Anthropic with nothing known to be foreign, nothing is removed: the refusal is Claude Codes', async () => {
  const anthropic = standIn('anthropic');
  const r = await rig({ servers: { anthropic }, profiles: { sub: 'login' }, order: ['sub'] });
  try {
    const body = conversation();
    body.messages[3].content[0].signature = 'someone-elses';
    const out = await r.ask(body);
    assert.equal(out.status, 400);
    assert.equal(anthropic.seen.length, 1);
  } finally { r.close(); }
});

test('a conversation too long for the next provider goes to the one after', async () => {
  const anthropic = standIn('anthropic');
  const short = standIn('short', { maxChars: 200 });
  const gw = standIn('gateway');
  const r = await rig({ servers: { anthropic, short, gw }, profiles: { sub: 'login', short: 'short', gw: 'gw' }, order: ['sub', 'short', 'gw'] });
  try {
    anthropic.state.mode = 'limit-once';
    const out = await r.ask(conversation());
    assert.equal(out.status, 200);
    assert.equal(out.json.content[0].text, 'made by gateway');
    assert.equal(short.seen.length, 1, 'no mend for a conversation that is too long');
    assert.match(r.lines.at(-1), /sub:429 > short:400 > gw:200$/);
  } finally { r.close(); }
});

test('too long for every account left: Anthropic own words, so Claude Code shortens the conversation', async () => {
  const anthropic = standIn('anthropic');
  const short = standIn('short', { maxChars: 200 });
  const r = await rig({ servers: { anthropic, short }, profiles: { sub: 'login', short: 'short' }, order: ['sub', 'short'] });
  try {
    anthropic.state.mode = 'limit-once';
    const out = await r.ask(conversation());
    assert.equal(out.status, 400);
    assert.equal(out.json.type, 'error');
    assert.equal(out.json.error.type, 'invalid_request_error');
    const m = /^prompt is too long: (\d+) tokens > 66 maximum$/.exec(out.json.error.message);
    assert.ok(m && Number(m[1]) > 66, out.json.error.message);
  } finally { r.close(); }
});

test('a plan-limit 429 passed on while a hand-off to another subscription is planned says do not retry; otherwise it does not', async () => {
  const anthropic = standIn('anthropic');
  const r = await rig({ servers: { anthropic }, profiles: { sub: 'login', sub2: 'token' }, order: ['sub', 'sub2'] });
  try {
    anthropic.state.mode = 'limit';
    const out = await r.ask(conversation());
    assert.equal(out.status, 429);
    assert.equal(out.headers['x-should-retry'], 'false');
  } finally { r.close(); }
  const a2 = standIn('anthropic');
  const r2 = await rig({ servers: { anthropic: a2 }, profiles: { sub: 'login' }, order: ['sub'], label: 'mend2' });
  try {
    a2.state.mode = 'limit';
    const out = await r2.ask(conversation());
    assert.equal(out.status, 429);
    assert.equal(out.headers['x-should-retry'], undefined, 'nothing is planned: Claude Code decides as it did');
  } finally { r2.close(); }
});
