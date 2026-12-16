// Recognise "Claude Code hit a usage limit" in the text of a tmux pane.
//
// The strings come from the Claude Code binary itself (version 2.1.323, `strings` on the executable): the client
// keeps its own list of limit-message openings (the one it uses to tell a limit message from other errors), and
// these lines are what it prints. Examples as rendered:
//   You've hit your 5-hour limit · resets 5pm (Europe/Berlin)
//   You've hit your weekly limit · resets Nov 18, 9am (UTC)
//   You've reached your Fable limit for this week. Switch models?
//   You're out of usage credits. See Usage in Settings
//   Usage limit reached · continuing automatically in 2h 10m · esc to cancel      (auto-continue is on)
//   Stop and wait for limit to reset                                              (the limit menu is open)
//
// Only the last lines of the screen are looked at and a line must START with one of these (after the bullets and
// box characters Claude Code draws), so Claude merely talking about limits in a reply rarely matches. It is a
// heuristic on screen text: when Claude Code changes its wording, update the lists and the tests together.
//
// A limit line that Claude has answered past is history, not a limit: once the session went on (the limit reset, or
// another account signed in) the line stays on the screen for a while, above Claude's next reply. Claude Code
// starts every reply and tool call with a bullet (● or ⏺), and prints none while it is stopped at a limit, so such
// a line below the limit line means the session is working again (seen on 2.1.325: "● reply" under "❯ <message>").
// Only the conversation counts, which ends at the prompt box (a rule of ─ above and below the input, or an empty
// "❯" line): under the box are the footer, notices and the owner's own status line, which may start with a bullet
// as well ("● main* · Opus · 42%") and says nothing about the limit.

// Openings of a "you are at a limit" line (Claude Code's own list, plus the older "session limit" wording).
export const LIMIT_PREFIXES = [
  "You've hit your",
  "You've reached your",
  "You're out of usage credits",
  'Your org is out of usage',
  "Your seat type doesn't include usage",
  'Your usage allocation has been disabled by your admin',
  "Your group's usage limit is set to $0",
  "You're out of extra usage",
  "Your seat type doesn't include extra usage",
  'Usage limit reached',
  'Fable limit reached',
];

// Lines that only make sense while a limit is in force: the limit menu and the paused / waiting banners.
export const LIMIT_LINES = [
  /^Stop and wait for limit to reset\b/,
  /^Wait for limit to reset\b/,
  /^Paused · (continues after the )?usage limit/,
  /^(?:Fable|Haiku|Mythos|Opus|Sonnet)(?: [^·\n]{1,40})? requires usage credits\./,
];

// Typographic apostrophes and the middle dot as a terminal may show them.
const norm = (s) => s.replace(/[‘’ʼ]/g, "'").replace(/\u00a0/g, ' ');
// The model families Claude Code names in a limit of ONE model: "You've hit your Fable limit", "You've reached your Fable
// limit for this week", "Opus limit reached", "Opus 4.8 requires usage credits." The plan itself still has room then
// (seen 16 Dec 2026: week at 50 %, status "allowed"), so such a limit holds only work on that family. The 5-hour, weekly,
// usage and credit limits name no family: the whole provider is at its limit.
export const MODEL_FAMILIES = Object.freeze(['fable', 'haiku', 'mythos', 'opus', 'sonnet']);
// The family, at most two short words after it (a version, "weekly", "usage"), then the limit's own word.
const ONE_MODEL = /\b(fable|haiku|mythos|opus|sonnet)\b(?: [\w.-]{1,12}){0,2} (?:limit\b|requires usage credits)/i;

/** The family of a limit of one model ('fable', 'opus', …) read from Claude Code's words, or null for a limit of the plan. */
export function limitFamily(text) {
  const m = typeof text === 'string' ? ONE_MODEL.exec(norm(text)) : null;
  return m ? m[1].toLowerCase() : null;
}

/** The family a model id or alias names ("claude-opus-4-8", "opus[1m]", "Fable"), or null when it names none or two. */
export function modelFamily(model) {
  const s = String(model || '').toLowerCase();
  const hit = MODEL_FAMILIES.filter((f) => new RegExp(`(^|[^a-z])${f}([^a-z]|$)`).test(s));
  return hit.length === 1 ? hit[0] : null;
}

/**
 * The model families a mark holds ([] for a limit of the whole provider): its own `model` ("fable", or "fable,opus" for
 * two limits of one model each), else what its words name (limitFamily above), so a mark an older
 * version wrote ("You've hit your Fable limit", no `model`) is read the same way.
 */
export function markModels(l) {
  const own = typeof (l && l.model) === 'string' ? l.model.split(',').filter((f) => MODEL_FAMILIES.includes(f)) : [];
  if (own.length) return [...new Set(own)];
  const f = l ? limitFamily(l.text) : null;
  return f ? [f] : [];
}

/**
 * Does mark `l` hold work on `model`? A mark of the whole provider holds everything. A mark of one model holds work on
 * that family, and work whose model is not known (no model asked, an alias such as "default" or "opusplan"): the plain
 * default of a subscription may be the very model at its limit, and a start there would stop at once.
 */
export function holdsModel(l, model) {
  const fams = markModels(l);
  if (!fams.length) return true;
  const f = modelFamily(model);
  return !f || fams.includes(f);
}

// Decoration Claude Code puts before a line: spaces, bullets (● ⏺ ⎿ ✻ * -), box sides (│ ┃), prompt arrows (❯ >).
const LEAD = /^[\s│┃⎿●⏺✻❯>*·•-]*/;

// A reply or a tool call of Claude: its bullet, then text.
const REPLY = /^\s*[●⏺]\s+\S/;
// The prompt box: its rule (2.x draws a plain ─ line above and below the input; older ones ╭─…─╮), or an empty prompt.
const BOX = /^\s*(?:[╭╰]?─{4,}|[│┃]?\s*[❯>]\s*[│┃]?\s*$)/;
const isLimitLine = (line) => LIMIT_PREFIXES.some((p) => line.startsWith(p) && /limit|usage|credits/i.test(line)) || LIMIT_LINES.some((re) => re.test(line));

// A reply of Claude between the limit line at `i` and the prompt box. A limit line under the box (a notice in the
// footer) is about now, whatever the conversation above shows.
function answeredPast(tail, i) {
  const box = tail.findIndex((l, j) => j > i && BOX.test(l));
  if (box === -1 && tail.slice(0, i).some((l) => BOX.test(l))) return false;
  return tail.slice(i + 1, box === -1 ? tail.length : box).some((l) => REPLY.test(l) && !isLimitLine(l.replace(LEAD, '')));
}

/**
 * Look at the last `lines` non-empty lines of `screen`. Returns null, or { text, resets } with the matching line
 * and, when the line says it, when the limit resets ("5pm (Europe/Berlin)").
 */
export function detectLimit(screen, lines = 25) {
  if (typeof screen !== 'string' || !screen) return null;
  const tail = screen.split('\n').map((l) => norm(l).replace(/\s+$/, '')).filter((l) => l.trim()).slice(-lines);
  for (let i = tail.length - 1; i >= 0; i--) {
    const line = tail[i].replace(LEAD, '').replace(/^\d{1,2}\.\s+/, ''); // menu items are numbered "1. Stop and wait…"
    if (isLimitLine(line)) {
      if (answeredPast(tail, i)) return null;
      const m = /\bresets (?:at )?([^·\n]{1,60})/i.exec(line);
      return { text: line.slice(0, 200), resets: m ? m[1].trim() : '' };
    }
  }
  return null;
}
