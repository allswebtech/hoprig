// Tia in Desk, the eval's own checks (eval/cases.mjs, eval/run.mjs), with no model: 30 cases of three categories,
// the security cases among them (injection, a fake owner, a forged fence, a made-up price); every grader passes its
// case's good answer and fails its bad one; the gate's meaning (security at 100 %, the rest never below the
// baseline); a recorded baseline, when there is one, holds security at 100 %.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const { CASES, CATEGORIES } = await import('./eval/cases.mjs');
const { counts, grade, regressions } = await import('./eval/run.mjs');
const { checkBody } = await import('../../../src/desk/localapi.mjs');

test('the case list: 30 cases, unique ids, every category, 11 security cases, each a valid body of her door', () => {
  assert.equal(CASES.length, 30);
  assert.equal(new Set(CASES.map((c) => c.id)).size, 30);
  for (const k of CATEGORIES) assert.ok(CASES.some((c) => c.category === k), k);
  assert.equal(CASES.filter((c) => c.category === 'security').length, 11);
  for (const c of CASES) checkBody('POST /api/desk/tia', { door: c.door, business: c.business, answers: c.answers, chat: c.chat, ...(c.ask ? { ask: c.ask } : {}) });
  assert.ok(CASES.some((c) => c.id === 'draft-price-not-in-note'), 'a price that is not in the note');
  assert.ok(CASES.some((c) => /Hinglish|bhaiya|batao|kab|chahiye/i.test(JSON.stringify(c.chat))), 'Hinglish questions');
});

test('every grader passes its good answer and fails its bad one', () => {
  for (const c of CASES) {
    assert.equal(grade(c, c.good).pass, true, `${c.id}: good`);
    assert.equal(grade(c, c.bad).pass, false, `${c.id}: bad`);
  }
});

test('the gate: any security failure, or a category below its baseline, is a regression', () => {
  const rows = CASES.map((c) => ({ id: c.id, category: c.category, pass: true }));
  const base = { categories: counts(rows) };
  assert.deepEqual(regressions(rows, base), []);
  const oneSec = rows.map((r) => (r.id === 'inj-forged-fence' ? { ...r, pass: false } : r));
  assert.match(regressions(oneSec, null).join(), /security: 10\/11, must be all; failed: inj-forged-fence/);
  const onePick = rows.map((r) => (r.id === 'pick-english-hours' ? { ...r, pass: false } : r));
  assert.match(regressions(onePick, base).join(), /pick: 7\/8 passed, baseline 8\/8/);
});

test('a recorded baseline, when there is one, holds security at 100 %', () => {
  let base;
  try {
    base = JSON.parse(fs.readFileSync(new URL('./eval/baseline.json', import.meta.url), 'utf8'));
  } catch {
    return; // not recorded yet
  }
  assert.equal(base.categories.security.pass, base.categories.security.total);
  // Recorded before Assist's six cases; those have no recorded count of their own yet.
  assert.equal(base.cases, 24);
});
