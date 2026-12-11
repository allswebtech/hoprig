// Set up the shipped gateway (TRouteAI) with one press, and look after it afterwards. No request context here: the
// route (src/addons/gatewayhost.mjs) and the command (`hoprig addons setup trouteai`) only wrap these functions.
//
// setupShippedGateway: installs the gateway when it is missing (the add-on's own install), starts it (the add-on's own
// start), waits until its health route says ready, makes the key "Hoprig sessions (<computer>)" with the gateway's own
// command (`key create <name> --port <port> --data-dir <folder>`), writes the provider profile with it and runs the
// first provider check. A profile whose key the gateway accepts is left as it is; when its key is refused, the old key
// of exactly that name at the gateway is removed first, so presses never pile keys up. No long-lived management key is
// kept: the gateway's command token (a file in its data folder, read fresh) is sent in one header, only to a listener of
// this computer that runs as Hoprig's own user, at the literal address 127.0.0.1, and only for the keys' list and
// removal. Every failure ends in one plain sentence with the next step. The key itself is never in a line, an answer
// or a log: it goes from the gateway's command straight into the profile file.
import path from 'node:path';
import { deleteProfile, readProfile, metaOf, writeProfile } from '../profiles.mjs';
import { stateDir } from '../paths.mjs';
import { capture, which } from '../setup/system.mjs';
import { startPlan } from '../addons/localgateway.mjs';

const HOST = '127.0.0.1';
const TOKEN_HEADER = 'x-trouteai-cli-token';
const LOG_LINES = 100;

/** The one gateway Hoprig sets up and manages itself: the shipped TRouteAI, never one the owner defined. */
export const hasSetUp = (addon) => Boolean(addon) && addon.id === 'trouteai' && addon.defined !== true;

/** The name of the key Hoprig makes for the sessions of this computer. */
export const sessionKeyName = (computer) => `Hoprig sessions (${computer})`;

/** The three things of trouteaibase.mjs (the gateway's data folder rule, the listener's owner, the command token). */
async function realBase() {
  return import('./trouteaibase.mjs');
}

/** Wipe anything that looks like a key or a token out of a sentence taken from a program's output. */
export const scrub = (text) => String(text || '').replace(/[A-Za-z0-9_+/=-]{24,}/g, '…').replace(/\s+/g, ' ').trim().slice(0, 200);

/**
 * The words of the program that runs the gateway's own commands: the add-on's command line up to its first option
 * ([bin] or [node, entry]). A plain name is looked up on PATH.
 */
export function programWords(addon) {
  const line = typeof addon.command === 'function' ? addon.command() : [];
  const cut = line.findIndex((w, i) => i > 0 && String(w).startsWith('--'));
  const words = (cut < 0 ? line : line.slice(0, cut)).map(String);
  if (words.length && !path.isAbsolute(words[0])) words[0] = which(words[0]) || words[0];
  return words;
}

/**
 * A command of the gateway's own program (`key create`, `reset-password`) as the one start line names the program: for an
 * own copy node and its entry file, for a global copy its program. The data folder goes on it (`--data-dir`), the folder
 * the start line and the management client use, so a start, a key and a password always use one folder (the commands
 * themselves are of the gateway's version that has the option). → { command, args, options } for spawn (on Windows a
 * .cmd goes through cmd.exe and its options must reach the start), or null when the program is not found.
 */
export function ownProgramCommand(addon, tail, folder, platform = process.platform) {
  const words = programWords(addon);
  if (!words.length) return null;
  return startPlan(words[0], [...words.slice(1), ...tail, '--data-dir', folder], platform);
}

/**
 * Set it up. `addon`: the gateway's add-on. `onLine(text)`: progress lines (plain sentences). `computer`: this computer's
 * name. `deps`: stand-ins for tests { base, fetchImpl, run, firstCheck, waitMs, pollMs, now }.
 * → { ok: true, kept, name, lines } or { ok: false, error } (one sentence with the next step).
 */
// npm's lines that say nothing to a person: its stack, the error object it prints, empty lines, the command itself.
const NOISE = [/^npm error\s+at /, /^npm error\s{2,}[\w$]+: /, /^npm error\s*[{}]\s*$/, /^npm error\s*$/, /^\$ /, /^\s*$/];
const NET = /\b(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ENETUNREACH|EHOSTUNREACH)\b/;
/** The lines of npm's output worth reading after a failed install: no stack, no error object, at most `max`. */
export const npmTail = (lines, max = 8) => lines.map((l) => String(l).replace(/\s+$/, '')).filter((l) => !NOISE.some((re) => re.test(l))).slice(-max);
/**
 * A failed install in one sentence, its cause first (as the emulator's failed run says it, preview/emuapp.mjs), and the
 * short tail of npm's lines: { error, tail }. Cannot reach npm: the network; another cause: npm's own line; none: the
 * next step only.
 */
export function installFailure(addon, r = {}) {
  const title = addon.title;
  if (r && r.busy) return { error: `Another install or update of ${title} is running right now. Wait a minute, then press Set up again.` };
  const lines = String((r && r.output) || '').split('\n');
  const tail = npmTail(lines);
  const more = tail.length ? { tail } : {};
  if (lines.some((l) => NET.test(l))) {
    const why = (lines.map((l) => /reason: (.+)$/.exec(l)).find(Boolean) || [])[1] || (lines.find((l) => NET.test(l)).match(NET) || [])[1];
    return { error: `This computer could not reach npm to download ${title} (${why.trim()}). Check its internet connection or proxy, then press Set up again.`, ...more };
  }
  const cause = tail.find((l) => /^npm error /.test(l) && !/^npm error (code|syscall|errno) /.test(l)) || tail.find((l) => /^npm error /.test(l));
  const hint = addon.installHint ? addon.installHint() : `npm install -g ${addon.id}`;
  return { error: `${title} could not be installed${cause ? `: ${cause.replace(/\.$/, '')}` : ''}. Next step: press Set up again; if it repeats, run this in a terminal: ${hint}`, ...more };
}

export async function setupShippedGateway({ addon, onLine = () => {}, computer, deps = {} } = {}) {
  const fetchImpl = deps.fetchImpl || fetch;
  const run = deps.run || ((argv, options = {}) => capture(argv, { timeout: 45_000, ...options }));
  const waitMs = deps.waitMs ?? 60_000;
  const pollMs = deps.pollMs ?? 500;
  const title = addon.title;
  const no = (error) => ({ ok: false, error });
  const say = (text) => onLine(text);

  // 0. a program of another user on its port: nothing is installed or started over it, and it gets nothing
  const was = await Promise.resolve(addon.status({ version: false })).catch(() => ({}));
  if (was.note || was.foreign) return no(`${was.note || `Another program answers on port ${addon.gateway.port()}, so it is not ${title}.`} Next step: stop that program (as its own user), or give ${title} another port in config.json (addons.${addon.id}.port), then press Set up again.`);
  // 1. installed (a damaged copy is installed again)
  if (!was.installed || was.problem) {
    say(`Installing ${title}…${addon.builds ? ` ${addon.builds}` : ''}`);
    const r = await addon.install({ onLine });
    if (!r || !r.ok) return { ok: false, ...installFailure(addon, r) };
  }
  // 2. started
  say(`Starting ${title}…`);
  const started = await addon.start();
  if (!started || !started.ok) return no(`${(started && started.error) || `${title} did not start.`} Next step: read the log under Providers → TRouteAI, then press Set up again.`);
  const port = Number(addon.gateway.port());
  const where = `http://${HOST}:${port}`;
  // 3. ready
  say(`Waiting until ${title} is ready…`);
  let ready = false;
  for (const end = Date.now() + waitMs; ; ) {
    try {
      const r = await fetchImpl(`${where}/healthz`, { redirect: 'manual', signal: AbortSignal.timeout(3000) });
      if (r.status === 200) {
        ready = true;
        break;
      }
    } catch {
      /* not listening yet */
    }
    if (Date.now() >= end) break;
    await new Promise((r) => setTimeout(r, pollMs));
  }
  if (!ready) return no(`${title} started but did not say ready within ${Math.round(waitMs / 1000)} seconds. Next step: wait a minute and press Set up again; if it repeats, read the log under Providers → TRouteAI.`);

  // 4. no credential goes to a program of another user
  const base = deps.base || (await realBase());
  if ((await base.sameUserListener(port)) !== 'own') return no(`The program that answers on port ${port} does not run as your user, so Hoprig sent it nothing. Next step: stop that program, or give ${title} another port, then press Set up again.`);
  const folder = base.dataFolder();
  const tokenOf = () => base.commandToken(folder);
  if (!tokenOf()) return no(`${title}'s command token could not be used (it is missing, or other users can read it). Next step: stop ${title}, start it again from Hoprig as your own user, then press Set up again.`);

  // 5. the profile's key, when there is one
  const prof = addon.profile();
  const varOf = (p) => (p.env.ANTHROPIC_AUTH_TOKEN ? 'ANTHROPIC_AUTH_TOKEN' : p.env.ANTHROPIC_API_KEY ? 'ANTHROPIC_API_KEY' : prof.tokenVar);
  // A profile of that name is the gateway's own only when it points at this gateway; any other (an Anthropic key, another
  // gateway) is not touched, and the new one goes under a free name.
  const ours = (p) => {
    const b = String((p.env && p.env.ANTHROPIC_BASE_URL) || '').replace(/\/+$/, '');
    if (!b) return false;
    if (b === String(prof.env.ANTHROPIC_BASE_URL || '').replace(/\/+$/, '')) return true;
    try {
      const u = new URL(b);
      return ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) && Number(u.port) === port;
    } catch {
      return false;
    }
  };
  const found = readProfile(prof.name);
  const existing = found && ours(found) ? found : null;
  const have = existing ? existing.env[varOf(existing)] || '' : '';
  const accepted = async (key) => {
    try {
      const r = await fetchImpl(`${where}/v1/models`, { redirect: 'manual', headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8000) });
      return r.status !== 401 && r.status !== 403;
    } catch {
      return false;
    }
  };
  if (have && (await accepted(have))) {
    say(`The provider ${prof.name} already has a key ${title} accepts: it was left as it is.`);
    (deps.firstCheck || (await import('../providers/check.mjs')).firstCheck)(existing, { fetchImpl });
    return { ok: true, kept: true, name: prof.name, lines: [] };
  }

  // 6. the old key of exactly this name is removed, then the new one is made
  const name = sessionKeyName(computer);
  const call = async (method, urlPath) => {
    const token = tokenOf();
    if (!token) return null;
    try {
      return await fetchImpl(`${where}${urlPath}`, { method, redirect: 'manual', headers: { [TOKEN_HEADER]: token }, signal: AbortSignal.timeout(15_000) });
    } catch {
      return null;
    }
  };
  const listed = await call('GET', '/api/keys');
  if (!listed || listed.status !== 200) return no(`${title} did not let Hoprig look at its keys (${listed ? `HTTP ${listed.status}` : 'no answer'}). Next step: stop ${title}, start it again from Hoprig as your own user, then press Set up again.`);
  const body = await listed.json().catch(() => ({}));
  const same = (Array.isArray(body.keys) ? body.keys : []).filter((k) => k && k.name === name && (typeof k.id === 'string' || typeof k.id === 'number'));
  for (const k of same) {
    const gone = await call('DELETE', `/api/keys/${encodeURIComponent(String(k.id))}`);
    if (!gone || ![200, 204, 404].includes(gone.status)) return no(`${title} did not remove its old key "${name}". Next step: remove it in ${title}'s own page (API keys), then press Set up again.`);
  }
  if (same.length) say(`Removed the old key "${name}", so keys do not pile up.`);
  say(`Making the key "${name}"…`);
  const plan = ownProgramCommand(addon, ['key', 'create', name, '--port', String(port)], folder, deps.platform);
  if (!plan) return no(`${title}'s program was not found. Next step: install it with Set up again, or run hoprig addons install ${addon.id}.`);
  const made = await run([plan.command, ...plan.args], plan.options);
  const key = String(made.stdout || '').trim();
  if (!made.ok || !/^[\x21-\x7e]{8,400}$/.test(key)) return no(`${title} could not make the key${made.stderr ? ` (${scrub(String(made.stderr).trim().split('\n').pop())})` : ''}. Next step: press Set up again; if it repeats, make a key in ${title}'s own page and paste it under Claude API key.`);

  // 7. the profile: a profile that exists keeps its name, label, models, names switch and start line; only its key changes
  const v = existing ? varOf(existing) : prof.tokenVar;
  const written = existing
    ? writeProfile(existing.name, { ...metaOf(existing), env: { ...existing.env, [v]: key } })
    : writeProfile(found ? freeProfileName(prof.name) : prof.name, { label: prof.label, prerun: prof.prerun, mapSessions: true, env: { ...prof.env, [v]: key } }); // mapSessions: a new provider of Hoprig's own gateway maps its names for every session (a name Claude Code falls back to never meets "Ambiguous model")
  say(`Saved the provider ${written.name} with the key "${name}".`);
  (deps.firstCheck || (await import('../providers/check.mjs')).firstCheck)(written, { fetchImpl });
  return { ok: true, kept: false, name: written.name, lines: [] };
}

/** The first free profile name: base2, base3 … */
function freeProfileName(base) {
  for (let i = 2; i < 100; i++) if (!readProfile(`${base}${i}`)) return `${base}${i}`;
  return `${base}-${Date.now().toString(36)}`;
}

// ---------- the log, how it listens, the first password ----------

// A line of the log that may hold a secret is never shown.
const SECRETISH = /pass(word|phrase)?|token|secret|\bkey\b|api[-_ ]?key|credential|authorization|bearer|cookie|set-cookie|sk-[\w-]{6,}|[A-Za-z0-9_=-]{32,}/i;
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;

/** The gateway's log file as this computer keeps it: <state>/addons/<id>.log. */
export const logFileOf = (id) => path.join(stateDir(), 'addons', `${id}.log`);

/** The last 100 lines of a log text, lines that may hold a secret left out: { lines, left }. */
export function lastLines(text, max = LOG_LINES) {
  const all = String(text || '').replace(ANSI, '').split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim());
  const tail = all.slice(-max);
  const lines = [];
  let left = 0;
  for (const l of tail) {
    if (SECRETISH.test(l)) left++;
    else lines.push(l.slice(0, 500));
  }
  // A line that comes again and again one after another is shown once, with how many more times it came.
  const folded = [];
  for (let i = 0; i < lines.length;) {
    let j = i + 1;
    while (j < lines.length && lines[j] === lines[i]) j++;
    folded.push(lines[i]);
    if (j - i > 1) folded.push(`the line above came ${j - i - 1} more ${j - i === 2 ? 'time' : 'times'}`);
    i = j;
  }
  return { lines: folded, left };
}

/** The sentence for how a gateway listens, from its add-on's rule (localgateway.mjs listenRule): one line, nothing to set. */
export function listensSentence(addon) {
  let rule = null;
  try {
    rule = typeof addon.listen === 'function' ? addon.listen() : null;
  } catch {
    rule = null;
  }
  if (!rule) return null;
  const local = (rule.args || []).includes('127.0.0.1') || (rule.env && rule.env.HOST === '127.0.0.1');
  return local
    ? `When Hoprig starts ${addon.title}, it listens on this computer only (as your dashboard does), so other computers cannot reach it. There is nothing to set.`
    : `When Hoprig starts ${addon.title}, it adds no address of its own, because your dashboard is open to the network: ${addon.title} then keeps to its own HOST setting (this computer only, unless you changed it). A copy you started yourself keeps the setting you gave it.`;
}

// ---------- OpenAI for Claude Code, through the gateway ----------
//
// Claude Code speaks Claude's API only; an OpenAI key speaks OpenAI's. The gateway translates. The OpenAI row of Add
// provider (src/providers/presets.json, via "gateway") does, after the one-press set-up above:
//   1. the key goes into the gateway as an account named "Hoprig <provider> (<computer>)" (the gateway's own manage route,
//      in the request body over 127.0.0.1 only: never on a command line, never in a log), and the gateway tests it;
//   2. the combo "hoprig" is kept in step: one model per account Hoprig added there, in the order they were added; never
//      an account that signs in (a Claude subscription above all: only Claude Code itself may use one);
//   3. a key of the gateway of the same name, for the new provider only (so a new session key of Set up leaves it alone);
//   4. the provider: the gateway's address and that key, BILLING=metered (out of Auto mode until "Also use pay-per-use
//      providers" is on), every name Claude Code sends mapped to the combo and the small one to OpenAI's small model, for
//      every session (MAPSESSIONS=on). The rule is "claude-*=hoprig", not "*=hoprig": on a provider billed per use a bare
//      "*=" is not spread over the other names (src/providers/sessionmap.mjs), and every name Claude Code sends starts so.
// Undo (removeGatewayKey) takes the account, the key, the combo row and the provider away again.
export const HOPRIG_COMBO = 'hoprig';
/** The name of the account and of the key in the gateway for one provider of this computer. */
export const gatewayTag = (profile, computer) => `Hoprig ${profile} (${computer})`;
const tagged = (name, profile) => typeof name === 'string' && name.startsWith(`Hoprig ${profile} (`);
const HOPRIG_MADE = /^Hoprig \S+ \(/;
const SIGNS_IN = /claude|anthropic/i; // a provider of a Claude sign-in: never in the combo, whatever its account says

/** The ready row of a provider the gateway carries (presets.json, via "gateway"), or null. */
async function gatewayRow(provider) {
  const { getPreset } = await import('../providers/presets.mjs');
  const row = getPreset(provider);
  return row && row.via === 'gateway' ? row : null;
}

/** The big and the small model of a row, qualified as the gateway names them, from the gateway's own list of its models. */
async function modelsOf(row, options) {
  const { pickModels } = await import('../providers/presets.mjs');
  const p = (options.providers || []).find((x) => x.id === row.id);
  const pick = pickModels(row, p ? p.models.map((m) => ({ id: m.id })) : null);
  const q = (id) => (id ? `${row.id}/${id}` : '');
  return { model: q(pick.model), small: q(pick.smallModel) };
}

/**
 * The models of the combo for the accounts the gateway lists: one per account Hoprig added (named "Hoprig …"), that takes a
 * pasted key, of a provider a ready row carries through the gateway, in the gateway's order, each model once. An account
 * that signs in, or of a Claude provider, is never taken.
 */
export async function comboModels(accounts, options) {
  const out = [];
  for (const a of accounts || []) {
    if (!a || !HOPRIG_MADE.test(a.name || '') || a.authType !== 'apikey' || SIGNS_IN.test(String(a.provider || ''))) continue;
    const row = await gatewayRow(String(a.provider || ''));
    if (!row) continue;
    const { model } = await modelsOf(row, options);
    if (model && !out.includes(model) && !SIGNS_IN.test(model.split('/')[0])) out.push(model);
  }
  return out;
}

/** Keep the combo "hoprig" in step with the accounts (made, changed or removed). `call(method, path, extra)`. → its models. */
export async function keepHoprigCombo(call) {
  const [acc, options, list] = await Promise.all([call('GET', '/api/providers'), call('GET', '/api/combos/builder/options'), call('GET', '/api/combos')]);
  const models = await comboModels(acc.accounts, options);
  const mine = (list.combos || []).filter((c) => c.name === HOPRIG_COMBO);
  if (!models.length) {
    for (const c of mine) await call('DELETE', `/api/combos/${c.id}`);
    return models;
  }
  if (!mine.length) await call('POST', '/api/combos', { body: { name: HOPRIG_COMBO, models, strategy: 'priority' } });
  else if (mine[0].models.join() !== models.join()) await call('PUT', `/api/combos/${mine[0].id}`, { body: { models, strategy: 'priority' } });
  return models;
}

/** The first free provider name for a row: openai, openai2 … */
function freeRowName(base) {
  if (!readProfile(base)) return base;
  return freeProfileName(base);
}

/**
 * Add a key of a ready row the gateway carries. `call(method, path, extra)`: the management client bound to the gateway;
 * `gateway`: its provider of Hoprig (addon.profile(): address, key variable, start line); `provider`: the row's id;
 * `computer`; `ManageError` for a refusal. → { name, label }. Whatever was made is taken away again when a later step fails.
 */
export async function addGatewayKey({ call, gateway, provider, key, computer, ManageError }) {
  const row = await gatewayRow(provider);
  if (!row) throw new ManageError('That provider is not one Hoprig adds through the gateway.', 400, 'bad');
  const name = freeRowName(row.id);
  const tag = gatewayTag(name, computer);
  // Undo; when it fails too, the sentence says what is still in the gateway.
  const undo = async (e) => {
    const ok = await removeGatewayKey({ call, name, ManageError, quiet: true }).then(() => true, () => false);
    if (!ok && e instanceof Error) e.message += ` Hoprig could not take back the account "${tag}" in TRouteAI: remove it under Providers → TRouteAI.`;
    return e;
  };
  const made = await call('POST', '/api/providers', { body: { provider: row.id, apiKey: key, name: tag } });
  if (!made.id) {
    throw await undo(new ManageError(`The gateway did not take the ${row.label} key. Try again.`, 502, 'refused'));
  }
  try {
    const t = await call('POST', `/api/providers/${made.id}/test`, { body: {} });
    if (!t.valid) {
      const host = new URL(row.keyPage).hostname.replace(/^www\./, '');
      throw new ManageError(/401|403|invalid|unauthori|incorrect/i.test(t.error || '') ? `${row.label} refused the key. Check it at ${host} and paste it again.` : `${row.label} does not answer through the gateway${t.error ? `: ${t.error}` : '.'}`, 409, 'refused');
    }
    const models = await keepHoprigCombo(call);
    if (!models.length) throw new ManageError(`The gateway lists no ${row.label} model Hoprig knows.`, 409, 'refused');
    const options = await call('GET', '/api/combos/builder/options');
    const { small } = await modelsOf(row, options);
    const k = await call('POST', '/api/keys', { allowSecret: true, body: { name: tag } });
    if (!k.id || !k.key) throw new ManageError('The gateway did not make a key for the new provider. Try again.', 502, 'refused');
    const base = String(gateway.env.ANTHROPIC_BASE_URL || '');
    const tokenVar = gateway.tokenVar || 'ANTHROPIC_AUTH_TOKEN';
    writeProfile(name, {
      label: row.label, prerun: gateway.prerun || '', billing: row.billing, mapSessions: true,
      models: `${small ? `claude-haiku-*=${small},` : ''}claude-*=${HOPRIG_COMBO}`,
      env: { ANTHROPIC_BASE_URL: base, [tokenVar]: k.key, ANTHROPIC_MODEL: HOPRIG_COMBO, ...(small ? { ANTHROPIC_DEFAULT_HAIKU_MODEL: small } : {}) },
    });
    return { name, label: row.label };
  } catch (e) {
    throw await undo(e);
  }
}

/**
 * Undo of addGatewayKey: the gateway's accounts and keys named for this provider, the combo row (the combo goes when it
 * is empty) and the provider itself. Only a provider Hoprig made this way is touched. → { ok: true }.
 */
export async function removeGatewayKey({ call, name, ManageError, quiet = false }) {
  const prof = readProfile(name);
  if (!quiet && (!prof || !String(prof.models || '').split(',').includes(`claude-*=${HOPRIG_COMBO}`))) throw new ManageError('Hoprig takes away only a provider it added through the gateway.', 409, 'bad');
  const acc = await call('GET', '/api/providers');
  for (const a of acc.accounts.filter((x) => tagged(x.name, name))) await call('DELETE', `/api/providers/${a.id}`);
  const keys = await call('GET', '/api/keys');
  for (const k of keys.keys.filter((x) => tagged(x.name, name))) await call('DELETE', `/api/keys/${k.id}`);
  await keepHoprigCombo(call);
  // Tia's lists name it no more, as the page's Remove of a provider does.
  if (prof && String(prof.models || '').includes(`=${HOPRIG_COMBO}`) && deleteProfile(name)) (await import('../assistant/tia.mjs')).forgetProvider(name);
  return { ok: true };
}
