// `hoprig hisab …`: a ledger of shared money in a plain CSV file (ledger.mjs), its totals worked out by code. The skill
// hisab (skills/hisab) has a coding session turn his words ("I paid 1200 for dinner with Ravi and Ana", "who owes
// whom", "this month") into these commands; the numbers it says are the ones these print.
//
//   hoprig hisab add <amount> <what> [--by <name>] [--split <a,b,c>] [--date YYYY-MM-DD]   an expense, shared equally
//   hoprig hisab paid <from> <to> <amount> [--date YYYY-MM-DD] [--note <words>]             a payment between two
//   hoprig hisab owes [--json]                     who owes whom, and the few payments that settle it
//   hoprig hisab month [YYYY-MM] [--json]          what a month cost, who paid it, each one's share
//   hoprig hisab list [--month YYYY-MM] [--json]   the entries
//   every command: [--file <ledger.csv>]
// The file: --file, else hisab.csv in this folder when it is there, else hisab/ledger.csv in the AI brain, else
// hisab.csv in this folder (made by the first add).
import fs from 'node:fs';
import path from 'node:path';
import { brainDir } from '../workspace/layout.mjs';
import { HEADER, balances, csvLine, csvRows, money, monthOf, newEntry, readLedger, settle } from './ledger.mjs';

export const USAGE = `usage: hoprig hisab add <amount> <what> [--by <name>] [--split <a,b,c>] [--date YYYY-MM-DD]
       hoprig hisab paid <from> <to> <amount> [--date YYYY-MM-DD] [--note <words>]
       hoprig hisab owes [--json]
       hoprig hisab month [YYYY-MM] [--json]
       hoprig hisab list [--month YYYY-MM] [--json]
  Every command takes --file <ledger.csv>; without it: hisab.csv here, else hisab/ledger.csv in your AI brain.
  A plain CSV file you may also change by hand: date,kind,amount,paid_by,split,note`;

const VALUED = ['--by', '--split', '--date', '--file', '--note', '--month'];
const fail = (m) => Object.assign(new Error(m), { status: 400 });

function words(args) {
  const pos = [];
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') opts.json = true;
    else if (VALUED.includes(a)) {
      if (i + 1 >= args.length) throw fail(`${a} needs a value`);
      opts[a.slice(2)] = args[++i];
    } else if (a.startsWith('--')) throw fail(`${a} is not an option of hoprig hisab`);
    else pos.push(a);
  }
  return { pos, opts };
}

/** The ledger file this command works on. */
export function ledgerFile(opts = {}, { cwd = process.cwd(), brain = brainDir() } = {}) {
  if (opts.file) return path.resolve(cwd, opts.file);
  const here = path.join(cwd, 'hisab.csv');
  if (fs.existsSync(here)) return here;
  if (brain && fs.existsSync(brain)) return path.join(brain, 'hisab', 'ledger.csv');
  return here;
}

const today = (now) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Add one entry at the end of the file (made with its header line when it is not there). */
function append(file, e) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    /* a new ledger */
  }
  // A ledger of his own keeps its own order of columns; a first line that is not a ledger's keeps Hoprig's.
  const first = text.trim() ? csvRows(text)[0] || [] : [];
  const names = first.map((x) => x.trim().toLowerCase());
  const own = HEADER.every((k) => k === 'note' || names.includes(k));
  if (own && e.note && !names.includes('note')) throw fail(`the first line of ${path.basename(file)} has no note column: add ",note" to it, then add again`);
  const lead = !text.trim() ? `${HEADER.join(',')}\n` : text.endsWith('\n') ? '' : '\n';
  fs.appendFileSync(file, `${lead}${csvLine(e, own ? first : HEADER)}\n`);
}

const read = (file) => {
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') throw fail(`the ledger cannot be read: ${e.code}`);
  }
  return readLedger(text);
};

/** Run a command; io: { out, err }. → the exit code. */
export async function main(args = [], io = { out: (s) => console.log(s), err: (s) => console.error(s) }, o = {}) {
  const now = o.now || Date.now();
  const [cmd, ...rest] = args;
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    io.out(USAGE);
    return cmd ? 0 : 1;
  }
  try {
    const { pos, opts } = words(rest);
    const file = ledgerFile(opts, o);
    const { entries, problems } = read(file);
    const warn = () => problems.forEach((p) => io.err(`hoprig hisab: left out of the totals: ${p}`));
    const show = (v, lines) => (opts.json ? io.out(JSON.stringify(v, null, 2)) : lines.forEach((l) => io.out(l)));
    if (cmd === 'add') {
      if (pos.length < 2) throw fail('say the amount and what it was for: hoprig hisab add 1200 dinner');
      const e = newEntry({ date: opts.date || today(now), amount: pos[0], paidBy: opts.by || 'me', split: opts.split ? opts.split.split(',').map((x) => x.trim()).filter(Boolean) : [], note: pos.slice(1).join(' ') });
      append(file, e);
      const each = e.split.length > 1 ? `, ${money(Math.floor(e.amount / e.split.length))} each for ${e.split.join(', ')}` : '';
      show({ added: { ...e, amount: money(e.amount) }, file }, [`Added: ${money(e.amount)} ${e.note} paid by ${e.paidBy}${each} (${e.date}).`, `Ledger: ${file}`]);
      return 0;
    }
    if (cmd === 'paid') {
      if (pos.length !== 3) throw fail('say who paid whom how much: hoprig hisab paid Ravi Asha 400');
      const e = newEntry({ date: opts.date || today(now), kind: 'payment', amount: pos[2], paidBy: pos[0], split: [pos[1]], note: opts.note || 'payment' });
      append(file, e);
      show({ added: { ...e, amount: money(e.amount) }, file }, [`Added: ${e.paidBy} paid ${e.split[0]} ${money(e.amount)} (${e.date}).`, `Ledger: ${file}`]);
      return 0;
    }
    if (cmd === 'owes') {
      warn();
      const bal = balances(entries);
      const pays = settle(bal);
      const lines = pays.length ? pays.map((p) => `${p.from} owes ${p.to} ${money(p.amount)}`) : ['Nobody owes anybody.'];
      show({ balances: Object.fromEntries(Object.entries(bal).map(([k, v]) => [k, money(v)])), settle: pays.map((p) => ({ ...p, amount: money(p.amount) })), entries: entries.length, left: problems }, [...lines, `(${entries.length} entries in ${file})`]);
      return 0;
    }
    if (cmd === 'month') {
      warn();
      const month = pos[0] || today(now).slice(0, 7);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw fail('a month is YYYY-MM');
      const m = monthOf(entries, month);
      const per = (o2) => Object.entries(o2).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, v]) => `${k} ${money(v)}`).join(', ') || 'nobody';
      show({ ...m, total: money(m.total), paid: Object.fromEntries(Object.entries(m.paid).map(([k, v]) => [k, money(v)])), share: Object.fromEntries(Object.entries(m.share).map(([k, v]) => [k, money(v)])), left: problems },
        [`${month}: ${money(m.total)} spent in ${m.expenses} expense${m.expenses === 1 ? '' : 's'}${m.payments ? ` (and ${m.payments} payment${m.payments === 1 ? '' : 's'} between people)` : ''}.`, `Paid by: ${per(m.paid)}.`, `Each one's share: ${per(m.share)}.`]);
      return 0;
    }
    if (cmd === 'list') {
      warn();
      const list = opts.month ? entries.filter((e) => e.date.startsWith(`${opts.month}-`)) : entries;
      show({ entries: list.map((e) => ({ ...e, amount: money(e.amount) })), left: problems }, list.length ? list.map((e) => `${e.date}  ${money(e.amount).padStart(10)}  ${e.kind === 'payment' ? `${e.paidBy} paid ${e.split[0]}` : `${e.paidBy} for ${e.split.join(', ')}`}${e.note ? `: ${e.note}` : ''}`) : ['No entries yet.']);
      return 0;
    }
    throw fail(`"${cmd.slice(0, 20)}" is not a hoprig hisab command\n${USAGE}`);
  } catch (e) {
    io.err(`hoprig hisab: ${e.message}`);
    return 1;
  }
}
