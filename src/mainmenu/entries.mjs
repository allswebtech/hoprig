// The main menu of `hoprig` alone: the one table of its screens and entries. Every entry IS a command line: `argv` is
// what the menu prints ("The same from the command line:") and then runs through the same dispatch as typed words,
// so the menu can do nothing a command cannot. `go` opens another screen of the menu instead. `again`: the menu comes
// back after the command (it only looked or changed a setting); without it the command has the terminal from then on
// (a session, a chat, a program that keeps running).
//
// Pure: the facts come in (./facts.mjs reads them), nothing is read or run here.
//
// Room for the next lane, on purpose empty now: the sessions that run and the ones that wait for you, signing a
// provider in again, usage under Providers, moving a session, "is there a newer version", the defaults of new
// sessions. Each becomes an entry of a screen below when its command exists; nothing is shown for them before.

/** A row's state in the Providers page's words (web/providerwords.js GROUPS), in small letters. */
export function stateWords(p) {
  if (p.state === 'auto') return 'moves on at a limit';
  if (p.state === 'signin') return 'needs a sign-in';
  if (p.state === 'cannot') return 'cannot be used';
  if (p.state === 'limit') return p.back ? `at a limit, back ${p.about ? 'about ' : ''}${p.back}` : 'at a limit';
  // A limit of one model only: the other models work.
  if (p.only) return `can work, ${p.only} at a limit${p.back ? ` until ${p.about ? 'about ' : ''}${p.back}` : ''}`;
  return 'can work';
}

export const WORDS = Object.freeze({
  newSession: 'New session in this folder',
  asAsked: 'Start as asked, on:',
  noProvider: 'No provider here serves Claude Code yet. Add one with a.',
  addProvider: 'Add a provider',
  cont: (when) => `Continue the last one (${when})`,
  pick: 'Choose an earlier session',
  dashboard: {
    open: 'Open the dashboard',
    phone: 'Open the dashboard (a link for your phone)',
    service: 'Start the dashboard',
    terminal: 'Start the dashboard in this terminal',
  },
  providers: 'Providers: add, limits, Auto mode',
  get: 'Get a project',
  health: 'Health check',
  update: (v) => (v ? `Update Hoprig to ${v}` : 'Update Hoprig'),
  more: 'More',
  signinNote: (names) => `! ${names.join(', ')} ${names.length > 1 ? 'need' : 'needs'} a sign-in: see Providers.`,
  notRunning: '! The dashboard is not running.',
  ready: (v) => `! Hoprig ${v} is ready.`,
  hint: { top: 'Arrows or a key choose. Enter does it. Esc leaves.', lower: 'Arrows or a key choose. Enter does it. Esc goes back.' },
  plainHint: { top: 'Type a number or a letter, then Enter. q leaves.', lower: 'Type a number or a letter, then Enter. q goes back.' },
  notOnList: (t) => `"${t}" is not on the list.`,
  nothingToStart: 'There is nothing to start on yet: type a to add a provider, or q to quit.',
  noEarlier: 'There is no earlier session in this folder; starting a new one.',
  alreadyChosen: 'The session is already chosen by the flags you passed.',
  sameLine: 'The same from the command line:',
  // Providers
  providersTitle: 'Providers',
  usage: 'Usage and limits',
  auto: (on) => (on ? 'Auto mode: turn off (it is on)' : 'Auto mode: turn on (it is off)'),
  remove: 'Remove a provider',
  signinThere: (name) => `${name} needs a sign-in. On the dashboard: Providers, Sign in.`,
  removeTitle: 'Remove which provider?',
  // More
  moreTitle: 'More',
  chat: 'Code in a chat, in the browser',
  opencode: 'Start OpenCode here',
  tasks: 'Your tasks today',
  sync: 'Bring your projects up to date',
  restart: 'Restart the dashboard',
  publicLink: (on) => (on ? 'Public link: turn off (it is on)' : 'Public link: turn on (it is off)'),
  setup: 'Set up this computer',
  every: 'Every command',
  // Get a project
  getLines: ['Its name, owner/name or a git address.', 'Enter alone lists your projects.'],
  getPrompt: 'Project: ',
  notAName: (t) => `"${t}" is not a name, owner/name or git address.`,
});

/** The command `d` (and `hoprig open`) runs, by the dashboard's state. Only `serve` keeps the terminal (the dashboard runs in it). */
export const DASHBOARD = {
  open: { argv: ['link', '--open'], again: true },
  phone: { argv: ['link'], again: true },
  service: { argv: ['service', 'start'], again: true },
  terminal: { argv: ['serve'], again: false },
};

/** The flags of a flag-first start (`hoprig -c`), passed on after the provider's name. */
const startArgv = (facts, name, extra = []) => [name, ...(facts.flags || []), ...extra];

/**
 * One screen: { title: [lines], items: [{ key, text, row?, argv?, go?, again, gap? }], notes: [lines], lower }.
 * A provider row carries `row` ({ name, label, state words }) instead of `text`.
 */
export function screenOf(facts, name = 'top') {
  if (name === 'providers') {
    const items = [
      { key: '1', text: WORDS.addProvider, argv: ['add'], again: true },
      { key: '2', text: WORDS.usage, argv: ['profiles', 'usage'], again: true },
      { key: '3', text: WORDS.auto(facts.autoOn), argv: ['auto', facts.autoOn ? 'off' : 'on'], again: true },
    ];
    if ((facts.all || []).length) items.push({ key: '4', text: WORDS.remove, go: 'remove' });
    const notes = signinNames(facts).map(WORDS.signinThere);
    return { title: [WORDS.providersTitle], items, notes, lower: true };
  }
  if (name === 'remove') {
    const items = (facts.all || []).map((n, i) => ({ key: String(i + 1), text: n, argv: ['rm', n], again: true }));
    return { title: [WORDS.removeTitle], items, notes: [], lower: true };
  }
  if (name === 'more') {
    const rows = [
      { text: WORDS.chat, argv: ['chat'], again: false },
      facts.opencode ? { text: WORDS.opencode, argv: ['opencode'], again: false } : null,
      { text: WORDS.tasks, argv: ['tasks'], again: true },
      { text: WORDS.sync, argv: ['sync'], again: true },
      facts.service ? { text: WORDS.restart, argv: ['service', 'restart'], again: true } : null,
      { text: WORDS.publicLink(facts.publicOn), argv: ['public', facts.publicOn ? 'off' : 'on'], again: true },
      { text: WORDS.setup, argv: ['setup'], again: false },
      { text: WORDS.every, argv: ['help'], again: false },
    ].filter(Boolean);
    return { title: [WORDS.moreTitle], items: rows.map((r, i) => ({ key: String(i + 1), ...r })), notes: [], lower: true };
  }
  if (name === 'get') return { title: [WORDS.get, ...WORDS.getLines], items: [], notes: [], lower: true, ask: WORDS.getPrompt };
  return topScreen(facts);
}

function signinNames(facts) {
  return (facts.providers || []).filter((p) => p.state === 'signin').map((p) => p.name);
}

function topScreen(facts) {
  const asked = Array.isArray(facts.flags);
  const items = (facts.providers || []).map((p, i) => ({
    key: String(i + 1), row: { name: p.name, label: p.label || '', state: stateWords(p) },
    argv: startArgv(facts, p.name), again: false,
  }));
  // A flag first (`hoprig -c`): only this block, under its own title; [] (chooseProfile): only this block as well.
  const title = [`Hoprig · ${facts.folder}`, asked && facts.flags.length ? WORDS.asAsked : WORDS.newSession];
  if (!items.length) title.push(WORDS.noProvider);
  const notes = [];
  // c and r start on the provider Enter would take; 2c names another (choose()).
  if (facts.enter && !facts.sessionNamed && facts.sessions >= 1) items.push({ key: 'c', text: WORDS.cont(facts.last), argv: startArgv(facts, facts.enter, ['-c']), again: false });
  if (facts.enter && !facts.sessionNamed && facts.sessions >= 2) items.push({ key: 'r', text: WORDS.pick, argv: startArgv(facts, facts.enter, ['--resume']), again: false });
  if (asked) {
    items.push({ key: 'a', text: WORDS.addProvider, argv: ['add'], again: true });
    return { title, items, notes, lower: false, start: true };
  }
  const d = DASHBOARD[facts.dashboard] || DASHBOARD.terminal;
  items.push(
    { key: 'd', text: WORDS.dashboard[facts.dashboard] || WORDS.dashboard.terminal, ...d, gap: true },
    { key: 'p', text: WORDS.providers, go: 'providers' },
    { key: 'g', text: WORDS.get, go: 'get' },
    { key: 'h', text: WORDS.health, argv: ['doctor'], again: true },
    { key: 'u', text: WORDS.update(facts.update), argv: ['update'], again: true },
    { key: 'm', text: WORDS.more, go: 'more' },
  );
  const names = signinNames(facts);
  if (names.length) notes.push(WORDS.signinNote(names));
  if (facts.service && facts.dashboard === 'service') notes.push(WORDS.notRunning);
  if (facts.update) notes.push(WORDS.ready(facts.update));
  return { title, items, notes, lower: false };
}

/** Where the mark starts: on the row Enter takes today (top), on the first entry below; -1 when there is none. */
export function startMark(facts, name = 'top') {
  const s = screenOf(facts, name);
  if (name !== 'top') return s.items.length ? 0 : -1;
  const rows = s.items.filter((i) => i.row);
  if (!rows.length) return -1;
  const at = rows.findIndex((i) => i.row.name === facts.enter);
  return at < 0 ? 0 : at;
}

/**
 * What typed text names on a screen: { entry, say? } (say: a sentence printed before it runs), { at } (the index of
 * the entry it names, for the mark), { leave }, { back }, { note } (a sentence; the menu stays), or null (nothing yet).
 * `parseChoice` is src/menu.mjs's reader of "2", "beta", "2c", "betar", handed in so this file stays pure.
 */
export function choose(facts, name, text, parseChoice) {
  const s = screenOf(facts, name);
  const t = String(text).trim();
  const low = t.toLowerCase();
  if (low === 'q') return name === 'top' ? { leave: true } : { back: true };
  if (name === 'get') {
    if (!t) return { entry: { argv: ['get', '--list'], again: true } };
    if (/\s/.test(t) || t.startsWith('-')) return { note: WORDS.notAName(t) };
    return { entry: { argv: ['get', t], again: true } };
  }
  if (!t) return null;
  if (name !== 'top') {
    const at = s.items.findIndex((i) => i.key === low || i.text === t);
    return at < 0 ? { note: WORDS.notOnList(t) } : { entry: s.items[at], at };
  }
  // A letter of the menu wins over a provider of that one-letter name (as a and q always did).
  const at = s.items.findIndex((i) => !i.row && i.key === low);
  if (at >= 0) return { entry: s.items[at], at };
  if (low === 'a') return { entry: { argv: ['add'], again: true } };
  if ((low === 'c' || low === 'r') && facts.enter) return startWith(facts, facts.enter, low === 'c' ? 'continue' : 'pick', s);
  if (low === 'c' || low === 'r') return { note: WORDS.nothingToStart };
  const rows = (facts.providers || []).map((p) => ({ name: p.name }));
  const c = parseChoice ? parseChoice(t, rows) : null;
  if (!c) return { note: WORDS.notOnList(t) };
  return startWith(facts, c.profile.name, c.mode, s);
}

function startWith(facts, name, mode, s) {
  const at = s.items.findIndex((i) => i.row && i.row.name === name);
  if (mode === 'new') return { entry: { argv: startArgv(facts, name), again: false }, at };
  if (facts.sessionNamed) return { entry: { argv: startArgv(facts, name), again: false }, at, say: WORDS.alreadyChosen };
  if (!facts.sessions) return { entry: { argv: startArgv(facts, name), again: false }, at, say: WORDS.noEarlier };
  return { entry: { argv: startArgv(facts, name, [mode === 'continue' ? '-c' : '--resume']), again: false }, at };
}

/** A command line as a person types it: a word with a space or a shell character is put in single quotes. */
export function commandLine(argv) {
  return ['hoprig', ...argv.map((w) => (/^[A-Za-z0-9_./:@=+,-]+$/.test(w) ? w : `'${String(w).replace(/'/g, "'\\''")}'`))].join(' ');
}
