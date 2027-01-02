// The shipped gateway managed in Hoprig's own pages: its accounts with their limits, Add (by a pasted key, by a code, by a link and
// the address pasted back), its combos, the keys Hoprig made, and its own page opened signed in. Every act goes through
// the one allowlisted client (src/gateway/trouteaimanage.mjs); only the shipped gateway is managed this way, a gateway
// the owner defined himself keeps its link out. For the owner's own page or a linked main computer (its token, relayed
// at /m/<name>/…), never for Tia's door and never for a coding session (caller 'self' is refused on every route).
//
//   GET  /api/gatewayhost/<id>/accounts            { computer, accounts: [{ id, provider, name, email, on, state, says,
//                                                      lastTested, limitedUntil }] }   state: ok | off | limited | error | new
//   GET  /api/gatewayhost/<id>/limits[?account=id] { limits: { <account id>: { plan, message, windows: [{ name,
//                                                      percentLeft, resetsAt, onOverage }] } } }  cached; with ?account= read live
//   POST /api/gatewayhost/<id>/accounts/<id>/(test|remove) { confirm }       test: { valid, says }
//   POST /api/gatewayhost/<id>/accounts/<id>/on { confirm, on }
//   GET  /api/gatewayhost/<id>/providers           { catalog: true, providers: [{ id, name, category, authHint, apiHint,
//                                                      website, flow, first? }] } (catalogList: the common ones first, no
//                                                      Claude sign-in) or { catalog: false, sentence }
//   POST /api/gatewayhost/<id>/add/key { confirm, provider, name, apiKey }   { id, valid, says }  (key: never returned)
//   POST /api/gatewayhost/<id>/add/code { confirm, provider }                { ticket, userCode, link, interval, expiresIn }
//   POST /api/gatewayhost/<id>/add/poll { confirm, ticket }                  { pending } | { done, id } (sent while its sheet is open)
//   POST /api/gatewayhost/<id>/add/link { confirm, provider }                { ticket, link }
//   POST /api/gatewayhost/<id>/add/finish { confirm, ticket, address }       { done, id }
//   POST /api/gatewayhost/<id>/add/cancel { confirm, ticket }
//   POST /api/gatewayhost/<id>/preset { confirm, preset, apiKey }  { name, label, paid, autoOn, needsAllow }: a ready row the
//                                                      gateway carries (OpenAI): its account, the combo "hoprig", a provider
//                                                      (src/gateway/trouteai.mjs addGatewayKey; the key: never returned)
//   POST /api/gatewayhost/<id>/preset/<name>/remove { confirm }   Undo of that: account, key, combo row and provider go
//   GET  /api/gatewayhost/<id>/combos              { combos: [{ id, name, strategy, models }] }
//   GET  /api/gatewayhost/<id>/combos/options?name=<model>   { providers: [{ id, name, models }], suggested: [qualified] }
//   POST /api/gatewayhost/<id>/combos/make { confirm, name, models? }        { id, name, models }
//   POST /api/gatewayhost/<id>/combos/<id>/remove { confirm }
//   GET  /api/gatewayhost/<id>/keys                { keys: [{ id, name }] }   only the keys Hoprig made
//   POST /api/gatewayhost/<id>/keys/<id>/remove { confirm }
//   GET  /api/gatewayhost/<id>/free                { offer: null } or { offer: { state: ready | empty | make | install, comboId,
//                                                      steps, figure: { line, asOf } (null for install), trains, consented,
//                                                      provider, port } }: TRouteAI's Free combo (src/gateway/freecombo.mjs);
//                                                      install where it is not installed here (its set-up is offered); null
//                                                      for an older gateway or one that does not answer, never an error
//   POST /api/gatewayhost/<id>/free/use { confirm, consent? }   { ok, name, label }: a key and the provider for it (the
//                                                      key: never returned); 409 code consent while a step may use prompts
//                                                      and the tick is neither given nor kept
//   POST /api/gatewayhost/<id>/open { confirm, where, host }   { url, says }: a one-time sign-in link built here on this computer's own
//                                                      name (where local) or its public name (where public: the owner's own browser only,
//                                                      while that name is on); or url null with the line about its password
//
// `confirm` is this computer's name, as in gatewayhost.mjs. Nothing runs by itself: a look happens when a page opens or
// a person presses, and a sign-in code's poll is the page's, while its sheet is open. What Add keeps between two steps
// (a code's device code, a link's verifier) is kept here in memory under a ticket and never sent to a page.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as autoswitch from '../autoswitch.mjs';
import { readProfile, validName } from '../profiles.mjs';
import { getPreset } from '../providers/presets.mjs';
import { addGatewayKey, removeGatewayKey } from '../gateway/trouteai.mjs';
import { consented, freeOffer, freeProvider, keepConsent, useFreeCombo } from '../gateway/freecombo.mjs';
import { callGateway, ManageError, plain, withManageKey } from '../gateway/trouteaimanage.mjs';
import { dataFolder } from '../gateway/trouteaibase.mjs';
import { defaultHubLabel } from '../machines/hub.mjs';
import { confirmedCard } from '../assistant/confirmed.mjs';
import { tokenIdOf } from '../machines/index.mjs';
import { readFixed } from './cloudflared.mjs';
import { gatewayAddons } from './gateways.mjs';
import { GATEWAY_NEEDS, atLeast } from './owncopy.mjs';
import { entryOf } from './trouteaipublic.mjs';

const OWN_PAGE = 'This gateway cannot list its providers for Hoprig yet (an older version), so Add opens the gateway\'s own page.';
const KEY_NAME = /^Hoprig\b/;
const REDIRECT = 'http://localhost:8080/callback';
const TICKETS_MAX = 4;
const CODE = /^[A-Za-z0-9_-]{1,128}$/; // a one-time sign-in code, as the gateway makes it (base64url)

/** The words for an account's last error, in plain terms. */
export function errorWords(text, code) {
  const t = String(text || '');
  const c = String(code || '');
  if (!t && !c) return null;
  if (/\b(401|403)\b|invalid.{0,12}(key|token|credential)|unauthori[sz]ed|expired|revoked|forbidden/i.test(`${t} ${c}`)) return 'The provider refused the key or the sign-in. Add the account again.';
  if (/\b429\b|rate.?limit|quota|too many|limit (is )?reached|exhausted/i.test(`${t} ${c}`)) return 'The provider says its limit is reached.';
  if (/ENOTFOUND|ECONN|ETIMEDOUT|timed? ?out|network|fetch failed|unreachable/i.test(t)) return 'Hoprig could not reach the provider.';
  return plain(t, 160) || null;
}

/** One account of the gateway's list, with its state in a word and its trouble in a sentence. */
export function accountView(a, now = Date.now()) {
  const limited = a.limitedUntil && a.limitedUntil > now;
  const bad = a.lastError || ['error', 'expired', 'unavailable', 'failed'].includes(String(a.status || '').toLowerCase());
  const state = !a.on ? 'off' : limited ? 'limited' : bad ? 'error' : ['active', 'success', 'ok'].includes(String(a.status || '').toLowerCase()) ? 'ok' : 'new';
  return { id: a.id, provider: a.provider, name: a.name, email: a.email, on: a.on, state, says: state === 'limited' ? 'Its limit is reached for now.' : state === 'error' ? errorWords(a.lastError, a.errorCode) || 'The last test failed.' : null, lastTested: a.lastTested, limitedUntil: limited ? a.limitedUntil : null };
}

/**
 * Add account's list (GET …/providers): the providers a coding session most often uses through the gateway come first,
 * in this order and marked `first`; the rest follow by name. A Claude sign-in is not offered: a subscription is used only
 * by Claude Code itself, never through the gateway (docs/PROVIDERS.md).
 */
export const COMMON_PROVIDERS = ['openai', 'gemini', 'openrouter', 'deepseek', 'moonshot', 'kimi-coding', 'glm', 'minimax', 'qwen-cloud', 'xai', 'github', 'ollama-local'];
export const NOT_HERE = ['claude', 'claude-web'];
const NOT_HERE_SAYS = 'A Claude subscription is used by Claude Code itself, never through TRouteAI. Add it under Providers, Add provider, Claude subscription.';
export function catalogList(providers) {
  const kept = providers.filter((p) => !NOT_HERE.includes(p.id));
  const first = COMMON_PROVIDERS.map((id) => kept.find((p) => p.id === id)).filter(Boolean).map((p) => ({ ...p, first: true }));
  const rest = kept.filter((p) => !COMMON_PROVIDERS.includes(p.id)).sort((x, y) => x.name.localeCompare(y.name, 'en', { sensitivity: 'base' }));
  return [...first, ...rest];
}

export function gatewayManageFeature(ctx, opts = {}) {
  const list = opts.addons || (() => gatewayAddons());
  const name = opts.computer || (() => defaultHubLabel());
  const call = opts.call || callGateway;
  const keyed = opts.withKey || withManageKey;
  const folderOf = opts.folder || (() => dataFolder()); // the one data folder rule, as the start line and Set up use it
  const now = opts.now || Date.now;
  const auto = opts.auto || autoswitch;
  const tickets = new Map();
  const fail = (status, message, extra = {}) => Object.assign(new ctx.HttpError(status, message), extra);
  const URLS = '[a-z][a-z0-9-]{0,30}';
  const ID = '([A-Za-z0-9_-]{1,120})';

  // Tia's door and a chat's yes write a combo (it holds no key) only as the act of a card of his for that very act:
  // `fits(value)` holds the card's values to what this request does. Every other route is the owner's page only.
  const comboCard = (id, fits) => {
    const c = confirmedCard();
    return c?.tool === 'hoprig_act' && c.input.act === 'gateway-combo' && c.input.item === id && fits(c.input.value || {});
  };
  const notHers = () => fail(403, 'The gateway\'s accounts, combos and keys are managed only by its owner, on the page');
  const isHers = (req) => !!ctx.caller && ctx.caller(req) === 'self';
  const refuseSelf = (req) => {
    if (isHers(req)) throw notHers();
  };
  /** The shipped gateway and its call options, or a 404 for another. */
  function target(id) {
    const a = list().find((x) => x.id === id);
    if (!a || a.defined === true || !a.gateway) throw fail(404, 'Hoprig manages only the gateway it installs; a gateway you added yourself keeps its own page.');
    return { addon: a, opts: { port: Number(a.gateway.port()), folder: folderOf(a), deps: opts.deps } };
  }
  const run = async (fn) => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ManageError) throw fail(e.status === 404 ? 404 : e.status === 504 ? 504 : e.status >= 500 ? 502 : 409, e.message, { details: { code: e.code, ...(e.leftKey ? { leftKey: e.leftKey } : {}) } });
      throw e;
    }
  };
  async function get(req, id) {
    refuseSelf(req);
    return target(id);
  }
  async function post(req, id, fits = null) {
    if (!fits) refuseSelf(req);
    const b = await ctx.readJson(req);
    if (fits && isHers(req) && !comboCard(id, (v) => fits(v, b))) throw notHers();
    if (typeof b.confirm !== 'string' || b.confirm !== name()) throw Object.assign(fail(400, `confirm it for this computer: send confirm with its name (${name()})`), { details: { code: 'confirm' } });
    return { b, ...target(id) };
  }
  const pastedKey = (b) => {
    const key = typeof b.apiKey === 'string' ? b.apiKey.trim() : '';
    if (!key || key.length > 4000 || /[\s\x00-\x1f]/.test(key)) throw fail(400, 'Paste the key as it is, on one line, without spaces.'); // eslint-disable-line no-control-regex
    return key;
  };
  const sId = (v) => (typeof v === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(v) ? v : null);
  const provId = (v) => (typeof v === 'string' && /^[a-z0-9][a-z0-9-]{0,59}$/.test(v) ? v : null);
  const needProvider = (b) => {
    const id = provId(b.provider) || (() => { throw fail(400, 'say which provider to add'); })();
    if (NOT_HERE.includes(id)) throw fail(409, NOT_HERE_SAYS);
    return id;
  };

  /** The catalog when the gateway answers it, else null (an older version). */
  const catalogOf = async (o) => {
    try {
      const c = await call('GET', '/api/providers/catalog', o);
      return c.providers.length ? c.providers : null;
    } catch (e) {
      if (e instanceof ManageError && e.code === 'absent') return null;
      throw e;
    }
  };
  /** True only when the gateway's version is known and older than the one the list of providers and the sign-in link need. */
  const tooOld = async (addon) => {
    const v = addon.status ? (await Promise.resolve(addon.status({ version: false })).catch(() => ({}))).version : null;
    return Boolean(v) && !atLeast(v, GATEWAY_NEEDS);
  };
  /** The Free combo's offer (freecombo.mjs freeOffer), or null when the gateway does not run, is older or refuses. */
  const freeOf = async (o) => {
    try {
      const [combos, summary] = await Promise.all([call('GET', '/api/combos', o), call('GET', '/api/free-tier/summary', o)]);
      return freeOffer(combos, summary);
    } catch (e) {
      if (e instanceof ManageError) return null;
      throw e;
    }
  };
  /** True only when the add-on says it is not installed on this computer (a status that cannot be read is not that). */
  const absentHere = async (addon) => {
    if (typeof addon.status !== 'function') return false;
    const st = await Promise.resolve(addon.status({ version: false })).catch(() => null);
    return Boolean(st) && st.installed === false;
  };
  const flowOf = async (o, provider) => (await catalogOf(o))?.find((p) => p.id === provider)?.flow || null;
  const https = (u) => (typeof u === 'string' && /^https:\/\/[^\s]+$/.test(u) ? u : null);

  function keep(t) {
    for (const [k, v] of tickets) if (v.until < now()) tickets.delete(k);
    while (tickets.size >= TICKETS_MAX) tickets.delete(tickets.keys().next().value);
    const id = randomBytes(12).toString('hex');
    tickets.set(id, t);
    return id;
  }
  const ticketOf = (b, kind) => {
    const t = typeof b.ticket === 'string' ? tickets.get(b.ticket) : null;
    if (!t || t.kind !== kind) throw fail(410, 'This step is over. Start the sign-in again.');
    if (t.until < now()) {
      tickets.delete(b.ticket);
      throw fail(410, 'This step ran out of time. Start the sign-in again.');
    }
    return t;
  };

  return {
    name: 'gatewaymanage',
    routes: [
      ['GET', new RegExp(`^/api/gatewayhost/(${URLS})/accounts$`), async (req, m) => {
        const { opts: o } = await get(req, m[1]);
        const r = await run(() => call('GET', '/api/providers', o));
        return { computer: name(), accounts: r.accounts.map((a) => accountView(a, now())) };
      }],
      ['GET', new RegExp(`^/api/gatewayhost/(${URLS})/limits$`), async (req, m, q) => {
        const { opts: o } = await get(req, m[1]);
        const one = q && q.get ? q.get('account') : null;
        if (one !== null) {
          const id = sId(one) || (() => { throw fail(400, 'say which account'); })();
          const r = await run(() => call('GET', `/api/usage/${id}`, o));
          return { limits: { [id]: { plan: r.plan, message: r.message, fetchedAt: now(), windows: r.windows } } };
        }
        return run(() => call('GET', '/api/usage/provider-limits', o));
      }],
      ['POST', new RegExp(`^/api/gatewayhost/(${URLS})/accounts/${ID}/test$`), async (req, m) => {
        const { opts: o } = await post(req, m[1]);
        const r = await run(() => call('POST', `/api/providers/${m[2]}/test`, { ...o, body: {} }));
        return { valid: r.valid, says: r.valid ? null : errorWords(r.error) || 'The test failed.' };
      }],
      ['POST', new RegExp(`^/api/gatewayhost/(${URLS})/accounts/${ID}/on$`), async (req, m) => {
        const { b, opts: o } = await post(req, m[1]);
        if (typeof b.on !== 'boolean') throw fail(400, 'say on: true or on: false');
        await run(() => call('PATCH', '/api/providers', { ...o, body: { ids: [m[2]], isActive: b.on } }));
        return { ok: true, on: b.on };
      }],
      ['POST', new RegExp(`^/api/gatewayhost/(${URLS})/accounts/${ID}/remove$`), async (req, m) => {
        const { opts: o } = await post(req, m[1]);
        await run(() => call('DELETE', `/api/providers/${m[2]}`, o));
        return { ok: true };
      }],
      ['GET', new RegExp(`^/api/gatewayhost/(${URLS})/providers$`), async (req, m) => {
        const { addon, opts: o } = await get(req, m[1]);
        if (await tooOld(addon)) return { catalog: false, needs: GATEWAY_NEEDS, sentence: `Adding an account from a list needs ${addon.title} ${GATEWAY_NEEDS}. Press Update.` };
        const providers = await run(() => catalogOf(o));
        return providers ? { catalog: true, providers: catalogList(providers) } : { catalog: false, sentence: OWN_PAGE };
      }],
      ['POST', new RegExp(`^/api/gatewayhost/(${URLS})/add/key$`), async (req, m) => {
        const { b, opts: o } = await post(req, m[1]);
        const provider = needProvider(b);
        const key = pastedKey(b);
        const label = typeof b.name === 'string' && b.name.trim() ? plain(b.name, 100) : provider;
        const flow = await run(() => flowOf(o, provider));
        if (flow && flow !== 'api-key') throw fail(409, 'This provider does not take a pasted key here: choose its sign-in instead.');
        const made = await run(() => call('POST', '/api/providers', { ...o, body: { provider, apiKey: key, name: label } }));
        if (!made.id) return { id: null, valid: null, says: 'The gateway added it, but gave no number to test it with. Open the list and press Test.' };
        const t = await run(() => call('POST', `/api/providers/${made.id}/test`, { ...o, body: {} }));
        return { id: made.id, valid: t.valid, says: t.valid ? null : errorWords(t.error) || 'The test failed.' };
      }],
      ['POST', new RegExp(`^/api/gatewayhost/(${URLS})/add/code$`), async (req, m) => {
        const { b, opts: o } = await post(req, m[1]);
        const provider = needProvider(b);
        const flow = await run(() => flowOf(o, provider));
        if (flow && flow !== 'device-code') throw fail(409, 'This provider does not sign in with a code.');
        const d = await run(() => keyed(o, (send) => send('GET', `/api/oauth/${provider}/device-code`)));
        const link = https(d.link);
        if (!d.deviceCode || !d.userCode || !link) throw fail(409, 'The gateway did not give a code and a link for this provider. Use its own page.');
        const until = now() + Math.min(d.expiresIn, 900) * 1000;
        const ticket = keep({ kind: 'code', provider, deviceCode: d.deviceCode, codeVerifier: d.codeVerifier, extraData: d.extraData, until, next: 0, every: Math.max(3, d.interval) * 1000 });
        return { ticket, userCode: d.userCode, link, interval: Math.max(3, d.interval), expiresIn: Math.round((until - now()) / 1000) };
      }],
      ['POST', new RegExp(`^/api/gatewayhost/(${URLS})/add/poll$`), async (req, m) => {
        const { b, opts: o } = await post(req, m[1]);
        const t = ticketOf(b, 'code');
        if (now() < t.next) return { pending: true };
        t.next = now() + t.every;
        const body = { deviceCode: t.deviceCode, ...(t.codeVerifier ? { codeVerifier: t.codeVerifier } : {}), ...(t.extraData ? { extraData: t.extraData } : {}) };
        const r = await run(() => keyed(o, (send) => send('POST', `/api/oauth/${t.provider}/poll`, body)));
        if (r.success) {
          tickets.delete(b.ticket);
          return { done: true };
        }
        if (r.pending || r.error === 'slow_down') {
          if (r.error === 'slow_down') t.every += 5000;
          return { pending: true };
        }
        tickets.delete(b.ticket);
        throw fail(409, plain(r.description || r.error || 'The sign-in did not finish.', 200));
      }],
      ['POST', new RegExp(`^/api/gatewayhost/(${URLS})/add/link$`), async (req, m) => {
        const { b, opts: o } = await post(req, m[1]);
        const provider = needProvider(b);
        const flow = await run(() => flowOf(o, provider));
        if (flow && flow !== 'link-and-paste') throw fail(409, 'This provider does not sign in with a link.');
        const a = await run(() => keyed(o, (send) => send('GET', `/api/oauth/${provider}/authorize?redirect_uri=${encodeURIComponent(REDIRECT)}`)));
        const link = https(a.authUrl);
        if (!link || a.supported === false || !a.codeVerifier && !a.state) throw fail(409, a.error || 'The gateway gave no sign-in link for this provider. Use its own page.');
        const ticket = keep({ kind: 'link', provider, codeVerifier: a.codeVerifier, state: a.state, redirectUri: a.redirectUri || REDIRECT, until: now() + 15 * 60_000 });
        return { ticket, link };
      }],
      ['POST', new RegExp(`^/api/gatewayhost/(${URLS})/add/finish$`), async (req, m) => {
        const { b, opts: o } = await post(req, m[1]);
        const t = ticketOf(b, 'link');
        const text = typeof b.address === 'string' ? b.address.trim() : '';
        if (!text || text.length > 4000) throw fail(400, 'Paste the address the browser ended on after you signed in.');
        let code = null;
        let state = null;
        try {
          const u = new URL(text);
          code = u.searchParams.get('code');
          state = u.searchParams.get('state');
        } catch {
          code = /^[\w.~%-]{6,2000}$/.test(text) ? text : null; // a bare code
        }
        if (!code) throw fail(400, 'That address has no code in it. Paste the whole address of the page the browser ended on.');
        if (state && t.state && state !== t.state) throw fail(409, 'That address belongs to another sign-in. Start again and paste the new one.');
        await run(() => keyed(o, (send) => send('POST', `/api/oauth/${t.provider}/exchange`, { code, redirectUri: t.redirectUri, ...(t.codeVerifier ? { codeVerifier: t.codeVerifier } : {}), ...(t.state ? { state: t.state } : {}) })));
        tickets.delete(b.ticket);
        return { done: true };
      }],
      ['POST', new RegExp(`^/api/gatewayhost/(${URLS})/add/cancel$`), async (req, m) => {
        const { b } = await post(req, m[1]);
        if (typeof b.ticket === 'string') tickets.delete(b.ticket);
        return { ok: true };
      }],
      // A ready row the gateway carries (OpenAI for Claude Code): the account, the combo "hoprig" and the provider, in one press.
      // Billed per use: it joins Auto mode's order only when "Also use pay-per-use providers" is on already.
      ['POST', new RegExp(`^/api/gatewayhost/(${URLS})/preset$`), async (req, m) => {
        const { b, addon, opts: o } = await post(req, m[1]);
        const provider = provId(b.preset);
        if (!provider || getPreset(provider)?.via !== 'gateway') throw fail(400, 'say which ready provider to add through the gateway');
        const key = pastedKey(b);
        const bound = (method, p, extra = {}) => call(method, p, { ...o, ...extra });
        const r = await run(() => addGatewayKey({ call: bound, gateway: addon.profile(), provider, key, computer: name(), ManageError }));
        const paid = readProfile(r.name)?.paid === true;
        const autoOn = !paid || auto.getAutoSwitch().payPerUse === true;
        if (autoOn) auto.setAutoSwitch({ order: [...(auto.getAutoSwitch().order || []).filter((n) => n !== r.name), r.name] });
        return { ok: true, name: r.name, label: r.label, paid, autoOn, needsAllow: !autoOn };
      }],
      ['POST', new RegExp(`^/api/gatewayhost/(${URLS})/preset/([a-z0-9][a-z0-9_-]{0,31})/remove$`), async (req, m) => {
        const { opts: o } = await post(req, m[1]);
        if (!validName(m[2])) throw fail(400, 'say which provider');
        const bound = (method, p, extra = {}) => call(method, p, { ...o, ...extra });
        await run(() => removeGatewayKey({ call: bound, name: m[2], ManageError }));
        try {
          const a = auto.getAutoSwitch();
          if ((a.order || []).includes(m[2])) auto.setAutoSwitch({ order: a.order.filter((n) => n !== m[2]) });
          auto.clearLimited(m[2]);
        } catch {
          /* nothing recorded */
        }
        return { ok: true };
      }],
      ['GET', new RegExp(`^/api/gatewayhost/(${URLS})/combos$`), async (req, m) => {
        // Hers too, with no card: she reads the names and models (never more) to make the card of a removal.
        const { opts: o } = target(m[1]);
        const r = await run(() => call('GET', '/api/combos', o));
        return isHers(req) ? { combos: (r.combos || []).map((c) => ({ id: c.id, name: c.name, models: c.models })) } : r;
      }],
      ['GET', new RegExp(`^/api/gatewayhost/(${URLS})/combos/options$`), async (req, m, q) => {
        const { opts: o } = await get(req, m[1]);
        const want = String((q && q.get && q.get('name')) || '').trim().toLowerCase();
        const r = await run(() => call('GET', '/api/combos/builder/options', o));
        const providers = r.providers.filter((p) => p.active > 0 && p.models.length);
        const suggested = want ? providers.flatMap((p) => p.models).filter((x) => [x.id, x.qualified, x.name].some((n) => String(n).toLowerCase() === want || String(n).toLowerCase().endsWith(`/${want}`))).map((x) => x.qualified) : [];
        return { providers, suggested };
      }],
      ['POST', new RegExp(`^/api/gatewayhost/(${URLS})/combos/make$`), async (req, m) => {
        const { b, opts: o } = await post(req, m[1], (v, body) => !v.remove && body.name === v.name && JSON.stringify(body.models ?? null) === JSON.stringify(v.models ?? null));
        const comboName = typeof b.name === 'string' ? b.name.trim() : '';
        if (!comboName) throw fail(400, 'Type a name for the combo.');
        if (!/^[a-zA-Z0-9_/.\-[\] ]{1,100}$/.test(comboName)) throw fail(400, 'A combo\'s name has letters, digits, spaces and - _ / . [ ] only, up to 100.');
        const r = await run(() => call('GET', '/api/combos/builder/options', o));
        const known = new Set(r.providers.filter((p) => p.active > 0).flatMap((p) => p.models.map((x) => x.qualified)));
        let models = Array.isArray(b.models) ? b.models.filter((x) => typeof x === 'string') : [];
        if (!models.length) models = r.providers.filter((p) => p.active > 0).flatMap((p) => p.models).filter((x) => [x.id, x.name].some((n) => String(n).toLowerCase() === comboName.toLowerCase())).map((x) => x.qualified);
        if (!models.length) throw fail(409, `No account of the gateway offers a model called ${comboName}. Choose the models the combo should send to.`, { details: { code: 'pick' } });
        const bad = models.find((x) => !known.has(x));
        if (bad) throw fail(409, `${plain(bad, 80)} is not offered by an account that is on.`);
        const made = await run(() => call('POST', '/api/combos', { ...o, body: { name: comboName, models, strategy: 'priority' } }));
        return { id: made.id, name: comboName, models };
      }],
      ['POST', new RegExp(`^/api/gatewayhost/(${URLS})/combos/${ID}/remove$`), async (req, m) => {
        const { opts: o } = await post(req, m[1], (v) => v.remove === true);
        // The card names the combo; the address names its id: the two must be one combo.
        if (isHers(req)) {
          const { combos } = await run(() => call('GET', '/api/combos', o));
          const named = (combos || []).find((c) => c.id === m[2]);
          if (!comboCard(m[1], (v) => named?.name === v.name)) throw notHers();
        }
        await run(() => call('DELETE', `/api/combos/${m[2]}`, o));
        return { ok: true };
      }],
      // Free models: offered where the gateway answers as 1.3.0 or newer, and as its set-up where it is not installed;
      // any other refusal or silence (an older or stopped gateway) is no offer.
      ['GET', new RegExp(`^/api/gatewayhost/(${URLS})/free$`), async (req, m) => {
        const { addon, opts: o } = await get(req, m[1]);
        const offer = await freeOf(o);
        // No TRouteAI on this computer: the offer is its set-up (on its own page), so free models are one step away.
        if (!offer && (await absentHere(addon))) return { offer: { state: 'install', comboId: null, steps: 0, figure: null, trains: [], consented: consented(), provider: null, port: o.port } };
        if (!offer) return { offer: null };
        const mine = addon.profile ? freeProvider(addon.profile()) : null;
        return { offer: { ...offer, consented: consented(offer.trains), provider: mine ? mine.name : null, port: o.port } };
      }],
      ['POST', new RegExp(`^/api/gatewayhost/(${URLS})/free/use$`), async (req, m) => {
        const { b, addon, opts: o } = await post(req, m[1]);
        const offer = await freeOf(o);
        if (!offer && (await absentHere(addon))) throw fail(409, `${addon.title} is not set up on this computer. Set it up first (Providers → ${addon.title}).`, { details: { code: 'install' } });
        if (!offer) throw fail(409, `This ${addon.title} has no Free combo. Update it (Providers → ${addon.title}, Manage, Update).`, { details: { code: 'absent' } });
        if (offer.state !== 'ready') throw fail(409, `${addon.title}'s Free combo has no free tier yet. Open ${addon.title}, add a free key, then in Combos press Free.`, { details: { code: offer.state } });
        if (offer.trains.length && !consented(offer.trains)) {
          if (b.consent !== true) throw fail(409, `Tick the line first: the free tier of ${offer.trains.join(', ')} may use your prompts to improve its company's products.`, { details: { code: 'consent' } });
          keepConsent(offer.trains, new Date(now()));
        }
        const bound = (method, p, extra = {}) => call(method, p, { ...o, ...extra });
        const r = await run(() => useFreeCombo({ call: bound, gateway: addon.profile(), computer: name(), ManageError }));
        return { ok: true, name: r.name, label: r.label };
      }],
      ['GET', new RegExp(`^/api/gatewayhost/(${URLS})/keys$`), async (req, m) => {
        const { opts: o } = await get(req, m[1]);
        const r = await run(() => call('GET', '/api/keys', o));
        return { keys: r.keys.filter((k) => KEY_NAME.test(k.name || '')).map((k) => ({ id: k.id, name: k.name, createdAt: k.createdAt })) };
      }],
      ['POST', new RegExp(`^/api/gatewayhost/(${URLS})/keys/${ID}/remove$`), async (req, m) => {
        const { opts: o } = await post(req, m[1]);
        const r = await run(() => call('GET', '/api/keys', o));
        const k = r.keys.find((x) => x.id === m[2]);
        if (!k || !KEY_NAME.test(k.name || '')) throw fail(409, 'Hoprig removes only the keys it made itself. Other keys are removed in the gateway\'s own page.');
        await run(() => call('DELETE', `/api/keys/${m[2]}`, o));
        return { ok: true };
      }],
      // Open its own page signed in. Only the path /login/link and its code are kept from what the gateway answers; the address
      // is built here: this computer's own (where 'local', host localhost or 127.0.0.1) or its public name (where 'public', for
      // the owner's own browser, while that name is on). A gateway that has no such link (404) gets url null and a line.
      ['POST', new RegExp(`^/api/gatewayhost/(${URLS})/open$`), async (req, m) => {
        const { b, addon, opts: o } = await post(req, m[1]);
        const where = b.where === 'public' ? 'public' : 'local';
        let base = null;
        if (where === 'local') {
          if (!['localhost', '127.0.0.1'].includes(b.host)) throw fail(400, 'Say which of this computer\'s own names the page is opened under: localhost or 127.0.0.1.');
          base = `http://${b.host}:${o.port}`;
        } else if ((opts.tokenOf || tokenIdOf)(req) === null && req.headers && req.headers.cookie) {
          const e = entryOf((opts.fixed || readFixed)());
          base = e ? `https://${e.hostname}` : null;
        }
        if (base && (await tooOld(addon))) return { url: null, needs: GATEWAY_NEEDS, says: `Opening ${addon.title} signed in needs ${addon.title} ${GATEWAY_NEEDS}. Press Update.` };
        if (!base) return { url: null, says: where === 'public' ? `${addon.title} opens here once its public address is on.` : null };
        let r = null;
        try {
          r = await call('POST', '/api/auth/link', { ...o, body: {} });
        } catch (e) {
          if (!(e instanceof ManageError) || e.code !== 'absent') throw e instanceof ManageError ? fail(e.status >= 500 ? 502 : 409, e.message, { details: { code: e.code } }) : e;
        }
        let code = null;
        try {
          const u = new URL(r?.url || '');
          if (u.pathname === '/login/link' && [...u.searchParams.keys()].join() === 'code' && CODE.test(u.searchParams.get('code') || '')) code = u.searchParams.get('code');
        } catch {
          code = null;
        }
        if (code) return { url: `${base}/login/link?code=${code}`, says: null };
        const file = path.join(o.folder, 'initial-admin-password.txt');
        return { url: null, says: fs.existsSync(file) ? `${addon.title} asks for its password. The first one is in the file ${file} on ${name()}.` : `${addon.title} asks for the password you set for it.` };
      }],
    ],
  };
}
