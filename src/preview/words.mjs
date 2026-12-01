// The words of a preview's state, shared by the Preview sheet (web/chat/previewwords.js re-exports them) and Hoprig's
// own waiting page of a preview (src/preview/pages.mjs puts stateWords, buildingWords and duration into its inline
// script). One source: the dashboard serves this one file to the page (src/server/static.mjs, FILE_MOUNTS), so the
// server's code never loads a file of web/. Pure: no import, no page, no network.

/**
 * What the sheet says for the preview's state `s` (GET /api/preview): { head, tone ('ok', 'busy', 'bad', 'idle'), line }.
 * `head` is the one status word, `line` the one sentence under it (may be '').
 */
export function stateWords(s) {
  if (!s) return { head: 'Preview', tone: 'idle', line: '' };
  if (s.state === 'starting' && s.appKind === 'flutter') {
    const b = buildingWords(s.seconds, s.about);
    return s.again ? { ...b, line: `${AGAIN_WORDS} ${b.line}` } : b;
  }
  if (s.state === 'starting') return { head: 'Starting…', tone: 'busy', line: 'First start can take a minute.' };
  if (s.state === 'running' && s.making) return { head: 'Getting the address…', tone: 'busy', line: '' };
  if (s.state === 'running' && s.need) return { head: 'Ready', tone: 'ok', line: s.need.words };
  if (s.state === 'running') return { head: 'Ready', tone: 'ok', line: s.address ? (s.again ? AGAIN_WORDS : '') : 'This page is not on the computer that runs the site, so it cannot be opened from here yet. You can still Check it.' };
  if (s.state === 'failed') return { head: 'It did not start', tone: 'bad', line: s.reason || '' };
  if (s.state === 'stopped') return { head: 'Stopped', tone: 'idle', line: appStoppedWords(s) };
  return { head: 'Not running', tone: 'idle', line: '' };
}

/**
 * A Flutter app's web look while it builds (it is Ready only when the app can be drawn): `seconds` so far, `about` the
 * last measured true start on this computer (null: none yet). Past the estimate (or a minute with none) it says
 * "Still building…" with the seconds: never a false Ready.
 */
export function buildingWords(seconds, about) {
  const n = Math.max(0, Math.round(Number(seconds) || 0));
  const a = Number(about) > 0 ? Math.round(Number(about)) : null;
  const late = a ? n > a + Math.max(15, Math.round(a / 2)) : n > 60;
  if (late) return { head: 'Still building…', tone: 'busy', line: `Building the app: ${duration(n)} so far.` };
  return { head: 'Starting…', tone: 'busy', line: a ? `Building the app: about ${duration(a)} on this computer.` : 'Building the app. The first start can take a minute.' };
}

/** The one line while a Flutter app that ended after a Reload runs again (the runner started it again by itself). */
export const AGAIN_WORDS = 'The app was started again.';

// A compiler line of the Dart front end ("lib/main.dart:3:8: Error: ...") or its summary: only these say the code did not
// build. Anything else that ends `flutter run` (a hot restart the tool refused, a closed browser) is not the code's fault.
const COMPILER_LINE = /\.dart:\d+:\d+: Error\b/;
const COMPILE_FAILED = /Failed to compile application/i;
// eslint-disable-next-line no-control-regex
const plainLines = (s) => (s.tail || []).map((l) => String(l).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim()).filter(Boolean);
const endedBadly = (s) => !!s && s.appKind === 'flutter' && s.state === 'stopped' && s.exit !== null && s.exit !== undefined && s.exit !== 0;
const oneLine = (l) => l.replace(/[.\s]+$/, '').slice(0, 200);

/**
 * The one line for a Flutter Web look whose web build failed (it ended by itself with an exit code other than 0 AND its
 * output has a compiler line): "The web version did not build: <its first compiler error>." '' for anything else.
 */
export function webBuildWords(s) {
  if (!endedBadly(s)) return '';
  const lines = plainLines(s);
  if (!lines.some((l) => COMPILER_LINE.test(l) || COMPILE_FAILED.test(l))) return '';
  const first = lines.find((l) => COMPILER_LINE.test(l)) || lines.find((l) => /\berror\b/i.test(l)) || lines.find((l) => COMPILE_FAILED.test(l));
  return `The web version did not build: ${oneLine(first)}.`;
}

/** A Flutter Web look that ended with an error that is NOT a compile error: "The app stopped: <its first error>." */
export function appStoppedWords(s) {
  if (!endedBadly(s) || webBuildWords(s)) return '';
  const lines = plainLines(s);
  const first = lines.find((l) => /^Hot restart failed/i.test(l)) || lines.find((l) => /\berror\b/i.test(l));
  return `The app stopped${first ? `: ${oneLine(first)}` : ` (exit code ${s.exit})`}.`;
}

/** "3 min 10 s", "40 s". */
export function duration(s) {
  const n = Math.max(0, Math.round(Number(s) || 0));
  if (n < 60) return `${n} s`;
  return `${Math.floor(n / 60)} min${n % 60 ? ` ${n % 60} s` : ''}`;
}
