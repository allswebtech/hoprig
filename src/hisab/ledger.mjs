// Hisab: a small ledger of shared money, kept as a plain CSV file in a project or in the AI brain, that a person can
// read and change by hand. The totals are worked out here, by code, in whole paise (cents): a model never adds them.
//
// The file (one header line, then one line per entry; fields with a comma or a quote are quoted, as CSV does):
//   date,kind,amount,paid_by,split,note
//   2026-12-20,expense,1200.00,Asha,Asha;Ravi;Ana,Dinner
//   2026-12-21,payment,400.00,Ravi,Asha,Settle up
// kind: "expense" (paid_by paid it for the people in split, shared equally) or "payment" (paid_by gave it to the one
// person in split). split: names separated by ";", empty for an expense of the payer alone. Pure: no files here.

export const HEADER = ['date', 'kind', 'amount', 'paid_by', 'split', 'note'];
export const KINDS = ['expense', 'payment'];
const NAME_MAX = 40;
const NOTE_MAX = 200;
const MAX_PAISE = 1e13; // an amount larger than this is a typing mistake, and stays exact in a number

const bad = (m) => Object.assign(new Error(m), { status: 400 });

/**
 * "1,200.50", "1,00,000", "1200.5", "₹ 1200" → paise; throws on anything else. A comma groups thousands (and lakhs) only
 * in front of the last three digits of the whole part: "12,50" is a decimal comma, refused, never read as 1250.
 */
export function toPaise(v) {
  let s = String(v ?? '').trim().replace(/^[₹$€£]\s*/, '');
  const [whole, ...after] = s.split('.');
  if (s.includes(',') && /^[\d,.]+$/.test(s)) {
    if (after.join('.').includes(',') || !/^\d{1,3}(?:,\d{2,3})*,\d{3}$/.test(whole)) throw bad(`"${String(v).slice(0, 20)}" has a comma where a point goes: write the paise after a point, like 12.50`);
    s = s.replace(/,/g, '');
  }
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s); // more digits than MAX_PAISE holds: refused below, by the limit
  if (!m) throw bad(`"${String(v).slice(0, 20)}" is not an amount (write it like 1200 or 1200.50)`);
  const p = Number(m[1]) * 100 + Number((m[2] || '0').padEnd(2, '0'));
  if (p <= 0) throw bad('an amount is more than 0');
  if (p > MAX_PAISE) throw bad(`an amount is at most ${money(MAX_PAISE)}`);
  return p;
}
/** 120050 → "1200.50"; negative with a minus. */
export const money = (p) => `${p < 0 ? '-' : ''}${Math.floor(Math.abs(p) / 100)}.${String(Math.abs(p) % 100).padStart(2, '0')}`;

/** A person's name: 1 to 40 characters of text, no ";" (it separates the names of a split). */
export function cleanName(v) {
  const s = String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').trim();
  if (!s || s.length > NAME_MAX) throw bad(`a name is 1 to ${NAME_MAX} characters`);
  if (s.includes(';')) throw bad('a name has no ";"');
  return s;
}
const cleanNote = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX);
const isYmd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

// ---------- CSV ----------

/** The rows of a CSV text: [[field]], RFC 4180 quoting; a line end in quotes stays in its field. */
export function csvRows(text) {
  const rows = [];
  let row = [];
  let f = '';
  let q = false;
  const s = String(text).replace(/^\ufeff/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') {
        f += '"';
        i++;
      } else if (c === '"') q = false;
      else f += c;
    } else if (c === '"' && f === '') q = true;
    else if (c === ',') {
      row.push(f);
      f = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(f);
      rows.push(row);
      row = [];
      f = '';
    } else f += c;
  }
  if (f !== '' || row.length) {
    row.push(f);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}
const field = (v) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
/**
 * One entry as a CSV line (no line end), its fields in the order of `head` (a ledger's own first line, as readLedger
 * reads it: any order, other columns left empty).
 */
export function csvLine(e, head = HEADER) {
  const of = { date: e.date, kind: e.kind, amount: money(e.amount), paid_by: e.paidBy, split: e.split.join(';'), note: e.note };
  return head.map((k) => field(String(of[String(k).trim().toLowerCase()] ?? ''))).join(',');
}

/**
 * The entries of a ledger text: { entries: [{ line, date, kind, amount, paidBy, split, note }], problems: [line
 * sentences] }. A line that cannot be read is named and left out of every total, never guessed.
 */
export function readLedger(text) {
  const rows = csvRows(text);
  const entries = [];
  const problems = [];
  if (!rows.length) return { entries, problems };
  const head = rows[0].map((x) => x.trim().toLowerCase());
  const at = Object.fromEntries(HEADER.map((k) => [k, head.indexOf(k)]));
  const missing = HEADER.filter((k) => k !== 'note' && at[k] < 0);
  if (missing.length) return { entries, problems: [`the first line names the columns: ${HEADER.join(',')} (missing: ${missing.join(', ')})`] };
  rows.slice(1).forEach((r, i) => {
    const line = i + 2;
    const get = (k) => (at[k] >= 0 ? String(r[at[k]] ?? '').trim() : '');
    try {
      const date = get('date');
      if (!isYmd(date)) throw bad(`"${date.slice(0, 20)}" is not a date (YYYY-MM-DD)`);
      const kind = get('kind').toLowerCase() || 'expense';
      if (!KINDS.includes(kind)) throw bad(`the kind is expense or payment, not "${kind.slice(0, 20)}"`);
      const amount = toPaise(get('amount'));
      const paidBy = cleanName(get('paid_by'));
      const split = get('split') ? get('split').split(';').map(cleanName) : [];
      if (kind === 'payment' && split.length !== 1) throw bad('a payment goes to one person (split names him)');
      entries.push({ line, date, kind, amount, paidBy, split: kind === 'expense' && !split.length ? [paidBy] : split, note: cleanNote(get('note')) });
    } catch (e) {
      problems.push(`line ${line}: ${e.message}`);
    }
  });
  return { entries, problems };
}

// ---------- totals ----------

/** Each person's share of an expense in paise: equal, the paise left over going one each to the first names. */
export function shares(e) {
  const n = e.split.length;
  const base = Math.floor(e.amount / n);
  let rest = e.amount - base * n;
  return e.split.map((name) => [name, base + (rest-- > 0 ? 1 : 0)]);
}

/** What each person is owed (positive) or owes (negative), in paise: { name: paise }, every entry counted. */
export function balances(entries) {
  const b = new Map();
  const add = (k, v) => b.set(k, (b.get(k) || 0) + v);
  for (const e of entries) {
    add(e.paidBy, e.amount);
    if (e.kind === 'payment') add(e.split[0], -e.amount);
    else for (const [name, p] of shares(e)) add(name, -p);
  }
  return Object.fromEntries([...b].filter(([, v]) => v !== 0).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])));
}

/** Who pays whom to settle everything, in as few payments as this simple way finds: [{ from, to, amount }]. */
export function settle(bal) {
  const owed = Object.entries(bal).filter(([, v]) => v > 0).map(([k, v]) => [k, v]);
  const owes = Object.entries(bal).filter(([, v]) => v < 0).map(([k, v]) => [k, -v]);
  const out = [];
  const big = (l) => l.sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
  while (owed.length && owes.length) {
    big(owed);
    big(owes);
    const [to, a] = owed[0];
    const [from, b] = owes[0];
    const p = Math.min(a, b);
    out.push({ from, to, amount: p });
    owed[0][1] -= p;
    owes[0][1] -= p;
    if (!owed[0][1]) owed.shift();
    if (!owes[0][1]) owes.shift();
  }
  return out;
}

/** A month (YYYY-MM): what was spent in all, by whom it was paid, each one's share, and how many entries; payments apart. */
export function monthOf(entries, month) {
  const list = entries.filter((e) => e.date.startsWith(`${month}-`));
  const spent = list.filter((e) => e.kind === 'expense');
  const paid = {};
  const share = {};
  for (const e of spent) {
    paid[e.paidBy] = (paid[e.paidBy] || 0) + e.amount;
    for (const [n, p] of shares(e)) share[n] = (share[n] || 0) + p;
  }
  return { month, total: spent.reduce((n, e) => n + e.amount, 0), expenses: spent.length, payments: list.length - spent.length, paid, share };
}

/** A new entry from a command's words, checked. */
export function newEntry({ date, kind = 'expense', amount, paidBy, split = [], note = '' }) {
  if (!isYmd(date)) throw bad('the date is YYYY-MM-DD');
  if (!KINDS.includes(kind)) throw bad('the kind is expense or payment');
  const e = { date, kind, amount: toPaise(amount), paidBy: cleanName(paidBy), split: split.map(cleanName), note: cleanNote(note) };
  if (kind === 'payment' && e.split.length !== 1) throw bad('a payment goes to one person');
  if (kind === 'payment' && e.split[0] === e.paidBy) throw bad('a payment goes to someone else');
  if (kind === 'expense' && !e.split.length) e.split = [e.paidBy];
  return e;
}
