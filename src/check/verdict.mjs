// The words of a Check, as plain text, from what look.mjs found. Pure: no browser, no network. The page draws these
// lines as they are; "Ask the chat to fix it" puts the same lines into the message box.
//
// What a Check TESTED (code decides, the same every run) and what it only LOOKED at (a picture) is said in two fixed
// lines under every verdict; "No problems found" means none of the tested rows failed, never that it looks right.

export const SIZE_NAMES = { phone: 'phone', tablet: 'tablet', wide: 'wide' };
/** The size in a sentence: "on a phone", "on a tablet", "on a wide screen". */
export const onSize = (s) => (s === 'wide' ? 'on a wide screen' : `on a ${SIZE_NAMES[s] || s}`);

export const TESTED_LINE = 'Tested: page loads, a page that stays blank, page errors, failed requests, sideways scroll. Only looked at: the pictures. Look at them yourself.';
export const SHOW_MAX = 10;

// Worst first: an open address, a page that does not load, a page that stays blank, errors, failed requests, then the layout.
const RANK = { open: 0, page: 1, blank: 1.5, error: 2, request: 3, sideways: 4 };

/** "phone, tablet and wide" from the sizes that were looked at. */
export const sizesWords = (sizes) => {
  const w = sizes.map((s) => SIZE_NAMES[s] || s);
  return w.length <= 1 ? w.join('') : `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}`;
};

/**
 * r: the result of look() { reached, problems: [{ kind, text }], sizes (looked at), pictures, darkFound, browser
 * (false: none on this computer), partial (stopped by its time cap), privateAddress: 'ok' | 'open' | 'unreachable' |
 * null (not asked) }
 * → { headline, count, lines (at most SHOW_MAX problem lines, worst first, then "and N more"), notes (the other plain
 * lines: dark theme, address, browser, partial), tested (TESTED_LINE), fix (the text for the message box) }
 */
export function verdict(r) {
  const problems = [...(r.problems || [])].sort((a, b) => (RANK[a.kind] ?? 9) - (RANK[b.kind] ?? 9));
  const count = problems.length;
  const lines = problems.slice(0, SHOW_MAX).map((p) => p.text);
  if (count > SHOW_MAX) lines.push(`and ${count - SHOW_MAX} more`);
  const notes = [];
  let headline;
  if (!r.reached) headline = 'Could not check: the preview is not running.';
  else if (count) headline = `${count} ${count === 1 ? 'problem' : 'problems'} found.`;
  else if (r.browser === false) headline = 'Not fully checked.';
  else headline = `No problems found at ${sizesWords(r.sizes || [])}.`;
  if (r.reached && r.browser === false) notes.push('Pictures and page errors need Chrome or Chromium on this computer.');
  if (r.reached && r.partial) notes.push(`Stopped at the time limit: looked at ${sizesWords(r.sizes || []) || 'nothing'} only.`);
  if (r.reached && r.browser !== false && !r.partial && (r.pictures || []).length) notes.push(r.darkFound ? 'Dark theme looked at.' : 'No dark theme found.');
  if (r.privateAddress === 'ok') notes.push('Your address answers and is private.');
  else if (r.privateAddress === 'unreachable') notes.push('Your address did not answer from here (not checked).');
  const fix = count
    ? ['Check of my preview found:', ...problems.slice(0, SHOW_MAX).map((p) => `- ${p.text}`), count > SHOW_MAX ? `- and ${count - SHOW_MAX} more` : null, 'Please fix these.'].filter(Boolean).join('\n')
    : '';
  return { headline, count, lines, notes, tested: TESTED_LINE, fix };
}

/** "3 problems · 2 min ago" for the one small line under the Check button; at is a time in ms, now another. */
export function lastLine(r, now = Date.now()) {
  if (!r) return '';
  const mins = Math.max(0, Math.round((now - r.at) / 60000));
  const ago = mins < 1 ? 'just now' : mins < 60 ? `${mins} min ago` : mins < 1440 ? `${Math.round(mins / 60)} h ago` : `${Math.round(mins / 1440)} d ago`;
  const what = !r.reached ? 'not run' : r.count ? `${r.count} ${r.count === 1 ? 'problem' : 'problems'}` : r.browser === false ? 'not fully checked' : 'no problems';
  return `Last check: ${what} · ${ago}`;
}
