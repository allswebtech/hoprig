// The roles of a mission's sessions: files of the product, `roles/<name>/ROLE.md` (front matter, then the text the
// session is given), in the shape of the bundled skills. They are taken as they ship, never made here; each is read
// strictly: every key known and present, every value of its kind, so a broken role file makes no session at all.
//
// A role says its purpose, the skills it loads, what it may touch, the kind of work it does (code: written and checked,
// by the coder of the model table; run: running and recording, by the runner), an optional override of the table's model
// and effort per kind of work (model-run, model-code, model-unknown), the tools
// its session has (allow: file tools only) and may never use (deny), what it may never do, how its result is checked
// (tests, file, diff, verdict) and whether it may write (readonly). A role never asks the owner: its session runs where
// nobody is asked (a run that ends by itself), and what it could not do comes back as the mission's word to him.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EFFORTS, OVERRIDE_MODELS } from '../config.mjs';
import { KINDS, TIERS, kindUp, tierOf } from '../models/tiers.mjs';

export const ROLES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'roles');
export const ROLE_NAMES = Object.freeze(['developer', 'reviewer', 'tester', 'researcher', 'writer', 'ops']);
export const CHECKS = Object.freeze(['tests', 'file', 'diff', 'verdict']);
export const WORKS = Object.freeze(['code', 'run']);
// What a role's session may run, a closed set, each only through the product's own tool server in the box (boxtool.mjs),
// never through a shell: the project's tests, its build (the owner's command per project) and a named script of it.
export const RUNS = Object.freeze(['tests', 'build', 'scripts']);
// Optional: absent, the model and effort come from the table (src/models/kinds.json).
const OPTIONAL = ['model-run', 'model-code', 'model-unknown'];
const KEYS = ['name', 'purpose', 'skills', 'touch', 'work', 'allow', 'deny', 'never', 'runs', 'check', 'readonly'];
const TOOL_RE = /^[A-Za-z][A-Za-z0-9_]*(\([^()\r\n,]{1,80}\))?$/;
// The tools a mission's session may have: the coding tool's file tools, and nothing else. A session has no shell, no
// git and nothing that reaches the network (alone.mjs starts it in the coding tool's restricted mode with exactly
// these tools, so a wider list in a role file could never be given anyway: it is refused here, by name).
export const FILE_TOOLS = Object.freeze(['Read', 'Glob', 'Grep', 'Edit', 'Write']);
const bad = (name, why) => Object.assign(new Error(`the role file of "${name}" ${why}`), { status: 500, details: { code: 'role' } });

/** A role file's text, read strictly. → { name, purpose, skills, touch, work, models: { run?, code?, unknown? } (the overrides), allow, deny, never, check, readonly, text }. */
export function parseRole(text, name) {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(String(text).replace(/\r\n/g, '\n'));
  if (!m) throw bad(name, 'has no front matter');
  const fm = {};
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(':');
    if (i < 1) throw bad(name, `has a line that is no "key: value" (${line.slice(0, 40)})`);
    const k = line.slice(0, i).trim();
    if (!KEYS.includes(k) && !OPTIONAL.includes(k)) throw bad(name, `has an unknown key "${k.slice(0, 30)}"`);
    if (k in fm) throw bad(name, `names "${k}" twice`);
    fm[k] = line.slice(i + 1).trim();
  }
  for (const k of KEYS) if (!(k in fm)) throw bad(name, `has no "${k}"`);
  if (fm.name !== name) throw bad(name, 'names another role');
  if (!WORKS.includes(fm.work)) throw bad(name, `has a bad "work" (one of ${WORKS.join(', ')})`);
  if (!CHECKS.includes(fm.check)) throw bad(name, `has a bad "check" (one of ${CHECKS.join(', ')})`);
  if (!['yes', 'no'].includes(fm.readonly)) throw bad(name, 'has a bad "readonly" (yes or no)');
  // The overrides a role file names, if any: the table decides for every kind it does not name.
  const models = {};
  for (const w of ['run', 'code', 'unknown']) {
    if (!(`model-${w}` in fm)) continue;
    const [model, effort, ...rest] = fm[`model-${w}`].split('/');
    if (rest.length || !OVERRIDE_MODELS.includes(model) || !EFFORTS.includes(effort)) throw bad(name, `has a bad "model-${w}" (model/effort)`);
    models[w] = { model, effort };
  }
  const tools = (k) => {
    const list = fm[k] ? fm[k].split(',').map((x) => x.trim()) : [];
    if (list.length > 40 || list.some((x) => !TOOL_RE.test(x))) throw bad(name, `has a bad "${k}" list`);
    return list;
  };
  const allow = tools('allow');
  const other = allow.find((x) => !FILE_TOOLS.includes(x));
  if (other) throw bad(name, `allows ${other.slice(0, 60)}: a mission's session has the file tools only (${FILE_TOOLS.join(', ')}), no shell, no git and nothing that reaches the network`);
  const deny = tools('deny');
  const readonly = fm.readonly === 'yes';
  // A role that may not write is denied every writing tool, whatever its file says it allows.
  if (readonly && allow.some((x) => /^(Edit|Write)$/.test(x))) throw bad(name, 'may not write and still allows a writing tool');
  if (readonly && !['Edit', 'Write'].every((x) => deny.includes(x))) throw bad(name, 'may not write and does not deny Edit and Write');
  // runs: empty for none, else names of the closed set, each once, in any order (kept in the set's own order).
  const runs = fm.runs ? fm.runs.split(',').map((x) => x.trim()) : [];
  if (runs.some((x) => !RUNS.includes(x)) || new Set(runs).size !== runs.length) throw bad(name, `has a bad "runs" (none, or some of ${RUNS.join(', ')})`);
  // A build or a script writes into the folder: a role that may not write runs nothing.
  if (readonly && runs.length) throw bad(name, 'may not write and still runs something');
  const body = m[2].trim();
  if (!body || body.length > 4000) throw bad(name, 'has no text, or too long a text');
  return { name, purpose: fm.purpose, skills: fm.skills ? fm.skills.split(',').map((x) => x.trim()) : [], touch: fm.touch, work: fm.work, models, allow, deny, never: fm.never, runs: RUNS.filter((x) => runs.includes(x)), check: fm.check, readonly, text: body };
}

let cache = null;
/** Every role, read once from the product's roles folder (`dir`: a test's own). → Map name → role. */
export function loadRoles(dir = ROLES_DIR) {
  if (cache && cache.dir === dir) return cache.roles;
  const roles = new Map();
  for (const n of ROLE_NAMES) roles.set(n, parseRole(fs.readFileSync(path.join(dir, n, 'ROLE.md'), 'utf8'), n));
  cache = { dir, roles };
  return roles;
}

/**
 * Whether a session of hers may take a task, from who does it in Work's words (model.mjs whoOf: "me" for the owner, in
 * a planner's file too): "ai" is the developer's, a role of the closed list is that role's. "me" (an account, a
 * purchase, a yes, anything that goes out) and anyone else stay his: no session is started for them.
 * → { role } or { role: null, his: why }.
 */
export function takeOf(who) {
  if (who === 'ai') return { role: 'developer' };
  // A plan's "review it" task: every task of a mission is read by a reviewer session already, after its own work; a
  // review run on a branch of its own would read nothing. It is his to close once he has seen those reviews.
  if (who === 'reviewer') return { role: null, his: 'a reviewer session reads every task of this mission after its work already: close this one in Work when you agree' };
  if (ROLE_NAMES.includes(who)) return { role: who };
  if (who === 'me') return { role: null, his: 'the plan gives it to you: only you can do it' };
  return { role: null, his: `the plan gives it to "${String(who).slice(0, 40)}", not to one of her roles` };
}

/**
 * The tools a role's session has: its file's alone, all of them file tools (parseRole). The project's test command is
 * never one of them, and neither is git: the gate runs the tests, in a box or not at all (gate.mjs), and the
 * dashboard makes the commit (src/work/alonecommit.mjs). A reviewer gets the branch's diff in its brief.
 */
export const toolsFor = (role) => [...role.allow];

const RUN_WORDS = { tests: 'the project\'s tests', build: 'its build', scripts: 'its scripts' };
/** What a role may run, in the Team tab's plain words. */
export function runsWords(runs) {
  const w = RUNS.filter((x) => runs.includes(x)).map((x) => RUN_WORDS[x]);
  if (!w.length) return 'Runs nothing: it has the file tools only.';
  const list = w.length === 1 ? w[0] : `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}`;
  return `May run: ${list}, in a box: no network, only its own folder.`;
}

// The kind of the table that does a role's work, and the bare alias each tier is when no provider list is at hand.
const KIND_OF_WORK = { run: 'runner', code: 'coder', unknown: 'thinker' };
const ALIAS = { fast: 'haiku', strong: 'sonnet', strongest: 'opus', top: 'opus' };

/**
 * The model and effort for a role's work: its file's own override where it names one, else the table's kind for that
 * work (src/models/kinds.json): the runner (Sonnet, low) runs and records, the coder (Opus, medium) writes and reviews
 * code. `tiers`: the provider's picked tiers (tiers.mjs pickTiers) where known, so the model is one it has; without
 * them the bare alias (the top tier is Opus here: a provider's Fable is never assumed).
 */
/** The kind of the table that does a role's work (runner, coder, thinker), or null where its file names its own model. */
export const kindOf = (role) => (role.models[role.work] ? null : KIND_OF_WORK[role.work] || null);

export function choiceOf(role, tiers = null) {
  if (role.models[role.work]) return role.models[role.work];
  const k = KINDS.kinds.find((x) => x.id === KIND_OF_WORK[role.work]);
  return { model: (tiers && tiers[k.tier]) || ALIAS[k.tier], effort: k.effort };
}

// The bare aliases as a tier set (pickTiers' shape), for a step up when no provider list is at hand.
const ALIAS_TIERS = Object.freeze({ ...ALIAS, fell: [{ tier: 'top', to: 'strongest' }], efforts: {} });
const rankOf = (model) => TIERS.indexOf(tierOf({ id: model })); // -1: a name that says no family

/**
 * The choice for a task's second fix and later: one kind of the table up from the role's kind (tiers.mjs kindUp: a
 * runner's fix on the coder, a coder's on the thinker), or, where that would be no higher than `from` (the thinker, a
 * role file's override above its kind, a model whose family is not known), `from`'s model one effort higher. Never a
 * lower model or effort than `from`. `own`: the model is the owner's own choice, kept; only the effort goes up.
 * → { model, effort, stepped: 'kind' | 'effort' | null, kind? } (null: nothing is higher, the same choice again; kind:
 * the table's kind it stepped to, with 'kind').
 */
export function stepUp(role, from, { tiers = null, own = false } = {}) {
  const up = own ? null : kindUp(KIND_OF_WORK[role.work], tiers || ALIAS_TIERS, from.effort);
  if (up && up.stepped === 'kind' && rankOf(from.model) >= 0 && rankOf(up.model) >= 0) {
    const higher = rankOf(up.model) > rankOf(from.model) || (rankOf(up.model) === rankOf(from.model) && EFFORTS.indexOf(up.effort) > EFFORTS.indexOf(from.effort));
    if (higher) return { model: up.model, effort: up.effort, stepped: 'kind', kind: up.id };
  }
  const next = EFFORTS[EFFORTS.indexOf(from.effort) + 1];
  return next ? { model: from.model, effort: next, stepped: 'effort' } : { model: from.model, effort: from.effort, stepped: null };
}
