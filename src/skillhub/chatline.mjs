// One quiet line in a chat, so a skill that fits is seen where the work happens (docs/SKILLS.md "When a session uses a
// skill"). The coding tool itself decides when to use a skill it has; this only says what it does not have:
//   - a skill that fits the project (hub.suggest: its manifests and the catalog that ships with Hoprig, no AI, nothing
//     fetched; not one offered only because it comes with Hoprig) and is not installed, said once per project and name in no chat twice (<state>/skillhub/chat-said.json);
//   - a chat started in a folder below its project that is a git repository of its own (seen on Claude Code 2.1.333:
//     there it does not read the project's skills; a plain folder below does), said once per chat, also across restarts
//     of the dashboard (the chat's id in the same file).
// Only for an App chat of Claude Code the owner started himself, in the dashboard's allowed folders. A notice is the
// page's own: nothing of it goes to the model. It installs nothing, and it never throws into the chat.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../config.mjs';
import { claudeDir, tilde } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';
import { resolveRoots, within } from '../server/folders.mjs';
import { suggest } from './hub.mjs';
import { signalEvidence } from './detect.mjs';
import { MANIFEST, hubDir, listInstalled, readManifest, scopeOf } from './store.mjs';

export const TOPIC = 'skill-fits';
export const BELOW_TOPIC = 'skills-below';
const NAMED = 5; // names in the line, then "and <n> more"
// A skill offered only because it comes with Hoprig: nothing in the project chose it, so a chat does not say it
// "fits this project" (W1-7); Skills → Suggested keeps it.
const ALWAYS_WHY = signalEvidence(null, 'always');
const readFromProject = (x) => Array.isArray(x.why) && x.why.some((w) => w !== ALWAYS_WHY);

const saidFile = () => path.join(hubDir(), 'chat-said.json');
// What was said: { said: { <folder or YOU>: [names] }, below: [ids of the chats told the line below the project] }.
function readKept() {
  try {
    const m = JSON.parse(fs.readFileSync(saidFile(), 'utf8'));
    return {
      said: m && m.said && typeof m.said === 'object' ? m.said : {},
      below: m && Array.isArray(m.below) ? m.below.filter((x) => typeof x === 'string') : [],
    };
  } catch {
    return { said: {}, below: [] }; // none yet, or unreadable: nothing said
  }
}
const readSaid = () => readKept().said;
// A skill for you in every project is kept under YOU, not a folder (folders are absolute paths): it is said once in all.
const YOU = 'you';
const BELOW_MAX = 500; // the newest chats told the line below: a chat older than that may hear it once more
const saidFor = (said, key) => (Array.isArray(said[key]) ? said[key] : []);
const chatKey = (chat) => (typeof chat.id === 'string' && chat.id && chat.id.length <= 200 ? chat.id : null);
/** Keep as said: `names` for `folder`, `mine` for you in every project, `told` the id of a chat told the line below. */
function keepSaid({ folder = '', names = [], mine = [], told = null }) {
  const { said, below } = readKept();
  if (names.length) said[folder] = [...new Set([...saidFor(said, folder), ...names])];
  if (mine.length) said[YOU] = [...new Set([...saidFor(said, YOU), ...mine])];
  if (told && !below.includes(told)) below.push(told);
  fs.mkdirSync(hubDir(), { recursive: true, mode: 0o700 });
  const tmp = `${saidFile()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, said, ...(below.length ? { below: below.slice(-BELOW_MAX) } : {}) }, null, 2)}\n`, { mode: 0o600 });
  replaceFile(tmp, saidFile());
}

const allowedNow = () => {
  const roots = resolveRoots((loadConfig().server || {}).roots);
  return (real) => roots.some((r) => within(real, r));
};

/** The chat's own list of skills (what Claude Code said at its start), or null while it has said none. */
const ownList = (chat) => {
  const s = chat && chat.info && chat.info.skills;
  return Array.isArray(s) ? new Set(s.map((x) => String(x).split(':').pop())) : null;
};

/** An App chat of Claude Code the owner started himself: not Tia's, not a part, not a Work run or a schedule. */
const owners = (chat) => !!(chat && chat.o && chat.o.owner === true && chat.engine && chat.engine.id === 'claude' && !chat.byTia && !chat.hers && !chat.restoredMark && !chat.paidBudget && typeof chat.cwd === 'string' && path.isAbsolute(chat.cwd));

/** The line for skills that fit the chat's project and are not installed, or null. Writes nothing. */
export function fitLine(chat, allowed = allowedNow()) {
  if (!owners(chat)) return null;
  const own = ownList(chat);
  if (!own) return null;
  let s;
  try {
    s = suggest(chat.cwd, { allowed });
  } catch {
    return null; // outside the allowed folders, gone, unreadable
  }
  const said = readSaid();
  const before = new Set([...saidFor(said, s.project), ...saidFor(said, YOU)]);
  const todo = s.suggestions.filter((x) => readFromProject(x) && !x.installed && !own.has(x.name) && !before.has(x.name));
  if (!todo.length) return null;
  const text = todo.length === 1
    ? `A skill fits this project and is not installed: ${todo[0].name} (${todo[0].why[0]}). Review it under Skills → Suggested.`
    : `${todo.length} skills fit this project and are not installed: ${todo.slice(0, NAMED).map((x) => x.name).join(', ')}${todo.length > NAMED ? ` and ${todo.length - NAMED} more` : ''}. Review them under Skills → Suggested.`;
  return { kind: 'notice', level: 'info', topic: TOPIC, text, link: { text: 'Review', href: `#/skills/suggested/${encodeURIComponent(s.project)}` }, names: todo.filter((x) => x.scope !== 'user').map((x) => x.name), mine: todo.filter((x) => x.scope === 'user').map((x) => x.name), project: s.project };
}

/**
 * The line for a chat started below its project's folder (the nearest folder above with Hoprig's record of the
 * project's skills) whose skills the session's own list does not hold, or null; null too for a chat told it before,
 * also before a restart of the dashboard. Writes nothing.
 */
export function belowLine(chat, allowed = allowedNow()) {
  if (!owners(chat)) return null;
  const own = ownList(chat);
  if (!own) return null;
  const id = chatKey(chat);
  if (id && readKept().below.includes(id)) return null;
  let here;
  try {
    here = fs.realpathSync(chat.cwd);
  } catch {
    return null;
  }
  if (!allowed(here)) return null;
  // The owner's own skills folder, read in every folder: by its real path, as each folder above is compared by its
  // own real path (~/.claude/skills may be a link, into a brain repository; F10 of the live check of 21 Dec 2026).
  const real = (p) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return p;
    }
  };
  const mine = real(path.join(claudeDir(), 'skills'));
  for (let up = path.dirname(here); allowed(up) && up !== path.dirname(up); up = path.dirname(up)) {
    const dir = path.join(up, '.claude', 'skills');
    if (real(dir) === mine || !fs.existsSync(path.join(dir, MANIFEST))) continue;
    const kept = Object.keys(readManifest(dir).skills || {});
    const missing = listInstalled(scopeOf({ project: up }, allowed)).map((x) => x.name).filter((n) => kept.includes(n) && !own.has(n));
    if (!missing.length) return null;
    return { kind: 'notice', level: 'info', topic: BELOW_TOPIC, text: `This chat started in ${tilde(here)}, where the project's skills (${missing.join(', ')}) are not read. Start it in the project's folder to use them.` };
  }
  return null;
}

/** Both lines for `chat`, pushed and kept as said. → the events pushed ([] for none). Never throws. */
export function skillLine(chat) {
  const out = [];
  try {
    const allowed = allowedNow();
    const below = belowLine(chat, allowed);
    if (below) {
      chat.push(below);
      out.push(below);
      if (chatKey(chat)) keepSaid({ told: chatKey(chat) });
    }
    const fit = fitLine(chat, allowed);
    if (fit) {
      const { names, mine, project, ...ev } = fit;
      chat.push(ev);
      out.push(ev);
      keepSaid({ folder: project, names, mine });
    }
  } catch {
    /* a line is never worth a broken chat */
  }
  return out;
}

const looked = new WeakSet();
/**
 * hear.mjs, when the session said its own list: one look per chat, after the event (a read of the project's files
 * can take some milliseconds), so the chat is never held up.
 */
export function sayFittingSkills(chat) {
  if (!chat || typeof chat !== 'object' || looked.has(chat) || !owners(chat) || !ownList(chat)) return;
  looked.add(chat);
  setImmediate(() => skillLine(chat));
}
