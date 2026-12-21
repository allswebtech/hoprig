// A computer's Setup (#/computer/setup): the system status of the computer shown (this one, or another one through
// the hub), "Set up this computer", and recipes (the projects have their own page: projects.js). Installs run as a
// job in the page (setupjob.js): its steps and output show on Setup, and when sudo needs the computer's password
// the page asks for it once, for that job (the rule and why: src/pcsetup/admin.mjs). The terminal is the fallback.
import { COMMAND } from './brand.js';
import { icon } from './icons.js';
import { api, btn, confirmSheet, fill, h, link, machine, openSheet, promptSheet, toast, wayLink } from './lib.js';
import { fold } from './shell.js';
import { gitPanel, identitySheet, signinSheet } from './gitsetup.js';
import { setupJobCard, startSetup } from './setupjob.js';
import { claudeLoginButton } from './claudelogin.js';
import { CLASS_WORD } from './health.js';

const MARK = { ok: '✓', fail: '✗', warn: '!', info: '·' };
export const GROUP_TITLES = { system: 'System', 'kit:basics': 'Basics', 'kit:node': 'Node.js', 'kit:python': 'Python', 'kit:github': 'GitHub', 'kit:extras': 'Terminal extras', 'kit:docker': 'Docker', 'kit:php': 'PHP + database', 'kit:fvm': 'Flutter versions (fvm)', 'kit:flutter': 'Flutter', 'kit:android': 'Android', 'kit:ios': 'iPhone (Mac)', 'kit:browser': 'Light browser', java: 'Java', claude: 'Claude Code', codetools: 'Coding tools', projects: 'Projects' };
async function post(path, body) {
  try {
    return await api(path, body);
  } catch (e) {
    toast(e, { kind: 'error', ms: 6000 });
    return null;
  }
}

/** The kits Hoprig does not set up on Windows, as one sentence: "A, B and C: not covered on Windows, …". */
export const notCoveredWords = (titles) => `${titles.length > 1 ? `${titles.slice(0, -1).join(', ')} and ${titles.at(-1)}` : titles.join('')}: not covered on Windows, so ${titles.length > 1 ? 'they are' : 'it is'} not offered here.`;

const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/**
 * What a toolchain kit (such as Flutter) says in its row before the one yes, from /api/pcsetup/kits
 * (src/pcsetup/kitinfo.mjs): what was found and is used where it is, what it downloads and from which host, about how
 * big, what it changes, and the owner's own steps. → [{ kind, text, code? }] (`code`: lines shown as they are); [] for a
 * kit that has none of these.
 */
export function kitFacts(k) {
  const out = [];
  for (const f of k.found || []) out.push({ kind: 'found', text: `${f.name}${f.version ? ` ${f.version}` : ''} ${f.text}` });
  for (const d of k.downloads || []) out.push({ kind: 'downloads', text: `Downloads ${d.text}` });
  if (k.size && k.size.text) out.push({ kind: 'size', text: cap(k.size.text) });
  for (const c of k.changes || []) {
    // The shell lines are shown as they will stand in the start files, one per line (each ends with "  # <key>").
    const m = /^(.+? shell start files): (.+)$/.exec(c);
    out.push(m ? { kind: 'changes', text: `Changes: ${m[1]}:`, code: m[2].split(/(?<= {2}# [\w-]+); /).join('\n') } : { kind: 'changes', text: `Changes: ${c}` });
  }
  for (const y of k.yours || []) out.push({ kind: 'yours', text: `Yours to do, Hoprig does not run it: ${y.text}`, ...(y.command ? { code: y.command } : {}) });
  return out;
}

// The commit name and the GitHub sign-in are items of the GitHub kit that are asked, not installed (Git and GitHub
// on the same page does them): never a reason to offer the kit for an install, never shown in the dialog.
const ASKED_ITEMS = new Set(['identity', 'signin']);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const andList = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs.join(''));

/**
 * "Set up this computer" from /api/pcsetup/kits: { head, title, install, already }. `install`: the kits with something
 * to install (only those have a tick box), each { kit, installs (the missing parts by name), ticked, can }; ticked by
 * default when the kit is needed, never when it is optional; `can` false for a kit with something missing that cannot
 * be installed here (it says why, with no tick box). `already`: the kits where nothing is missing, as plain rows with
 * what was found. `only`: opened from an optional kit's row: only that kit ticked. A kit whose items are all there is
 * never ticked, so after an install the list read again shows nothing ticked that is installed.
 */
export function setupGroups(d, only = null) {
  const install = [];
  const already = [];
  for (const k of d.kits) {
    const items = (k.items || []).filter((i) => !ASKED_ITEMS.has(i.id));
    // An older Hoprig on another computer sends no `installs`: its missing items by name, then.
    const installs = Array.isArray(k.installs) ? k.installs : items.filter((i) => i.state === 'missing').map((i) => i.name);
    const todo = (k.commands || []).length > 0;
    if (todo) install.push({ kit: k, installs, can: true, ticked: only ? k.id === only : !!k.defaultOn });
    else if (items.some((i) => i.state === 'missing')) install.push({ kit: k, installs, can: false, ticked: false });
    else already.push({ kit: k, found: items.map((i) => `${i.state === 'old' ? '!' : '✓'} ${i.name}${i.version ? ` ${i.version}` : ''}${i.state === 'old' ? ' (older than needed)' : ''}`) });
  }
  const needed = install.filter((x) => x.can && x.kit.defaultOn);
  return { head: needed.length ? null : 'Everything needed is installed.', title: needed.length ? 'To install' : 'Optional, if you want them', install, already };
}

/** The button: what it does, with the count of ticked kits. */
export const installLabel = (n) => (n ? `Install ${plural(n, 'kit')}` : 'Install');

const wrap = { whiteSpace: 'normal', overflowWrap: 'anywhere' };

/**
 * One kit to install: its tick box, what exactly it installs, and its facts. A kit that cannot be installed here yet
 * has its box in the same place, greyed out, and one line under what it is: its first reason, which says what comes
 * first. What it would download and change comes with the box once it can be ticked.
 */
function installRow(x, chosen, changed) {
  const k = x.kit;
  const box = h('input', { type: 'checkbox', checked: x.can && chosen.has(k.id), disabled: !x.can, 'aria-label': x.can ? `Install ${k.title}` : `${k.title} cannot be installed yet`, style: { width: '20px', height: '20px', marginTop: '2px', flex: 'none', accentColor: 'var(--accent)' }, onchange: (e) => {
    if (e.target.checked) chosen.add(k.id);
    else chosen.delete(k.id);
    changed();
  } });
  const first = (k.cannot || [])[0];
  return h(`${x.can ? 'label' : 'div'}.row.static.sj-kit`, { style: { cursor: x.can ? 'pointer' : 'default', alignItems: 'flex-start' } },
    box,
    h('span.row-main',
      h('span.row-title', k.title, k.defaultOn ? null : h('span.badge.soft', 'optional')),
      x.installs.length ? h('span.row-sub.sj-installs', { style: wrap }, `${x.can ? 'Installs' : 'Missing'}: ${andList(x.installs)}`) : h('span.row-sub', { style: wrap }, k.summary),
      x.can && k.admin ? h('span.row-sub.hint', { style: wrap }, 'Needs administrator rights (sudo).') : null,
      !x.can && first ? h('span.row-sub.sj-cannot', { style: wrap }, first) : null,
      // A toolchain kit: what it downloads, how big, what it changes, what was found, what stays yours.
      ...(x.can ? kitFacts(k) : []).map((f) => h(`span.row-sub.sj-fact.${f.kind}`, { style: wrap }, f.text,
        f.code ? h('code.mono', { style: { display: 'block', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: '12px', marginTop: '4px', background: 'var(--surface-2)', padding: '6px 8px', borderRadius: '6px' } }, f.code) : null)),
      // Why a project here would use this optional kit; it stays unticked until you tick it.
      (k.suggested || []).length ? h('span.row-sub.sj-suggested', { style: wrap }, `Suggested: ${k.suggested.join('; ')}`) : null,
      ...(k.notes || []).map((n) => h(`span.row-sub.sj-note.${n.verdict}`, { style: wrap }, n.text))));
}

/** A kit where nothing is missing: its name and what was found, with no tick box (nothing there is installed again). */
const alreadyRow = (x) => h('div.row.static.sj-have',
  h('span.cp-mark.ok', { 'aria-hidden': 'true' }, MARK.ok),
  h('span.row-main', h('span.row-title', x.kit.title), h('span.row-sub', { style: wrap }, x.found.join('  '))));

/**
 * The dialog's body for /api/pcsetup/kits `d`: the two groups, Java's line, the commands of the ticked kits (folded)
 * and the buttons. `close(kits | null)`. Exported for the page test.
 */
export function setupBody(d, close, only = null) {
  const g = setupGroups(d, only);
  const chosen = new Set(g.install.filter((x) => x.ticked).map((x) => x.kit.id));
  const go = h('button.btn.primary', { type: 'button', onclick: () => chosen.size && close([...chosen]) });
  const cmds = h('div');
  const pre = (lines) => h('pre', { style: { fontSize: '12px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', background: 'var(--surface-2)', padding: '8px 10px', borderRadius: '8px' } }, lines.join('\n'));
  const paint = () => {
    go.textContent = installLabel(chosen.size);
    go.disabled = !chosen.size;
    const picked = d.kits.filter((k) => chosen.has(k.id));
    const list = picked.flatMap((k) => k.commands);
    fill(cmds,
      // The exact commands stay one press away: shown to whoever wants them, not in the way of the choice.
      list.length ? h('details.adv.sj-commands', h('summary', `The exact commands (${list.length})`), pre(list)) : null,
      // What a chosen kit cannot install here, and a service it leaves for you to start: said before the one yes.
      ...picked.flatMap((k) => (k.cannot || []).map((c) => h('p.hint', `${k.title}: ${c}`))),
      ...picked.filter((k) => k.commands.length && (k.start || []).length).flatMap((k) => [h('p.hint', `${k.title}: ${k.after}`), pre(k.start)]),
      ...picked.filter((k) => k.commands.length && (k.folder || []).length).map((k) => h('p.hint', `${k.title}: ${k.folder.join(' ')}`)),
      ...picked.filter((k) => k.commands.length && k.after && !(k.start || []).length && k.id === 'php').map((k) => h('p.hint', `${k.title}: ${k.after}`)));
  };
  paint();
  return [
    g.head ? h('p.sheet-text.sj-head', h('strong', g.head)) : null,
    g.install.length ? h('h3.section-title', g.title) : null,
    g.install.length ? h('div.rows.sj-kits', g.install.map((x) => installRow(x, chosen, paint))) : null,
    g.already.length ? h('h3.section-title', 'Already on this computer') : null,
    g.already.length ? h('div.rows.sj-already', g.already.map(alreadyRow)) : null,
    // Java has no kit: Hoprig only looks for it and says what it found.
    d.java ? h('div.rows.sj-java', h('div.row.static',
      h('span.row-main', h('span.row-title', 'Java', h('span.badge.soft', 'not installed by Hoprig')),
        h('span.row-sub', { style: { whiteSpace: 'normal' } }, d.java.text),
        // Beside a Java that works only: when none works, its text already says what did not.
        ...(d.java.state === 'ok' ? d.java.broken || [] : []).map((b) => h('span.row-sub', { style: { whiteSpace: 'normal' } }, `Found but not working: ${b.place} (${b.why})`)),
        d.java.javaHome ? h('span.row-sub', { style: { whiteSpace: 'normal' } }, d.java.javaHomeHint, h('code.mono', { style: { display: 'block', wordBreak: 'break-all' } }, d.java.javaHome)) : d.java.javaHomeHint ? h('span.row-sub', { style: { whiteSpace: 'normal' } }, d.java.javaHomeHint) : null))) : null,
    d.leftOut ? h('p.hint', d.leftOut) : null,
    (d.notCovered || []).length ? h('p.hint', notCoveredWords(d.notCovered)) : null,
    cmds,
    h('div.sheet-actions',
      h('button.btn.secondary', { type: 'button', onclick: () => close(null) }, 'Cancel'),
      go),
  ];
}

/** "Set up this computer": what is missing with tick boxes, what is there without, ONE confirmation, then the job. */
async function setupSheet(started, only = null) {
  let d;
  try {
    d = await api('/api/pcsetup/kits');
  } catch (e) {
    toast(e, { kind: 'error' });
    return;
  }
  const kits = await openSheet({ title: 'Set up this computer', subtitle: 'Hoprig installs only what is missing.', wide: true }, (close) => setupBody(d, close, only));
  if (!kits || !kits.length) return;
  await startSetup('/api/pcsetup/setup', { kits }, { started });
}

async function recipeDownload() {
  const email = await openSheet({ title: 'Save as recipe', subtitle: 'Kits, the projects folder and repository addresses. No keys, no tokens.' }, (close) => [
    h('p.sheet-text', 'Put your commit e-mail in the recipe too?'),
    h('div.sheet-actions',
      h('button.btn.secondary', { type: 'button', onclick: () => close('no') }, 'Without e-mail'),
      h('button.btn.primary', { type: 'button', onclick: () => close('yes') }, 'With e-mail')),
  ]);
  if (!email) return;
  // A refusal is said, and no file is saved (toast returns its element, which is no recipe).
  const r = await api(`/api/pcsetup/recipe${email === 'yes' ? '?email=1' : ''}`).catch((e) => void toast(e, { kind: 'error' }));
  if (!r) return;
  const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(r, null, 2) + '\n'], { type: 'application/json' })), download: `${COMMAND}-recipe.json` });
  a.click();
  toast(`Saved as ${COMMAND}-recipe.json in your downloads`);
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function recipeApply(started) {
  const text = await promptSheet({ title: 'Set up from a recipe', text: 'Paste the recipe, or an https address of one. It is checked first: only known kits and Git addresses.', multiline: true, ok: 'Check and set up', check: (v) => (v.trim() ? '' : 'Paste a recipe or an address') });
  if (!text) return;
  const t = text.trim();
  await startSetup('/api/pcsetup/recipe', /^https:\/\//.test(t) ? { url: t } : { text: t }, { started });
}

/** A row asked in a sheet (the commit name, the GitHub sign-in) has its button; the sign-in only once gh is there. */
export const askable = (c, checks) => !(c.id === 'signin' && (checks || []).some((x) => x.id === 'github.gh' && x.status !== 'ok'));

export const isFine = (c) => c.status === 'ok' || (c.status === 'info' && !c.fixKit && !c.setupKit && !c.action && !c.note);
/** An optional extra (Docker, the working rules) offered with its button, or a note (a project's PHP version, the Java
 * search) that Hoprig cannot fix: shown with the optional ones, never counted as something to fix. */
export const isOptional = (c) => (c.status === 'info' && Boolean(c.fixKit || c.setupKit || c.action)) || (Boolean(c.note) && c.status !== 'ok');

/** The one sentence on top of Setup, from the checks: { fix, optional, offers, fine, text } (offers: the optional rows
 * with a button, the ones that are counted; a note is shown among them but is not an extra to want). */
export function setupSummary(checks) {
  const list = checks.filter((c) => c.group !== 'projects'); // the Workspace page shows those
  const fix = list.filter((c) => !isFine(c) && !isOptional(c));
  const optional = list.filter(isOptional);
  const fine = list.filter(isFine);
  const offers = optional.filter((c) => c.fixKit || c.setupKit || c.action);
  const text = fix.length ? `${fix.length} thing${fix.length === 1 ? '' : 's'} to fix` : 'Everything needed is installed';
  return { fix, optional, offers, fine, text };
}

/**
 * The line under "Could not check this computer": the reason (one period at its end), then the advice to look at
 * Overview only where that can help. A computer that no longer lets this dashboard in says so on Overview already,
 * and its reason says what to do.
 */
export function checkFailWords(e, other = Boolean(machine.current)) {
  const why = String((e && e.message) || 'It did not answer').trim().replace(/[.\s]+$/, '');
  return e && e.code === 'computer-not-allowed' ? `${why}.` : other ? `${why}. See whether it answers on Overview, then press Check again.` : `${why}. Press Check again.`;
}

/** What Setup shows when it could not check: the reason, and the button to the place its code names (Add a computer). */
export const checkFailParts = (e) => [h('strong', 'Could not check this computer'), h('span.hint', checkFailWords(e)), wayLink(e)];

const setupCache = new Map(); // computer → its last checks, so Setup draws at once when it is opened again

/** The Setup part of a computer's page (#/computer/setup): the result, what to fix, what is fine, the recipe. */
export function setupSection() {
  const key = machine.current || '~';
  const head = h('div.cp-result');
  const fixBox = h('div');
  const optionalBox = h('div');
  const fineBox = h('div');
  const checked = h('span.hint', { role: 'status' });
  const root = h('section.pcsetup.cp-part', { id: 'setup' });
  let lastChecks = [];
  // After an install both are read again: the checks, and Git and GitHub (gh was perhaps just installed).
  const job = setupJobCard({ onEnd: () => {
    load();
    git.refresh();
  } });
  let computerName = setupCache.has(key) ? setupCache.get(key).computer || null : null; // its name: a Fix's confirmation sends it
  const git = gitPanel();
  git.id = 'git'; // #/computer/setup?show=git (projects.js signInLink) lands here
  const started = () => job.start();

  // The commit name and the GitHub sign-in are not installs: their button opens the same sheet as Git and GitHub.
  const ASKED = { identity: { label: 'Set', icon: 'pencil', open: () => identitySheet({}) }, signin: { label: 'Sign in', icon: 'git', open: () => signinSheet() } };
  const askedButton = (c) => btn('small secondary', { icon: ASKED[c.id].icon, label: ASKED[c.id].label, onclick: async () => {
    if (await ASKED[c.id].open()) {
      load();
      git.refresh();
    }
  } });
  const fixRow = (c) => h('div.row.static.cp-check',
    h(`span.cp-mark.${c.status}`, { 'aria-label': c.note ? 'Note' : c.status === 'fail' ? 'Missing' : c.status === 'warn' ? 'Old' : 'Optional' }, MARK[c.status] || '·'),
    h('span.row-main.cp-wrap',
      h('span.row-title', c.label, h('span.badge.soft', GROUP_TITLES[c.group] || c.group)),
      h('span.row-sub', c.detail),
      // The class of its fix, the word Health says for the same line (src/machines/health.mjs fixClasses).
      c.fixClass && CLASS_WORD[c.fixClass] ? h('span.row-sub.hint', CLASS_WORD[c.fixClass]) : null,
      c.fix && !c.fixKit && !c.setupKit && c.action !== 'claude-login' ? h('span.row-sub.mono', c.fix) : null), // the sign-in has its own button: no command to type
    // An optional kit (PHP + database, fvm, Docker): the Set up sheet with that kit ticked shows its commands first.
    c.setupKit ? btn('small secondary', { icon: 'download', label: 'Install…', title: `Shows what ${GROUP_TITLES[c.group] || c.setupKit} installs, then asks once`, onclick: () => setupSheet(started, c.setupKit) }) : null,
    // The sign-in needs gh: while gh is missing its own row's Fix comes first, and this row has no button to fail.
    c.group === 'kit:github' && ASKED[c.id] ? (askable(c, lastChecks) ? askedButton(c) : null) : c.fixKit ? btn('small secondary', { icon: 'download', label: c.status === 'info' ? 'Install' : 'Fix', title: c.fix || `Install ${c.label}`, onclick: async (e) => {
      const b = e.currentTarget;
      const where = computerName || 'this computer';
      if (!(await confirmSheet({ title: `Fix "${c.label}" on ${where}?`, text: c.fix ? `It runs on ${where}: ${c.fix}` : `It runs the setup of that part on ${where}.`, ok: `Run it on ${where}` }))) return;
      b.disabled = true;
      if (!(await startSetup('/api/pcsetup/fix', { id: c.id, confirm: computerName }, { started }))) b.disabled = false;
    } }) : null,
    c.action === 'rules' ? btn('small secondary', { icon: 'plus', label: 'Add', title: 'Copy the working rules and import them from your CLAUDE.md', onclick: async () => {
      const r = await post('/api/pcsetup/rules', { action: 'add' });
      if (r) {
        toast(r.said.join(' · '), { ms: 8000 });
        load();
      }
    } }) : null,
    c.action === 'claude-login' ? claudeLoginButton(load) : null,
    // A coding tool Hoprig installs (OpenCode): into Hoprig's own tools folder, as a job on this page (its card shows the output).
    c.action === 'tool-install' ? btn('small secondary', { icon: 'download', label: 'Install', title: `Install ${c.label} into Hoprig's tools folder`, onclick: async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      const r = await post('/api/pcsetup/tool', { id: c.tool });
      if (r && r.started) started();
      else b.disabled = false;
    } }) : null);

  function paint(d) {
    lastChecks = d.checks;
    const s = setupSummary(d.checks);
    fill(head,
      h(`span.cp-result-icon.${s.fix.length ? 'warn' : 'ok'}`, icon(s.fix.length ? 'alert' : 'check')),
      h('div.cp-result-text', h('strong', s.text), h('span.hint', s.fix.length ? 'Fix installs one thing; Set up this computer installs everything that is missing.' : `This computer has what is needed for coding.${s.offers.length ? ` ${s.offers.length} optional extra${s.offers.length === 1 ? ' is' : 's are'} below, if you want ${s.offers.length === 1 ? 'it' : 'them'}.` : ''}`)),
      // The main action only while something is missing; afterwards a quiet one (installing again is rare).
      btn(s.fix.length ? 'primary' : 'secondary', { icon: 'download', label: 'Set up this computer', onclick: () => setupSheet(started) }));
    fill(fixBox, s.fix.length ? h('div.rows', s.fix.map(fixRow)) : null);
    // Optional extras: closed until opened, each with its own button; they never make the result "to fix".
    fill(optionalBox, s.optional.length ? fold('computer-optional', s.offers.length ? `Optional · ${s.offers.length}` : 'Optional', h('div.rows', s.optional.map(fixRow))) : null);
    // What is fine, by group, folded: one line per group.
    const groups = [...new Set(s.fine.map((c) => c.group))];
    fill(fineBox, s.fine.length ? fold('computer-fine', `${s.fine.length} thing${s.fine.length === 1 ? ' is' : 's are'} fine`,
      h('div.rows', groups.map((g) => h('div.row.static.cp-check',
        h('span.cp-mark.ok', { 'aria-label': 'Fine' }, MARK.ok),
        h('span.row-main.cp-wrap', h('span.row-title', GROUP_TITLES[g] || g),
          h('span.row-sub', s.fine.filter((c) => c.group === g).map((c) => (String(c.detail).startsWith(c.label) ? c.detail : `${c.label} ${c.detail}`).trim()).join(' · '))))))) : null);
  }

  async function load() {
    fill(checked, 'Checking…');
    let d;
    try {
      d = await api('/api/pcsetup/status');
    } catch (e) {
      fill(checked);
      if (!setupCache.has(key)) {
        fill(head, h('span.cp-result-icon.warn', icon('alert')), h('div.cp-result-text', ...checkFailParts(e)));
        // The parts that read the same computer would only say the same reason again: hidden until it answers.
        for (const el of later) el.style.display = 'none';
      } else toast(e, { kind: 'error' });
      return;
    }
    for (const el of later) el.style.display = '';
    setupCache.set(key, d);
    computerName = d.computer || null;
    paint(d);
    fill(checked, 'Checked just now');
  }

  const recipeActions = h('div.mrow-actions',
    btn('secondary', { icon: 'download', label: 'Save as recipe', onclick: recipeDownload }),
    btn('ghost', { icon: 'text', label: 'Set up from a recipe', onclick: () => recipeApply(started) }));

  if (setupCache.has(key)) paint(setupCache.get(key));
  else fill(head, h('span.cp-result-icon', h('div.spinner.small', { 'aria-hidden': 'true' })), h('div.cp-result-text', h('strong', 'Checking this computer…'), h('span.hint', 'What it has for coding, and what is missing.')));
  // The workspace's folders, its map and syncing live in Settings → Workspace; linking the brain to the coding tools
  // on the AI brain page (and in Get started and Skills while something is not linked).
  const wsLink = h('div.rows.ws-link', h('a.row', { href: link('#/settings/workspace') }, h('span.row-icon', icon('folder')),
    h('span.row-main', h('span.row-title', 'Workspace folders and the list of your projects'), h('span.row-sub', 'Settings → Workspace: the folder tree, every repository by its address, keeping it in step')),
    h('span.row-end', icon('chevronRight', { size: 18 }))));
  // Used once per new computer: closed until opened.
  const recipe = fold('computer-recipe', 'Advanced: recipe for another computer',
    h('p.hint', 'Make your next computer like this one: save what is installed here, then use it there.'),
    recipeActions);
  const later = [git, wsLink, recipe]; // shown once the computer answers
  fill(root,
    h('section.card.panel.cp-resultcard', head, h('div.cp-recheck', checked, btn('small ghost', { icon: 'refresh', label: 'Check again', onclick: load }))),
    job.el,
    fixBox, optionalBox, fineBox,
    git, wsLink, recipe);
  load();
  return root;
}
