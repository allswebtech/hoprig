// The Preview sheet's words and small rules (design B, section 5 and the Check's addendum). Pure: no page, no network;
// preview.js draws them.
// The state words are shared with the server's waiting page: their one source is src/preview/words.mjs, which the
// dashboard serves at the path below (the browser resolves it to /src/preview/words.mjs).
import { ADDRESS_AGAIN, AGAIN_WORDS, DATA_WORDS, appStoppedWords, askDemo, buildingWords, dataWords, duration, stateWords, stepText, webBuildWords } from '../../src/preview/words.mjs';
export { ADDRESS_AGAIN, AGAIN_WORDS, DATA_WORDS, appStoppedWords, askDemo, buildingWords, dataWords, duration, stateWords, stepText, webBuildWords };

/** Typed start words as a list: split at spaces, a "double quoted" part stays one word. [] for an empty line. */
export function splitWords(text) {
  const out = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m;
  while ((m = re.exec(String(text || '')))) out.push(m[1] !== undefined ? m[1] : m[2]);
  return out.filter((w) => w !== '');
}

/** A list of words as one typed line (a word with a space goes in quotes). */
export const joinWords = (words) => (words || []).map((w) => (/\s/.test(w) ? `"${w}"` : w)).join(' ');

/** How often the open sheet looks again while the site starts or its address is made (ms). */
export const POLL_MS = 300;
/** How often an open sheet that says Ready looks again: a stop made elsewhere (another tab, the program ended) shows within it (ms). */
export const READY_POLL_MS = 5000;

/** The step the one press of a missing address runs (POST /api/preview/address). */
export const addressAction = (kind) => (kind === 'install-tunnel' ? 'install-tunnel' : kind === 'random' || kind === 'random-failed' ? 'random' : kind === 'local-failed' ? 'local' : 'setup-domain');

/** The message "Ask the chat to fix it" puts into the box for a start that failed (not sent). */
export function failedMessage(s) {
  const c = s.command || s.guess || []; // the server gives the shown words as one line; typed ones are a list
  const words = Array.isArray(c) ? joinWords(c) : String(c);
  return [`The preview of this project did not start${words ? ` with: ${words}` : ''}.`, s.reason || '', ...(s.tail && s.tail.length ? ['Last lines of its output:', ...s.tail.slice(-20)] : []), 'Please find out why and fix it.'].filter(Boolean).join('\n');
}

/** The first line of a bar button's tooltip. */
export const buttonTitle = (s) => (!s ? 'Preview' : s.state === 'running' ? (s.name ? `Preview: ${s.name} is live` : 'Preview: running') : s.state === 'starting' ? (s.name ? `Preview: ${s.name} is starting` : 'Preview: starting') : 'Preview');

// The list of what a chat can preview (several candidates, none picked yet): its head, and each row's state line.
export const LIST_HEAD = 'What do you want to preview?';
/** A row's state: "Not started", "Starting… 12 s", "Live", "Stopped" or "Did not start". */
export const rowState = (c) => (c.state === 'running' ? 'Live' : c.state === 'starting' ? (Number(c.seconds) > 0 ? `Starting… ${Math.round(Number(c.seconds))} s` : 'Starting…') : c.state === 'stopped' ? 'Stopped' : c.state === 'failed' ? 'Did not start' : 'Not started');
/** The first line of one candidate's sheet when there are several: "shop-web · Next.js". */
export const candidateName = (c) => [c.name, c.label].filter(Boolean).join(' · ');
/** The way back from one candidate's sheet to the list. */
export const allWords = (n) => `All (${n})`;

// The sheet of one preview at Ready (docs/PREVIEW.md "The link: who opens it, and when it is there").
/** Beside a link on a temporary address: anyone who has it opens the app. */
export const WHO_PUBLIC = 'Anyone who has this link can open it.';
/** Beside a link on this computer or on his own domain: the sign-in of Hoprig stands in front of it. */
export const WHO_PRIVATE = 'Only you can open it: Open signs you in. Anyone else sees that it is private.';
/** When a preview stops by itself: "It stops by itself after 2 hours without a visit." ('' for never). */
export const idleWords = (minutes) => {
  const m = Number(minutes) || 0;
  if (m <= 0) return '';
  const t = m % 60 === 0 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m} minutes`;
  return `It stops by itself after ${t} without a visit.`;
};
export const PHONE_PRESS = 'On my phone';
export const PHONE_MAKES = 'Makes a temporary https address. Anyone who has this link can open it.';
export const PHONE_SCAN = 'Scan it with your phone\'s camera.';
export const PHONE_ONCE = 'Scan it with your phone\'s camera. The code works once, for 5 minutes; that phone can then open this preview until you press Stop.';
export const PHONE_NEW = 'New code';
export const DETAILS = 'Details';
export const DEV_SERVER = 'This is the dev server: your changes show by themselves. A page compiles at its first visit, so its first load can take some seconds.';
/** The settings that carry the address: "The app gets this address as SITE_URL. None of your files is changed." */
export const envWords = (keys) => {
  const names = (keys || []).map((k) => String(k).split('=')[0]).filter(Boolean);
  return names.length ? `The app gets this address as ${names.join(', ')}. None of your files is changed.` : 'The app is not told its address.';
};
export const signinWords = (hint) => `Sign-in: ${hint}`;
export const RESTART_PRESS = 'Restart';
export const EDIT_PRESS = 'Edit how it starts';
export const DATA_AGAIN_PRESS = 'Make the demo data again';
export const STANDING_ON = 'Chats start previews of this project without asking.';
export const ASK_AGAIN = 'Ask again';
export const DOMAIN_LINE = 'For an address that stays the same:';
/** The branch moved under a running preview. */
export const movedWords = (m) => `The branch changed under the running preview (${m.was} → ${m.now}). Restart it, or switch back.`;
/** The app sent the browser to another address of this computer. */
export const hintWords = (h) => `The app sent the browser to ${h.to}, an address of this computer. It reads its own address from a setting: add that setting's name under Edit how it starts.`;
// What a start asks first (docs/PREVIEW.md "Demo data"): one block per need of the view, the same on the sheet and on
// the card in the chat. A block: { kind, lines, code (words shown as they run) , note }. The presses of all the blocks
// shown: { label, act: 'start' | 'stop-other' | 'ask' | 'close', primary }; a start answers ok: the kinds shown.
export const SETUP_NOTE = 'This can take some minutes.';

// The form "How it starts" (docs/PREVIEW.md): today's command, grown by what a recipe holds.
export const FORM = Object.freeze({
  line: 'Type the command that starts your site. Hoprig remembers it for this project.',
  command: 'Command',
  commandNote: 'It gets a free port in PORT. If the command takes the port as an option, write {port}.',
  env: 'Tell the app its address as',
  envNote: 'Names of its settings, such as SITE_URL. Hoprig sets them for the program it starts; your files stay as they are.',
  setup: 'Before the start',
  setupNote: 'A command per line. node_modules: npm install runs only while that folder is missing.',
  health: 'Health path',
  healthNote: 'Hoprig gives you the link once this path answers.',
  signin: 'Sign-in hint',
  signinNote: 'Shown beside the link, such as a demo account. Never a real password.',
  data: 'Data',
  dataOwn: 'A database of the preview\'s own (demo data)',
  dataReal: 'The database the app\'s files name',
  save: 'Save and start',
  forget: 'Forget and detect again',
});
/** The names typed for the address settings: split at commas and spaces. */
export const envNames = (text) => String(text || '').split(/[\s,]+/).filter(Boolean);
export const ASK_DEMO_PRESS = 'Ask the chat to add demo data';
export function needBlock(n) {
  if (n.kind === 'setup') return { kind: 'setup', lines: [`Before the first start, Hoprig runs this in ${n.rel || '.'}:`], code: (n.steps || []).map(stepText), note: SETUP_NOTE };
  if (n.kind === 'data') return { kind: 'data', lines: [dataWords(n)].filter(Boolean), code: [], note: null };
  if (n.kind === 'stray') return { kind: 'stray', lines: [`A program already runs in this folder: ${n.name}, port ${n.port}, not started by Hoprig.`], code: [], note: null };
  if (n.kind === 'small') return { kind: 'small', lines: [`This computer has ${n.cpus} processors, and ${n.other} is running.`], code: [], note: null };
  return { kind: String(n.kind), lines: [], code: [], note: null };
}
export const needLines = (n) => needBlock(n).lines;
export function needPresses(needs) {
  const has = (k) => needs.some((n) => n.kind === k);
  const data = needs.find((n) => n.kind === 'data');
  const ask = data && (data.say === 'DATA_EMPTY' || data.say === 'DATA_REMOTE') ? { label: ASK_DEMO_PRESS, act: 'ask' } : null;
  if (data && data.say === 'DATA_REMOTE') return [{ ...ask, primary: true }]; // its database is elsewhere: no start
  const small = needs.find((n) => n.kind === 'small');
  const starts = small
    ? [{ label: `Stop ${small.other} and start`, act: 'stop-other', other: small.other, primary: true }, { label: 'Start both', act: 'start' }]
    : [{ label: has('stray') ? 'Stop it and start' : has('setup') ? 'Set up and start' : 'Start', act: 'start', primary: true }];
  return [...starts, ask, has('stray') ? { label: 'Not now', act: 'close' } : null].filter(Boolean);
}

// The card in the chat before a start (preview-ask): what starts, where, what runs first, and where it opens.
export const ADDRESS_TEMPORARY = 'It gets a temporary https address. Anyone who has this link can open it.';
export const ADDRESS_LOCAL = 'It opens on this computer only.';
export const addressLine = (ev) => (ev.address === 'host' && ev.host ? `It gets the address ${ev.host}. Only you can open it.` : ev.address === 'local' ? ADDRESS_LOCAL : ADDRESS_TEMPORARY);
export function askLines(ev) {
  const needs = Array.isArray(ev.needs) ? ev.needs : [];
  const first = needs.filter((n) => n.kind === 'setup' || n.kind === 'data').flatMap((n) => n.steps || []);
  return [
    `${ev.name}${ev.label ? ` (${ev.label})` : ''}${ev.rel ? ` in ${ev.rel}` : ''}`,
    ev.run ? `Hoprig will run: ${Array.isArray(ev.run) ? joinWords(ev.run) : ev.run}` : null,
    ...first.map((w) => `First: ${stepText(w)}`),
    addressLine(ev),
  ].filter(Boolean);
}

// All previews of this computer (Amendment 1): one sheet, opened from the last entry of every Preview sheet and from
// Home's line while one runs.
export const ALL_TITLE = 'Previews';
export const allEntry = (n) => `All previews (${n})`;
export const stopAllAsk = (n) => `Stop all ${n} previews?`;
/** Home's one quiet line while at least one preview runs. */
export const runningLine = (n) => (n === 1 ? '1 preview is running' : `${n} previews are running`);
export const NO_CHAT = 'No chat';
export const NONE_RUNS = 'No preview on this computer.';
/** The questions when a chat whose preview runs is closed or deleted. */
export const CLOSE_ASK = 'Its preview is still running. Stop it too?';
export const CLOSE_STOP = 'Stop it';
export const CLOSE_KEEP = 'Keep it running';
export const DELETED_STOPPED = 'Its preview was stopped too.';

/** Whether `url` is an address of this computer (a loopback name). */
export const localAddress = (url) => {
  try {
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
  } catch {
    return false;
  }
};

/** The words over the pictures while a Check runs; `queued`: another Check is ahead of it. */
// How long it takes is said from the last Check of this project on this computer (a Flutter app waits for its paint at each
// size: 20 to 60 s); never measured: up to a minute.
export const checkingWords = (queued, seconds) => {
  if (queued) return 'Waiting for the other check…';
  const n = Number(seconds) || 0;
  if (n <= 0) return 'Checking… phone, tablet, wide (up to a minute)';
  // up to the next 5 seconds (or minute), never below the time it took
  return `Checking… phone, tablet, wide (about ${n < 90 ? `${Math.max(5, Math.ceil(n / 5) * 5)} seconds` : `${Math.ceil(n / 60)} minutes`} here last time)`;
};

/** A picture's caption: "Phone · dark". */
export const pictureWords = (p) => `${p.size === 'wide' ? 'Wide' : p.size[0].toUpperCase() + p.size.slice(1)} · ${p.theme}`;

// The Device list of a mobile app (design B, ADDENDUM 2, part 1). Its rows and their lines come from the server
// (GET /api/preview/devices, src/preview/devices.mjs); these are the sheet's own words around them.
export const DEVICE_TITLE = 'Open the app on';
export const DEVICE_ITEM = 'Device';
export const RECOMMENDED = 'Recommended';
export const ADD_WEB_PRESS = 'Ask the chat to add it';
export const NOTHING_PRESS = 'Ask the chat';

/** The fold of the rows that cannot open here: "Not on this computer (2) ›". */
export const awayWords = (n) => `Not on this computer (${n}) ›`;

/** A row's button: My own phone's Get reads "Install on this phone" on a phone. null: the row has no button. */
export const pressWords = (row, onPhone) => (!row.press ? null : row.id === 'phone' && row.press === 'Get' && onPhone ? 'Install on this phone' : row.press);

/**
 * Whether the first press of Preview on a mobile app shows the Device list (true) or starts at once: it starts at once
 * only for the light Web look he picked last time and that is Recommended again (part 6, item 2).
 */
export const asksDevice = (d) => !!d && d.mobile === true && !(d.recommended === 'web' && d.pick === 'web');

// A Flutter app's Web look while it runs (design B, section 8) and My own phone's APK (ADDENDUM 2, part 4).
// Reload says a change is in only when it is (src/preview/adapter.mjs reloadRule): "Restarted" at the tool's own line.
export const RELOAD_PRESS = 'Reload';
export const RELOAD_DONE = 'Restarted';
export const RELOAD_BUSY = 'Restarting…';
/** While a Reload waits for a page of the app (none had connected: the press is remembered, sent when one does). */
export const RELOAD_WAITING = 'Your change goes in as soon as the app has opened.';
export const RESTART_AGAIN_PRESS = 'Stop and start';
/** The change is not in (s.restart.why: 'no-app' no page of the app connected in time, else the tool said nothing). */
export const restartFailedWords = (s) => `The change is not in the app: ${s && s.restart && s.restart.why === 'no-app' ? 'no page of the app opened within 30 s' : 'the app did not answer the restart within 15 s'}.`;
/** The toast for a Reload: the runner's answer `s.reloaded` ('restart', 'waiting', 'failed', or 'again': it ended and starts again). */
export const reloadToast = (s) => {
  const r = s && s.reloaded;
  if (r === 'restart') return RELOAD_DONE;
  if (r === 'again') return AGAIN_WORDS;
  if (r === 'failed') return restartFailedWords(s);
  return RELOAD_BUSY;
};
/**
 * The toast for news of a Reload that waited (the state read before `was`, now `s`): "Restarted" or the not-in words
 * once, when that same press ends; null otherwise.
 */
export const restartNews = (was, s) => {
  const a = was && was.restart;
  const b = s && s.restart;
  if (!a || !b || a.at !== b.at || (a.state !== 'waiting' && a.state !== 'restarting')) return null;
  if (b.state === 'done') return RELOAD_DONE;
  if (b.state === 'failed') return restartFailedWords(s);
  return null;
};
/** A Reload under way (the sheet looks at its fast pace meanwhile). */
export const restarting = (s) => !!s && !!s.restart && (s.restart.state === 'waiting' || s.restart.state === 'restarting');
export const OPEN_PHONE_SIZE = 'Open at phone size';
export const PHONE_SIZE = { width: 412, height: 915 };

/** "camera", "camera and push", "camera, push and bluetooth". */
const andList = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/**
 * The running Web look's line when plugins of the app have no web version (named by the probe), and what still works;
 * `apk`: the APK can be made here. '' when every plugin has a web side.
 */
export function noWebWords(names, apk) {
  if (!names || !names.length) return '';
  const many = names.length > 1;
  return `${andList(names)} ${many ? 'have' : 'has'} no web version: what uses ${many ? 'them' : 'it'} does not work in the web look. The screens, the navigation and the logic do.${apk ? ' For the rest, get the APK for your phone.' : ''}`;
}

export const GET_APK_PRESS = 'Get APK';

export const APK_STOP = 'Stop';
export const APK_REMOVE = 'Remove the APK';
export const APK_AGAIN = 'Make it again';
export const APK_RETRY = 'Try again';
export const APK_INSTALL = 'Install on this phone';
export const APK_DOWNLOAD = 'Download the APK';
export const APK_INSTALL_NOTE = 'Your phone asks once to allow installs from your browser: allow it, then open the file.';
export const APK_SIGNED_IN = 'Scan it with your phone\'s camera. Your phone must be signed in to Hoprig.';
export const APK_NO_REACH = 'Your phone cannot reach this address. Open Hoprig on your phone and press Get there.';

/** What the APK block says for the view `a` (GET /api/preview/apk): { head, tone, line, note }. */
export function apkWords(a, keepHours = 12) {
  if (!a || a.state === 'none' || !a.state) return null;
  if (a.state === 'building') {
    return { head: 'Making the APK…', tone: 'busy', line: [`${duration(a.seconds)} so far`, a.line].filter(Boolean).join(' · '), note: `Hoprig runs ${a.command || 'flutter build apk --debug'} in a terminal tab of this chat. The first build can take about 5 minutes.` };
  }
  if (a.state === 'ready') return { head: 'APK ready', tone: 'ok', line: `${a.sizeText}, built in ${duration(a.seconds)}.`, note: `It is removed in ${keepHours} hours, or when you press ${APK_REMOVE}.` };
  return { head: 'The APK did not build', tone: 'bad', line: a.why || '', note: '' };
}

/** The message "Ask the chat to fix it" puts into the box for an APK that did not build (not sent). */
export const apkFailedMessage = (a) => ['The Android APK of this project did not build with: flutter build apk --debug.', a.why || '', ...(a.tail && a.tail.length ? ['Last lines of its output:', ...a.tail.slice(-20)] : []), 'Please find out why and fix it.'].filter(Boolean).join('\n');

// The pane beside the chat on a wide screen (design B, section 5, lane 6): the running site in a frame, at a width.
export const SHOW_BESIDE = 'Show beside the chat';
export const OPEN_NEW_TAB = 'Open in a new tab';
export const PANE_RELOAD = 'Reload';
export const FRAME_REFUSED = 'This site does not allow being shown inside Hoprig.';
export const FRAME_TEMPORARY = 'A temporary address cannot be shown inside Hoprig: the browser keeps its sign-in out of a frame. Open it in a new tab, or open Hoprig through your domain.';
/** The pane's widths (the Check's sizes for phone and tablet); Full is the pane's own width. */
export const PANE_WIDTHS = [
  { id: 'phone', label: 'Phone', width: 390 },
  { id: 'tablet', label: 'Tablet', width: 768 },
  { id: 'full', label: 'Full', width: null },
];
/**
 * Whether the width `w` (of PANE_WIDTHS) is offered in a stage `stage` px wide: Full always; a fixed width only when it
 * fits (a narrower pane would show it made smaller: at 1440 px Tablet then looked like Full, a button that changes
 * nothing). A stage not measured yet (0) offers all.
 */
export const widthOffered = (w, stage) => !w.width || !(stage > 0) || stage >= w.width;

/** The pane is offered from this width of the page up (narrower, Open goes to the preview's own tab as before). */
export const PANE_MIN_WIDTH = 900;

/**
 * What the pane shows for the state `s` (GET /api/preview): 'frame' (the site), 'refused' (its own headers say no),
 * 'temporary' (a temporary address: its sign-in does not reach a frame), 'wait' (starting, or its address is being
 * made) or 'gone' (it stopped or failed: the sheet's words); 'screen' for a device preview while its device is there
 * (the viewer, devicescreen.js, says the device's own state words).
 */
export function paneShows(s) {
  // A device of the project runs (the Android emulator: `screen` in the state) and no website of it shows: its screen.
  if (s && s.screen && s.screen.state !== 'off' && !(s.state === 'running' && s.open)) return 'screen';
  if (!s || s.state === 'starting') return 'wait';
  if (s.state !== 'running') return 'gone';
  if (!s.open) return 'wait';
  if (s.kind === 'random') return 'temporary';
  if (s.frame === 'refused') return 'refused';
  return 'frame';
}

/**
 * The frame's place for a width `width` (null: the whole place) in a stage of `w` × `hgt` px: a narrower stage shows
 * the same layout made smaller, never a cut one. → { box: [w, h], frame: [w, h], scale }
 */
export function fitFrame(width, w, hgt) {
  const W = Math.max(0, Math.floor(w));
  const H = Math.max(0, Math.floor(hgt));
  if (!width) return { box: [W, H], frame: [W, H], scale: 1 };
  const scale = W ? Math.min(1, W / width) : 1;
  return { box: [Math.round(width * scale), H], frame: [width, Math.round(H / scale)], scale };
}

// The Android emulator (design B, ADDENDUM 2, parts 2 to 4): its set-up on a press, the app on it through
// `flutter run -d <emulator>`, its Reload (r) and Restart (R) said at the tool's own line.
export const EMU_RELOAD = 'Reload';
export const EMU_RESTART = 'Restart';
export const EMU_STOP = 'Stop';
export const EMU_AGAIN = 'Start again';
export const EMU_WEB = 'Open the Web look';
export const EMU_SETUP_YES = 'Accept the licences and set up';
export const EMU_SETUP_GO = 'Set up';
export const EMU_SETUP_STOP = 'Stop the set-up';
export const EMU_SETUP_OPEN = 'Open on the emulator';
export const EMU_REMOVE = 'Remove the emulator';
export const EMU_PICTURE = 'The emulator\'s screen, a new picture every 2 seconds';
const clock = (at) => {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
};

/** Open while the last run's emulator still saves the phone's state (emulator.mjs status 'stopping'): it starts after. */
export const EMU_STILL_SAVING = 'The phone is still saving its state from the last run. It starts when that is done.';
/** What the emulator block says for the app's view `a` (GET /api/preview/emulator .app): { head, tone, line, note }. */
export function emuWords(a) {
  if (!a || a.state === 'none' || !a.state) return null;
  if (a.state === 'starting' && a.emulator && a.emulator.state === 'stopping') return { head: 'Starting the Android emulator…', tone: 'busy', line: EMU_STILL_SAVING, note: '' };
  if (a.state === 'starting') return { head: 'Starting the Android emulator…', tone: 'busy', line: `${duration(a.seconds)} so far. A full start takes half a minute or more; later starts are quicker.`, note: '' };
  if (a.state === 'building') return { head: 'Building the app for the emulator…', tone: 'busy', line: [`${duration(a.seconds)} so far`, a.line].filter(Boolean).join(' · '), note: `Hoprig runs ${a.command || 'flutter run'} in a terminal tab of this chat. The first build can take about 5 minutes.` };
  if (a.state === 'running') return { head: 'Running on the Android emulator', tone: 'ok', line: reloadWords(a.reload), note: 'Reload puts your change in and keeps the screen you are on; Restart starts the app again from its first screen.' };
  if (a.state === 'stopped') return { head: 'Stopped', tone: 'idle', line: a.why || '', note: '' };
  return { head: 'It did not start', tone: 'bad', line: a.why || '', note: '' };
}

/** The line of the last Reload or Restart: busy, done at the tool's own line, or not in. '' when none was pressed. */
export function reloadWords(r) {
  if (!r) return '';
  const re = r.how === 'restart';
  if (r.state === 'busy') return re ? 'Restarting…' : 'Reloading…';
  const verb = re ? 'Restarted' : 'Reloaded';
  // The tool's own line says the word already ("Reloaded 1 of 754 libraries in 509ms"): it is not said twice.
  if (r.state === 'done' && r.line && String(r.line).startsWith(verb)) return `${String(r.line).replace(/\.$/, '')}, at ${clock(r.at)}.`;
  if (r.state === 'done') return `${verb} at ${clock(r.at)}: ${r.line}`;
  return `The change is not in the app: ${r.line ? String(r.line).replace(/\.$/, '') : 'the tool did not answer within 20 s'}.`;
}

/** The set-up's line when only the phone is to be made from what is there. */
export const EMU_PHONE_ONLY = 'Only the phone is made: no download.';
/** What the set-up block says for its view `s` (GET /api/preview/emulator .setup): { head, tone, line }, or null. */
export function emuSetupWords(s) {
  if (!s || !s.state || s.state === 'none') return s && s.line ? { head: 'Removed', tone: 'idle', line: s.line } : null;
  if (s.state === 'reading') return { head: 'Reading what the set-up needs…', tone: 'busy', line: '' };
  if (s.state === 'asking') {
    const press = s.licences && s.licences.length ? EMU_SETUP_YES : EMU_SETUP_GO;
    // the phone alone: nothing is downloaded, so no size is said
    if (!s.size) return { head: 'Set up the Android emulator', tone: 'idle', line: `${EMU_PHONE_ONLY} Nothing is made until you press ${press}.` };
    return { head: 'Set up the Android emulator', tone: 'idle', line: `${s.size[0].toUpperCase()}${s.size.slice(1)}, into ${s.place}. Nothing is installed until you press ${press}.` };
  }
  if (s.state === 'running') return { head: 'Setting up the Android emulator…', tone: 'busy', line: [`${duration(s.seconds)} so far`, s.line].filter(Boolean).join(' · ') };
  if (s.state === 'removing') return { head: 'Removing…', tone: 'busy', line: s.line || '' };
  if (s.state === 'done') return { head: 'The Android emulator is set up', tone: 'ok', line: s.seconds ? `It took ${duration(s.seconds)}.` : '' };
  return { head: 'The set-up did not finish', tone: 'bad', line: s.why || '' };
}

/** The message "Ask the chat to fix it" puts into the box for an app that did not start on the emulator (not sent). */
export const emuFailedMessage = (a) => ['The app of this project did not start on the Android emulator with: flutter run.', a.why || '', ...(a.tail && a.tail.length ? ['Last lines of its output:', ...a.tail.slice(-20)] : []), 'Please find out why and fix it.'].filter(Boolean).join('\n');

// The device's screen (devicescreen.js) from the sheet and the pane.
export const OPEN_SCREEN = 'Open';
/** While a device's Check runs (one picture of its screen and the blank test). */
export const DEVICE_CHECKING = 'Checking the device… one picture of its screen';
/** The device's name for the viewer's bar: "Android emulator · 1080 × 2400". */
export const screenName = (s) => {
  const n = isIphoneScreen(s && s.screen) ? 'iPhone simulator' : 'Android emulator';
  return s && s.screen && s.screen.width && s.screen.height ? `${n} · ${s.screen.width} × ${s.screen.height}` : n;
};
/** The iPhone simulator's screen: its socket's id is the preview's with -ios (src/ios/simulator.mjs IOS_ID). */
export const isIphoneScreen = (sc) => !!sc && /-ios$/.test(String(sc.id || ''));
/** The device screen's options for an iPhone: pictures, and its one key (Home). */
export const IPHONE_SCREEN = Object.freeze({ pictures: true, keys: ['home'] });

// The iPhone simulator of a Mac in the sheet (src/check/feature.mjs /api/preview/iphone, src/ios/simulator.mjs).
export const SIM_PICTURE = 'The iPhone simulator\'s screen, a new picture every 2 seconds';
/** What the iPhone simulator's block says for the app on it (GET /api/preview/iphone .app): { head, tone, line, note }. */
export function simWords(a) {
  if (!a || a.state === 'none' || !a.state) return null;
  if (a.state === 'starting') return { head: 'Starting the iPhone simulator…', tone: 'busy', line: `${duration(a.seconds)} so far. The first start makes Hoprig's own iPhone; later starts are quicker.`, note: 'No Simulator window opens: its screen shows here.' };
  if (a.state === 'building') return { head: 'Building the app for the iPhone simulator…', tone: 'busy', line: [`${duration(a.seconds)} so far`, a.line].filter(Boolean).join(' · '), note: `Hoprig runs ${a.command || 'flutter run'} in a terminal tab of this chat. The first build can take several minutes (CocoaPods and Xcode).` };
  if (a.state === 'running') return { head: 'Running on the iPhone simulator', tone: 'ok', line: reloadWords(a.reload), note: 'Reload puts your change in and keeps the screen you are on; Restart starts the app again from its first screen.' };
  if (a.state === 'stopped') return { head: 'Stopped', tone: 'idle', line: a.why || '', note: '' };
  return { head: 'It did not start', tone: 'bad', line: a.why || '', note: '' };
}

// The iPhone part of the sheet (src/ios/sheet.mjs, docs/PREVIEW.md "An iPhone app without a Mac"): the iPhone look is
// a device row; under the rows one block for GitHub's Mac, with its one press, the last run, its pictures and video.
export const LOOK_RUNNING = 'iPhone look: the web version with Flutter\'s iPhone widgets, scrolling and text style. It is not a real iPhone.';
export const IOS_HEAD = 'iPhone on GitHub\'s Mac';
export const IOS_READY = 'A build and the Simulator tests on GitHub\'s Mac, through your own gh sign-in; two pictures and a short video come back here. About 10 to 20 minutes.';
export const IOS_WRITE_LINE = 'Write the workflow puts .github/workflows/hoprig-ios.yml into the app. Then commit and push it; GitHub starts it only from there.';
export const IOS_WRITE = 'Write the workflow';
export const IOS_RUN = 'Run on GitHub\'s Mac';
export const IOS_ON_GITHUB = 'Open on GitHub';
export const IOS_PICTURE = 'The app on the iPhone simulator of GitHub\'s Mac';
export const IOS_VIDEO = 'A short video of the app starting on the iPhone simulator';
const CONCLUSION = {
  success: { tone: 'ok', head: 'Tested on GitHub\'s Mac', line: 'The tests went through. The pictures and the video are from the iPhone simulator.' },
  failure: { tone: 'bad', head: 'It failed on GitHub\'s Mac', line: 'Open it on GitHub for the log; the pictures below are what it made before it stopped.' },
  cancelled: { tone: 'idle', head: 'Cancelled on GitHub', line: null },
  timed_out: { tone: 'bad', head: 'GitHub stopped it at its time limit', line: null },
};
/** What the cloud route misses, as one sentence of the page: "Not ready: <the doctor's line>. <its next step>" */
export const iosMissing = (c) => `Not ready: ${c.line}.${c.next ? ` ${c.next}` : ''}`;
// On a Mac of his (this one, or a linked one): the same block, its own words.
export const iosMacHead = (name) => `iPhone on ${name}`;
export const iosMacRun = (name) => `Test on ${name}`;
export const IOS_MAC_READY = 'The Simulator tests and two pictures of the app, on your own Mac; the pictures come back here.';
export const iosMacPicture = (name) => `The app on the iPhone simulator of ${name}`;
/** A run on a Mac of his in words: { tone, head, line }. */
function macRunWords(r) {
  const on = r.where === 'this Mac' ? 'this Mac' : r.where;
  if (r.state === 'running') return { tone: 'busy', head: `Running on ${on}`, line: r.step ? `Now: ${r.step}` : null };
  if (r.conclusion === 'success') return { tone: 'ok', head: `Tested on ${on}`, line: 'The pictures are from the iPhone simulator.' };
  if (r.conclusion === 'cancelled') return { tone: 'idle', head: 'Cut off', line: r.why || null };
  return { tone: 'bad', head: `It failed on ${on}`, line: r.why || null };
}
/** A run of GitHub's Mac in words: { tone, head, line }. */
export function iosRunWords(r) {
  if (!r) return null;
  if (r.where) return macRunWords(r);
  if (r.state === 'running') return { tone: 'busy', head: 'Running on GitHub\'s Mac', line: r.step ? `Now: ${r.step}` : 'Waiting for a Mac of GitHub\'s.' };
  if (r.state === 'fetching') return { tone: 'busy', head: 'Fetching the pictures and the video', line: null };
  if (r.state === 'failed') return { tone: 'bad', head: 'Hoprig could not follow the run', line: r.why || null };
  return CONCLUSION[r.conclusion] || { tone: 'idle', head: `Ended on GitHub: ${r.conclusion || 'no answer'}`, line: null };
}
