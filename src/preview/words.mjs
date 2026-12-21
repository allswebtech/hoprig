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
  // A unit's phases before Ready (docs/PREVIEW.md): its set-up, the address, the program, the address answering.
  if (s.state === 'starting' && s.phase === 'setup') return { head: 'Starting…', tone: 'busy', line: Array.isArray(s.steps) && s.steps.length ? `Setting up: ${s.steps.map((x) => (Array.isArray(x) ? x.join(' ') : String(x))).join(', ')}` : 'Setting up…' };
  if (s.state === 'starting' && s.phase === 'address' && s.busy) return { head: 'Starting…', tone: 'busy', line: `The address service is busy. Hoprig tries again in ${Math.max(0, Math.round(Number(s.busy.inS) || 0))} s (${s.busy.attempt} of ${s.busy.of}).` };
  if (s.state === 'starting' && s.phase === 'address') return { head: 'Starting…', tone: 'busy', line: 'Getting the address…' };
  if (s.state === 'starting' && s.phase === 'answer') return { head: 'Starting…', tone: 'busy', line: 'The site answers here. Waiting for the address to answer…' };
  if (s.state === 'starting') {
    // A website: the seconds so far (the state's count; the waiting page counts on), then the wait it may take.
    const n = Math.max(0, Math.round(Number(s.seconds) || 0));
    return { head: 'Starting…', tone: 'busy', line: n > 0 ? `${duration(n)} so far. First start can take a minute.` : 'First start can take a minute.' };
  }
  if (s.state === 'running' && s.making) return { head: 'Getting the address…', tone: 'busy', line: '' };
  if (s.state === 'running' && s.need) return { head: 'Ready', tone: 'ok', line: s.need.words };
  // (the waiting page inlines this function by its text: its words stand here, the same as the restart and the ended address below)
  if (s.state === 'running' && s.address && s.renewed === 'restart') return { head: 'Ready', tone: 'ok', line: 'Hoprig restarted, so this preview has a new temporary address.' };
  if (s.state === 'running' && s.address && s.renewed) return { head: 'Ready', tone: 'ok', line: 'The temporary address ended, so the site was started again with a new one.' };
  if (s.state === 'running') return { head: 'Ready', tone: 'ok', line: s.address ? (s.again ? (s.public ? 'The temporary address ended, so the site was started again with a new one.' : AGAIN_WORDS) : '') : 'This page is not on the computer that runs the site, so it cannot be opened from here yet. You can still Check it.' };
  if (s.state === 'failed') return { head: 'It did not start', tone: 'bad', line: s.reason || '' };
  // A website that ended by itself with an error: the runner's reason ("It stopped: exit code N."), said as a fault.
  if (s.state === 'stopped' && s.appKind !== 'flutter' && Number.isInteger(s.exit) && s.exit !== 0) return { head: 'Stopped', tone: 'bad', line: s.reason || `It stopped: exit code ${s.exit}.` };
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
/** A unit on a temporary address whose tunnel ended by itself: started again once with a new address (stateWords says
 *  it in its own words, as the waiting page inlines that function by its text). */
export const ADDRESS_AGAIN = 'The temporary address ended, so the site was started again with a new one.';
// A temporary address ends with the dashboard (nothing may reach a free port through it): a restart gives a new one.
export const ADDRESS_RESTART = 'Hoprig restarted, so this preview has a new temporary address.';
/** One step of a set-up as typed words: a list of words (a word with a space in quotes), or a line as it is. */
export const stepText = (w) => (Array.isArray(w) ? w.map((x) => (/\s/.test(x) ? `"${x}"` : x)).join(' ') : String(w));

// Demo data of a preview (docs/PREVIEW.md "Demo data"): the line the sheet and the card say for the plan's `say`.
// n: { name, steps, key, file, other }. ASK_DEMO goes into the message box (never sent).
export const DATA_WORDS = Object.freeze({
  DATA_OWN: (n) => `Demo data: the preview gets a database of its own (${n.name}), filled by: ${(n.steps || []).map(stepText).join(', ')}. The app's own database is not touched.`,
  DATA_EMPTY: (n) => `The preview gets an empty database of its own (${n.name}). This repository has no demo-data script Hoprig knows.`,
  DATA_MAKE: (n) => `Hoprig cannot make the preview's database on this computer. Make a database named ${n.name}, then press Start.`,
  DATA_REMOTE: (n) => `This app's database is not on this computer (${n.key} in ${n.file}). A preview never uses it by itself. Give the app a local database with demo data: the chat can set that up.`,
  DATA_NONE: () => 'This app names no database, so there is nothing to set up.',
  DATA_AGAIN: (n) => `Drop the database ${n.name} yourself, then press Start: Hoprig makes and fills it again.`,
  DATA_REAL: () => 'The preview then shows and changes that data. Choose it only for data that may be seen and changed.',
});
/** The data line of `d` ({ say, name, steps, key, file }), or '' for a plan this page does not know. */
export const dataWords = (d) => (d && DATA_WORDS[d.say] ? DATA_WORDS[d.say](d) : '');
/** What Ask the chat to add demo data puts into the message box. */
export const askDemo = (name) => `Please add demo data for a preview of ${name}: a seed script, and a local database if it has none.`;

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

/** A website (not a Flutter app: webBuildWords and appStoppedWords say those) that ended by itself with an exit code
 *  other than 0: the sheet shows its last lines, Ask the chat to fix it and Start again, as for a start that failed. */
export const stoppedBadly = (s) => !!s && s.state === 'stopped' && s.appKind !== 'flutter' && Number.isInteger(s.exit) && s.exit !== 0;

/**
 * The line that stays in the sheet when the port a preview needs is held (POST /api/preview/start answers 409
 * "port-taken" with { port, owner: { name, pid, mine } | null }). `typed`: the command is his own (else the project's).
 * → { line, stop (Stop it is offered: a program of his own user), more (the process id, for a detail; '' when none) }.
 */
export function portTakenWords(d, typed = false) {
  const o = (d && d.owner) || null;
  const name = o && o.name ? ` (${o.name})` : '';
  const change = typed ? 'change the command' : 'change "port" in project.json';
  const more = o && o.pid ? `Its process id is ${o.pid}.` : '';
  if (o && o.mine && o.pid) return { line: `Port ${d.port} is used by another program of yours${name}. Stop it here, or ${change}.`, stop: true, more };
  return { line: `Port ${d.port} is used by another program${name}. Stop that program, or ${change}.`, stop: false, more };
}

/**
 * The port line of the confirm card (the project's own words wait for his yes): `port` is the block's "port" (a number,
 * "{port}" or "auto"), `words` its run words. A bare number in the words without "port" is named, since Hoprig checks
 * only the "port" key before it starts.
 */
export function portUseWords({ port, words = [] } = {}) {
  if (Number.isInteger(port)) return `It uses port ${port}. Hoprig checks that it is free first.`;
  if (port === '{port}' || (words || []).some((w) => String(w).includes('{port}'))) return 'Hoprig gives it a free port where {port} stands.';
  const bare = (words || []).map(String).find((w) => /^\d{2,5}$/.test(w) && Number(w) >= 1024 && Number(w) <= 65535);
  return `Hoprig gives it a free port in PORT.${bare ? ` If it listens on ${bare} instead, add "port": ${bare} to project.json so that Hoprig checks that port first.` : ''}`;
}

/** "3 min 10 s", "40 s". */
export function duration(s) {
  const n = Math.max(0, Math.round(Number(s) || 0));
  if (n < 60) return `${n} s`;
  return `${Math.floor(n / 60)} min${n % 60 ? ` ${n % 60} s` : ''}`;
}

// The device's screen inside Hoprig (design B, ADDENDUM 2, parts 3 and 6; the viewer web/chat/devicescreen.js and the
// screen socket src/preview/screenfeature.mjs). One source for both.
export const SCREEN_WORDS = Object.freeze({
  another: 'Opened on another screen.',
  takeOver: 'Take over',
  noDecoder: 'This browser cannot play the screen: use Chrome, or Safari 17 or later.',
  pictures: 'Showing a picture every second instead. Presses still work.',
  iphone: 'The iPhone simulator shows a new picture every second. Taps, swipes and typing work.',
  waiting: 'Waiting for the first picture…',
  again: 'Connecting again…',
  reconnect: 'Reconnect',
  cut: 'the connection was cut',
  ended: 'the device stopped sending it',
});

/** "The screen stopped: <reason>." (design part 6, item 7). */
export const screenStopped = (reason) => `The screen stopped: ${String(reason || SCREEN_WORDS.cut).replace(/[.\s]+$/, '')}.`;

/**
 * What the viewer says for the device's state (the seam's status: off, starting, ready, failed): { head, tone, line }.
 * `seconds`: since it started starting (the status's `since`, counted by the page).
 */
export function screenStateWords(st, seconds = 0) {
  const s = st && st.state;
  if (s === 'starting') {
    const n = Math.max(0, Math.round(Number(seconds) || 0));
    return { head: 'Starting the device…', tone: 'busy', line: n > 0 ? `${duration(n)} so far. A first start can take a minute.` : 'A first start can take a minute.' };
  }
  if (s === 'failed') {
    // the emulator's error is a whole sentence: it is the line as it stands
    const why = String((st && st.error) || '').trim().slice(0, 300);
    return { head: /^The emulator stopped/.test(why) ? 'The device stopped' : 'The device did not start', tone: 'bad', line: why || 'The emulator did not start.' };
  }
  if (s === 'ready') return { head: 'Ready', tone: 'ok', line: '' };
  return { head: 'Not running', tone: 'idle', line: 'The device is not running.' };
}

/** The viewer's measured line: "Press to screen: about 120 ms here · 28 frames a second" ('' before anything is measured). */
export function screenMeasureWords({ pressMs = null, fps = null } = {}) {
  const parts = [];
  if (Number(pressMs) > 0) parts.push(`Press to screen: about ${Math.round(pressMs)} ms here`);
  if (Number(fps) > 0) {
    const n = Math.max(1, Math.round(fps));
    parts.push(`${n} ${n === 1 ? 'frame' : 'frames'} a second`);
  }
  return parts.join(' · ');
}
