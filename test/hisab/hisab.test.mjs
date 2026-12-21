// Hisab (src/hisab): a ledger of shared money in a plain CSV file. Every total is worked out by code in whole paise:
// equal shares with the paise left over placed, who owes whom and the payments that settle it, a month; a line that
// cannot be read is named and left out, never guessed; the file stays one a person can change by hand.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const L = await import('../../src/hisab/ledger.mjs');
const { main, ledgerFile } = await import('../../src/hisab/cli.mjs');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-hisab-')));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const NOW = Date.parse('2026-12-20T12:00:00Z');

async function run(cwd, ...args) {
  const out = [];
  const err = [];
  const code = await main(args, { out: (s) => out.push(s), err: (s) => err.push(s) }, { cwd, brain: null, now: NOW });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

test('amounts in paise: 1,200.50 and 1,00,000 read right; a share keeps every paisa', () => {
  assert.equal(L.toPaise('1,200.50'), 120050);
  assert.equal(L.toPaise('1,00,000'), 10000000);
  assert.equal(L.toPaise('₹ 99.9'), 9990);
  for (const v of ['0', '-5', '12.345', 'ten', '']) assert.throws(() => L.toPaise(v), /amount/, v);
  assert.equal(L.money(-12345), '-123.45');
  const e = L.newEntry({ date: '2026-12-20', amount: '100', paidBy: 'Asha', split: ['Asha', 'Ravi', 'Ana'] });
  assert.deepEqual(L.shares(e), [['Asha', 3334], ['Ravi', 3333], ['Ana', 3333]]);
  assert.equal(L.shares(e).reduce((n, [, p]) => n + p, 0), 10000, 'nothing lost');
});

test('who owes whom: expenses and a payment back, settled in few payments', () => {
  const text = 'date,kind,amount,paid_by,split,note\n'
    + '2026-12-01,expense,1200,Asha,Asha;Ravi;Ana,Dinner\n'
    + '2026-12-02,expense,300,Ravi,Ravi;Ana,"Taxi, airport"\n'
    + '2026-12-03,payment,400,Ravi,Asha,Back\n'
    + '2026-11-28,expense,90,Ana,,Her own lunch\n';
  const { entries, problems } = L.readLedger(text);
  assert.deepEqual(problems, []);
  assert.equal(entries[1].note, 'Taxi, airport');
  assert.deepEqual(entries[3].split, ['Ana'], 'an empty split: the payer alone');
  const bal = L.balances(entries);
  assert.deepEqual(bal, { Asha: 40000, Ana: -55000, Ravi: 15000 });
  assert.deepEqual(L.settle(bal), [{ from: 'Ana', to: 'Asha', amount: 40000 }, { from: 'Ana', to: 'Ravi', amount: 15000 }]);
  const m = L.monthOf(entries, '2026-12');
  assert.deepEqual(m, { month: '2026-12', total: 150000, expenses: 2, payments: 1, paid: { Asha: 120000, Ravi: 30000 }, share: { Asha: 40000, Ravi: 55000, Ana: 55000 } });
});

test('a line that cannot be read is named and left out of every total', () => {
  const { entries, problems } = L.readLedger('date,kind,amount,paid_by,split,note\n2026-13-01,expense,10,A,,x\n2026-12-01,gift,10,A,,x\n2026-12-01,expense,ten,A,,x\n2026-12-01,payment,10,A,B;C,x\n2026-12-01,expense,10,A,,ok\n');
  assert.equal(entries.length, 1);
  assert.deepEqual(problems.map((p) => p.split(':')[0]), ['line 2', 'line 3', 'line 4', 'line 5']);
  assert.match(L.readLedger('when,what\n1,2\n').problems[0], /names the columns/);
});

test('the command: add, paid, owes, month and list on a file a person can read; the file is found as said', async () => {
  const dir = path.join(root, 'flat');
  fs.mkdirSync(dir);
  assert.equal(ledgerFile({}, { cwd: dir, brain: null }), path.join(dir, 'hisab.csv'));
  const brain = path.join(root, 'brain');
  fs.mkdirSync(brain);
  assert.equal(ledgerFile({}, { cwd: dir, brain }), path.join(brain, 'hisab', 'ledger.csv'), 'no ledger here: the brain\'s');
  let r = await run(dir, 'add', '1200', 'dinner', 'at', 'home', '--by', 'Asha', '--split', 'Asha, Ravi,Ana');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^Added: 1200\.00 dinner at home paid by Asha, 400\.00 each for Asha, Ravi, Ana \(2026-12-20\)\./);
  r = await run(dir, 'paid', 'Ravi', 'Asha', '400', '--date', '2026-12-21');
  assert.equal(r.code, 0, r.err);
  assert.equal(fs.readFileSync(path.join(dir, 'hisab.csv'), 'utf8'), 'date,kind,amount,paid_by,split,note\n2026-12-20,expense,1200.00,Asha,Asha;Ravi;Ana,dinner at home\n2026-12-21,payment,400.00,Ravi,Asha,payment\n');
  r = await run(dir, 'owes');
  assert.equal(r.out.split('\n')[0], 'Ana owes Asha 400.00');
  r = await run(dir, 'owes', '--json');
  assert.deepEqual(JSON.parse(r.out).settle, [{ from: 'Ana', to: 'Asha', amount: '400.00' }]);
  r = await run(dir, 'month');
  assert.match(r.out, /^2026-12: 1200\.00 spent in 1 expense \(and 1 payment between people\)\.\nPaid by: Asha 1200\.00\.\nEach one's share: Ana 400\.00, Asha 400\.00, Ravi 400\.00\./);
  r = await run(dir, 'list', '--month', '2026-12');
  assert.match(r.out, /2026-12-21\s+400\.00\s+Ravi paid Asha: payment/);
  // A line he typed by hand that cannot be read: said, and left out.
  fs.appendFileSync(path.join(dir, 'hisab.csv'), '2026-12-22,expense,lots,Ana,,cake\n');
  r = await run(dir, 'owes');
  assert.match(r.err, /left out of the totals: line 4: "lots" is not an amount/);
  assert.equal(r.out.split('\n')[0], 'Ana owes Asha 400.00');
  for (const bad of [['add', '50'], ['paid', 'Ravi', 'Ravi', '5'], ['add', '5', 'x', '--split'], ['fly']]) assert.equal((await run(dir, ...bad)).code, 1, bad.join(' '));
});

test('a decimal comma is refused in plain words, and the largest amount is named', () => {
  for (const v of ['12,50', '12,5', '1.200,50']) assert.throws(() => L.toPaise(v), /comma/, v);
  assert.equal(L.toPaise('1,200'), 120000);
  assert.equal(L.toPaise('12,34,567.89'), 123456789);
  assert.throws(() => L.toPaise('99999999999999'), (e) => /at most 100000000000\.00/.test(e.message) && !/more than 0/.test(e.message));
  assert.throws(() => L.toPaise('0'), /more than 0/);
});

test('an entry is written in the order of the file\'s own first line', async () => {
  const dir = path.join(root, 'ordered');
  fs.mkdirSync(dir);
  const file = path.join(dir, 'hisab.csv');
  fs.writeFileSync(file, 'Date,Amount,Kind,Paid_By,Split,Note\n2026-12-01,300.00,expense,Asha,Asha;Ravi,Lunch\n');
  const r = await run(dir, 'add', '1200', 'dinner', '--by', 'Asha', '--split', 'Asha,Ravi');
  assert.equal(r.code, 0, r.err);
  assert.equal(fs.readFileSync(file, 'utf8').split('\n')[2], '2026-12-20,1200.00,expense,Asha,Asha;Ravi,dinner');
  const { entries, problems } = L.readLedger(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(problems, []);
  assert.equal(entries.length, 2);
  // A first line with a column of its own and no note: the column stays empty, and the note is not lost in silence.
  const other = path.join(root, 'nonote');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'hisab.csv'), 'date,kind,amount,paid_by,split,where\n');
  const n = await run(other, 'add', '50', 'tea');
  assert.equal(n.code, 1);
  assert.match(n.err, /note/);
  assert.equal(fs.readFileSync(path.join(other, 'hisab.csv'), 'utf8'), 'date,kind,amount,paid_by,split,where\n', 'nothing written');
});
