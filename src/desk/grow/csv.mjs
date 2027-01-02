// A contact list as CSV: columns phone, name, proof (how he agreed), with a header row or in that order. Pure.
export const ROWS_MAX = 2000;

/** The cells of a CSV text, quotes understood. Comma, or semicolon or tab when the first line has more of those. */
export function cells(text) {
  const first = text.slice(0, text.indexOf('\n') + 1 || text.length);
  const sep = [',', ';', '\t'].map((c) => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (ch === '"' && !cell) quoted = true;
    else if (ch === sep) {
      rows.at(-1).push(cell);
      cell = '';
    } else if (ch === '\n') {
      rows.at(-1).push(cell);
      cell = '';
      rows.push([]);
    } else if (ch !== '\r') cell += ch;
  }
  rows.at(-1).push(cell);
  return rows.filter((r) => r.some((c) => c.trim()));
}

/** A phone with its country code as digits, or null. A leading 0 is a national number: not taken. */
export function phoneOf(value) {
  const s = String(value ?? '').trim();
  if (!/^\+?[0-9 ().-]+$/.test(s)) return null;
  const digits = s.replace(/[^0-9]/g, '');
  return /^[1-9][0-9]{7,14}$/.test(digits) ? digits : null;
}

/** → { rows: [{ phone, name, proof }], skipped } ; each phone once. */
export function contactsOf(text) {
  const all = cells(String(text));
  const head = all[0]?.map((c) => c.trim().toLowerCase()) ?? [];
  const has = head.includes('phone');
  const at = has ? { phone: head.indexOf('phone'), name: head.indexOf('name'), proof: head.indexOf('proof') } : { phone: 0, name: 1, proof: 2 };
  const seen = new Set();
  const rows = [];
  let skipped = 0;
  for (const r of all.slice(has ? 1 : 0)) {
    const phone = phoneOf(r[at.phone]);
    if (!phone || seen.has(phone) || rows.length >= ROWS_MAX) {
      skipped += 1;
      continue;
    }
    seen.add(phone);
    const word = (i, max) => (i >= 0 && r[i] ? r[i].replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) || null : null);
    rows.push({ phone, name: word(at.name, 200), proof: word(at.proof, 300) });
  }
  return { rows, skipped };
}
