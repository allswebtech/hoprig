// Providers in the dashboard (Providers → Add provider), as a server feature: { name, routes, close }.
// Three ways to add an account, none of which needs a terminal:
//
//   Claude subscription   the server runs `claude setup-token` in a terminal it holds, shows the sign-in link to the
//                         page, types the one-time code the owner pastes back, reads the long-lived token from the
//                         output and saves it as CLAUDE_CODE_OAUTH_TOKEN. The token never reaches the browser or a log.
//   Anthropic-compatible  base URL + key: the server lists the endpoint's models (x-api-key or Bearer, whichever it
//                         accepts), tests one tiny request, and saves the profile.
//   Other providers       through a gateway add-on on this computer (src/addons/gateways.mjs: it translates OpenAI,
//                         Gemini, … to Claude's API): the same as above with its address prefilled and PRERUN set so
//                         the gateway starts on demand. With more than one gateway, the page asks which.
//   OpenAI-compatible     base URL + key for OpenAI's API (or a service that speaks it), for OpenCode (and Codex): the
//                         same steps, tested with the Responses API and chat completions; saved as OPENAI_API_KEY.
//   Codex sign-in         the ChatGPT account Codex keeps itself (`codex login`): a provider file that says so
//                         (SIGNIN=codex), no key. For Codex only. Offered only while Codex is (src/codetools/offered.mjs);
//                         until then such a file is listed with `unusable: true` and is not used.
// A provider that serves none of the offered coding tools (that sign-in, or a key that answers only Codex's API) is
// listed with `unusable: true` (as profiles.mjs publicProfile says it in /api/state).
//
// Which coding tools a provider serves is profiles.mjs servesTools; "Test" on a provider asks the endpoint which API
// shapes it answers (probeShapes) and saves them as its API= line.
//
// Routes (behind the login; cookie only — another dashboard's bearer token may not reach them):
//   GET  /api/accounts                         accounts with kind, state, usage, model, Auto membership (viaGateway:
//                                              { id, title } of the gateway its PRERUN starts, or null; gatewayGone:
//                                              { id, notLoaded? } when that gateway is not there any more, with why
//                                              config.json's definition of it was not loaded, if it has one; gatewayNeeds:
//                                              'install' | 'account' when the gateway Hoprig sets up cannot answer it); defaults; the
//                                              gateways on this computer: [{ id, title, words, page, installable,
//                                              installed, version, running, url, defaults: { name, label, baseUrl } }]
//   POST /api/accounts/probe                   { baseUrl, key } or { account }: models + which header works → { probe,
//                                              auth, models|null, note }. The key stays on the server under `probe`.
//   POST /api/accounts/probe                   … or { preset: "kimi"|"glm"|"deepseek"|"minimax", key }: the row's own address
//                                              (src/providers/presets.json), never the page's; adds pick: { model, smallModel }
//   POST /api/accounts/test                    { probe, model } → { ok, error? }   one request, max_tokens 1
//   POST /api/accounts/probe                   … with via: "openai" for an OpenAI-compatible key (Bearer first)
//   POST /api/accounts/save                    { probe, name, label, model?, smallModel?, via: "api"|"openai"|<gateway id> }
//                                              or { probe, preset, billing?, model?, smallModel? } for a ready row: written with
//                                              BILLING=plan|metered (GLM and MiniMax need the word) → { ok, name, billing, paid,
//                                              autoOn, needsAllow }; a plan row, or a per-use row while pay-per-use is on, joins
//                                              Auto mode's order at its rank
//   POST /api/accounts/<name>/test             {} the API shapes the provider answers, saved as API= → { ok, shapes, tools, error? }
//   POST /api/accounts/codex-signin            { name?, label? } a provider for the sign-in Codex keeps itself (404
//                                              while Codex is not offered)
//   POST /api/accounts/<name>/model            { probe, model, smallModel? }  pin another model
//   POST /api/accounts/<name>/label            { label }
//   POST /api/accounts/<name>/auto             { on }  add to / remove from Auto mode's order
//   POST /api/accounts/<name>/delete
//   GET  /api/accounts/subscription            the sign-in in progress: { state, url?, error?, name?, mode? }
//   POST /api/accounts/subscription/start      { mode?: "add", name?, label? } a new provider, or
//                                              { mode: "signin", name } sign in again for an existing provider that
//                                              signs in (not an API key): → { state: "link", url, name, label, mode }
//   POST /api/accounts/subscription/code       { code, id? } → { state: "done", name, label, mode } or an error: a
//                                              code that is not whole leaves the same sign-in waiting (400); one
//                                              for a sign-in that ended is 409 with code "signin-ended" and `boot`
//   POST /api/accounts/subscription/cancel     { id? } that sign-in only, else whichever is open
// Every answer about the sign-in carries `boot` (this run of the dashboard) and, while one is open, its `id`: a page
// tells a restart (the sign-in is held in memory only) from a sign-in that ended or was cancelled elsewhere.
// "signin" keeps the provider's name, label, place in Auto mode's order and settings, and replaces its sign-in only
// when the new one succeeded: until then, and after a cancelled or failed attempt, its file is untouched.
// Probe and test calls are rate limited (they reach out to the internet with a key).
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as autoswitchModule from '../autoswitch.mjs';
import { ptySpawn } from './backends/nodepty.mjs';
import { gatewayAddons, gatewayOfPrerun, goneGatewayOf, notLoadedReason } from '../addons/gateways.mjs';
import { codexSignedIn } from '../codetools/codexsignin.mjs';
import { findTool } from '../codetools/index.mjs';
import { MODEL_RE, listModels, probeShapes, scrub, shapesAfterTest, testModel } from './endpoint.mjs';
import { isSubscriptionToken, SUBSCRIPTION_TOKEN_SENTENCE, withoutSecrets } from '../secretenv.mjs';
import { billedLogin, clearRefused, newSignIn } from '../routerstate.mjs';
import { createLimitReader } from '../providers/readlimits.mjs';
import { lastBackup, ownEndpoint, ownEndpointWords, ownGatewaySecret, removeOwnEndpoint, restoreBackup } from '../codetools/ownsettings.mjs';
import { hasSetUp } from '../gateway/trouteai.mjs';
import { callGateway } from '../gateway/trouteaimanage.mjs';
import { dataFolder } from '../gateway/trouteaibase.mjs';
import { firstCheck } from '../providers/check.mjs';
import { billingFor, getPreset, pickModels, publicPresets } from '../providers/presets.mjs';
import { noteGatewayNeeds } from '../defaultprovider.mjs';
import { deleteProfile, knownShapes, listProfiles, metaOf, ownFolder, readOwnProfile, readProfile, servesTools, validName, writeProfile } from '../profiles.mjs';
import { isKept, relayable, sharing } from '../hubprov/list.mjs';
import { forgetProvider } from '../assistant/tia.mjs';
import { loadMachines } from '../machines/store.mjs';
import { ownerPageOnly } from '../workspace/whomay.mjs';
import { stateDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';

export const ANTHROPIC_URL = 'https://api.anthropic.com';
export const OPENAI_URL = 'https://api.openai.com';
// Older importers (claudelogin.mjs, tests) find these here too.
export { explain, listModels, scrub, testModel } from './endpoint.mjs';

const KEYED = ['api', 'openai']; // the kinds with an endpoint and a key
const PROBE_TTL_MS = 15 * 60_000;
const UNDO_MS = 60_000; // a removed provider can be put back this long (the page's Undo shows for 12 seconds)
const FLOW_TTL_MS = 10 * 60_000;
const LINK_WAIT_MS = 45_000;
const TOKEN_WAIT_MS = 60_000;
const KEY_RE = /^[\x21-\x7e]{8,500}$/; // printable ASCII, no spaces
const TOKEN_RE = /sk-ant-oat\d+-[A-Za-z0-9_-]{20,}/;
const SIGNIN_HOSTS = /(^|\.)(claude\.com|claude\.ai|anthropic\.com)$/;
// The code the sign-in page shows: two parts with a # between them (the route refuses anything else at once).
const CODE_RE = /^[A-Za-z0-9_\-.~]{4,400}#[A-Za-z0-9_\-.~]{4,400}$/;
// Claude Code finds the code not whole and waits for it again (2.1.333: "That doesn't look like the full code";
// older versions: "Invalid code").
const PARTIAL_RE = /Invalid code|look like the full code/i;
// Claude Code ended the sign-in with an error and offers only a new one (2.1.333: "OAuth error: ... Press Enter to
// retry"; older versions: "Login failed").
const ENDED_RE = /OAuth error|Press Enter to retry|Login failed/i;
const OFFLINE_RE = /get an answer from the sign-in service|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|proxy/i;

/** What the sign-in says to a person, the same on every page that shows it (web/subsignin.js). */
export const SIGNIN_WORDS = Object.freeze({
  partial: 'That is not the whole code. Copy all of it from the sign-in page (it has a # in the middle) and paste it again.',
  refused: 'Claude did not accept the code. Get a new link and sign in again.',
  offline: 'This computer could not reach the sign-in service of Claude. Check its internet connection or proxy, then get a new link.',
  silent: 'Claude gave no answer to the code within a minute. Get a new link and try again.',
  open: 'A sign-in started earlier is still in progress, in another tab or on a page closed before it ended.',
  ended: 'This sign-in has ended. Get a new link.',
  cancelled: 'This sign-in was cancelled in another tab. Get a new link.',
  late: 'The sign-in was open for 10 minutes and has ended. Get a new link.',
});

const fail = (status, message) => Object.assign(new Error(message), { status });

// ---------- validation ----------

/** A base URL for an endpoint: http(s), no credentials, no query or fragment; a trailing /v1 is dropped (Claude
 * Code adds /v1/messages itself). */
export function cleanBaseUrl(v) {
  if (typeof v !== 'string' || !v.trim() || v.length > 300) throw fail(400, 'Enter the address of the API, like https://api.anthropic.com');
  let u;
  try {
    u = new URL(v.trim());
  } catch {
    throw fail(400, 'That is not a web address. It should look like https://api.example.com');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw fail(400, 'The address must start with https:// or http://');
  if (u.username || u.password) throw fail(400, 'Put the key in the key field, not inside the address');
  if (u.search || u.hash) throw fail(400, 'The address must not contain ? or #');
  const p = u.pathname.replace(/\/+$/, '').replace(/\/v1$/, '');
  return `${u.origin}${p}`;
}

export function cleanKey(v) {
  if (typeof v !== 'string' || !KEY_RE.test(v.trim())) throw fail(400, 'Paste the whole key: one line, no spaces');
  if (isSubscriptionToken(v)) throw fail(400, SUBSCRIPTION_TOKEN_SENTENCE);
  return v.trim();
}

export function cleanModel(v, { optional = false } = {}) {
  if ((v === undefined || v === null || v === '') && optional) return '';
  if (typeof v !== 'string' || !MODEL_RE.test(v.trim())) throw fail(400, 'Pick a model from the list or type its exact name');
  return v.trim();
}

export function cleanLabel(v, dflt) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) return dflt;
  if (s.length > 60 || /[\r\n\0]/.test(s)) throw fail(400, 'The name to show must be one line of up to 60 characters');
  return s;
}

export function cleanNewName(v, dflt) {
  const n = typeof v === 'string' && v.trim() ? v.trim().toLowerCase() : dflt;
  if (!validName(n)) throw fail(400, `"${n}" cannot be used as a short name: use a–z, 0–9, - and _, starting with a letter or digit`);
  // #/providers/trouteai is the gateway's own page: a provider with that short name could never be opened there.
  if (n === 'trouteai') throw fail(400, '"trouteai" is the name of the gateway\'s own page: choose another short name');
  if (readProfile(n)) throw fail(409, `There is already a provider called "${n}"`);
  return n;
}

/** The first free name of base, base2, base3 … (base itself only when `bare`). */
export function freeName(base, { bare = true, from = 2 } = {}) {
  if (bare && !readProfile(base)) return base;
  for (let i = from; i < 100; i++) if (!readProfile(`${base}${i}`)) return `${base}${i}`;
  return `${base}-${Date.now().toString(36)}`;
}

/**
 * The name to show of a provider made under a free short name (freeName): "Claude API 2" beside claude-api2, so two
 * rows of Providers never read alike; the first keeps the plain name.
 */
export function numberedLabel(label, base, name) {
  const n = typeof name === 'string' && name.startsWith(base) ? name.slice(base.length) : '';
  return /^\d+$/.test(n) ? `${label} ${n}` : label;
}

/** Plain text of terminal output: cursor jumps become spaces, other escape codes go. */
export function plainText(s) {
  return String(s)
    .replace(/\x1b\]8;[^;\x07\x1b]*;[^\x07\x1b]*(\x07|\x1b\\)/g, '') // hyperlink markers (the text stays)
    .replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '')
    .replace(/\x1b\[\d*G/g, ' ')
    .replace(/\x1b\[[0-9;?<>=]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[()][A-Za-z0-9]/g, '')
    .replace(/\x1b[=>78NOc]/g, '')
    .replace(/[\x00-\x08\x0b-\x0c\x0e-\x1f]/g, '')
    .replace(/\r/g, '');
}

/** The sign-in address in the output: from a terminal hyperlink when there is one, else from the text. */
export function findSigninUrl(raw) {
  const candidates = [];
  for (const m of String(raw).matchAll(/\x1b\]8;[^;\x07\x1b]*;(https:\/\/[^\x07\x1b\s]+)(\x07|\x1b\\)/g)) candidates.push(m[1]);
  // Text fallback: lines may be wrapped; join the lines that continue a URL.
  const text = plainText(raw);
  const lines = text.split('\n');
  for (let i = 0; i < lines.length - 1; i++) {
    // A long line that ends in a URL, followed by a line that is only URL characters: one wrapped URL.
    while (i < lines.length - 1 && /https:\/\/\S{20,}$/.test(lines[i]) && lines[i].length >= 40 && /^[A-Za-z0-9%&=._~:/?#[\]@!$'()*+,;-]+$/.test(lines[i + 1])) {
      lines[i] += lines[i + 1];
      lines.splice(i + 1, 1);
    }
  }
  const joined = lines.join('\n');
  for (const m of joined.matchAll(/https:\/\/[^\s"'<>]+/g)) candidates.push(m[0]);
  for (const c of candidates) {
    try {
      const u = new URL(c);
      if (u.protocol === 'https:' && SIGNIN_HOSTS.test(u.hostname) && /oauth\/authorize/.test(u.pathname)) return u.toString();
    } catch {
      /* not a URL */
    }
  }
  return null;
}

export const findToken = (raw) => {
  const m = TOKEN_RE.exec(plainText(raw).replace(/\s+/g, (w) => (w.includes('\n') ? '\n' : ' ')));
  return m ? m[0] : null;
};

/** An error line Claude Code shows after a bad code. */
export function findSigninError(raw) {
  const t = plainText(raw);
  // Claude Code's own words first: a line may start with its spinner ("✽ Finishing sign-i … ✘ OAuth error: …").
  const m = /(?:OAuth error|Invalid code|That doesn't look like the full code)[^\n]*/i.exec(t) || /[^\n]*(?:failed|error)[^\n]*/i.exec(t);
  return m ? scrub(m[0].replace(/\s*Press Enter to retry\.?\s*$/i, '').trim()) : null;
}

/** The environment for `claude setup-token`: no secret (../secretenv.mjs), no provider, no browser to open on the PC. */
export function signinEnv(base = process.env) {
  const env = { ...withoutSecrets(base), TERM: 'xterm-256color' };
  delete env.HOPRIG_PROFILE;
  env.BROWSER = process.platform === 'win32' ? 'cmd /c rem' : fs.existsSync('/usr/bin/true') ? '/usr/bin/true' : 'true';
  return env;
}

class SigninFlow {
  constructor({ bin, name, label, mode = 'add', spawn = ptySpawn, times = {} }) {
    Object.assign(this, { name, label, mode });
    this.id = crypto.randomBytes(6).toString('hex'); // a page that shows this sign-in tells it from a later one
    this.times = { link: LINK_WAIT_MS, token: TOKEN_WAIT_MS, ttl: FLOW_TTL_MS, ...times };
    this.state = 'starting';
    this.out = '';
    this.url = null;
    this.error = null;
    this.waiters = [];
    // Its own Claude folder, so nothing of the PC's Claude Code setup is read or changed; removed afterwards.
    this.cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'signin-'));
    const env = { ...signinEnv(), CLAUDE_CONFIG_DIR: this.cfgDir };
    // Wide, so the link is not wrapped; Ink draws every line in full.
    this.term = spawn(bin, ['setup-token'], { name: 'xterm-256color', cols: 1000, rows: 50, cwd: os.homedir(), env });
    this.term.onData((d) => {
      if (this.out.length < 1 << 20) this.out += d;
      this.#wake();
    });
    this.term.onExit(() => {
      this.exited = true;
      this.#wake();
    });
    this.timer = setTimeout(() => this.close(SIGNIN_WORDS.late), this.times.ttl);
    this.timer.unref?.();
  }

  #wake() {
    for (const w of this.waiters.splice(0)) w();
  }

  /** Resolves when `test()` returns something truthy, the process ends, or `ms` pass. */
  waitFor(test, ms) {
    return new Promise((resolve) => {
      const end = Date.now() + ms;
      const check = () => {
        const v = test();
        if (v || this.exited || this.state === 'closed' || Date.now() >= end) return resolve(v || null);
        this.waiters.push(check);
        setTimeout(check, Math.max(0, Math.min(1000, end - Date.now()))).unref?.();
      };
      check();
    });
  }

  async link() {
    const url = await this.waitFor(() => findSigninUrl(this.out), this.times.link);
    if (this.cancelled) throw this.cancelledError();
    if (!url) {
      const why = this.exited ? findSigninError(this.out) || 'Claude Code stopped before showing a sign-in link' : 'Claude Code showed no sign-in link';
      this.close(why);
      throw fail(502, `${why}. Use the terminal instead.`);
    }
    this.url = url;
    this.state = 'link';
    return url;
  }

  /**
   * Types the code. Resolves with the token. A code Claude Code finds not whole leaves the sign-in waiting for the
   * code again (state "link"); any other end closes it, said in SIGNIN_WORDS, with Claude Code's own line as `said`.
   */
  async code(code) {
    if (this.state !== 'link') throw fail(409, SIGNIN_WORDS.ended);
    this.state = 'checking';
    const mark = this.out.length;
    this.term.write(code);
    await new Promise((r) => setTimeout(r, 300));
    this.term.write('\r');
    const after = () => this.out.slice(mark);
    const seen = () => {
      const t = plainText(after());
      return (PARTIAL_RE.test(t) && 'partial') || (ENDED_RE.test(t) && 'ended') || null;
    };
    const got = await this.waitFor(() => findToken(after()) || seen(), this.times.token);
    if (this.cancelled) throw this.cancelledError();
    if (got && got !== 'partial' && got !== 'ended') return got;
    const said = findSigninError(after());
    if (got === 'partial' && !this.exited && this.state === 'checking') {
      this.state = 'link';
      throw Object.assign(fail(400, SIGNIN_WORDS.partial), { details: { said } });
    }
    const why = !got ? SIGNIN_WORDS.silent : said && OFFLINE_RE.test(said) ? SIGNIN_WORDS.offline : SIGNIN_WORDS.refused;
    this.close(why);
    throw Object.assign(fail(got ? 400 : 504, why), { details: { said } });
  }

  /** Ended by Cancel (another tab, or Cancel that sign-in and start again): every wait of it ends with this cause. */
  cancel() {
    if (this.state === 'closed') return false;
    this.cancelled = true;
    this.close(SIGNIN_WORDS.cancelled);
    return true;
  }

  cancelledError() {
    return Object.assign(fail(409, SIGNIN_WORDS.cancelled), { details: { code: 'signin-cancelled' } });
  }

  close(error = null) {
    if (this.state === 'closed') return;
    if (error) this.error = error;
    this.state = 'closed';
    clearTimeout(this.timer);
    try {
      this.term.kill();
    } catch {
      /* already gone */
    }
    fs.rmSync(this.cfgDir, { recursive: true, force: true });
    this.out = ''; // nothing of the session stays in memory
    this.#wake();
  }
}

// ---------- the feature ----------

/** A provider's `via<Gateway>: true|false` under the old names an older page reads (gateways.mjs SHIPPED oldNames). */
const oldVia = (gws, used) => Object.fromEntries(gws.filter((g) => g.oldNames).map((g) => [g.oldNames.via, used === g]));

/** opts: { fetch, spawn, autoswitch, gateways (the gateway add-ons), now, times: { link, token, ttl } } — stand-ins for tests. */
export function accountsFeature(ctx, opts = {}) {
  const fetchImpl = opts.fetch || fetch;
  const auto = opts.autoswitch || autoswitchModule;
  const gateways = () => opts.gateways || gatewayAddons();
  const gatewayOf = (id) => (typeof id === 'string' && gateways().find((g) => g.id === id)) || null;
  const now = opts.now || Date.now;
  // Codex's own sign-in is a provider kind only while Codex is offered (src/codetools/offered.mjs). `opts.findTool`:
  // tests of the kept Codex parts pass one that knows every built tool.
  const tool = opts.findTool || findTool;
  const codexOffered = () => !!tool('codex');
  const offered = (ids) => ids.filter((id) => tool(id));
  const limits = createLimitReader({ now, ...(opts.readLimits || {}) });
  const probes = new Map(); // id → { baseUrl, key, auth, models, at, account }
  const removed = new Map(); // undo id → { profile, place, at }: Remove's Undo (put-back), in memory only
  let flow = null;
  let lastFlowError = null;
  let lastCancelled = null; // { id, error } of the last sign-in Cancel ended: a tab that still shows it says so
  // This run of the dashboard: a page that showed a sign-in tells a restart (the sign-in is held in memory only) from
  // a sign-in cancelled elsewhere.
  const boot = crypto.randomBytes(6).toString('hex');

  // Probes and tests reach out with a key: at most 30 per 10 minutes per address.
  const hits = new Map();
  function limit(req) {
    const ip = ctx.clientIp(req);
    const t = now();
    const list = (hits.get(ip) || []).filter((x) => t - x < 10 * 60_000);
    if (list.length >= 30) throw fail(429, 'Too many checks in a short time. Wait a few minutes.');
    list.push(t);
    hits.set(ip, list);
  }

  const probeOf = (id) => {
    const p = typeof id === 'string' ? probes.get(id) : null;
    if (!p || now() - p.at > PROBE_TTL_MS) throw fail(400, 'This check has expired; enter the key again.');
    return p;
  };

  /**
   * Where an account's key is and what it is pinned to — server side only. `loose`: the list of providers. A file
   * `hoprig add` wrote may hold an address the page refuses (a query, a name:password, over 300 characters): its row is
   * still listed with that address; a check, test or model change of it says why the address is refused.
   */
  function stored(profile, { loose = false } = {}) {
    const env = profile.env || {};
    const base = (v, dflt) => {
      if (!v) return dflt;
      try {
        return cleanBaseUrl(v);
      } catch (e) {
        if (loose) return String(v);
        throw e;
      }
    };
    if (profile.kind === 'openai') {
      return { baseUrl: base(env.OPENAI_BASE_URL, OPENAI_URL), key: isSubscriptionToken(env.OPENAI_API_KEY) ? '' : env.OPENAI_API_KEY || '', auth: 'bearer', model: (/^\*=(.+)$/.exec(profile.models || '') || [])[1] || '', smallModel: '' };
    }
    const kept = env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_API_KEY || '';
    const key = isSubscriptionToken(kept) ? '' : kept; // a provider file written before the refusal: no key, nothing is sent
    return {
      baseUrl: base(env.ANTHROPIC_BASE_URL, ANTHROPIC_URL),
      key,
      auth: env.ANTHROPIC_AUTH_TOKEN ? 'bearer' : env.ANTHROPIC_API_KEY ? 'x' : null,
      model: env.ANTHROPIC_MODEL || (/^\*=(.+)$/.exec(profile.models || '') || [])[1] || '',
      smallModel: env.ANTHROPIC_DEFAULT_HAIKU_MODEL || '',
    };
  }

  function envFor({ baseUrl, key, auth, model, smallModel }, keep = {}) {
    const env = { ...keep };
    for (const k of ['ANTHROPIC_BASE_URL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'CLAUDE_CODE_OAUTH_TOKEN']) delete env[k];
    if (baseUrl !== ANTHROPIC_URL) env.ANTHROPIC_BASE_URL = baseUrl;
    env[auth === 'bearer' ? 'ANTHROPIC_AUTH_TOKEN' : 'ANTHROPIC_API_KEY'] = key;
    if (model) env.ANTHROPIC_MODEL = model;
    if (smallModel) env.ANTHROPIC_DEFAULT_HAIKU_MODEL = smallModel;
    return env;
  }


  // ---------- the ready providers (src/providers/presets.json) ----------
  const hostOf = (preset) => new URL(preset.keyPage).hostname.replace(/^www\./, '');
  const refusedWords = (preset) => `${preset.label} refused the key. Check it at ${hostOf(preset)} and paste it again.`;
  const silentWords = (preset) => `${preset.label} does not answer from here.`;
  // Key or address: an address that does not answer now is said plainly, and can still be saved (Save anyway).
  const deadWords = (baseUrl, then) => `${new URL(baseUrl).host} does not answer from this computer. Check the address, or ${then}.`;
  /** The row a page named, only one that has an address of its own (OpenAI goes through the gateway). */
  function presetOf(id) {
    const preset = typeof id === 'string' ? getPreset(id) : null;
    if (!preset || !preset.address) throw fail(400, 'That ready provider is not one this page can add with a key.');
    return preset;
  }
  // Where a provider stands in Auto mode's order: Claude sign-ins, then plan keys, then gateways, then keys billed per use.
  const autoRank = (p) => (p.kind === 'login' || p.kind === 'subscription' ? 0 : p.paid === true ? 3 : p.billing === 'plan' ? 1 : 2);
  /** Put `name` into the order at its rank's place, the others where they were; returns the order. */
  function placeInOrder(name) {
    const order = (auto.getAutoSwitch().order || []).filter((n) => n !== name);
    const mine = autoRank(readProfile(name));
    let at = 0;
    order.forEach((n, i) => {
      const p = readProfile(n);
      if (p && autoRank(p) <= mine) at = i + 1;
    });
    order.splice(at, 0, name);
    auto.setAutoSwitch({ order });
    return order;
  }

  function ownInfo() {
    const o = ownEndpoint();
    return o ? { words: ownEndpointWords(o), where: o.where, local: o.local, file: o.file, lines: o.lines, stamp: o.stamp, hasKey: o.hasKey } : null;
  }

  /**
   * Only the owner may change a file of the coding tool's: on this dashboard's own page, or on the page of a main
   * computer of his (one this computer joined or that added it), relayed with its page mark (workspace/whomay.mjs).
   * Never Tia's door, never a token without the mark.
   */
  async function ownerPress(req) {
    if (!ctx.caller || ctx.caller(req) === 'page') return;
    try {
      const tokenId = opts.tokenId || (await import('../machines/index.mjs')).tokenIdOf;
      await ownerPageOnly({ ...req, headers: req.headers || {} }, ctx, "A change of the coding tool's settings file", { tokenId });
    } catch (e) {
      throw fail(403, e.message || "Only you, on your own dashboard page, may change the coding tool's settings file");
    }
  }

  function pageOnly(req) {
    if (ctx.caller && ctx.caller(req) !== 'page') throw fail(403, "Only you, on this computer's own dashboard page, may do this");
  }

  const accountOr404 = (m) => {
    const name = decodeURIComponent(m[1]);
    const p = validName(name) ? readProfile(name) : null;
    if (!p) throw fail(404, 'There is no such provider');
    return p;
  };

  /**
   * The existing provider a "sign in again" is for: it must exist and be one that signs in. An API key is not a
   * sign-in (it is changed where the key was entered). The full profile, for the server only.
   */
  function signinProvider(rawName) {
    const name = typeof rawName === 'string' ? rawName.trim() : '';
    if (!name) throw fail(400, 'Say which provider to sign in again: { mode: "signin", name }');
    if (!validName(name)) throw fail(400, `"${name.slice(0, 40)}" is not a provider's short name`);
    const prof = readProfile(name);
    if (!prof) throw fail(404, `There is no provider called "${name}"`);
    if (KEYED.includes(prof.kind)) throw fail(409, `"${name}" uses an API key, not a sign-in: there is nothing to sign in to`);
    if (prof.kind === 'chatgpt') {
      throw fail(409, codexOffered() ? `"${name}" is Codex's own sign-in: Sign in on its page, or hoprig codex login in a terminal` : `"${name}" is a sign-in this version of Hoprig cannot use`);
    }
    return prof;
  }

  function signinState() {
    const more = lastCancelled ? { cancelled: lastCancelled } : {};
    if (flow && flow.state !== 'closed') return { state: flow.state, url: flow.url, name: flow.name, label: flow.label, mode: flow.mode, id: flow.id, boot, ...more };
    const error = (flow && flow.error) || lastFlowError;
    return error ? { state: 'error', error, boot, ...more } : { state: 'none', boot, ...more };
  }

  // Whether the gateway Hoprig sets up can answer the providers that go through it: 'install' (its copy was removed),
  // 'account' (it holds no account that is turned on), else null. A stopped gateway is not asked (the first session on
  // such a provider starts it): what was read while it ran still holds. An answer that does not come says nothing.
  // The list waits at most QUICK_MS for the answer: a gateway that hangs answers the next list (one question at a time).
  const accountsOn = opts.gatewayAccounts || (async (g) => (await callGateway('GET', '/api/providers', { port: Number(g.gateway.port()), folder: dataFolder(), deps: { timeoutMs: 3000 } })).accounts.filter((a) => a.on).length);
  const QUICK_MS = 300;
  // gateway id → accounts turned on, as last read while it ran. Kept in <state>/gateway-accounts.json too (CHK-P4), so a
  // restarted dashboard says the same of a gateway that is stopped: { [id]: { on, at } }, nothing else of the gateway.
  const knownFile = () => path.join(stateDir(), 'gateway-accounts.json');
  const knownOn = new Map((() => {
    try {
      const j = JSON.parse(fs.readFileSync(knownFile(), 'utf8'));
      return Object.entries(j && typeof j === 'object' && !Array.isArray(j) ? j : {}).filter(([, v]) => v && Number.isInteger(v.on) && v.on >= 0).map(([id, v]) => [id, v.on]);
    } catch {
      return [];
    }
  })());
  const keepKnown = () => {
    try {
      fs.mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
      const tmp = `${knownFile()}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries([...knownOn].map(([id, n]) => [id, { on: n, at: now() }]))) + '\n', { mode: 0o600 });
      replaceFile(tmp, knownFile());
    } catch {
      /* only what the row says after a restart */
    }
  };
  const asking = new Map(); // gateway id → the question under way
  async function needsOf(g) {
    const s = await Promise.resolve(g.status({ version: false })).catch(() => null);
    if (!s) return null;
    if (!s.installed) return 'install';
    if (s.running) {
      if (!asking.has(g.id)) {
        const q = Promise.resolve().then(() => accountsOn(g)).then((n) => { if (knownOn.get(g.id) !== n) { knownOn.set(g.id, n); keepKnown(); } }, () => { if (knownOn.delete(g.id)) keepKnown(); }).finally(() => asking.delete(g.id));
        asking.set(g.id, q);
      }
      let t;
      await Promise.race([asking.get(g.id), new Promise((r) => { t = setTimeout(r, QUICK_MS); })]);
      clearTimeout(t);
    }
    return knownOn.get(g.id) === 0 ? 'account' : null;
  }

  async function list() {
    // Providers that use another computer's gateway: whether that computer answers (src/gateway).
    const remote = opts.remote ? await opts.remote().catch(() => new Map()) : new Map();
    const st = await ctx.state();
    const order = auto.getAutoSwitch().order || [];
    const gws = gateways();
    // A Codex sign-in: whether Codex is signed in on this computer (null: Codex is not installed or does not say).
    const all = listProfiles();
    const needs = new Map();
    for (const g of gws.filter((x) => hasSetUp(x) && all.some((p) => gatewayOfPrerun(p.prerun, gws) === x))) needs.set(g.id, await needsOf(g));
    // The default provider of a new session passes over one its gateway cannot answer (src/defaultprovider.mjs).
    noteGatewayNeeds(Object.fromEntries(all.map((p) => [p.name, needs.get(gatewayOfPrerun(p.prerun, gws)?.id) || null])));
    // Whether this computer has linked computers of the owner's own to share with (src/hubprov): the page shows its one switch then.
    const sharesWith = loadMachines().some((m) => m.own !== false);
    const codexIn = codexOffered() && all.some((p) => p.kind === 'chatgpt') ? await (opts.codexSignedIn || codexSignedIn)().catch(() => null) : null;
    return all.map((p) => {
      const s = st.profiles.find((x) => x.name === p.name) || {};
      const k = stored(p, { loose: true });
      const tools = offered(servesTools(p));
      let host = '';
      try {
        host = KEYED.includes(p.kind) ? new URL(k.baseUrl).host : '';
      } catch {
        /* bad address in the file */
      }
      return {
        name: p.name, label: p.label, kind: p.kind, paid: p.paid === true || billedLogin(p), billing: p.billing || '', host, model: KEYED.includes(p.kind) ? k.model : '', smallModel: p.kind === 'api' ? k.smallModel : '',
        tools, api: p.api || [], ...(tools.length ? {} : { unusable: true }), ...(ownFolder(p) ? { ownFolder: true } : {}),
        viaGateway: ((g) => (g ? { id: g.id, title: g.title } : null))(gatewayOfPrerun(p.prerun, gws)),
        ...((n) => (n ? { gatewayNeeds: n } : {}))(needs.get(gatewayOfPrerun(p.prerun, gws)?.id)),
        ...oldVia(gws, gatewayOfPrerun(p.prerun, gws)),
        // Its PRERUN starts a gateway that is not there any more: every session on it would end at the start.
        // notLoaded: config.json still holds it, but it was not loaded, and why (Settings → Add-ons says the same).
        ...((id) => (id ? { gatewayGone: { id, ...((why) => (why ? { notLoaded: why } : {}))(notLoadedReason(id)) } } : {}))(goneGatewayOf(p.prerun, gws)),
        remote: remote.has(p.name) ? (({ computer, title, state, text }) => ({ computer, title: title || null, state, text }))(remote.get(p.name)) : null,
        // A row of the hub's (a provider of the main computer, src/hubprov): the muted word hub, and for its subscription
        // the sign-in on this computer. On the hub itself, `keep`: whether the owner keeps this one to this computer.
        ...(p.hub ? { hub: true, hubLabel: p.hubLabel || '', ...(p.hubOffline ? { hubOffline: true } : {}), ...(p.signinHere ? { signinHere: true } : {}) } : {}),
        ...(!p.hub && sharesWith && relayable(p) ? { kept: isKept(p.name) } : {}),
        limited: s.limited || null, usage: s.usage || null, inUse: s.inUse || 0, inAuto: order.includes(p.name),
        // providers that sign in: is the sign-in there, its plan, and whether that plan reports usage at all
        ...('signedIn' in s ? { signedIn: s.signedIn, plan: s.plan ?? null, usageReported: s.usageReported ?? null, ...(s.signedOut ? { signedOut: true } : {}), ...(s.signinRefused ? { signinRefused: s.signinRefused } : {}) } : {}),
        // Codex's own sign-in, while Codex is offered (else the file is from a version that offered it: `unusable`).
        ...(p.kind === 'chatgpt' && tools.length ? { signedIn: codexIn } : {}),
      };
    });
  }

  const routes = [
    ['GET', /^\/api\/accounts$/, async () => {
      // The gateways on this computer, for "Other providers": what each says on the page, its state and its defaults.
      const gws = (await Promise.all(gateways().map(async (g) => {
        try {
          const p = g.profile();
          return {
            id: g.id, title: g.title, words: g.words, page: g.page ? g.page() : null, installable: g.installable !== false, setup: hasSetUp(g),
            ...(await g.status()), defaults: { name: freeName(p.name), label: numberedLabel(p.label, p.name, freeName(p.name)), baseUrl: p.env.ANTHROPIC_BASE_URL },
          };
        } catch {
          return null;
        }
      }))).filter(Boolean);
      // The same, under the old names an open page of an older version reads (gateways.mjs SHIPPED oldNames).
      const old = {};
      const oldDefaults = {};
      for (const g of gateways().filter((x) => x.oldNames)) {
        const e = gws.find((x) => x.id === g.id);
        old[g.oldNames.state] = e ? (({ id, title, words, page, installable, setup, defaults, ...st }) => ({ ...st, baseUrl: defaults.baseUrl }))(e) : null;
        if (e) oldDefaults[g.oldNames.state] = { ...e.defaults };
      }
      return {
        accounts: await list(),
        presets: publicPresets(),
        limitsReadAt: limits.lastAt(),
        // The hub's one switch (More fold of the page): only where another computer of his own is linked.
        ...(loadMachines().some((m) => m.own !== false) ? { hubShare: { on: sharing() } } : {}),
        // Auto mode's "Also use pay-per-use providers": a provider's page says before a press what "Use in Auto mode"
        // turns on with it.
        payPerUse: auto.getAutoSwitch().payPerUse === true,
        defaults: {
          subscription: { name: freeName('sub'), label: '' },
          api: { name: freeName('claude-api'), label: numberedLabel('Claude API', 'claude-api', freeName('claude-api')), baseUrl: ANTHROPIC_URL },
          ...oldDefaults,
          openai: { name: freeName('openai'), label: numberedLabel('OpenAI API', 'openai', freeName('openai')), baseUrl: OPENAI_URL },
          ...(codexOffered() ? { codex: { name: freeName('chatgpt'), label: numberedLabel('Codex sign-in', 'chatgpt', freeName('chatgpt')) } } : {}),
        },
        ...old,
        gateways: gws,
        // The loopback names the owner is signed in under: a gateway's page link takes another (web/gateways.js).
        signedIn: typeof ctx.signedInHosts === 'function' ? ctx.signedInHosts() : [],
        signin: signinState(),
        // An address in Claude Code's own settings file, which wins over every profile: what it is and the lines a
        // press would take out (a key's value never: ownsettings.mjs).
        ownEndpoint: ownInfo(),
        // After a press: where the copy of the file as it was is kept, so the page can show it and put it back.
        ownBackup: lastBackup(),
      };
    }],
    // The owner's press, on this dashboard's own page only (not another computer's token, not Tia): take the shown
    // lines out of Claude Code's settings file, a backup beside it first.
    ['POST', /^\/api\/accounts\/own-endpoint\/remove$/, async (req) => {
      await ownerPress(req);
      const b = await ctx.readJson(req);
      const r = removeOwnEndpoint({ stamp: typeof b.stamp === 'string' ? b.stamp : '' });
      if (!r.ok) throw fail(409, r.why);
      return { ok: true, backup: r.backup, removed: r.removed };
    }],
    // The way back after a press: the backup becomes the settings file again (the file as it is now kept beside it).
    ['POST', /^\/api\/accounts\/own-endpoint\/restore$/, async (req) => {
      await ownerPress(req);
      const b = await ctx.readJson(req);
      const r = restoreBackup({ name: typeof b.name === 'string' ? b.name : '', stamp: typeof b.stamp === 'string' ? b.stamp : '' });
      if (!r.ok) throw fail(409, r.why);
      return { ok: true };
    }],
    // "Take it over": that gateway becomes a provider of its own (its key read here, from that file, into a profile
    // file as every key is kept), then the lines go out of the file as above. The key is never in the answer.
    ['POST', /^\/api\/accounts\/own-endpoint\/takeover$/, async (req) => {
      await ownerPress(req);
      const b = await ctx.readJson(req);
      const o = ownEndpoint();
      if (!o || o.stamp !== b.stamp) throw fail(409, 'The settings file changed since it was shown. Look at it again, then press once more.');
      const sec = ownGatewaySecret();
      if (!sec) throw fail(400, 'The settings file has an address but no key for it: add that gateway with "Add provider" instead.');
      let baseUrl;
      try {
        baseUrl = cleanBaseUrl(sec.baseUrl);
      } catch {
        throw fail(400, 'The address in the settings file is not one a provider can use.');
      }
      const name = cleanNewName(b.name, freeName('gateway'));
      const label = cleanLabel(b.label, 'Gateway on this computer');
      const model = (v) => (MODEL_RE.test(v) ? v : '');
      writeProfile(name, { label, env: envFor({ baseUrl, key: sec.key, auth: sec.auth, model: model(sec.model), smallModel: model(sec.smallModel) }) });
      const r = removeOwnEndpoint({ stamp: o.stamp });
      if (!r.ok) {
        deleteProfile(name); // all or nothing: the file still decides, so the new provider would only mislead
        throw fail(409, r.why);
      }
      return { ok: true, name, backup: r.backup, removed: r.removed };
    }],
    ['POST', /^\/api\/accounts\/probe$/, async (req) => {
      const b = await ctx.readJson(req);
      limit(req);
      let baseUrl;
      let key;
      let account = null;
      let preset = null;
      if (b.account !== undefined) {
        const p = validName(b.account) ? readProfile(b.account) : null;
        if (!p || !KEYED.includes(p.kind)) throw fail(404, 'There is no such API provider');
        ({ baseUrl, key } = stored(p));
        if (!key) throw fail(400, 'This provider has no key stored');
        account = p.name;
      } else if (b.preset !== undefined) {
        // A ready row: its own address, never the page's, so a key goes only where the row says.
        preset = presetOf(b.preset);
        baseUrl = cleanBaseUrl(preset.address);
        key = cleanKey(b.key);
      } else {
        baseUrl = cleanBaseUrl(b.baseUrl);
        key = cleanKey(b.key);
      }
      const openai = account ? readProfile(account).kind === 'openai' : b.via === 'openai';
      let prefer = openai ? 'bearer' : preset ? preset.auth : 'x';
      if (account) prefer = stored(readProfile(account)).auth || prefer; // the header the account already uses first
      let r;
      try {
        r = await listModels(fetchImpl, baseUrl, key, prefer);
      } catch (e) {
        if (preset && e.status === 400) throw fail(400, refusedWords(preset));
        if (preset && e.status === 502) throw fail(502, silentWords(preset));
        if (preset || account || e.status !== 502) throw e;
        r = { auth: null, models: null, unreachable: deadWords(baseUrl, 'type the model and save it anyway') };
      }
      const id = crypto.randomBytes(12).toString('base64url');
      for (const [k, v] of probes) if (now() - v.at > PROBE_TTL_MS) probes.delete(k);
      probes.set(id, { baseUrl, key, auth: r.auth || (preset ? preset.auth : null), at: now(), account, openai, preset: preset ? preset.id : null });
      return {
        probe: id, auth: r.auth === 'bearer' ? 'Authorization: Bearer' : r.auth === 'x' ? 'x-api-key' : null, models: r.models, note: r.note, baseUrl,
        ...(r.unreachable ? { unreachable: r.unreachable } : {}),
        ...(preset ? { pick: pickModels(preset, r.models) } : {}),
      };
    }],
    ['POST', /^\/api\/accounts\/test$/, async (req) => {
      const b = await ctx.readJson(req);
      limit(req);
      const p = probeOf(b.probe);
      const model = cleanModel(b.model);
      if (p.openai) {
        // An OpenAI-compatible key: the APIs Codex and OpenCode use (Claude's is not asked for).
        const r = await probeShapes(fetchImpl, p.baseUrl, p.key, 'bearer', model, { only: ['responses', 'chat'] });
        if (r.ok) p.shapes = r.shapes;
        return r.ok ? { ok: true } : { ok: false, error: r.error };
      }
      const r = await testModel(fetchImpl, p.baseUrl, p.key, p.auth, model);
      if (r.ok) p.auth = r.auth;
      if (!r.ok && p.preset) {
        const row = getPreset(p.preset);
        if (/^The key was refused/.test(r.error)) return { ok: false, error: refusedWords(row) };
        if (/^Cannot reach/.test(r.error)) return { ok: false, error: silentWords(row) };
      }
      if (!r.ok && /^Cannot reach/.test(r.error)) return { ok: false, error: deadWords(p.baseUrl, 'save it anyway') };
      return r.ok ? { ok: true } : { ok: false, error: r.error };
    }],
    ['POST', /^\/api\/accounts\/save$/, async (req) => {
      const b = await ctx.readJson(req);
      const p = probeOf(b.probe);
      if (p.account) throw fail(400, 'Use "Change model" for a provider that exists');
      const model = cleanModel(b.model, { optional: true });
      if (p.openai) {
        const name = cleanNewName(b.name, freeName('openai'));
        const label = cleanLabel(b.label, numberedLabel('OpenAI API', 'openai', name));
        const env = { OPENAI_API_KEY: p.key, ...(p.baseUrl !== OPENAI_URL ? { OPENAI_BASE_URL: p.baseUrl } : {}) };
        writeProfile(name, { label, models: model ? `*=${model}` : '', api: p.shapes || [], env });
        probes.delete(b.probe);
        return { ok: true, name };
      }
      if (p.preset) {
        // A ready row: its own words, address and billing. Billing is the row's, or the person's word where the row asks.
        const row = presetOf(p.preset);
        const billing = billingFor(row, b.billing);
        const name = cleanNewName(b.name, freeName(row.id));
        const label = cleanLabel(b.label, numberedLabel(row.label, row.id, name));
        const smallModel = cleanModel(b.smallModel, { optional: true });
        const made = writeProfile(name, { label, billing, models: model ? `*=${model}` : '', env: envFor({ ...p, auth: p.auth || row.auth, model, smallModel }) });
        probes.delete(b.probe);
        firstCheck(made, { fetchImpl, now });
        // Plan keys join Auto mode at once; a key billed per use only when pay-per-use is already on: this press never turns it on.
        const autoOn = made.paid !== true || auto.getAutoSwitch().payPerUse === true;
        if (autoOn) placeInOrder(name);
        return { ok: true, name, label, billing, paid: made.paid === true, autoOn, needsAllow: !autoOn };
      }
      // `via`: a gateway's id (0.2.6 sent the shipped one's the same way), else Claude's API itself.
      const gw = gatewayOf(b.via);
      const prof = gw ? gw.profile() : null;
      const name = cleanNewName(b.name, prof ? freeName(prof.name) : freeName('claude-api'));
      const label = cleanLabel(b.label, prof ? numberedLabel(prof.label, prof.name, name) : numberedLabel('Claude API', 'claude-api', name));
      const smallModel = cleanModel(b.smallModel, { optional: true });
      const prerun = prof ? prof.prerun : '';
      const made = writeProfile(name, { label, prerun, models: model ? `*=${model}` : '', env: envFor({ ...p, auth: p.auth || 'x', model, smallModel }) });
      probes.delete(b.probe);
      // A gateway profile made here gets one round of the provider check by itself, in the background; never again
      // without the owner's press (providers/check.mjs).
      firstCheck(made, { fetchImpl, now });
      return { ok: true, name };
    }],
    ['POST', /^\/api\/accounts\/([^/]+)\/model$/, async (req, m) => {
      const prof = accountOr404(m);
      const b = await ctx.readJson(req);
      const p = probeOf(b.probe);
      if (p.account !== prof.name) throw fail(400, 'That check belongs to another provider');
      const model = cleanModel(b.model);
      const smallModel = cleanModel(b.smallModel, { optional: true });
      if (prof.kind === 'openai') writeProfile(prof.name, { ...metaOf(prof), models: `*=${model}`, env: prof.env });
      else writeProfile(prof.name, { ...metaOf(prof), models: `*=${model}`, env: envFor({ ...p, auth: p.auth || stored(prof).auth || 'x', model, smallModel }, prof.env) });
      return { ok: true };
    }],
    ['POST', /^\/api\/accounts\/([^/]+)\/label$/, async (req, m) => {
      const prof = accountOr404(m);
      const b = await ctx.readJson(req);
      writeProfile(prof.name, { ...metaOf(prof), label: cleanLabel(b.label, prof.label), env: prof.env });
      return { ok: true };
    }],
    ['POST', /^\/api\/accounts\/([^/]+)\/test$/, async (req, m) => {
      // "Test": which API shapes the provider answers, saved as its API= line (servesTools reads it).
      const prof = accountOr404(m);
      await ctx.readJson(req);
      if (!KEYED.includes(prof.kind)) throw fail(409, `"${prof.label}" signs in: there is no API address to test`);
      limit(req);
      const k = stored(prof);
      if (!k.key) throw fail(400, 'This provider has no key stored');
      // LBL-51: a gateway on this computer that is stopped is started first, as the provider's first session does (its
      // PRERUN); a start that fails is said as that, not as an address that does not answer.
      const g = gatewayOfPrerun(prof.prerun, gateways());
      const gs = g && typeof g.start === 'function' ? await Promise.resolve(g.status({ version: false })).catch(() => null) : null;
      if (gs && gs.installed && !gs.running) {
        const st = await Promise.resolve(g.start()).catch((e) => ({ ok: false, error: e.message }));
        if (!st || !st.ok) return { ok: false, shapes: [], unsure: [], tools: offered(servesTools(prof)), error: `${g.title} is stopped and did not start${st && st.error ? ` (${scrub(String(st.error)).replace(/\.$/, '')})` : ''}. Start it on Providers → ${g.title}, then Test again.` };
      }
      let model = k.model;
      if (!model) {
        const l = await listModels(fetchImpl, k.baseUrl, k.key, k.auth || 'bearer');
        model = (l.models || [])[0]?.id || '';
      }
      if (!model) throw fail(400, 'Pick the model this provider uses first (Change model)');
      const r = await probeShapes(fetchImpl, k.baseUrl, k.key, k.auth || 'x', model);
      if (!r.ok) return { ok: false, shapes: r.shapes, unsure: r.unsure, tools: offered(servesTools(prof)), error: r.error };
      const now = readProfile(prof.name);
      const api = shapesAfterTest(knownShapes(now), r);
      writeProfile(prof.name, { ...metaOf(now), api, env: now.env });
      const kept = api.filter((x) => !r.shapes.includes(x));
      return { ok: true, shapes: api, kept, tools: offered(servesTools(readProfile(prof.name))) };
    }],
    ['POST', /^\/api\/accounts\/codex-signin$/, async (req) => {
      // The ChatGPT account Codex keeps itself: no key here; Codex signs in with `codex login` in a terminal.
      if (!codexOffered()) throw fail(404, 'Codex is not part of this version of Hoprig.');
      const b = await ctx.readJson(req);
      const name = cleanNewName(b.name, freeName('chatgpt'));
      const label = cleanLabel(b.label, numberedLabel('Codex sign-in', 'chatgpt', name));
      writeProfile(name, { label, signin: 'codex' });
      return { ok: true, name };
    }],
    ['POST', /^\/api\/accounts\/([^/]+)\/auto$/, async (req, m) => {
      const prof = accountOr404(m);
      const b = await ctx.readJson(req);
      const before = auto.getAutoSwitch();
      const order = (before.order || []).filter((n) => n !== prof.name);
      if (b.on === true) order.push(prof.name);
      const after = auto.setAutoSwitch({ order });
      // A provider billed by use new to the order turns "Also use pay-per-use providers" on (autoswitch.mjs): the page
      // says so in its toast, as its switch's help said before the press.
      return { ok: true, order, payPerUse: after.payPerUse === true, payPerUseTurnedOn: before.payPerUse !== true && after.payPerUse === true };
    }],
    ['POST', /^\/api\/accounts\/([^/]+)\/delete$/, async (req, m) => {
      const prof = accountOr404(m);
      await ctx.readJson(req);
      // Another computer's gateway: its key there is given up, so that provider cannot be put back as it was.
      const gaveUp = opts.removing ? (await opts.removing(prof)) === true : false;
      const own = readOwnProfile(prof.name);
      let place = -1;
      const gone = deleteProfile(prof.name);
      try {
        const a = auto.getAutoSwitch();
        place = (a.order || []).indexOf(prof.name);
        if (place >= 0) auto.setAutoSwitch({ order: a.order.filter((n) => n !== prof.name) });
        auto.clearLimited(prof.name);
      } catch {
        /* nothing recorded */
      }
      try {
        if (gone) forgetProvider(prof.name); // Tia's lists name it no more (a hub row is no file: nothing was removed)
      } catch {
        /* her settings cannot be written now: the next start forgets it */
      }
      if (!own || gaveUp) return { ok: true };
      for (const [k, v] of removed) if (now() - v.at > UNDO_MS) removed.delete(k);
      const undo = crypto.randomBytes(12).toString('base64url');
      removed.set(undo, { profile: own, place, at: now() });
      return { ok: true, undo };
    }],
    // Remove's Undo: the provider comes back as it was (its file, its name, its place in Auto mode's order), once.
    ['POST', /^\/api\/accounts\/([^/]+)\/put-back$/, async (req, m) => {
      const b = await ctx.readJson(req);
      const name = decodeURIComponent(m[1]);
      const u = typeof b.undo === 'string' ? removed.get(b.undo) : null;
      if (!u || u.profile.name !== name || now() - u.at > UNDO_MS) throw fail(404, 'This provider can no longer be put back: add it again');
      removed.delete(b.undo);
      if (readProfile(name)) throw fail(409, `There is already a provider called "${name}"`);
      const p = u.profile;
      writeProfile(name, { ...metaOf(p), env: p.env });
      try {
        const a = auto.getAutoSwitch();
        // A provider billed by use goes back into the order only while pay-per-use is on: putting it back never turns that on.
        if (u.place >= 0 && !(a.order || []).includes(name) && (a.payPerUse === true || !(p.paid === true || billedLogin(p)))) {
          const order = [...(a.order || [])];
          order.splice(Math.min(u.place, order.length), 0, name);
          auto.setAutoSwitch({ order });
        }
      } catch {
        /* the provider is back; its place is not */
      }
      return { ok: true, name, label: p.label };
    }],
    // Sign out of a provider that has its own key: this computer forgets the key (the key is not cancelled at Claude).
    ['POST', /^\/api\/accounts\/([^/]+)\/signout$/, async (req, m) => {
      pageOnly(req);
      const prof = accountOr404(m);
      await ctx.readJson(req);
      if (prof.kind !== 'subscription' || prof.hub) throw fail(400, 'Only a provider with its own Claude key is signed out here');
      const env = { ...prof.env };
      delete env.CLAUDE_CODE_OAUTH_TOKEN;
      writeProfile(prof.name, { ...metaOf(prof), signin: 'claude', env });
      clearRefused(prof.name);
      return { ok: true };
    }],
    // Read the limits now: the page's own press only (it spends this computer's keys), never Tia or another computer.
    ['POST', /^\/api\/accounts\/limits\/read$/, async (req) => {
      pageOnly(req);
      const b = await ctx.readJson(req);
      const name = b && typeof b.name === 'string' && validName(b.name) ? b.name : null;
      return limits.read({ name });
    }],
    // ---- Claude subscription ----
    ['GET', /^\/api\/accounts\/subscription$/, async () => signinState()],
    ['POST', /^\/api\/accounts\/subscription\/start$/, async (req) => {
      const b = await ctx.readJson(req);
      const mode = b.mode === undefined || b.mode === null || b.mode === '' ? 'add' : b.mode;
      if (mode !== 'add' && mode !== 'signin') throw fail(400, 'mode must be "add" (a new provider) or "signin" (sign in again for an existing one)');
      if (flow && flow.state !== 'closed') throw Object.assign(fail(409, SIGNIN_WORDS.open), { details: { code: 'signin-open' } });
      let name;
      let label;
      if (mode === 'signin') {
        // Sign in again: for a provider that exists and signs in. Its file is read again when the new sign-in is
        // there (below), so nothing is decided here that could be stale by then.
        const prof = signinProvider(b.name);
        ({ name, label } = prof);
      } else {
        name = cleanNewName(b.name, freeName('sub'));
        const n = /(\d+)$/.exec(name);
        label = cleanLabel(b.label, `Claude subscription${n ? ` ${n[1]}` : ''}`);
      }
      lastFlowError = null;
      const bin = ctx.config().claudeBin || 'claude';
      try {
        flow = new SigninFlow({ bin, name, label, mode, spawn: opts.spawn, times: opts.times });
      } catch (e) {
        throw fail(500, `Claude Code could not be started (${scrub(e.message)}). Use the terminal instead.`);
      }
      const f = flow;
      try {
        const url = await f.link();
        return { state: 'link', url, name, label, mode, id: f.id, boot };
      } catch (e) {
        if (!f.cancelled) lastFlowError = f.error; // a cancel leaves nothing open and no error: a new start goes at once
        if (flow === f) flow = null;
        throw Object.assign(e, { details: { ...(e.details || {}), boot } });
      }
    }],
    ['POST', /^\/api\/accounts\/subscription\/code$/, async (req) => {
      const b = await ctx.readJson(req);
      const code = typeof b.code === 'string' ? b.code.trim() : '';
      // `id`: the sign-in the page shows; a code for an earlier one never reaches a sign-in started since.
      const mine = typeof b.id !== 'string' || !b.id || (flow && b.id === flow.id);
      if ((!flow || !mine) && lastCancelled && typeof b.id === 'string' && b.id === lastCancelled.id) throw Object.assign(fail(409, SIGNIN_WORDS.cancelled), { details: { code: 'signin-cancelled', boot } });
      if (!flow || flow.state !== 'link' || !mine) throw Object.assign(fail(409, SIGNIN_WORDS.ended), { details: { code: 'signin-ended', boot } });
      // Not the whole code: said at once, and the same sign-in waits for the code again.
      if (!CODE_RE.test(code)) throw fail(400, SIGNIN_WORDS.partial);
      const f = flow;
      let token;
      try {
        token = await f.code(code);
      } catch (e) {
        if (f.state === 'closed' && flow === f) {
          lastFlowError = f.error;
          flow = null;
        }
        throw e;
      }
      let label = f.label;
      try {
        if (f.mode === 'signin') {
          // The provider as it is now: everything of it stays (label, PRERUN, MODELS, its other variables), only
          // the sign-in is replaced, in one atomic write. Up to here its file was never touched.
          const prof = signinProvider(f.name);
          label = prof.label;
          writeProfile(prof.name, { ...metaOf(prof), signin: '', env: { ...prof.env, CLAUDE_CODE_OAUTH_TOKEN: token } });
          newSignIn(prof.name); // the earlier sign-in's refusal, figures and wall go; the new one is read before a way back
          try { auto.clearLimited(prof.name); } catch { /* nothing recorded */ }
        } else {
          if (readProfile(f.name)) throw fail(409, `There is already a provider called "${f.name}"`);
          writeProfile(f.name, { label: f.label, env: { CLAUDE_CODE_OAUTH_TOKEN: token } });
        }
      } finally {
        token = null;
        f.close();
        flow = null;
      }
      return { state: 'done', name: f.name, label, mode: f.mode };
    }],
    ['POST', /^\/api\/accounts\/subscription\/cancel$/, async (req) => {
      const b = await ctx.readJson(req);
      // `id`: only that sign-in (a sheet closed late never ends one started since); none: whichever is open.
      if (flow && b && typeof b.id === 'string' && b.id && b.id !== flow.id) return { ok: true, cancelled: false };
      if (flow && flow.cancel()) lastCancelled = { id: flow.id, error: SIGNIN_WORDS.cancelled };
      flow = null;
      lastFlowError = null;
      return { ok: true };
    }],
  ];

  return {
    name: 'accounts',
    routes,
    close() {
      if (flow) flow.close();
      flow = null;
      probes.clear();
      limits.close(); // a read in flight: its runs and its pass-through end with the dashboard
    },
    // for tests
    _flow: () => flow,
  };
}
