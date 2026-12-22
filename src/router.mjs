// The router: what makes Auto mode seamless.
//
// Claude Code is started with ANTHROPIC_BASE_URL pointing here. Every model request it makes is answered by the
// account it runs as, and when that account answers "limit reached" the SAME request goes to an API account of
// the owner's order before Claude Code has seen anything: no error on screen, no restart, nothing to continue.
// When the account is free again, requests go back to it by themselves.
//
// How an account is used, and the one rule behind it:
//   the identity account  the subscription (or key) Claude Code itself runs as in this session (see
//                         autoIdentity): its requests pass through UNTOUCHED, with the credentials Claude Code
//                         attached. This is the documented gateway setup.
//   an API key            x-api-key: <ANTHROPIC_API_KEY>
//   a proxy / gateway     its ANTHROPIC_BASE_URL with Authorization: Bearer <ANTHROPIC_AUTH_TOKEN>
//   another subscription  NEVER from here. A subscription's token may only be used by Claude Code itself
//                         (Anthropic's terms for subscription sign-in), so the router does not attach one to a
//                         request. To continue on another subscription the launcher restarts Claude Code as that
//                         account (launch.mjs); the router only tells Claude Code "limit reached" so that happens.
// A profile may map model names for its endpoint: MODELS="claude-fable-*=claude-opus-5-5" (first match wins).
//
// It listens on 127.0.0.1 only, under a secret path (routerstate.mjs), keeps no request or answer text, and logs
// one line per request when its answer ends: which account, which status, how long, how many bytes. Per account it
// keeps how soon answers start and its refusals (routerstate.mjs noteSpeed), from the requests it passes on.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';
import path from 'node:path';
import { gatewayOfPrerun } from './addons/gateways.mjs';
import { PRIORITY_HEADER, queuedGateway } from './addons/gatewaypriority.mjs';
import { waitUpdate } from './addons/gatewaypress.mjs';
import { exitWatched } from './exitwatch.mjs';
import { billedOutOfOrder, clearLimited, getAutoSwitch, leftOutOfOrder, limitedProfiles, markLimited, unavailableProfiles, usableOrder } from './autoswitch.mjs';
import { binFile, claudeDir, stateDir } from './paths.mjs';
import { folderKey, otherState } from './ownstate.mjs';
import { ownSettingsEnv } from './codetools/ownsettings.mjs';
import { alive, portListener } from './procid.mjs';
import { listProfiles } from './profiles.mjs';
import { providerName } from './operator/detect/util.mjs';
import { choose } from './router/choose.mjs';
import { autoMode, replyProviders, routerFacts, tierOfModel } from './router/facts.mjs';
import { FIXED_RESERVE, replyEnd, waitInstead, waitWords, wallOf } from './router/rules.mjs';
import { createConversations, decide, isTurnStart, isWarm, markLifeMs, recordOf } from './router/sticky.mjs';
import { applyStep, createMendMemory, ERROR_TEXT_MAX, mendsFor, STEPS, tooLongWords } from './router/mend.mjs';
import { createMoveBook, tightest } from './router/moves.mjs';
import { rollingLog, rollLog } from './router/logroll.mjs';
import { billedLogin, clearRefused, fileTag, handoffMessage, noteRefused, tokenTag, noteSpeed, noteWall, profileUsage, wallsNow, routerAddress, routerSessions, routerSpeed, saveProfileUsage, saveRouterSessions, saveRouterSpeed, speedVerdict, usageFromHeaders } from './routerstate.mjs';
import { isSubscriptionToken } from './secretenv.mjs';
import { busyText } from './providers/table.mjs';
import { renewRouterKey } from './hubprov/rows.mjs';
import { gatewayLast } from './defaultprovider.mjs';
import { DASHBOARD_SCORE, atScore, keepOwnScore } from './server/service/oomscore.mjs';
import { inScope, scopesForChat, scopesOn, startInScope } from './server/service/scopes.mjs';
import { helperModel, helperTargets, helpersRefused, mayCarry, noteMove, notePart, parseVia, routeReader } from './router/via.mjs';

export const AUTO = 'auto';
const BODY_MAX = 128 * 1024 * 1024; // requests carry whole conversations, images included
const ERROR_BODY_MAX = 1024 * 1024;
const OAUTH_BETA = 'oauth-2025-04-20';
const HOP = new Set(['host', 'connection', 'keep-alive', 'proxy-connection', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'content-length']);

/** Anthropic's API. $HOPRIG_ANTHROPIC_URL replaces it (a company proxy; the tests). */
const anthropicBase = () => (process.env.HOPRIG_ANTHROPIC_URL || 'https://api.anthropic.com').replace(/\/+$/, '');

const isSubscription = (p) => p.kind === 'login' || p.kind === 'subscription';

/** Is this account Anthropic's own (a subscription, or a key with no other address)? The mend ladder treats it differently. */
export const isAnthropicAccount = (p) => {
  if (isSubscription(p)) return true;
  const base = String(p.env?.ANTHROPIC_BASE_URL || '').replace(/\/+$/, '');
  return !base || base === anthropicBase();
};

// The words of a refusal, for reading only (some providers compress even an error). Unpacked only up to ERROR_BODY_MAX:
// a body of a few bytes can unpack to gigabytes, and the router serves every chat.
export function errorText(raw, headers) {
  let buf = raw;
  try {
    const enc = String(headers['content-encoding'] || '').toLowerCase();
    const bound = { maxOutputLength: ERROR_BODY_MAX };
    if (enc === 'gzip') buf = zlib.gunzipSync(raw, bound);
    else if (enc === 'br') buf = zlib.brotliDecompressSync(raw, bound);
    else if (enc === 'deflate') buf = zlib.inflateSync(raw, bound);
  } catch {
    /* read it as it is */
  }
  return buf.subarray(0, ERROR_TEXT_MAX).toString('utf8');
}

/** One step of a mend applied to what would be sent ({ headers, body }): the mended inputs, or null when it takes nothing away. */
function stepOn(inputs, step, text, extras) {
  let json = null;
  try { json = JSON.parse(inputs.body.toString('utf8')); } catch { /* a body that is not JSON: only a header can be mended */ }
  const ctx = { json: json || {}, headers: { ...inputs.headers }, text, ...extras(json) };
  if (!applyStep(step, ctx)) return null;
  return { headers: ctx.headers, body: json ? Buffer.from(JSON.stringify(ctx.json)) : inputs.body };
}

/** The next mend a refusal's words ask for: { inputs, step } or null when nothing can help (only removing, ever). */
function mendOnce(inputs, applied, text, extras) {
  for (const name of mendsFor(text)) {
    for (const step of STEPS[name] || []) {
      if (applied.includes(step)) continue;
      const out = stepOn(inputs, step, text, extras);
      if (out) return { inputs: out, step };
    }
  }
  return null;
}

const WHY_LEFT = { missing: ['does not exist any more', 'do not exist any more'], tools: ['does not serve Claude Code', 'do not serve Claude Code'], billed: ['is billed by use', 'are billed by use'] };
const listed = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0]);

/**
 * Why Auto mode has nothing it may use, from the providers its order leaves out (autoswitch.mjs leftOutOfOrder, or the
 * same reasons read from the accounts list): "Auto mode has nothing it may use, because …", each provider named with
 * its own reason. null when nothing is left out (an empty order has its own sentences).
 */
export function nothingUsable(left) {
  if (!Array.isArray(left) || !left.length) return null;
  const clauses = Object.keys(WHY_LEFT).filter((k) => left.some((x) => x.why === k)).map((k, i) => {
    const names = left.filter((x) => x.why === k).map((x) => providerName(x.name, x.label));
    return `${listed(names)}${i ? '' : ' in its order'} ${WHY_LEFT[k][names.length > 1 ? 1 : 0]}${k === 'billed' ? ' and "Also use pay-per-use providers" is off' : ''}`;
  });
  return `Auto mode has nothing it may use, because ${clauses.length > 1 ? `${clauses.slice(0, -1).join(', ')}, and ${clauses.at(-1)}` : clauses[0]}`;
}

/** The reason and what to do (Tia's chat and a Work run say it after their own start). null when nothing is left out. */
export function nothingUsableWhy(left) {
  const why = nothingUsable(left);
  if (!why) return null;
  const todo = left.some((x) => x.why === 'billed')
    ? 'turn that switch on on the Providers page, or put a subscription into the order'
    : 'put a provider that serves Claude Code into the order on the Providers page, or run: hoprig auto order <provider> <provider>';
  return `${why}: ${todo}`;
}

/** The router's 503 and the start's line for it. null when nothing is left out. */
export function nothingUsableLine(left) {
  const why = nothingUsableWhy(left);
  return why ? `hoprig: ${why}.` : null;
}

/**
 * The account Claude Code should run as in an Auto session: the first subscription of the order that is not at
 * its limit (and not in `unusable`, e.g. a stored login that has expired), else the first subscription, else the
 * first account, a provider its gateway cannot answer now last of all (gatewayLast). Returns the profile or null.
 */
export function autoIdentity(order, profiles, limited = {}, unusable = []) {
  const inOrder = gatewayLast(order).map((n) => profiles.find((p) => p.name === n)).filter((p) => p && !unusable.includes(p.name));
  const subs = inOrder.filter(isSubscription);
  return subs.find((p) => !(p.name in limited)) || subs[0] || inOrder[0] || null;
}

/**
 * autoIdentity where Hoprig chooses (autoSwitch.mode "choose"): the provider choose() names for work that starts now,
 * over the providers of the order that are not in `unusable`; with My order, or when choose() names nobody, exactly
 * autoIdentity. `model` (optional) is the model the work asks for: a provider that cannot serve its level is not chosen.
 */
export function autoIdentityChosen(order, profiles, limited = {}, unusable = [], { mode = autoMode(), now = Date.now(), model = '' } = {}) {
  const plain = autoIdentity(order, profiles, limited, unusable);
  if (mode !== 'choose') return plain;
  const list = gatewayLast(order).map((n) => profiles.find((p) => p.name === n)).filter((p) => p && !unusable.includes(p.name));
  if (!list.length) return plain;
  const r = choose(routerFacts(list, { now, limited, model, isAnthropic: isAnthropicAccount, mapModel }), { tier: tierOfModel(model), paidOn: getAutoSwitch().payPerUse, byClaudeCode: true });
  if (r.fallback) return list.find((p) => p.name === r.fallback.id) || plain; // every provider under the reserve: the first of the order
  // A lower tier comes only from his order when no Claude provider can take the work (choose() says so in its sentence).
  return (r.chosen && list.find((p) => p.name === r.chosen.id)) || plain;
}

/**
 * What to do with one model request: { next: the account to try now, or null; handoff: a subscription Claude
 * Code should be restarted as, or null }. `limited` are the accounts at their limit, `tried` those that already
 * refused this request.
 *
 * The router itself can use the identity account (pass-through) and API accounts (their own keys). Another
 * subscription can only be used by restarting Claude Code as it, and that is asked for only when the identity
 * cannot serve: a session is never interrupted just because a more preferred subscription is free again (the
 * launcher moves it back between replies).
 */
export function pick(order, profiles, identity, limited, tried = new Set()) {
  const inOrder = order.map((n) => profiles.find((p) => p.name === n)).filter(Boolean);
  if (!inOrder.some((p) => p.name === identity.name)) inOrder.unshift(identity); // an identity outside the order still serves itself
  const free = (p) => !(p.name in limited) && !tried.has(p.name);
  const usable = inOrder.filter((p) => free(p) && (p.name === identity.name || p.kind === 'api'));
  if (free(identity)) return { next: usable[0], handoff: null };
  const otherSub = inOrder.find((p) => free(p) && isSubscription(p) && p.name !== identity.name);
  if (otherSub && (!usable.length || inOrder.indexOf(otherSub) < inOrder.indexOf(usable[0]))) return { next: null, handoff: otherSub.name };
  return { next: usable[0] || null, handoff: null };
}

/**
 * `pick` for a conversation that stays (src/router/sticky.mjs): the same accounts may take the request, but the one the
 * conversation is on keeps it inside a loop of tool calls, and the first of the order takes it back only at a turn start.
 * `sticky`: { mode, current, turnStart, warm, choose(profiles, running) } ('choose' is asked only in the mode where
 * Hoprig chooses). Without `sticky` it is `pick`. Returns { next, handoff, rule }.
 */
export function pickFor(order, profiles, identity, limited, tried = new Set(), sticky = null) {
  if (!sticky) return pick(order, profiles, identity, limited, tried);
  const inOrder = order.map((n) => profiles.find((p) => p.name === n)).filter(Boolean);
  if (!inOrder.some((p) => p.name === identity.name)) inOrder.unshift(identity);
  const free = (p) => !(p.name in limited) && !tried.has(p.name);
  // The router itself serves the identity and the API accounts; another subscription only by a restart of Claude Code
  // (a hand-off), which is asked for only when the identity cannot serve.
  const may = (p) => free(p) && (p.name === identity.name || p.kind === 'api' || (!free(identity) && isSubscription(p)));
  let names = inOrder.filter(may);
  if (sticky.turnStart) {
    // At a reply's end (this turn's first request) the rules of design E speak first (src/router/rules.mjs): R1, the wall
    // ahead, and R2, money. A move to another subscription is the launcher's or the chat's (a restart); here only what
    // the router serves itself.
    const r = sticky.replyEnd ? sticky.replyEnd(names.map((p) => p.name)) : null;
    const hit = r && names.find((p) => p.name === r.to);
    if (hit && !(isSubscription(hit) && hit.name !== identity.name)) return { next: hit, handoff: null, rule: r.rule, reason: r.reason };
    // No way back onto a provider at its wall while another can take the turn.
    const walled = sticky.walled ? sticky.walled(names.map((p) => p.name)) : null;
    if (walled && walled.size && names.some((p) => !walled.has(p.name))) names = names.filter((p) => !walled.has(p.name));
  }
  const d = decide({
    mode: sticky.mode, order: names.map((p) => p.name), current: sticky.current, turnStart: sticky.turnStart, warm: sticky.warm,
    choose: (running) => sticky.choose(names, running),
  });
  const to = names.find((p) => p.name === d.to);
  if (!to) return { next: null, handoff: null, rule: d.rule };
  if (isSubscription(to) && to.name !== identity.name) return { next: null, handoff: to.name, rule: d.rule };
  return { next: to, handoff: null, rule: d.rule, ...(d.lower ? { lower: d.sentence } : {}) };
}

const glob = (pattern) => new RegExp(`^${pattern.split('*').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);

/** The model name to send to `profile`'s endpoint for a request that asks for `model`. */
export function mapModel(model, profile) {
  if (typeof model !== 'string') return model;
  for (const rule of String(profile.models || '').split(',')) {
    const i = rule.indexOf('=');
    if (i < 1) continue;
    const from = rule.slice(0, i).trim();
    const to = rule.slice(i + 1).trim();
    if (from && to && glob(from).test(model)) return to;
  }
  return model;
}

const betaList = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);

// What Claude Code itself sends for the API: kept for every provider, even when the identity's extra headers name it.
const OWN_PROTOCOL = new Set(['content-type', 'accept', 'accept-encoding', 'user-agent', 'anthropic-version', 'anthropic-beta', 'x-app']);
/** The header names of extra header lines ("Name: value", one per line), lower case. */
const headerNames = (lines) => String(lines || '').split(/\r?\n/).map((l) => l.slice(0, Math.max(0, l.indexOf(':'))).trim().toLowerCase()).filter(Boolean);

/**
 * The request to send to `profile` for what Claude Code sent us: { url, headers, body } or null when the router
 * may not use this profile (a subscription that is not the session's identity: only Claude Code itself may send
 * a subscription's token, so the router never attaches one). `identityHeaders`: the identity's own extra headers
 * (ANTHROPIC_CUSTOM_HEADERS of its file, and of Claude Code's own settings file), which Claude Code sends with every
 * request: they belong to the identity, so another provider never gets them (one may hold a key of that provider).
 */
export function upstreamRequest(profile, { isIdentity, rest, headers, body, identityHeaders = '' }) {
  if (profile.kind === 'api' && (isSubscriptionToken(profile.env.ANTHROPIC_API_KEY) || isSubscriptionToken(profile.env.ANTHROPIC_AUTH_TOKEN))) return null; // a subscription token pasted as a key: never sent
  const base = (profile.env.ANTHROPIC_BASE_URL || anthropicBase()).replace(/\/+$/, '');
  const out = {};
  for (const [k, v] of Object.entries(headers)) if (!HOP.has(k)) out[k] = v;
  if (!isIdentity) {
    for (const n of headerNames(identityHeaders)) if (!OWN_PROTOCOL.has(n) && !n.startsWith('x-stainless-') && !n.startsWith('x-claude-code-')) delete out[n];
    delete out.authorization;
    delete out['x-api-key'];
    let betas = betaList(out['anthropic-beta']);
    if (profile.env.ANTHROPIC_API_KEY) {
      out['x-api-key'] = profile.env.ANTHROPIC_API_KEY;
      betas = betas.filter((b) => b !== OAUTH_BETA);
    } else if (profile.env.ANTHROPIC_AUTH_TOKEN) {
      out.authorization = `Bearer ${profile.env.ANTHROPIC_AUTH_TOKEN}`;
      betas = betas.filter((b) => b !== OAUTH_BETA);
    } else {
      return null;
    }
    if (betas.length) out['anthropic-beta'] = betas.join(',');
    else delete out['anthropic-beta'];
  }
  let payload = body;
  if (profile.models && body.length && /json/i.test(String(headers['content-type'] || ''))) {
    try {
      const json = JSON.parse(body.toString('utf8'));
      const mapped = mapModel(json.model, profile);
      if (mapped !== json.model) payload = Buffer.from(JSON.stringify({ ...json, model: mapped }));
    } catch {
      /* not JSON after all: send as it is */
    }
  }
  out['content-length'] = String(payload.length);
  return { url: new URL(base + rest), headers: out, body: payload };
}

/**
 * What an answer means for routing: { next: try the next account?, mark: remember this account as unusable
 * until when and why (or null) }.
 */
export function judge(status, headers, now = Date.now()) {
  if (status === 429) {
    const reset = Number(headers['anthropic-ratelimit-unified-reset']);
    if (headers['anthropic-ratelimit-unified-status'] === 'rejected' && Number.isFinite(reset) && reset * 1000 > now) {
      return { next: true, mark: { until: reset * 1000, reason: 'rate_limit' } };
    }
    const retry = Number(headers['retry-after']);
    if (Number.isFinite(retry) && retry > 15) return { next: true, mark: { until: now + retry * 1000, reason: 'rate_limit' } };
    return { next: true, mark: null }; // a short burst limit: use another account for this request only
  }
  if (status === 401 || status === 403) return { next: true, mark: { until: now + 10 * 60_000, reason: 'auth' } };
  if (status === 402) return { next: true, mark: { until: now + 60 * 60_000, reason: 'billing_error' } };
  if (status === 529 || status === 502 || status === 503 || status === 504) return { next: true, mark: null };
  return { next: false, mark: null };
}

function readBody(req, max) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > max) {
        reject(Object.assign(new Error('request too large'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Send one request upstream; resolves when the answer's headers are in: { status, headers, res, sentAt } or { error }.
function send({ url, headers, body }, method, signal) {
  return new Promise((resolve) => {
    const lib = url.protocol === 'https:' ? https : http;
    const sentAt = Date.now();
    const up = lib.request(url, { method, headers, signal }, (res) => resolve({ status: res.statusCode, headers: res.headers, res, sentAt, ms: Date.now() - sentAt }));
    up.on('error', (error) => resolve({ error, ms: Date.now() - sentAt }));
    up.end(body);
  });
}

/** An answer whose body was read here (`buf`, cut at what collect keeps) goes on with the length it really has now. */
function readAnswer(answer, buf) {
  const headers = { ...answer.headers, 'content-length': String(buf.length) };
  delete headers['transfer-encoding'];
  return { ...answer, headers, res: Readable.from([buf]) };
}

// A chunk of a streamed answer that is only a keep-alive: `event: ping` frames (a gateway sends one while the answer has
// not begun) or SSE comments. Such a chunk is short; a long one holds more.
const KEEP_ALIVE = /^(?::.*|event: ?ping|data: ?\{\s*"type"\s*:\s*"ping"\s*\})$/;
const onlyKeepAlive = (c) => c.length < 512 && String(c).split('\n').every((l) => !l.trim() || KEEP_ALIVE.test(l.trim()));

async function collect(res, max) {
  const chunks = [];
  let size = 0;
  try {
    for await (const c of res) {
      size += c.length;
      if (size <= max) chunks.push(c);
    }
  } catch {
    // Its connection broke before the answer ended: Claude Code gets a 502 (createRouter's catch), as for one unreachable.
    throw Object.assign(new Error('the provider\'s connection broke before its answer ended'), { status: 502 });
  }
  return Buffer.concat(chunks);
}

/**
 * Build the router's HTTP server. `log(line)` gets one line per routed request. `state`: the state folder it serves (its
 * /__router answer names it: only the Hoprig of that folder replaces it, ensureRouter). `gone()`: true once that folder
 * is gone (routerMain); the router then answers so and ends (endGone).
 */
export function createRouter({ key = routerAddress().key, log = () => {}, version = '', gatewayOf = gatewayOfPrerun, now: clock = Date.now, probeOnly = false, updateWait = waitUpdate, state = stateDir(), gone = null } = {}) {
  const prefix = `/${key}`;
  const ownState = folderKey(state);
  const preran = new Set();
  const sessions = routerSessions();
  const convs = createConversations(); // the conversations this router serves: provider, model, last start, mark life (sticky.mjs)
  const mends = createMendMemory(clock);
  const book = createMoveBook({ log, now: clock }); // what each move cost, and the share of a window one reply takes (moves.mjs)
  const routes = routeReader(); // the route files of chats whose helpers run on another provider (router/via.mjs)
  // A short per-minute 429 (no reset, retry-after 15 s or less) pauses that provider here for 30 s (design A, A1b): not
  // marked at its limit, so nothing restarts and the page shows nothing; other providers take its requests meanwhile.
  const bursts = new Map();
  const BURST_MS = 30_000;
  const paused = () => {
    const t = clock();
    for (const [n, until] of bursts) if (until <= t) bursts.delete(n);
    return new Set(bursts.keys());
  };
  let sessionsDirty = false;
  let inflight = 0;
  const usageSeen = new Map();
  const speed = routerSpeed();
  let speedDirty = false;
  const noteAnswer = (profile, sample) => {
    speed[profile.name] = noteSpeed(speed[profile.name], sample);
    speedDirty = true;
  };

  // A profile's PRERUN (for example "start my proxy") runs once per router life, before its first use.
  // While its gateway is being updated (gatewaypress.mjs update mark), the PRERUN waits for that update to end, two
  // minutes at most: the update starts the new version itself, and the request then goes on to it. Without the wait the
  // PRERUN's own 30 seconds would end first, and the request would fail.
  async function prerun(profile, force = false) {
    if (!profile.prerun || (preran.has(profile.name) && !force)) return;
    preran.add(profile.name);
    const g = gatewayOf(profile.prerun);
    if (g?.id) await updateWait(g.id, { any: true });
    await new Promise((resolve) => {
      const child = spawn(profile.prerun, { shell: true, stdio: 'ignore', windowsHide: true });
      const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } resolve(); }, 30_000);
      child.on('exit', () => { clearTimeout(timer); resolve(); });
      child.on('error', () => { clearTimeout(timer); resolve(); });
    });
  }

  /**
   * Why a provider served by a gateway may not be passed a request now, or null: another program answers on that
   * gateway's port, and the provider's key would go to it (localgateway.mjs judges it). A gateway of the owner's own:
   * one Hoprig did not start. The shipped gateway: one that belongs to another user, or whose owner cannot be told; a
   * program of the same user is the gateway, however it was started (a service, a terminal). Its PRERUN failing says
   * the same, but a PRERUN runs once per router life.
   */
  // The judgement of a shipped gateway can start programs (lsof, netstat): kept 30 seconds per gateway and port, by
  // clock time. One the owner defined is judged every time; so is the look after a refused connection (fresh).
  const judgements = new Map();
  async function foreignGateway(profile, fresh = false) {
    const g = profile.prerun ? gatewayOf(profile.prerun) : null;
    if (!g || typeof g.answering !== 'function') return null;
    const slot = g.defined ? null : `${profile.prerun}|${profile.env?.ANTHROPIC_BASE_URL || ''}`;
    const kept = slot && !fresh ? judgements.get(slot) : null;
    let now;
    if (kept && clock() - kept.at < 30_000 && clock() >= kept.at) now = kept.now;
    else {
      now = await g.answering();
      if (slot) judgements.set(slot, { at: clock(), now });
    }
    if (!(now.up && !now.mine)) return null;
    if (now.otherUser) return `the program on the port of ${g.title} belongs to another user: Hoprig leaves it alone and sends it no key`;
    return g.defined ? `another program answers on the port of ${g.title}: Hoprig did not start it, so nothing is passed on to it` : null;
  }

  function noteUsage(profile, headers, always = false) {
    const u = usageFromHeaders(headers);
    if (!u) return;
    const sig = JSON.stringify([u.fiveHour, u.week, u.status]);
    const prev = usageSeen.get(profile.name);
    if (!always && prev && prev.sig === sig && u.at - prev.at < 60_000) return; // nothing new: spare the disk (a read always saves: its time is the news)
    usageSeen.set(profile.name, { sig, at: u.at });
    saveProfileUsage(profile.name, u);
  }

  function noteSession(req, profile) {
    const id = req.headers['x-claude-code-session-id'];
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) return;
    const old = sessions[id];
    const changed = old?.profile !== profile.name;
    if (changed) sessionsDirty = true;
    // Who answered its helpers (a route's, router/via.mjs) stays with the session.
    sessions[id] = { profile: profile.name, at: Date.now(), ...(old?.parts ? { parts: old.parts } : {}), ...(old?.helpers ? { helpers: old.helpers } : {}) };
    // A change is written at once: the chat reads who answered when its turn ends, before the next flush.
    if (changed) {
      sessionsDirty = false;
      try { saveRouterSessions(sessions); } catch { sessionsDirty = true; }
    }
  }
  /**
   * Who answered helper `agent` of session `sid` (newest PARTS_MAX), and for a route's helper (`move` given) whether its
   * provider took it: { from, to, why, until } while it did not, gone when it did. Written at once, as a move of the
   * main thread is: the chat reads it at its turn's end.
   */
  function noteHelper(sid, agent, provider, move, owner) {
    if (!/^[0-9a-f-]{36}$/.test(sid) || !/^[A-Za-z0-9_-]{1,64}$/.test(agent)) return;
    const s = sessions[sid] || { profile: owner, at: Date.now() };
    const parts = notePart(s.parts, agent, provider);
    const helpers = move ? noteMove(s.helpers, move) : s.helpers;
    if (sessions[sid] && !parts && helpers === s.helpers) return;
    const next = { ...s, ...(parts ? { parts } : {}) };
    if (helpers) next.helpers = helpers;
    else delete next.helpers;
    sessions[sid] = next;
    sessionsDirty = false;
    try { saveRouterSessions(sessions); } catch { sessionsDirty = true; }
  }

  const flush = setInterval(() => {
    if (gone && gone()) return endGone(); // nothing more is written into a folder that is gone (or made again)
    book.sweep();
    if (speedDirty) {
      speedDirty = false;
      try { saveRouterSpeed(speed); } catch { /* next time */ }
    }
    if (!sessionsDirty) return;
    sessionsDirty = false;
    const now = Date.now();
    for (const [id, s] of Object.entries(sessions)) if (now - s.at > 24 * 3600 * 1000) delete sessions[id];
    try { saveRouterSessions(sessions); } catch { /* next time */ }
  }, 2000);
  flush.unref();

  // The state folder this router serves is gone (deleted under it, or made again with another key): it has no providers,
  // routes or key left, and every answer would be a false one ("not found", "no providers"). It says so once to whoever
  // asks, stops taking connections and ends when the open ones are done, so the next ensureRouter (a session's look every
  // 10 s, a chat's start, the dashboard) starts a router of its own Hoprig on the port at once.
  let ending = false;
  const goneWords = `hoprig router: the state folder this router serves (${ownState}) is gone, so it has no providers to serve this request: it ends now, and the next session or chat starts a router of its own`;
  function endGone(req, res) {
    if (!ending) {
      ending = true;
      log(`${new Date().toISOString()} ${goneWords}`);
      setImmediate(() => {
        server.close();
        server.closeIdleConnections();
      });
    }
    if (!res) return undefined;
    if (req.url === `${prefix}/__router`) {
      res.writeHead(200, { 'content-type': 'application/json', connection: 'close' });
      return res.end(JSON.stringify({ ok: false, gone: true, version, pid: process.pid, since: STARTED_AT, state: ownState, inflight }));
    }
    res.writeHead(503, { 'content-type': 'application/json', connection: 'close' });
    return res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: goneWords } }));
  }

  const notFound = (res, message) => {
    res.writeHead(404, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message } }));
  };

  /**
   * The book's part of one answered main-thread request: a move is noted when the conversation's provider changed (with
   * its rule, the room the old one had left and the new one's room before and after), the share of a reply at a turn
   * start, and the tap that reads the answer's numbers. Returns the tap.
   */
  function measureAnswer(sid, known, profile, profiles, answer, turnStart, rule, now) {
    const name = (n) => providerName(n, profiles.find((p) => p.name === n)?.label);
    const from = known ? known.provider : null;
    const moved = Boolean(from) && from !== profile.name;
    const u = usageFromHeaders(answer.headers);
    const after = tightest(u);
    if (turnStart && after) {
      book.noteTurn(sid, profile.name, after.left);
      const shares = book.shares(sid);
      if (sessions[sid] && JSON.stringify(sessions[sid].shares || []) !== JSON.stringify(shares)) {
        sessions[sid] = { ...sessions[sid], shares };
        sessionsDirty = true;
      }
    }
    let why = rule;
    // A restart onto another subscription comes in as a limit; one whose old provider is not out was a wall move or a way back.
    if (moved && why === 'L' && !(from in unavailableProfiles())) why = usableOrder().indexOf(profile.name) < usableOrder().indexOf(from) && usableOrder().includes(profile.name) ? 'turn' : 'W';
    const v = speedVerdict(speed[profile.name], clock());
    return book.answered(sid, {
      moved, rule: why || 'L', fromName: moved ? name(from) : null, toName: name(profile.name), sentAt: answer.sentAt, headers: answer.headers,
      contentType: answer.headers['content-type'], medianMs: v && v.seconds ? v.seconds * 1000 : null,
      fromLeft: moved && tightest(now[from]) ? tightest(now[from]).left : null, before: moved ? tightest(now[profile.name]) : null, after,
    });
  }

  async function handle(req, res) {
    // The log's two times (ms): the provider's (each request sent, until its answer's headers came) and the router's own
    // (the rest, from the request's arrival until the answer starts back to Claude Code).
    const arrived = Date.now();
    let providerMs = 0;
    // A provider's connection that closed before its answer ended while Claude Code still waited (Claude Code closing
    // first is "cut"): said in the log line, and an answer being passed on is cut for Claude Code too (below).
    let broke = false;
    const timedSend = async (...a) => {
      const r = await send(...a);
      providerMs += r.ms || 0;
      if (r.res) r.res.once('close', () => { if (!r.res.readableEnded && !abort.signal.aborted) broke = true; });
      return r;
    };
    const times = () => `router=${Math.max(0, Date.now() - arrived - providerMs)}ms provider=${providerMs}ms`;
    if (!probeOnly && req.url.startsWith(`${prefix}/`) && (ending || (gone && gone()))) return endGone(req, res);
    if (!probeOnly && req.url === `${prefix}/__router`) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, version, pid: process.pid, since: STARTED_AT, inflight, state: ownState }));
    }
    // A newer Hoprig asks an idle router to make room (ensureRouter, design A, A6b): it stops taking connections and ends
    // once the open ones are done. Asked while a request is in flight, it refuses: the newer one asks again later.
    if (!probeOnly && req.method === 'POST' && req.url === `${prefix}/__router/close`) {
      if (inflight > 1) {
        res.writeHead(409, { 'content-type': 'application/json' });
        return res.end('{"closing":false}');
      }
      res.writeHead(200, { 'content-type': 'application/json', connection: 'close' });
      res.end('{"closing":true}');
      server.close();
      setImmediate(() => server.closeIdleConnections());
      return undefined;
    }
    if (!req.url.startsWith(`${prefix}/`)) {
      res.writeHead(404, { 'content-type': 'application/json' });
      return res.end('{"type":"error","error":{"type":"not_found_error","message":"not found"}}');
    }
    // "/as/<profile>/..." names the account this session's Claude Code runs as (the launcher puts it in the URL).
    let rest = req.url.slice(prefix.length);
    // "/via/<route id>/as/<profile>/..." names the route file of a chat whose helpers run on another provider
    // (router/via.mjs): an unknown route answers 404 and nothing is sent on. Without it, nothing below changes.
    const via = probeOnly ? null : parseVia(rest);
    const route = via && via.good ? routes.read(via.id) : null;
    if (via && (!route || !/^\/as\/[a-z0-9_-]{1,32}\//.test(via.rest))) return notFound(res, 'not found');
    if (via) rest = via.rest;
    // "/lead/<profile>/..." is a chat on a named provider with no route (chat/run.mjs): passed on to that provider as the
    // lead of a pinned route is, never moved. It comes here only so that a helper's request (its agent id) is told apart
    // from the lead's: the gateway's priority header is the lead's (below).
    const leadPin = via || probeOnly ? null : /^\/lead\/([a-z0-9_-]{1,32})(\/.*)$/.exec(rest);
    if (leadPin) rest = `/as/${leadPin[1]}${leadPin[2]}`;
    const pinnedLead = Boolean((route && route.pinned) || leadPin);
    // "/probe/<profile>/..." is the Providers page's read of one provider's limits (providers/readlimits.mjs): Claude
    // Code's own request, passed on to that one provider and to no other, and leaving nothing but its figures behind.
    // Only the router that the read itself serves (probeOnly, serveProbe below) knows it; the long-lived router never.
    const probeAs = probeOnly ? /^\/probe\/([a-z0-9_-]{1,32})(\/.*)$/.exec(rest) : null;
    if (probeOnly ? !probeAs : /^\/probe\//.test(rest)) return notFound(res, 'not found');
    const as = probeAs || /^\/as\/([a-z0-9_-]{1,32})(\/.*)$/.exec(rest);
    if (as) rest = as[2];
    const body = await readBody(req, BODY_MAX);
    // The lead of a pinned route (no agent id): passed on as it came, its body never parsed here (it ran straight to its
    // provider before helpers ran elsewhere; a long chat sends megabytes many times a minute). Only a refusal (400) it
    // needs a mend for, and a mend kept for its provider, read it.
    const leadOnly = pinnedLead && typeof req.headers['x-claude-code-agent-id'] !== 'string';
    const profiles = listProfiles();
    // A route's process runs as a provider removed meanwhile: its request carries that provider's own sign-in, so it
    // is never given to Auto's pick in its place. Nothing is sent on.
    if ((via || leadPin) && !(as && profiles.some((p) => p.name === as[1]))) {
      res.writeHead(503, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'The provider this chat runs as is not on this computer any more.' } }));
    }
    // Pay-per-use keys only when the owner allows them; a provider its gateway cannot answer now (no account in it, its
    // copy removed: src/defaultprovider.mjs gatewayLast) last, so it is tried only when no other one can serve.
    const order = gatewayLast(usableOrder());
    // The account a bare Auto address runs as holds for the whole session, not for this one request: every mark counts
    // (a model not known, autoswitch.mjs holdsModel). Requests below are chosen by the model each one names.
    const identity = (as && profiles.find((p) => p.name === as[1])) || (probeAs ? null : autoIdentity(order, profiles, unavailableProfiles()));
    if (probeAs && !(identity && isSubscription(identity) && !identity.hub && !identity.virtual)) return notFound(res, 'no such provider'); // a read is of a subscription only
    if (!identity) {
      // An order whose every provider is left out (gone, not serving Claude Code, billed by use) is there, it may not
      // be used: say why, each provider with its own reason.
      const message = nothingUsableLine(order.length ? [] : leftOutOfOrder())
        || 'hoprig: Auto mode has no providers in its order. Run: hoprig auto order <provider> <provider>';
      res.writeHead(503, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message } }));
    }
    // Only model requests are spread over the accounts; everything else belongs to the account Claude Code runs as.
    const routed = req.method === 'POST' && /^\/v1\/messages(\/count_tokens)?(\?|$)/.test(rest);
    const timed = routed && /^\/v1\/messages(\?|$)/.test(rest); // a model's answer; counting tokens says nothing of its speed
    // A route's helper: a model request of a helper (its agent id) for one of the route's names. It goes to the helpers'
    // provider, then to the route's fall list (each with its own model name and key); never to the lead's provider,
    // and never to a subscription, the chat's own sign-in neither: a subscription's limit is spent only by the owner's choice.
    const agentId = typeof req.headers['x-claude-code-agent-id'] === 'string' ? req.headers['x-claude-code-agent-id'] : '';
    let routeJson = null;
    if (route && routed && agentId) {
      try { routeJson = JSON.parse(body.toString('utf8')); } catch { /* not JSON: not a helper's model request */ }
    }
    const helperName = routeJson ? helperModel(route, { agent: agentId, model: routeJson.model }) : '';
    const helpersOwn = helperName ? profiles.find((p) => p.name === route.helpers.provider) : null;
    if (helperName && !mayCarry(helpersOwn)) {
      // The trust rule: Hoprig never attaches a subscription's key, so a sign-in cannot run a chat's helpers.
      const message = helpersOwn ? helpersRefused(providerName(helpersOwn.name, helpersOwn.label)) : `hoprig router: the provider this chat's helpers run on (${route.helpers.provider}) is not on this computer any more. Start the chat again.`;
      res.writeHead(503, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message } }));
    }
    const helperTo = helperName ? helperTargets(route, helperName, profiles, (p) => mayCarry(p) && !billedOutOfOrder([p.name]).length) : [];
    const pinned = pinnedLead && !helperName; // the lead of a chat on a named provider: never moved here
    const noMap = Boolean(probeAs) || pinnedLead || Boolean(route && helperName); // the route's names are the provider's own
    const sentAs = (p) => (noMap ? { ...p, models: '' } : p);
    // The identity's own extra headers, and those of Claude Code's own settings file (it sends them with every request,
    // whoever the router passes it on to): never to another provider.
    const ownHeaders = [(identity.env && identity.env.ANTHROPIC_CUSTOM_HEADERS) || '', ownSettingsEnv(['ANTHROPIC_CUSTOM_HEADERS'], (identity.env && identity.env.CLAUDE_CONFIG_DIR) || claudeDir()).ANTHROPIC_CUSTOM_HEADERS || ''].filter(Boolean).join('\n');
    // The note of a helper that did not run on the helpers' provider: why that one was out, and until when.
    const helperMove = (to) => {
      const from = helpersOwn.name;
      if (to === from) return { from, to };
      const mark = unavailableProfiles(Date.now(), helperName)[from];
      return { from, to, why: mark ? mark.reason : paused().has(from) ? 'busy' : 'refused', until: mark ? mark.until : null };
    };
    // A running session whose identity is billed by use while "Also use pay-per-use providers" is off (started before
    // the switch went off, or before its sign-in became a Console account's): its model requests are not passed on,
    // as Auto mode passes nothing through such a provider. Its identity cannot be moved from here (the launcher moves a
    // session only at a limit), so the answer says so and nothing is spent.
    if (routed && as && !probeAs && !pinned && !helperName && billedOutOfOrder([identity.name]).length) {
      res.writeHead(503, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: `hoprig: this session runs as ${providerName(identity.name, identity.label)}, which is billed by use, and "Also use pay-per-use providers" is off, so Auto mode does not use it: turn that switch on on the Providers page, or start the session again under Auto mode.` } }));
    }
    const abort = new AbortController();
    res.on('close', () => { if (!res.writableEnded) abort.abort(); });
    const sid = typeof req.headers['x-claude-code-session-id'] === 'string' ? req.headers['x-claude-code-session-id'] : '';
    let tooLong = null; // a provider's refusal for a conversation longer than it takes: Anthropic's words, if nobody else can
    const tried = [];
    // The log line is written when the answer ENDS (its 'close', also when Claude Code went away first): one per request,
    // whichever way it ends. provider= stays the time to the answer's headers (a gateway's keep-alive sends them at 60 s
    // while the answer goes on), total= is the time to the last byte, bytes= the body passed on, "cut" says Claude Code
    // closed before that body ended, "broke" that the provider's connection did. `line`: the times and providers, fixed
    // when the answer starts back.
    const chain = (why) => `${String(req.headers['x-claude-code-session-id'] || '-').slice(0, 8)} ${tried.join(' > ') || '-'}${why ? ` (${why})` : ''}`;
    let line = null;
    let bytes = 0;
    if (routed && !probeAs) {
      res.once('close', () => {
        const l = line || { times: times(), chain: chain(moveReason) };
        try {
          log(`${new Date().toISOString()} ${l.times} total=${Date.now() - arrived}ms bytes=${bytes}${broke ? ' broke' : res.writableEnded ? '' : ' cut'} ${l.chain}`);
        } catch { /* a log that cannot be written never ends the router */ }
      });
    }
    const endWith = (body) => {
      bytes = Buffer.byteLength(body);
      return res.end(body);
    };
    const refusedBy = new Set();
    let held = null; // the first refusal, kept in case no account can serve the request
    let handoff = null;
    let ruleOfMove = null;
    let moveReason = ''; // the rule that moved this request, said once in its log line
    const renewed = new Set(); // hub rows whose key was renewed for this request (once each)
    let waited = false;
    let first = true;
    // A conversation stays on its provider (sticky.mjs): what its last request was, and whether this one starts a turn.
    const live = routed && !probeAs && sid !== '';
    const startedAt = clock();
    const usageAtStart = live ? profileUsage(startedAt) : null; // the figures before this answer: what a move cost of the new provider's window
    let turn = { turnStart: false, lifeMs: undefined, model: '' };
    if (live && !leadOnly) {
      try {
        const json = JSON.parse(body.toString('utf8'));
        turn = { turnStart: timed && isTurnStart(json), lifeMs: markLifeMs(json), model: typeof json.model === 'string' ? json.model : '' };
      } catch { /* not a conversation: nothing is kept of it */ }
    }
    // A helper of Claude Code (a title, a summary, an agent) shares the session id: it never moves the main thread. Only the
    // main thread (no agent id, the record's own model) may start a move or rewrite the record; a helper with an agent id has
    // a record of its own, begun from the main thread's provider; any other request follows the record's provider.
    const agent = typeof req.headers['x-claude-code-agent-id'] === 'string' ? req.headers['x-claude-code-agent-id'] : '';
    const mainRecord = live ? convs.get(sid) || (sessions[sid] ? recordOf({ provider: sessions[sid].profile, startedAt: sessions[sid].at }) : null) : null;
    const known = live && agent ? convs.get(`${sid}\u0000${agent}`) || mainRecord : mainRecord;
    const isMain = !agent && (!known || !known.model || !turn.model || known.model === turn.model);
    const recordKey = agent ? `${sid}\u0000${agent}` : sid;
    const mayWrite = Boolean(agent) || isMain;
    const sticky = live ? {
      mode: autoMode(), current: known ? known.provider : null, turnStart: turn.turnStart && isMain, warm: isWarm(known, startedAt),
      choose: (list, running) => choose(
        routerFacts(list, { now: startedAt, limited: limitedProfiles(Date.now(), turn.model), excluded: refusedBy, model: turn.model, isAnthropic: isAnthropicAccount, mapModel }),
        { tier: tierOfModel(turn.model), paidOn: getAutoSwitch().payPerUse, byClaudeCode: true, running, currentId: known ? known.provider : undefined },
      ),
      // R1 and R2 at this reply's end, over the whole order (so the order decides where), for the main thread only.
      replyEnd: () => {
        if (!known || !known.provider || !isMain) return null;
        const list = [...new Set([...order, known.provider])].map((n) => profiles.find((p) => p.name === n)).filter(Boolean);
        const facts = routerFacts(list, { now: startedAt, limited: unavailableProfiles(Date.now(), turn.model), excluded: refusedBy, model: turn.model, isAnthropic: isAnthropicAccount, mapModel });
        const walls = wallsNow(startedAt);
        delete walls[known.provider]; // the one in use: replyEnd reads its own windows
        const r = replyEnd({ mode: autoMode(), current: known.provider, order: list.map((p) => p.name), providers: replyProviders(facts, tierOfModel(turn.model), walls), shares: book.shares(sid), size: book.size(sid) });
        if (!r) return null;
        const from = facts.providers.find((p) => p.id === known.provider);
        return { ...r, reason: r.why.slice(r.why.indexOf(': ') + 2).replace(/\.$/, ''), fromName: from ? from.name : known.provider };
      },
      walled: (names) => {
        const walls = wallsNow(startedAt);
        const usage = profileUsage(startedAt);
        const left = (n) => { const u = usage[n] || {}; return { fiveHour: u.fiveHour ? { left: 100 - u.fiveHour.pct } : undefined, week: u.week ? { left: 100 - u.week.pct } : undefined }; };
        return new Set(names.filter((n) => n !== (known && known.provider) && (n in walls || wallOf(left(n), FIXED_RESERVE)))); // the one in use: replyEnd's
      },
    } : null;
    let helperTarget = null;
    routing: for (;;) {
      let profile;
      if (!routed || probeAs || pinned) {
        if (!first) break; // a read is never moved to another provider, nor a pinned lead
        profile = identity;
      } else if (helperName) {
        // The first of the helpers' provider and the fall list that is not out; none left: the helpers' provider is
        // asked anyway when it was not, so Claude Code gets its own answer.
        const out = new Set([...Object.keys(unavailableProfiles(Date.now(), helperName)), ...paused(), ...refusedBy]);
        helperTarget = helperTo.find((t) => !out.has(t.profile.name)) || (!refusedBy.has(helpersOwn.name) ? helperTo[0] : null);
        if (!helperTarget) break;
        profile = helperTarget.profile;
      } else {
        const pause = paused();
        // The marks that hold this request's model: a subscription at the limit of another model (Fable) serves it.
        const marks = unavailableProfiles(Date.now(), turn.model);
        const choice = pickFor(order, profiles, identity, marks, pause.size ? new Set([...refusedBy, ...pause]) : refusedBy, sticky);
        ruleOfMove = choice.rule;
        handoff = choice.handoff;
        profile = choice.next;
        // A burst is not a limit: it never restarts Claude Code as another subscription.
        if (handoff && pause.has(identity.name) && !(identity.name in marks)) handoff = null;
        if (choice.lower) moveReason = choice.lower; // a provider under the work's tier, from his order: said (E7)
        if (choice.reason) {
          moveReason = `${choice.rule === 'W' ? 'wall ahead' : 'billed by use'}: ${choice.reason}`;
          if (choice.rule === 'W' && known) {
            const u = profileUsage(startedAt)[known.provider] || {};
            const t = tightest(u);
            noteWall(known.provider, { left: t ? t.left : null, until: t && u[t.name] ? u[t.name].resetsAt : null });
          }
        }
        // R5: at a limit, an exact reset within 3 minutes is waited for rather than a cold start on a provider billed by use.
        if (!waited && profile && choice.rule === 'L' && known && profile.name !== known.provider) {
          const mark = limitedProfiles(Date.now(), turn.model)[known.provider];
          const w = mark && waitInstead({ until: mark.until, exact: mark.exact === true, now: clock(), nextBilled: profile.paid === true || billedLogin(profile) });
          if (w) {
            waited = true;
            const name = (n) => providerName(n, profiles.find((p) => p.name === n)?.label);
            moveReason = waitWords(name(known.provider), name(profile.name), w.minutes);
            await new Promise((r) => { const t = setTimeout(r, w.ms + 250); abort.signal.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true }); });
            if (abort.signal.aborted) return;
            refusedBy.delete(known.provider);
            continue;
          }
        }
        // Every account is at its limit: ask the identity anyway, so Claude Code shows its real limit message.
        if (!profile && !handoff && first) profile = identity;
        if (!profile) break;
      }
      first = false;
      refusedBy.add(profile.name);
      // A read never applies a model map: Claude Code's one question stays on the smallest model it asked for.
      const mendable = routed && !probeAs;
      const mkey = isAnthropicAccount(profile) ? sid : '';
      const anthropicSide = isAnthropicAccount(profile);
      const extras = (json) => ({ profileIsAnthropic: anthropicSide, elsewhere: anthropicSide && json ? mends.elsewhere(sid, Array.isArray(json.messages) ? json.messages.length : 0) : new Set() });
      let inputs = { headers: req.headers, body: helperTarget && helperTarget.model !== helperName ? Buffer.from(JSON.stringify({ ...routeJson, model: helperTarget.model })) : body };
      // The gateway's priority header (addons/gatewaypriority.mjs priorityEnv) is the lead's: only to such a gateway, never a helper's.
      if (PRIORITY_HEADER in inputs.headers && (agentId || !queuedGateway(profile))) {
        const { [PRIORITY_HEADER]: _, ...kept } = inputs.headers;
        inputs = { ...inputs, headers: kept };
      }
      let applied = [];
      // A mend this account needed before is applied at once, so what it is sent (and what its cache holds) stays the same.
      for (const step of mendable ? mends.get(profile.name, mkey) : []) {
        const out = stepOn(inputs, step, '', extras);
        if (out) { inputs = out; applied.push(step); }
      }
      let request = upstreamRequest(sentAs(profile), { isIdentity: profile.name === identity.name, rest, headers: inputs.headers, body: inputs.body, identityHeaders: ownHeaders });
      if (!request) continue;
      await prerun(profile);
      let foreign = await foreignGateway(profile);
      let answer = foreign ? null : await timedSend(request, req.method, abort.signal);
      if (answer?.error && answer.error.code === 'ECONNREFUSED' && profile.prerun) {
        await prerun(profile, true); // its proxy was stopped meanwhile: start it again and try once more
        foreign = await foreignGateway(profile, true);
        if (!foreign) answer = await timedSend(request, req.method, abort.signal);
      }
      if (abort.signal.aborted) return;
      if (foreign) {
        tried.push(`${profile.name}:another program`);
        held = held || { status: 502, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify({ type: 'error', error: { type: 'api_error', message: `hoprig router: ${providerName(profile.name, profile.label)}: ${foreign}` } })) };
        continue;
      }
      if (answer.error) {
        tried.push(`${profile.name}:${answer.error.code || 'error'}`);
        held = held || { status: 502, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify({ type: 'error', error: { type: 'api_error', message: `hoprig router: ${providerName(profile.name, profile.label)} cannot be reached (${answer.error.code || answer.error.message})` } })) };
        continue;
      }
      // A hub row's own key that ran out (or was dropped by the hub): a new one, and the same request once more.
      if (answer.status === 401 && profile.hub && profile.name !== identity.name && !renewed.has(profile.name)) {
        renewed.add(profile.name);
        const refusal = await collect(answer.res, ERROR_BODY_MAX);
        answer = readAnswer(answer, refusal); // its words, if it is not sent again
        renewRouterKey(profile.name);
        const fresh = listProfiles().find((p) => p.name === profile.name);
        const again = fresh && upstreamRequest(sentAs(fresh), { isIdentity: false, rest, headers: inputs.headers, body: inputs.body, identityHeaders: ownHeaders });
        if (again) {
          profile = fresh;
          request = again;
          answer = await timedSend(request, req.method, abort.signal);
          if (abort.signal.aborted) return;
          if (answer.error) {
            tried.push(`${profile.name}:${answer.error.code || 'error'}`);
            held = held || { status: 502, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify({ type: 'error', error: { type: 'api_error', message: `hoprig router: ${providerName(profile.name, profile.label)} cannot be reached (${answer.error.code || answer.error.message})` } })) };
            continue;
          }
        }
      }
      // The mend ladder: this provider refused the request (400) for something only another provider understands.
      // At most two mends per request, each sent once more; a refusal no mend can help goes to Claude Code as it is.
      while (mendable && answer.status === 400) {
        const raw = await collect(answer.res, ERROR_BODY_MAX);
        const text = errorText(raw, answer.headers);
        const wants = mendsFor(text);
        const mend = !wants.includes('toolong') && applied.length < 2 ? mendOnce(inputs, applied, text, extras) : null;
        if (!mend) {
          if (wants.includes('toolong') && !anthropicSide) { // Anthropic's own wording already makes Claude Code shorten the conversation
            tried.push(`${profile.name}:400`);
            tooLong = tooLongWords(text, body.length);
            continue routing; // the next account of the order, or Anthropic's words for "too long" when none is left
          }
          if (applied.length) mends.forget(profile.name, mkey); // what was kept did not help any more
          answer = readAnswer(answer, raw);
          break;
        }
        applied.push(mend.step);
        inputs = mend.inputs;
        request = upstreamRequest(sentAs(profile), { isIdentity: profile.name === identity.name, rest, headers: inputs.headers, body: inputs.body, identityHeaders: ownHeaders });
        answer = await timedSend(request, req.method, abort.signal);
        if (abort.signal.aborted) return;
        if (answer.error) {
          tried.push(`${profile.name}:${answer.error.code || 'error'}`);
          held = held || { status: 502, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify({ type: 'error', error: { type: 'api_error', message: `hoprig router: ${providerName(profile.name, profile.label)} cannot be reached (${answer.error.code || answer.error.message})` } })) };
          continue routing;
        }
      }
      const mendNote = applied.length ? `~${applied.join(',')}` : '';
      // A busy gateway's 429 says so in its body ("The gateway is busy", gateway_busy): another account may take this
      // request, but none is at its limit, so nothing is marked (providers/table.mjs busyText).
      const busyBody = routed && answer.status === 429 ? await collect(answer.res, ERROR_BODY_MAX) : null;
      const verdict = !routed ? { next: false, mark: null } : busyBody && busyText(errorText(busyBody, answer.headers)) ? { next: true, mark: null } : judge(answer.status, answer.headers);
      if (routed) noteUsage(profile, answer.headers, Boolean(probeAs));
      // A subscription's own process sends its token itself: the one it started with. A refusal of a token that is no longer
      // the one in its file (signed in again since) is a fact about that process, not about the provider: nothing is marked.
      const carried = profile.name === identity.name && profile.kind === 'subscription' ? tokenTag(inputs.headers.authorization) : '';
      const current = carried ? fileTag(profile.name) : '';
      const oldSignin = !!(carried && current && carried !== current);
      const authAnswer = answer.status === 401 || answer.status === 403;
      tried.push(`${profile.name}:${answer.status}${mendNote}${oldSignin && authAnswer ? ' old sign-in' : ''}`); // an old sign-in: the process needs a new start, the provider is fine
      if (verdict.mark && !(probeAs && verdict.mark.reason !== 'rate_limit') && !(oldSignin && authAnswer)) markLimited(profile.name, carried ? { ...verdict.mark, tag: carried } : verdict.mark); // a read learns a limit, never a ten-minute pause
      // A refused sign-in is kept as that (the mark above is only a pause); a good answer takes the refusal away.
      if (routed && authAnswer) {
        if (!oldSignin) noteRefused(profile.name, `Claude answered ${answer.status}`, undefined, carried || undefined);
      } else if (routed && answer.status >= 200 && answer.status < 300 && !oldSignin) {
        clearRefused(profile.name);
        // A good answer proves the sign-in works: the ten-minute pause of an earlier refusal goes too (only that one:
        // a mark of a real limit stays, whatever let this request through).
        if (limitedProfiles()[profile.name]?.reason === 'auth') clearLimited(profile.name);
      }
      if (timed && (answer.status === 429 || answer.status === 529)) noteAnswer(profile, { refused: true });
      if (routed && !probeAs && answer.status === 429 && !verdict.mark) bursts.set(profile.name, clock() + BURST_MS);
      // An old sign-in's refusal goes back to its process as it is: that process starts again with the new sign-in, and no
      // other provider is asked for it (the provider is fine; only the process is behind).
      if (verdict.next && !(oldSignin && authAnswer)) {
        // Keep the refusal: if nobody else can answer, Claude Code gets the first one (the preferred account's).
        const refused = { status: answer.status, headers: answer.headers, body: busyBody ?? (await collect(answer.res, ERROR_BODY_MAX)) };
        held = held || refused;
        continue;
      }
      if (mendable && answer.status >= 200 && answer.status < 300) {
        if (applied.length) mends.note(profile.name, mkey, applied);
        // A provider other than Anthropic made the next assistant message: its position is kept (never its text), so that a
        // later refusal from Anthropic can be mended by taking away exactly those messages' thinking.
        if (timed && !anthropicSide && sid && !leadOnly) {
          try { mends.noteElsewhere(sid, JSON.parse(body.toString('utf8')).messages.length); } catch { /* not a conversation */ }
        }
      }
      if (routed && !probeAs && !helperName) noteSession(req, profile);
      if (route && routed && agentId) noteHelper(sid, agentId, profile.name, helperName ? helperMove(profile.name) : null, identity.name);
      // What a move costs and how much of a window one reply takes (moves.mjs): main thread, answered, numbers only.
      const measured = live && timed && isMain && !agent && answer.status >= 200 && answer.status < 300 ? measureAnswer(sid, known, profile, profiles, answer, turn.turnStart, ruleOfMove, usageAtStart) : null;
      if (live && timed && mayWrite) convs.note(recordKey, recordOf({ provider: profile.name, model: turn.model, startedAt, lifeMs: turn.lifeMs }));
      line = { times: times(), chain: chain(moveReason) };
      const headers = { ...answer.headers };
      delete headers.connection;
      delete headers['keep-alive'];
      res.writeHead(answer.status, headers);
      if (measured) {
        answer.res.on('data', (c) => measured.write(c));
        answer.res.on('end', () => measured.end());
      }
      answer.res.on('data', (c) => { bytes += c.length; });
      answer.res.pipe(res);
      // The provider broke off (timedSend's listener, which runs first, said so): the pipe would leave Claude Code
      // waiting for an end that never comes, and a clean end would read as a whole answer. Cut, so it sees the break.
      answer.res.once('close', () => { if (broke) res.destroy(); });
      // Only a streamed answer (the session's own turns) is timed: one that is not (a title, a suggestion) sends its
      // first byte only when the whole answer is made, which says nothing of how soon work starts. A gateway's
      // keep-alive (`event: ping`, an SSE comment) is no start of work either: the first chunk with more is timed.
      const streamed = /event-stream/i.test(String(answer.headers['content-type'] || ''));
      if (timed && streamed && answer.status < 400) {
        const first = (c) => {
          if (onlyKeepAlive(c)) return;
          answer.res.off('data', first);
          noteAnswer(profile, { ms: Date.now() - answer.sentAt });
        };
        answer.res.on('data', first);
      }
      return;
    }
    line = { times: times(), chain: chain(handoff ? `continue as ${handoff}` : 'no account could answer') };
    if (helperName) noteHelper(sid, agentId, helpersOwn.name, helperMove(null), identity.name);
    if (routed && !probeAs && handoff && sid) {
      // An App chat has no launcher to restart it as the next subscription: it reads this (handoffSince) at its turn end.
      const now = Date.now();
      sessions[sid] = { profile: identity.name, ...sessions[sid], at: now, handoff: { to: handoff, at: now } };
      try { saveRouterSessions(sessions); } catch { /* the 2 s flush tries again */ }
      sessionsDirty = true;
    }
    if (tooLong && !handoff) {
      // Every account that could take the request refused it as too long: Anthropic's own words, so that Claude Code
      // shortens the conversation by itself and asks again.
      const text = JSON.stringify(tooLong);
      res.writeHead(400, { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(text)) });
      return endWith(text);
    }
    if (!held && handoff) {
      // The identity was already known to be at its limit, so it was not even asked. Claude Code must still hear
      // "limit reached": that is what makes the launcher restart it as the next subscription. Not to be retried.
      const text = JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: handoffMessage(providerName(handoff, profiles.find((p) => p.name === handoff)?.label)) } });
      res.writeHead(429, { 'content-type': 'application/json', 'x-should-retry': 'false', 'content-length': String(Buffer.byteLength(text)) });
      return endWith(text);
    }
    if (!held) {
      res.writeHead(503, { 'content-type': 'application/json' });
      return endWith('{"type":"error","error":{"type":"api_error","message":"hoprig router: no provider in the Auto order can be used from here. Check: hoprig auto status"}}');
    }
    const headers = { ...held.headers };
    if (probeAs || (handoff && held.status === 429)) headers['x-should-retry'] = 'false'; // asked once: the limit is the answer, and a restart is planned
    delete headers.connection;
    delete headers['keep-alive'];
    delete headers['transfer-encoding'];
    headers['content-length'] = String(held.body.length);
    res.writeHead(held.status, headers);
    endWith(held.body);
  }

  const server = http.createServer((req, res) => {
    inflight++;
    res.on('close', () => { inflight--; });
    handle(req, res).catch((e) => {
      if (res.headersSent) return res.destroy();
      res.writeHead(e.status || 502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: `hoprig router: ${e.message}` } }));
    });
  });
  server.requestTimeout = 0; // a model answer may stream for many minutes
  server.headersTimeout = 60_000;
  server.keepAliveTimeout = 120_000;
  server.on('close', () => clearInterval(flush));
  return server;
}

// ---- running it ----

const routerLog = () => path.join(stateDir(), 'router.log');

// The /__router answer: { status, json } (json null when it is not 200 with JSON), or null when nothing answered in time.
async function knock(address, timeoutMs = 800) {
  try {
    const r = await fetch(`${address.url}/__router`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) {
      await r.body?.cancel();
      return { status: r.status, json: null };
    }
    return { status: r.status, json: await r.json().catch(() => null) };
  } catch {
    return null;
  }
}

async function ping(address, timeoutMs = 800) {
  const k = await knock(address, timeoutMs);
  return k ? k.json : null;
}

/**
 * The pass-through of one read of the limits (providers/readlimits.mjs), served by the process that makes the read, for
 * as long as the read lasts: the same handler as the router's (createRouter), on 127.0.0.1 on a free port, with a secret
 * made for this read in its path. It answers /<secret>/probe/<a subscription provider>/... and nothing else (404; nothing
 * is passed on). `close()` ends it and every connection of it.
 */
export async function serveProbe({ version = '' } = {}) {
  const secret = crypto.randomBytes(16).toString('hex');
  const server = createRouter({ key: secret, version, probeOnly: true });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const close = () => new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
  return { url: `http://127.0.0.1:${server.address().port}/${secret}`, close };
}

/**
 * The router's two ways to end: asked to make room for a newer Hoprig (/__router/close closes its server), and its
 * stop at SIGTERM or SIGINT. Both exit through the watcher (exitwatch.mjs): on a Node whose exit can hang, a router
 * stuck there is ended seconds later, so the next one can take the port. The stop cuts answers still under way after
 * STOP_GRACE_MS. → the stop. `watch`: for tests.
 */
export function routerExits(server, { watch = {}, graceMs = STOP_GRACE_MS } = {}) {
  server.on('close', () => exitWatched(0, watch));
  return () => {
    // An answer that still streams would hold the stop for as long as it lasts: idle connections go at once, the
    // open ones after a short grace (Claude Code retries a cut request), so a stop is done within seconds.
    server.close(() => exitWatched(0, watch));
    server.closeIdleConnections?.();
    setTimeout(() => server.closeAllConnections?.(), graceMs).unref();
  };
}
/** How long a stop lets the answers under way go on before it cuts them. */
export const STOP_GRACE_MS = 2000;

/** `hoprig router`: run the router in the foreground (the launcher starts it in the background by itself). */
export async function routerMain(version) {
  const address = routerAddress();
  if (await ping(address)) {
    console.log(`The router is already running on port ${address.port}.`);
    return 0;
  }
  fs.mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
  const server = createRouter({ key: address.key, version, log: rollingLog(routerLog()), gone: keyGone(address.key) });
  // The router it replaces (ensureRouter) may still be letting go of the port: tried again for 5 s.
  for (let i = 0; ; i++) {
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(address.port, '127.0.0.1', () => { server.off('error', reject); resolve(); });
      });
      break;
    } catch (e) {
      if (e.code !== 'EADDRINUSE' || i >= 20) throw e;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  console.log(`hoprig router: listening on 127.0.0.1:${address.port}`);
  const stop = routerExits(server);
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  return null; // keep running
}

/**
 * Whether a router's state folder is gone, told by its key file: the file is not there, or holds another key than `key`
 * (when `key` is known). Not by the folder: the router's own writes (its 2 s flush of router-sessions.json) make a
 * deleted folder again, never the key. Only a missing file counts: a read that fails for another reason (too many open
 * files) is not "gone".
 */
function keyFileGone(file, key = null) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return e.code === 'ENOENT' || e.code === 'ENOTDIR';
  }
  if (!key) return false;
  try {
    return JSON.parse(text).key !== key;
  } catch {
    return false; // never half written (routerstate.mjs writes it whole): not judged
  }
}

/** A router's look at its own state folder: → () => true once the key file it was started with is gone (keyFileGone). */
export function keyGone(key, file = path.join(stateDir(), 'router-key.json')) {
  return () => keyFileGone(file, key);
}

/**
 * The look of a router's callers (ensureRouter, endOldRouter, routerNow) at the state folder of a router of another
 * Hoprig (ownstate.mjs otherState's `isGone`): the same key-file rule as the router's own. `key`: the router's key when
 * it is known (it answered under this Hoprig's key, so it is this one's), else only a missing file counts.
 */
export const routerFolderGone = (key = null) => (state) => keyFileGone(path.join(state, 'router-key.json'), key);

/** The version of the Hoprig installed now, read from its package file each time (it may have been updated since). */
export function diskVersion() {
  try {
    return String(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version || '');
  } catch {
    return '';
  }
}

/** The version in the package file of the Hoprig whose command is `bin` (".../bin/hoprig.mjs"), or '' when unreadable. */
function packageVersion(bin) {
  try {
    return String(JSON.parse(fs.readFileSync(path.join(path.dirname(path.dirname(bin)), 'package.json'), 'utf8')).version || '');
  } catch {
    return '';
  }
}

const parts = (v) => String(v).split(/[.-]/).slice(0, 3).map((x) => Number(x) || 0);
/** > 0 when version `a` is newer than `b`. */
function newerThan(a, b) {
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/**
 * Is the running router (its /__router answer) to be replaced by one of `version`? Only an older one with nothing in
 * flight but the asking itself (the ping counts as one).
 */
export function replaceDue(up, version) {
  if (!up || !up.version || !version) return false;
  return newerThan(version, up.version) > 0 && Number(up.inflight) <= 1;
}

/** The first router with /__router/close: an older one passes a POST there on to a provider as a model request. */
const CLOSE_SINCE = '0.4.5';
/**
 * The first router that knows /lead/<provider> (chat/run.mjs). An older one takes it for a path of Auto's pick and
 * passes the request on unrouted, with the chat's own sign-in, to Auto's provider: so /lead/ is used only with a router
 * that names this version or a newer one (one left running from before an update holds the port while a request streams).
 */
const LEAD_SINCE = '0.4.16';

/** The router at `url` (ensureRouter's answer) knows /lead/: its /__router names LEAD_SINCE or newer. */
export async function knowsLead(url, timeoutMs = 800) {
  try {
    const r = await fetch(`${url}/__router`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) {
      await r.body?.cancel();
      return false;
    }
    const v = (await r.json().catch(() => null))?.version;
    return Boolean(v) && newerThan(String(v), LEAD_SINCE) >= 0;
  } catch {
    return false;
  }
}
/** When this process started (the router's answer says it: doctor shows since when the router runs). */
const STARTED_AT = Date.now() - Math.round(process.uptime() * 1000);

const said = new Set();
/**
 * Why the router on the port was left, said once per reason in this process: into the router's log, and into the
 * dashboard's log (its output, when that is not a terminal: a launcher shares its terminal with Claude Code's screen).
 */
function sayOnce(why) {
  if (said.has(why)) return;
  said.add(why);
  try {
    fs.mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
    fs.appendFileSync(routerLog(), `${new Date().toISOString()} ${why}\n`, { mode: 0o600 });
  } catch { /* the log cannot be written: the output still says it */ }
  if (!process.stderr.isTTY) console.error(`hoprig: ${why}`);
}

/** Why a router of another state folder is left (`other`: ownstate.mjs otherState), in the doctor's and the log's words. */
export const otherWords = (port, other, pid) =>
  `the router port ${port} is held by the router of another Hoprig state folder (${other.state}${pid ? `, pid ${pid}` : ''}): it is left as it is. This Hoprig's state folder is ${stateDir()}; to run both, give one of them another router port (router.port in its settings)`;

/**
 * Ends the router that holds `port` when it is Hoprig's own (its command line ends in "hoprig.mjs router"), of this
 * user, serving this Hoprig's state folder (or one that is gone) and with no connection open (procid.mjs portListener:
 * read from the system, nothing started; Linux only), and waits until it is gone. → null when it ended, else why it was left. `listener`, `uid`, `kill`: for tests.
 */
export async function endOldRouter(port, { version = diskVersion(), listener = portListener, uid = process.getuid?.(), kill = (pid) => process.kill(pid, 'SIGTERM'), waitMs = 5000, stateOf = otherState } = {}) {
  const l = listener(port);
  if (!l) return `the router port ${port} is held by a program that cannot be looked at here: it is left as it is`;
  const [file, cmd] = l.argv.slice(-2);
  if (cmd !== 'router' || path.basename(file || '') !== 'hoprig.mjs') return `the router port ${port} is held by another program (pid ${l.pid}): it is left as it is`;
  if (l.uid !== uid) return `the router port ${port} is held by a Hoprig router of another user (pid ${l.pid}): it is left as it is`;
  // Only the Hoprig whose state folder it serves ends it (ownstate.mjs): one of another HOME or state folder is left,
  // unless that folder is gone (no key file there: it has nothing left to serve; its key is not known here).
  const other = stateOf({ pid: l.pid, isGone: routerFolderGone() });
  if (other && !other.gone) return otherWords(port, other, l.pid);
  // A newer router is never replaced by older code (replaceDue): its version is read from the package beside its file.
  const theirs = packageVersion(path.resolve(l.cwd || '/', file));
  if (theirs && version && newerThan(theirs, version) > 0) return `the router port ${port} is held by a newer Hoprig router (${theirs}, pid ${l.pid}): it is left as it is`;
  if (l.open > 0) return `an older Hoprig router (pid ${l.pid}) has connections open: it is replaced when it is idle`;
  try {
    kill(l.pid);
  } catch {
    return `an older Hoprig router (pid ${l.pid}) could not be ended`;
  }
  for (let t = 0; t < waitMs && alive(l.pid); t += 100) await new Promise((r) => setTimeout(r, 100));
  return alive(l.pid) ? `an older Hoprig router (pid ${l.pid}) did not end within ${waitMs / 1000} s` : null;
}

/** A command line of Hoprig's router ("…/hoprig.mjs router"). */
const routerArgv = (argv = []) => argv.at(-1) === 'router' && path.basename(argv.at(-2) || '') === 'hoprig.mjs';

/**
 * The router that runs now, for doctor: { version, pid, since } as it answers; { version: null, pid } for one that
 * names no version; { running: false } when nothing answers; null when no router was ever started from this state
 * folder (no key: nothing is knocked on, and nothing is written). `other` ({ state, gone }: ownstate.mjs) when the router
 * on the port serves another state folder than this Hoprig's.
 */
export async function routerNow({ stateOf = otherState } = {}) {
  if (!fs.existsSync(path.join(stateDir(), 'router-key.json'))) return null;
  const address = routerAddress();
  const k = await knock(address);
  if (!k) return { running: false };
  const j = k.json;
  if (j && j.version) {
    const other = j.gone ? { state: String(j.state || ''), gone: true } : stateOf({ named: j.state, pid: Number.isInteger(j.pid) ? j.pid : null, isGone: routerFolderGone(address.key) });
    return { version: String(j.version), pid: j.pid, since: Number(j.since) || null, ...(other ? { other } : {}) };
  }
  const l = portListener(address.port);
  const other = l && routerArgv(l.argv) ? stateOf({ pid: l.pid, isGone: routerFolderGone() }) : null;
  return { version: null, pid: l?.pid ?? null, ...(other ? { other } : {}) };
}

/**
 * Make sure the router runs; returns its URL for ANTHROPIC_BASE_URL. Started detached, so it outlives the
 * launcher that started it: other sessions use it too. `spawnImpl`: child_process.spawn, a stand-in for tests.
 */
export async function ensureRouter({ version = diskVersion(), say = sayOnce, spawnImpl = spawn, stateOf = otherState } = {}) {
  const address = routerAddress();
  const k = await knock(address);
  const up = k && k.json;
  const named = up && up.version;
  // Only the Hoprig whose state folder a router serves uses it or replaces it (ownstate.mjs): one started under another
  // HOME or state folder (a copy of this one's has the same key and port) is left as it is and named. One whose folder is
  // gone (its key file is not there: routerFolderGone) has nothing left to serve: it is replaced when idle, whatever its
  // version. It answered under this Hoprig's key, so that is its key too.
  const other = up && !up.gone ? stateOf({ named: up.state, pid: Number.isInteger(up.pid) ? up.pid : null, isGone: routerFolderGone(address.key) }) : null;
  if (other && !other.gone) {
    const why = otherWords(address.port, other, up.pid);
    say(why);
    throw new Error(`the router did not start: ${why}`);
  }
  const wait = async () => {
    for (let i = 0; i < 20 && (await ping(address, 300)); i++) await new Promise((res) => setTimeout(res, 100));
  };
  if (up && up.gone) {
    await wait(); // it ends itself after that answer (createRouter endGone): the port is free in a moment
  } else if (named && !other && !replaceDue(up, version)) return address.url;
  else if (named && newerThan(up.version, CLOSE_SINCE) >= 0) {
    // An older router with nothing in flight (Hoprig was updated while it ran), or one whose state folder is gone: it is
    // asked to close, and a router of this version takes the same port and key. Its open answers go on to their end
    // (server.close); a request in that moment sees a refused connection, which Claude Code retries. A busy one is asked
    // again at the next look: an older one goes on serving meanwhile, one whose folder is gone is not used.
    const r = await fetch(`${address.url}/__router/close`, { method: 'POST', signal: AbortSignal.timeout(800) }).catch(() => null);
    if (!r || r.status !== 200) {
      if (!other) return address.url;
      const why = `the router port ${address.port} is held by the router of a Hoprig state folder that is gone (${other.state}, pid ${up.pid}) while it carries a request: it is replaced at the next look`;
      say(why);
      throw new Error(`the router did not start: ${why}`);
    }
    await wait();
  } else if (k && version) {
    // Something answers on the port, but not as a router this code can ask to close: one from before the close route
    // (it would pass the request on to a provider), or one that names no version (a 404: started under another key, or
    // by a Hoprig older than the version in its answer). Ended by its pid when it is Hoprig's own idle router.
    const why = await endOldRouter(address.port, { stateOf });
    if (why) {
      say(why);
      if (up) return address.url;
      throw new Error(`the router did not start: ${why}`);
    }
  } else if (up) {
    return address.url; // this Hoprig cannot read its own version: whatever answers is used, as before
  }
  fs.mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
  // Started by `hoprig <profile>` from inside an App chat's scope (scopesForChat: an agent of that chat ran it), it
  // would end with that chat and cut every session that uses it. Then a scope of its own beside the dashboard, at the
  // dashboard's score, as the CLI's gateway start gets (localgateway.mjs); one that cannot be made is said in one line.
  // Anywhere else (the dashboard, a terminal, macOS, Windows) it starts as it always did.
  const chat = await scopesForChat();
  const own = { command: process.execPath, args: [binFile(), 'router'], options: {} };
  const plan = chat ? inScope(own, { gateway: 'router' }) : own;
  rollLog(routerLog()); // kept under LOG_MAX (router/logroll.mjs) before the child gets it for its output
  const log = fs.openSync(routerLog(), 'a', 0o600);
  const spawnOne = (p, more = []) => spawnImpl(p.command, p.args, { detached: true, stdio: ['ignore', log, log, ...more], windowsHide: true });
  // A start in a scope that cannot reach its program runs once more without it (startInScope): the log stays open till
  // then, and is closed also when that start throws.
  let child;
  try {
    child = await startInScope(plan, (p, more) => keepOwnScore(() => (chat && p.plain ? atScore(DASHBOARD_SCORE, () => spawnOne(p, more)) : spawnOne(p, more))));
  } catch (e) {
    fs.closeSync(log);
    throw e;
  }
  if (chat && !scopesOn()) say(`The router runs inside this chat's scope and ends with this chat (archived, deleted or put aside): a scope of its own could not be made here.`);
  child.unref();
  fs.closeSync(log);
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 150));
    if (await ping(address, 400)) return address.url;
  }
  throw new Error(`the router did not start (port ${address.port} may be in use; see ${routerLog()})`);
}
