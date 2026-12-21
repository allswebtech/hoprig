// Connectors in the dashboard, as a server feature: { name, routes, startMore(chat), start, close }.
//
// Behind the owner's login like every /api route. Tia's token is refused here (she gets no tool and no screen for
// connectors), and every project folder must be inside the dashboard's folders (server.roots). The contract:
//
//   GET  /api/connectors?project=<dir>         { project, connectors, cost: { tools, tokens, how, at } | null, needs }
//   GET  /api/connectors/suggest?project=&q=   { fits, every, yours, known, note }
//   POST /api/connectors/review { from: catalog | yours | registry | address | command | paste | outside | copy, … }
//                                              → { review, cards } (nothing runs)
//   POST /api/connectors/add { review, card, name, scope: 'all' | { project }, secrets }
//   POST /api/connectors/<name>/test           → { state, error, tools, tokens, names }
//   POST /api/connectors/<name>/switch { project | chat, on }  → { ok, when: 'now' | 'reply-end' }
//   POST /api/connectors/<name>/secret { secrets }
//   POST /api/connectors/<name>/remove         → { ok, undo }      POST /api/connectors/undo { undo }
//   POST /api/connectors/<name>/move
//   POST /api/connectors/<name>/signin { step: 'start' | 'finish' | 'out', address? }
//   GET  /api/connectors/<name>/config         → { text }
//   POST /api/connectors/<name>/pair { line }  link again with a panel's new code (pair.mjs)
//   GET  /api/connectors/hosting?project=<dir> the project page's Hosting block (hosting.mjs): { panels }
//   POST /api/connectors/registry { q }        POST /api/connectors/seen
//
// The routes of Hoprig's own list are in routes-own.mjs, the ones of what is known in routes-look.mjs; this file
// holds the list and the start.
import path from 'node:path';
import { realOr, resolveRoots, within } from '../server/folders.mjs';
import { WAITING_LINE, folderEntries, keepTest, lastTest, maskArgs, waitingNames } from './outside.mjs';
import { listOf, lookRoutes } from './routes-look.mjs';
import { ownRoutes } from './routes-own.mjs';
import { dropRunFile, forChat, sweepRunFiles } from './runfile.mjs';
import { hasSecrets, readSecrets } from './secrets.mjs';
import { folderOf, isSignedIn, signinDoor } from './signin.mjs';
import { forFolder, getDef, listDefs, offFor } from './store.mjs';
import { renewDue } from './pair.mjs';
import { hostingOf } from './hosting.mjs';
import { panelWordsFor } from './panelwords.mjs';

const fail = (status, message) => Object.assign(new Error(message), { status });
const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
};
const shownAddress = (url) => {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}${u.pathname}${u.search ? '?…' : ''}`;
  } catch {
    return '';
  }
};

/**
 * A definition of Hoprig's list with its keys in, in the shape Test takes (client.mjs: { kind, url, transport,
 * headers } | { kind, command, args, env }); null when a key it needs is not there. Never sent to a page.
 */
export function liveDef(d) {
  const keys = readSecrets(d.name);
  if (d.secrets.some((x) => typeof keys[x.name] !== 'string' || !keys[x.name])) return null;
  if (d.kind === 'address') return { name: d.name, kind: 'address', url: d.url, transport: d.transport, headers: Object.fromEntries(d.secrets.filter((x) => x.header).map((x) => [x.header, `${x.prefix || ''}${keys[x.name]}`])) };
  return { name: d.name, kind: 'program', command: d.command, args: d.args, env: { ...(d.vars || {}), ...Object.fromEntries(d.secrets.filter((x) => x.env).map((x) => [x.env, keys[x.name]])) } };
}

/** A definition of Hoprig's list as a listed connector (model.mjs) for `project` (null: every project). */
export function ownRow(d, project, now = Date.now()) {
  const off = !!project && offFor(d, project);
  const keyed = hasSecrets(d.name, d.secrets.map((s) => s.name));
  const signed = isSignedIn(d.name, folderOf(project)); // in the Claude Code folder this project's chats use
  const live = keyed ? liveDef(d) : null;
  // The last Test of this definition (routes-look.mjs keeps it by its hash). A browser sign-in is Claude Code's own,
  // which Hoprig's Test cannot use: once he signed in (its mcp_status said connected), "Needs a sign-in" is past.
  const t0 = live ? lastTest(live) : null;
  const t = signed && t0 && t0.state === 'signin' ? null : t0;
  return {
    name: d.name, title: d.title || d.name, for: d.for || null, kind: d.kind,
    runs: d.kind === 'address' ? { address: shownAddress(d.url) } : { command: [d.command, ...maskArgs(d.args)].map((w) => (/^[A-Za-z0-9@%+=:,./_•-]+$/.test(w) ? w : JSON.stringify(w))).join(' ') },
    host: d.kind === 'address' ? hostOf(d.url) : null,
    source: d.source, held: 'hoprig', tools: ['claude'], scope: d.scope === 'all' ? 'all' : 'project', offHere: off,
    state: off ? 'off' : !keyed ? 'key' : t ? t.state : d.signin && !signed ? 'signin' : signed ? 'works' : 'untested',
    error: t && t.state === 'failed' && t.error ? { at: t.at, text: t.error } : null,
    brings: t && t.state === 'works' ? { tools: t.tools, tokens: t.tokens, how: 'estimated', at: t.at, names: t.names || [] } : { tools: null, tokens: null, how: null, at: null, names: [] },
    secret: d.secrets.length ? 'key' : d.signin || signed || !!(t0 && t0.state === 'signin') ? 'signin' : 'none', signedIn: signed, // a Test that asked for a sign-in makes it one
    added: { at: d.added.at || null, by: 'you' }, fresh: false,
    can: { test: true, signin: d.kind === 'address' && (d.signin || signed || !!(t0 && t0.state === 'signin')), switch: true, remove: true, move: false, ...(d.link ? { link: true } : {}) },
    // Linked with a panel's code: its key ends on link.expires; from seven days before, the row is under Needs you.
    ...(d.link ? { link: { expires: d.link.expires, ends: off ? null : renewDue(d.link, now), reach: d.link.reach || '' } } : {}),
  };
}

/** `ctx`: the server's context; `opts`: { chat (the chat feature), allowed(cwd) (D3: a project's yes), stand-ins }. */
export function connectorsFeature(ctx, opts = {}) {
  const roots = () => resolveRoots(ctx.config().server.roots);
  // Tia's token and her door are refused (D6: she gets no tool and no screen for connectors).
  const ownerOnly = (req) => {
    if (/^Bearer\s+tia_/i.test(String(req.headers.authorization || ''))) throw fail(403, 'only the owner manages connectors');
    if (typeof ctx.caller === 'function' && ctx.caller(req) === 'self') throw fail(403, 'only the owner manages connectors');
  };
  /** A project folder from the page: absolute, inside the dashboard's folders; '' or none: every project (null). */
  const projectOf = (v) => {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v !== 'string' || !path.isAbsolute(v) || v.includes('\0')) throw fail(400, 'a project is an absolute folder path');
    // Its ".." resolved first: the check below compares the text, and "<root>/../elsewhere" starts with the root.
    const p = path.resolve(v);
    // …and where it is: a link inside a root may point out of it. A folder not made yet is judged by its nearest
    // existing folder (realOr), so a new project inside a root is still one.
    const all = roots();
    if (!all.some((r) => within(p, r)) || !all.some((r) => within(realOr(p), r))) throw fail(403, 'that folder is outside the folders this dashboard may use');
    return p;
  };
  // The chats that get connectors (D9): Claude Code chats of the owner's, Work's runs, schedules and parts; never a
  // chat of Tia's (hers, or her mark not read yet).
  const mine = (c) => !!c && c.engine && c.engine.id === 'claude' && !c.byTia && !c.hers && !c.restoredMark;
  // D5: a sign-in runs in a Claude Code process of its own with only that connector and no message.
  const signin = signinDoor({ claudeBin: (ctx.config() || {}).claudeBin || 'claude', ...(opts.signin || {}) });
  // Test of one of Hoprig's own (routes-look.mjs): its definition with its key in, when it is for that project.
  const ownDef = (name, project) => {
    const d = getDef(name);
    return d && (!project || forFolder(d, project)) ? liveDef(d) : null;
  };
  // Test of one of Hoprig's own that was signed in through Claude Code: asked through Claude Code's own store.
  const testOwn = async (name, project) => {
    const d = getDef(name);
    if (!d || (project && !forFolder(d, project)) || !isSignedIn(name, folderOf(project))) return null;
    const r = await signin.check(d, project);
    const live = liveDef(d);
    if (live && r.state !== 'untested') keepTest(live, r);
    return r;
  };
  const kit = { ctx, opts, ownerOnly, projectOf, fail, mine, signin, ownDef, testOwn };
  const followed = new Set();
  const saidWaiting = new Set(); // the chats that said the line of the folder's waiting entries
  const safeFolder = (cwd) => {
    try {
      return folderEntries(cwd, opts.places || {});
    } catch {
      return { disabled: [], waiting: [], allowed: {} };
    }
  };
  function follow(c) {
    if (followed.has(c.id) || typeof c.on !== 'function') return;
    followed.add(c.id);
    // The process ended (by itself, by a stop, by the idle timer): its run file goes; the next start writes a new one.
    const gone = () => {
      if (!c.session && !c.starting) dropRunFile(c.id);
    };
    c.on('status', gone);
    c.on('exited', gone);
    if (typeof c.once === 'function') c.once('closed', () => { dropRunFile(c.id); followed.delete(c.id); });
  }

  const routes = [
    ['GET', /^\/api\/connectors$/, async (req, m, q) => {
      ownerOnly(req);
      const project = projectOf(q.get('project'));
      return listOf({ ...kit, ownRows: (p) => listDefs().filter((d) => !p || forFolder(d, p)).map((d) => ownRow(d, p)) }, project);
    }],
    // The project page's Hosting block: only a project with a panel connector on gets an answer that holds anything.
    ['GET', /^\/api\/connectors\/hosting$/, async (req, m, q) => {
      ownerOnly(req);
      const project = projectOf(q.get('project'));
      if (!project) throw fail(400, 'say the project');
      return hostingOf(project, { defs: listDefs(), uses: (d) => forFolder(d, project) && !offFor(d, project), liveDef, fetchImpl: opts.panelFetch, fresh: q.get('fresh') === '1' });
    }],
    ...lookRoutes(kit),
    ...ownRoutes(kit),
  ];

  return {
    name: 'connectors',
    routes,
    /** What chat `c`'s start gets (lead.mjs startArgs `more`): its run file of connectors; or null (today's start). */
    startMore(c) {
      // ONE read of the folder's .mcp.json files (and its parents'): what Claude Code did not approve never starts from
      // the file, in any Claude Code chat (Tia's too); what he said yes to runs as the copy he saw, from the run file.
      const seen = c && c.engine && c.engine.id === 'claude' ? safeFolder(c.cwd) : { disabled: [], waiting: [], allowed: {} };
      const waiting = seen.waiting;
      const off = seen.disabled.length ? { settings: { disabledMcpjsonServers: seen.disabled } } : {};
      if (!mine(c)) return seen.disabled.length ? { words: [], mcp: [], allowed: [], ...off } : null;
      if (waiting.length && !saidWaiting.has(c.id) && typeof c.push === 'function') {
        saidWaiting.add(c.id); // one quiet line once per chat, while one waits
        c.push({ kind: 'notice', level: 'info', topic: 'connectors-waiting', text: WAITING_LINE(waiting.length), link: { text: 'Connectors', href: `#/connectors?project=${encodeURIComponent(c.cwd)}` } });
      }
      let file = null;
      try {
        file = forChat(c, { allowed: opts.allowed || (() => seen.allowed) }); // D3: the entries he said yes to, from the same read
      } catch (e) {
        // Said once in the dashboard's log, never with a value: the chat starts without its connectors.
        console.error(`connectors: the run file of a chat could not be written (${String(e.code || e.message).slice(0, 80)}); it starts without them`);
        return null;
      }
      if (file) follow(c);
      if (!file && !seen.disabled.length) return null;
      // A panel connector given to this chat brings its deploy recipe (panelwords.mjs); no panel, no words.
      const words = file ? panelWordsFor(listDefs(), c) : [];
      return { words, mcp: file ? [file] : [], allowed: [], ...off };
    },
    start() {
      sweepRunFiles();
    },
    close() {
      signin.close();
    },
  };
}

export { WAITING_LINE, waitingNames };
