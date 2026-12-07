// "Make like this computer": a computer of the hub takes the hub's session defaults, Auto mode, the bypass switch and
// the working rules text, and nothing else of its settings changes. The hub sends its own values over its token link
// with its page mark (relay.mjs OWNER_PAGE_HEADER); this computer accepts them only from the owner's page here or a hub
// of his (workspace/whomay.mjs). Provider names are this computer's: its own file of that name, else the hub's row of
// it (hub-<name>, src/hubprov/rows.mjs), else the name is left out. No key travels.
//   POST /api/machine/level   { sessionDefaults, autoSwitch, allowBypass, rules }   → { ok, left, said }
import fs from 'node:fs';
import path from 'node:path';
import { getAutoSwitch, setAutoSwitch } from '../autoswitch.mjs';
import { BYPASS, ALL } from '../bypassgate.mjs';
import { cleanSessionDefaults } from '../config.mjs';
import { claudeDir, stateDir } from '../paths.mjs';
import { RULES_FILE } from '../pcsetup/rules.mjs';
import { readOwnProfile, readProfile } from '../profiles.mjs';
import { hubRowName } from '../hubprov/rows.mjs';
import { ownerPageOnly } from '../workspace/whomay.mjs';
import { replaceFile } from '../replacefile.mjs';

export const LEVEL_PATH = '/api/machine/level';
const RULES_MAX = 64 * 1024;
const AUTO_KEYS = ['enabled', 'mode', 'order', 'returnToPreferred', 'backWhen', 'cooldownMinutes', 'prompt'];
const rulesFile = (base = claudeDir()) => path.join(base, 'rules', RULES_FILE);
const readText = (f) => {
  try {
    return fs.readFileSync(f, 'utf8');
  } catch {
    return null;
  }
};

/** What the hub sends: its own values, read from its config and files. */
export function levelPayload(cfg, { auto = getAutoSwitch(), base = claudeDir() } = {}) {
  const a = Object.fromEntries(AUTO_KEYS.filter((k) => auto[k] !== undefined).map((k) => [k, auto[k]]));
  const rules = readText(rulesFile(base));
  return { sessionDefaults: cfg.sessionDefaults || {}, autoSwitch: a, allowBypass: cfg.allowBypass === true, ...(rules !== null && rules.length <= RULES_MAX ? { rules } : {}) };
}

/** The name on this computer for the hub's provider `n`: its own file, else the hub's row, else null. */
export function localName(n) {
  if (typeof n !== 'string') return null;
  if (readOwnProfile(n)) return n;
  const row = hubRowName(n);
  return readProfile(row) ? row : null;
}

/** Apply payload `b` here. `ctx`: { config, saveConfig, root, bypassChanged }. → { left: [names not here], said }. */
export function applyLevel(b, ctx, { base = claudeDir(), now = Date.now } = {}) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw Object.assign(new Error('send the main computer\'s settings'), { status: 400 });
  const left = new Set();
  const map = (n) => {
    const x = localName(n);
    if (!x) left.add(n);
    return x;
  };
  const said = [];
  // Everything is checked first; nothing is saved when a part is wrong.
  let d = cleanSessionDefaults(b.sessionDefaults || {});
  if (d.helpers) {
    const p = map(d.helpers.provider);
    d = p ? { ...d, helpers: { ...d.helpers, provider: p } } : { ...d, helpers: undefined };
  }
  if (d.others) {
    const o = d.others.map(map).filter(Boolean);
    d = { ...d, others: o.length ? o : undefined };
  }
  d = cleanSessionDefaults(d);
  const allow = b.allowBypass === true && !ctx.root;
  if ((d.permissionMode === BYPASS || d.permissionMode === ALL) && !allow) {
    d = { ...d, permissionMode: undefined };
    d = cleanSessionDefaults(d);
    said.push(ctx.root ? 'bypass permissions mode left out: Hoprig runs as root there' : 'bypass permissions mode left out: it is off on the main computer');
  }
  let auto = null;
  if (b.autoSwitch !== undefined) {
    if (!b.autoSwitch || typeof b.autoSwitch !== 'object' || Array.isArray(b.autoSwitch)) throw Object.assign(new Error('autoSwitch must be an object'), { status: 400 });
    auto = Object.fromEntries(AUTO_KEYS.filter((k) => b.autoSwitch[k] !== undefined).map((k) => [k, b.autoSwitch[k]]));
    if (auto.order !== undefined) auto.order = Array.isArray(auto.order) ? [...new Set(auto.order.map(map).filter(Boolean))] : auto.order;
  }
  let rules = null;
  if (b.rules !== undefined) {
    if (typeof b.rules !== 'string' || b.rules.length > RULES_MAX) throw Object.assign(new Error('the rules text is too long'), { status: 400 });
    rules = b.rules;
  }
  const before = getAutoSwitch();
  // Saved: the switch first (a bypass default needs it), then the defaults, Auto mode, the rules.
  ctx.saveConfig({ allowBypass: allow, bypassKept: null });
  ctx.saveConfig({ sessionDefaults: d });
  if (auto) {
    try {
      setAutoSwitch(auto);
    } catch (e) {
      setAutoSwitch(before);
      throw Object.assign(new Error(e.message), { status: 400 });
    }
  }
  if (rules !== null) {
    const f = rulesFile(base);
    const cur = readText(f);
    if (cur !== rules) {
      if (cur !== null) {
        const keep = path.join(stateDir(), `rules-before-level-${now()}.md`);
        fs.mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
        fs.writeFileSync(keep, cur, { mode: 0o600 });
        said.push(`the rules text as it was is kept in ${keep}`);
      }
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(`${f}.tmp`, rules);
      replaceFile(`${f}.tmp`, f);
      said.push('the working rules are the main computer\'s');
    }
  }
  ctx.bypassChanged?.();
  if (left.size) said.push(`not on this computer, left out: ${[...left].join(', ')}`);
  return { ok: true, left: [...left], said };
}

/** The computer's route. `o.tokenId(req)`: the machine token's id (tests hand one in). */
export function levelFeature(ctx, o = {}) {
  return {
    name: 'level',
    routes: [
      ['POST', /^\/api\/machine\/level$/, async (req) => {
        const tokenId = o.tokenId || (await import('./index.mjs')).tokenIdOf;
        try {
          await ownerPageOnly({ ...req, headers: req.headers || {} }, ctx, 'Making this computer like your main computer', { tokenId });
        } catch (e) {
          throw new ctx.HttpError(403, e.message);
        }
        const b = await ctx.readJson(req);
        try {
          return applyLevel(b, { config: ctx.config, saveConfig: ctx.saveConfig, root: ctx.root === true, bypassChanged: o.bypassChanged });
        } catch (e) {
          throw new ctx.HttpError(e.status || 400, e.message);
        }
      }],
    ],
  };
}
