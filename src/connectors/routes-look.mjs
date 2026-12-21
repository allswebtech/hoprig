// The Connectors routes of what is known (builder B): the list with every origin merged, Test, the New mark, the
// suggestions, the review cards, the public registry. Each is a [method, pattern, handler] as every feature's
// routes; the owner's own page only (feature.mjs).
//
// Hoprig's own list (builder A's store) joins through the kit: `k.ownRows(project)` → listed connectors of Hoprig's
// list, `k.ownDef(name, project)` → the definition of one with its key in (for Test). Both are optional: without them
// the page lists what the tools hold and Hoprig's own tool servers.
import { linkOf } from './accounts.mjs';
import { addressFor, loadCatalog, loadYours } from './catalog.mjs';
import { parseLinkLine } from './pair.mjs';
import { testConnector } from './client.mjs';
import { costOf, measuredOf } from './cost.mjs';
import { allow, defHash, disallow, maskArgs, keepTest, markSeen, outsideEntries, outsideList, removeFromTool } from './outside.mjs';
import { readPaste } from './paste.mjs';
import { searchRegistry } from './registry.mjs';
import { cardOf } from './review.mjs';
import { dropReview, keepReview, reviewCard } from './reviews.mjs';
import { addDef, brokenArg, cleanDef, getDef, listDefs, removeDef } from './store.mjs';
import { writeSecrets } from './secrets.mjs';
import { suggest } from './suggest.mjs';
import { ownList } from './own.mjs';
import { NAME_RE } from './model.mjs';

/** The states that need the owner: the rows under "Needs you", counted on the menu entry. */
export const NEEDS = new Set(['signin', 'key', 'failed', 'waiting', 'fresh']);

/** The running chats as outside.mjs reads them: [{ cwd, connectors, usage }] (the chat feature's connectorsOf). */
const chatsOf = (k) => {
  const c = k.opts && k.opts.chat;
  try {
    return c && typeof c.connectorsOf === 'function' ? c.connectorsOf() : [];
  } catch {
    return [];
  }
};

/** Everything the page lists for `project` (null: every project), each with its definition and seen key beside it. */
export function gather(k, project) {
  const chats = chatsOf(k);
  const rowsOf = k.opts.ownRows || k.ownRows; // a test's stand-in first, else Hoprig's list (feature.mjs)
  const own = typeof rowsOf === 'function' ? rowsOf(project) || [] : [];
  const outside = outsideList(project, { ...(k.opts.places || {}), chats, ownNames: own.map((r) => r.name) });
  const here = chats.filter((c) => !project || c.cwd === project);
  const reported = new Map(here.flatMap((c) => (c.connectors || []).map((s) => [s.name, s.status])));
  return { own, outside, hoprig: ownList(reported), chats: here };
}

/** GET /api/connectors: { project, connectors, cost, needs }. */
export function listOf(k, project) {
  const { own, outside, hoprig, chats } = gather(k, project);
  const connectors = [...own, ...outside.map((r) => r.row), ...hoprig];
  // The measured sum: the newest context report of a running chat in this project that has one.
  const measured = project ? chats.map((c) => measuredOf(c.usage, c.at || null)).find(Boolean) || null : null;
  return { project, connectors, cost: costOf(connectors, measured), needs: connectors.filter((c) => NEEDS.has(c.state) || !!(c.link && c.link.ends)).length };
}

/**
 * A command typed on one line → its words. It is started directly, not through a shell: a pipe, &&, ;, a redirection,
 * $( ) or a backtick outside quotes is refused with one sentence. → { words } or { error }.
 */
export function commandWords(line) {
  const text = String(line || '').trim();
  if (!text) return { error: 'Type the command that starts the connector.' };
  if (text.length > 2000 || /[\r\n\0]/.test(text)) return { error: 'A command is one line.' };
  const words = [];
  let w = null;
  let q = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === q) q = null;
      else if (c === '\\' && q === '"' && i + 1 < text.length) w += text[++i];
      else w += c;
      continue;
    }
    if (c === '"' || c === "'") {
      q = c;
      w = w ?? '';
    } else if (/\s/.test(c)) {
      if (w !== null) words.push(w);
      w = null;
    } else if ('|&;<>`'.includes(c) || (c === '$' && text[i + 1] === '(')) {
      return { error: 'It is started directly, not through a shell: no pipes, no &&, no ; and no > in it.' };
    } else w = (w ?? '') + c;
  }
  if (q) return { error: 'A quote is not closed.' };
  if (w !== null) words.push(w);
  return { words };
}

/** An address without its query or fragment (a token rides there now and then): what Copy gives. */
const cutQuery = (u) => {
  try {
    const x = new URL(u);
    return `${x.protocol}//${x.host}${x.pathname}`;
  } catch {
    return String(u).replace(/[?#].*$/, '');
  }
};

/** Is `u` an address a connector may have: https, or http (said on the card when it is not this computer)? */
const addressOk = (u) => {
  try {
    const x = new URL(u);
    return (x.protocol === 'https:' || x.protocol === 'http:') && !x.username && !x.password;
  } catch {
    return false;
  }
};

/** `k`: the feature's kit ({ ctx, opts, ownerOnly, projectOf, fail, ownRows?, ownDef? }) → the routes. */
export function lookRoutes(k) {
  const body = async (req) => {
    const b = await k.ctx.readJson(req);
    return b && typeof b === 'object' ? b : {};
  };
  // The owner's own page only: Tia's token (feature.mjs) and her door inside the server (caller "self") are refused.
  const own = (req) => {
    k.ownerOnly(req);
    if (k.ctx && typeof k.ctx.caller === 'function' && k.ctx.caller(req) === 'self') throw k.fail(403, 'only the owner manages connectors');
  };
  const registryHits = new Map(); // ref → { at, result }: a registry card is only what the registry said on his press
  const SECRET = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
  /** The names taken: in Hoprig's list, and in Claude Code's own (for every project or this one). */
  const takenOf = (project) => {
    const hoprig = new Set(listDefs().map((d) => d.name));
    const claude = new Set(outsideEntries(project, k.opts.places || {}).filter((e) => e.how.startsWith('claude') || e.how === 'project-file').map((e) => e.def.name));
    return (name) => (hoprig.has(name) || getDef(name) ? 'hoprig' : claude.has(name) ? 'claude' : null);
  };
  // An entry whose host he gives (a panel on his own server): its address from what he typed, or from the panel's line
  // with a one-time code, which the kept card holds for Add to trade (pair.mjs). Nothing is asked of the panel here.
  const placeOf = (e, b) => {
    if (e.host !== 'yours') return { url: e.url };
    if (e.needs === 'code') {
      const l = parseLinkLine(b.line);
      if (l.error) throw k.fail(400, l.error);
      return { url: `${l.origin}${e.path}`, pair: { origin: l.origin, door: `${e.path}/pair`, code: l.code } };
    }
    const a = addressFor(e, b.address);
    if (a.error) throw k.fail(400, a.error);
    return a;
  };
  const fromEntry = (e, how, project, b = {}) => {
    const at = e.kind === 'address' ? placeOf(e, b) : null;
    // Another account of a vendor he linked already (accounts.mjs): the next free name and the vendor's terms line.
    const again = how === 'catalog' ? linkOf(e, listDefs(), takenOf(project)) : null;
    return cardOf(e.kind === 'address' ? { kind: 'address', url: at.url, transport: 'http', headers: {} } : { kind: 'program', command: e.command, args: e.args, env: {} },
      { how, project, name: again ? again.name : e.id, title: e.name, ...(e.several === true ? { several: e.id } : {}), ...(again ? { terms: again.terms } : {}), for: e.for, source: e.source, docs: e.docs, reviewed: how === 'catalog' ? e.reviewed : null, needs: e.needs, secrets: e.secrets, scope: e.scope, requires: e.requires, caution: e.caution, package: e.package || null,
        ...(at && at.pair ? { pair: at.pair } : {}), authors: e.authors === true, panel: e.panel || null, ownHost: e.host === 'yours' });
  };

  /** The cards of one review body (nothing runs, nothing is fetched): [{ card, kept }]. */
  const cardsOf = (b, project) => {
    const meta = { project, scope: project ? 'project' : 'all' };
    switch (b.from) {
      case 'catalog':
      case 'yours': {
        const list = b.from === 'catalog' ? loadCatalog().entries : ((k.opts.suggest && k.opts.suggest.yours) || loadYours()).entries; // the same list Suggested showed
        const e = list.find((x) => x.id === b.id);
        if (!e) throw k.fail(404, b.from === 'catalog' ? 'that connector is not in Hoprig\'s list' : 'that connector is not in your own list');
        return [fromEntry(e, b.from, project, b)];
      }
      case 'registry': {
        const ref = typeof b.id === 'string' ? b.id : b.ref; // the page sends a result's id
        const hit = typeof ref === 'string' ? registryHits.get(ref) : null;
        if (!hit || Date.now() - hit.at > 30 * 60_000) throw k.fail(404, 'that result is not known any more: search the public registry again');
        const r = hit.result;
        return [cardOf(r.raw, { ...meta, how: 'registry', title: r.title, for: r.for, source: r.repo, needs: r.needs, secrets: r.keys, package: r.package })];
      }
      case 'address': {
        const url = typeof b.address === 'string' ? b.address.trim() : '';
        if (!addressOk(url)) throw k.fail(400, 'an address starts with https:// (or http://) and holds no user name or password');
        return [cardOf({ kind: 'address', url, transport: b.transport === 'sse' ? 'sse' : 'http', headers: {} }, { ...meta, how: 'typed', optionalKey: true })];
      }
      case 'command': {
        const c = commandWords(b.line);
        if (c.error) throw k.fail(400, c.error);
        const keys = (Array.isArray(b.env) ? b.env : []).slice(0, 8); // the names of the keys it needs; their values stay on the page
        for (const n of keys) if (typeof n !== 'string' || !SECRET.test(n)) throw k.fail(400, 'a key\'s name is letters, digits and _ (TICKETS_KEY)');
        return [cardOf({ kind: 'program', command: c.words[0], args: c.words.slice(1), env: {} }, { ...meta, how: 'typed', keys: keys.map((n) => ({ name: n, label: n, where: null, env: n })) })];
      }
      case 'paste':
      case 'copy': {
        const p = readPaste(b.text); // a copy from another computer is its config's text, as Copy its config gives it
        if (p.error) throw k.fail(400, p.error);
        for (const x of p.list) if (x.raw.kind === 'address' && !addressOk(x.raw.url)) throw k.fail(400, `the address of ${String(x.name || 'it').slice(0, 40)} starts with https:// (or http://)`);
        // A copy from another computer never carries its key: "Its key is not copied: type it there once."
        return p.list.map((x) => {
          const raw = b.from === 'copy' ? { ...x.raw, env: Object.fromEntries(Object.keys(x.raw.env || {}).map((e) => [e, ''])), headers: Object.fromEntries(Object.keys(x.raw.headers || {}).map((h) => [h, ''])) } : x.raw;
          return cardOf(raw, { ...meta, how: b.from === 'copy' ? 'typed' : 'pasted', name: x.name ? String(x.name).toLowerCase() : undefined, title: x.name || undefined });
        });
      }
      case 'outside': {
        const r = gather(k, project).outside.find((x) => x.row.name === b.name && x.def);
        if (!r) throw k.fail(404, 'no such connector here');
        const raw = r.def.kind === 'address' ? { ...r.def, headers: Object.fromEntries(Object.keys(r.def.headers).map((h) => [h, ''])) } : { ...r.def, env: Object.fromEntries(Object.keys(r.def.env).map((e) => [e, ''])) };
        const made = cardOf(raw, { ...meta, how: r.row.source.how, name: r.row.name });
        // A project's own entry: the card is his yes for exactly what it shows (its hash), never an add to Hoprig's list.
        if (r.row.source.how === 'project-file') return [{ card: { ...made.card, allow: true }, kept: { ...made.kept, allow: true, name: r.def.name, hash: defHash(r.def) } }];
        return [made];
      }
      default:
        throw k.fail(400, 'from is catalog, yours, registry, address, command, paste, outside or copy');
    }
  };

  /** One the tools hold, by name in `project` (null: every project): { row, def, how, project } or a 404. */
  const outsideOne = (name, project) => {
    const r = gather(k, project).outside.find((x) => x.row.name === name && x.def);
    if (!r) throw k.fail(404, 'there is no such connector');
    return { ...r, how: r.row.source.how };
  };
  /**
   * The outside Remove (D2): `claude mcp remove <name> --scope <its scope>`, after the page's sentence. A project's
   * file is never written: there his yes is taken back instead. Given to the remove route of Hoprig's list (builder
   * A's) for a name that is not in Hoprig's list: `k.outsideRemove(name, body)`.
   */
  k.outsideRemove = async (name, b) => {
    const project = k.projectOf(b && b.project);
    const r = outsideOne(name, project);
    if (r.how === 'project-file') {
      disallow(project, name);
      return { ok: true, undo: null, when: 'now', note: 'This one is in the project\'s file .mcp.json, which belongs to the project. Remove it there; here your yes was taken back.' };
    }
    if (!r.row.can.remove) throw k.fail(409, 'Hoprig cannot remove this one: it is not in Claude Code\'s own list');
    const done = await removeFromTool(name, r.how, project, k.opts.tool || {});
    if (!done.ok) throw k.fail(502, `the command claude mcp remove did not work: ${done.error}`);
    return { ok: true, undo: null, when: 'now' };
  };

  return [
    // D3: his yes to a project's entry (the review card first), pinned to what he saw; on: false takes it back.
    ['POST', /^\/api\/connectors\/([a-z0-9][a-z0-9._-]{0,79})\/allow$/i, async (req, m) => {
      own(req);
      const b = await body(req);
      const project = k.projectOf(b.project);
      if (!project) throw k.fail(400, 'say the project');
      const r = outsideOne(decodeURIComponent(m[1]), project);
      if (r.how !== 'project-file') throw k.fail(409, 'only a connector of the project\'s file waits for your yes');
      if (b.on === false) disallow(project, r.def.name);
      else {
        // His yes is for the card he was shown: the same entry, unchanged in the file since.
        if (typeof b.review !== 'string') throw k.fail(400, 'the yes is given on its card: review it first');
        const card = reviewCard(b.review, b.card);
        if (!card || !card.allow || card.name !== r.def.name) throw k.fail(404, 'that card is not known any more (a card is kept 30 minutes): review it again');
        if (card.hash !== defHash(r.def)) throw k.fail(409, 'the project\'s file changed this connector since its card was shown: review it again');
        allow(project, r.def);
        dropReview(b.review);
      }
      // The chats in that folder get it (or lose it) with their next start, at the reply's end when one runs.
      const here = (c) => c.cwd === project || c.cwd.startsWith(`${project}/`);
      return { ok: true, when: k.reach ? k.reach(here, `${r.def.name} ${b.on === false ? 'no longer allowed' : 'allowed'}`) : 'now' };
    }],
    // Move to Hoprig (D2): copied with its key into Hoprig's list, then `claude mcp remove` of the tool's own.
    ['POST', /^\/api\/connectors\/([a-z0-9][a-z0-9-]{0,31})\/move$/, async (req, m) => {
      own(req);
      const b = await body(req);
      const project = k.projectOf(b.project);
      const r = outsideOne(m[1], project);
      if (!r.row.can.move) throw k.fail(409, 'only one Claude Code holds itself can be moved to Hoprig');
      if (getDef(r.def.name)) throw k.fail(409, `a connector named ${r.def.name} is already set up in Hoprig`);
      const d = r.def;
      const secrets = d.kind === 'address'
        ? Object.entries(d.headers).map(([h, v]) => ({ name: h.replace(/[^A-Za-z0-9_]/g, '_').replace(/^[^A-Za-z_]/, '_'), header: h, prefix: /^Bearer\s/i.test(v) ? 'Bearer ' : '', value: /^Bearer\s/i.test(v) ? v.slice(7) : v }))
        : Object.entries(d.env).map(([e, v]) => ({ name: e, env: e, value: v }));
      const values = Object.fromEntries(secrets.filter((s) => s.value).map((s) => [s.name, s.value]));
      const scope = r.how === 'claude-local' && project ? { project } : 'all';
      // What Hoprig's list would keep, compared with what Claude Code holds, BEFORE anything is written or removed: a
      // part it cannot hold as it is would be lost, and the original goes with `claude mcp remove`.
      const kept = cleanDef({ ...(d.kind === 'address' ? { kind: 'address', url: d.url, transport: d.transport } : { kind: 'program', command: d.command, args: d.args }), name: d.name, secrets: secrets.map(({ value, ...x }) => x) });
      const broken = d.kind === 'program' ? brokenArg(d.args) : null; // said by its position, never its value
      const why = !kept ? 'its definition'
        : kept.secrets.length !== secrets.length ? (secrets.length > 8 ? 'its keys (Hoprig keeps 8 at most)' : 'the name of one of its keys')
        : secrets.some((x) => !x.value) ? 'a key with no value'
        : d.kind === 'program' && JSON.stringify(kept.args) !== JSON.stringify(d.args) ? (d.args.length > 64 ? 'its arguments (Hoprig keeps 64 at most)' : broken ? `argument ${broken.at}, which holds ${broken.what}` : 'its arguments')
        : d.kind === 'address' && kept.url !== d.url ? 'its address' : null;
      if (why) throw k.fail(409, `moving would change ${why}, so nothing was moved: it stays in Claude Code as it is`);
      addDef({ ...(d.kind === 'address' ? { kind: 'address', url: d.url, transport: d.transport } : { kind: 'program', command: d.command, args: d.args }), name: d.name, secrets: secrets.map(({ value, ...s }) => s), scope, title: d.name, source: { how: r.how, package: r.row.source.package, version: r.row.source.version } });
      if (Object.keys(values).length) writeSecrets(d.name, values);
      // The copy as kept, checked once more against the original: on any difference it is taken back, nothing is removed.
      const got = getDef(d.name);
      if (!got || got.secrets.length !== secrets.length || (d.kind === 'program' && JSON.stringify(got.args) !== JSON.stringify(d.args))) {
        removeDef(d.name);
        throw k.fail(409, 'moving would change it, so nothing was moved: it stays in Claude Code as it is');
      }
      const done = await removeFromTool(d.name, r.how, project, k.opts.tool || {});
      // Kept in Hoprig either way: a failed remove leaves both, and Hoprig's runs in its chats (K1 (3)).
      return { ok: true, name: d.name, removed: done.ok, note: done.ok ? null : `Copied to Hoprig, but claude mcp remove did not work: ${done.error}` };
    }],
    // Suggested: the four lists for a project, nothing run.
    ['GET', /^\/api\/connectors\/suggest$/, async (req, m, q) => {
      own(req);
      const project = k.projectOf(q.get('project'));
      const names = new Set([...listDefs().map((d) => d.name), ...outsideEntries(project, k.opts.places || {}).map((e) => e.def.name)]);
      return suggest(project, { q: String(q.get('q') || '').slice(0, 100), added: (e) => names.has(e.id), ...(k.opts.suggest || {}) });
    }],
    // The review card(s), whatever the source: nothing runs; the cards are kept 30 minutes for Add (reviews.mjs).
    ['POST', /^\/api\/connectors\/review$/, async (req) => {
      own(req);
      const b = await body(req);
      const project = k.projectOf(b.project);
      const made = cardsOf(b, project);
      if (!made.length) throw k.fail(400, 'nothing to review');
      const taken = takenOf(project);
      // `id`: the card's number for Add; `taken`: the name, when Claude Code holds it already (Hoprig's own list refuses at Add).
      return { review: keepReview(made.map((c) => c.kept)), cards: made.map((c, i) => ({ id: i, ...c.card, taken: taken(c.card.name) === 'claude' ? c.card.name : null })) };
    }],
    // The public registry, on his press only: one GET; its results take the same review card.
    ['POST', /^\/api\/connectors\/registry$/, async (req) => {
      own(req);
      const b = await body(req);
      const r = await searchRegistry(b.q, k.opts.registry || {});
      const now = Date.now();
      for (const [ref, h] of registryHits) if (now - h.at > 30 * 60_000) registryHits.delete(ref);
      for (const x of r.results) registryHits.set(x.ref, { at: now, result: x });
      // Rows of Suggested's shape (web/connectorsuggest.js), marked as the registry's: Review asks { from: 'registry', id }.
      return { results: r.results.map((x) => ({ id: x.ref, name: x.title, for: x.for, kind: x.raw.kind, needs: x.needs, why: x.repo || '', added: false, registry: true, package: x.package, host: x.raw.kind === 'address' ? new URL(x.raw.url).host : null })), note: r.note };
    }],
    // Test: Hoprig starts it once and asks for its tools (client.mjs); the answer is kept by its definition.
    ['POST', /^\/api\/connectors\/([a-z0-9][a-z0-9.:_ -]{0,79})\/test$/i, async (req, m) => {
      own(req);
      const b = await body(req);
      const project = k.projectOf(b.project);
      const name = decodeURIComponent(m[1]);
      // One signed in through Claude Code is asked through Claude Code's own store (feature.mjs testOwn).
      const signedIn = NAME_RE.test(name) && typeof k.testOwn === 'function' ? await k.testOwn(name, project) : null;
      if (signedIn) return signedIn;
      const defOf = k.opts.ownDef || k.ownDef;
      let def = NAME_RE.test(name) && typeof defOf === 'function' ? defOf(name, project) : null;
      if (!def) {
        const r = gather(k, project).outside.find((x) => x.row.name === name && x.def);
        if (!r) throw k.fail(404, `no connector named ${name} here`);
        if (r.row.held === 'project' && r.row.state === 'waiting') throw k.fail(409, 'it waits for your yes: review it first');
        if (!r.row.can.test) throw k.fail(409, 'Hoprig cannot test this one itself; a chat\'s start shows its state');
        def = r.def;
      }
      const result = await testConnector(def, { cwd: project || undefined, ...(k.opts.client || {}) });
      if (result.state !== 'untested') keepTest(def, result);
      return { state: result.state, error: result.error, tools: result.tools, tokens: result.tokens, names: result.names, note: result.note };
    }],
    // Copy its config, Copy to another computer: the definition in Claude Code's own shape, never a value of a key: a
    // key's header or variable is named with an empty value, a key-shaped argument is •••, an address's query is cut.
    ['GET', /^\/api\/connectors\/([a-z0-9][a-z0-9._-]{0,79})\/config$/i, async (req, m, q) => {
      own(req);
      const name = decodeURIComponent(m[1]);
      const project = k.projectOf(q && q.get ? q.get('project') : null);
      const mine = NAME_RE.test(name) ? getDef(name) : null;
      let server;
      if (mine) {
        server = mine.kind === 'address'
          ? { type: mine.transport === 'sse' ? 'sse' : 'http', url: cutQuery(mine.url), ...(mine.secrets.some((x) => x.header) ? { headers: Object.fromEntries(mine.secrets.filter((x) => x.header).map((x) => [x.header, ''])) } : {}) }
          : { type: 'stdio', command: mine.command, args: maskArgs(mine.args), ...(mine.secrets.some((x) => x.env) ? { env: Object.fromEntries(mine.secrets.filter((x) => x.env).map((x) => [x.env, ''])) } : {}) };
      } else {
        const r = gather(k, project).outside.find((x) => x.row.name === name && x.def);
        if (!r) throw k.fail(404, 'there is no such connector');
        const d = r.def;
        server = d.kind === 'address'
          ? { type: d.transport === 'sse' ? 'sse' : 'http', url: cutQuery(d.url), ...(Object.keys(d.headers).length ? { headers: Object.fromEntries(Object.keys(d.headers).map((h) => [h, ''])) } : {}) }
          : { type: 'stdio', command: d.command, args: maskArgs(d.args), ...(Object.keys(d.env).length ? { env: Object.fromEntries(Object.keys(d.env).map((e) => [e, ''])) } : {}) };
      }
      return { text: JSON.stringify({ mcpServers: { [name]: server } }, null, 2) };
    }],
    // The page was opened: what it showed is no longer New.
    ['POST', /^\/api\/connectors\/seen$/, async (req) => {
      own(req);
      const b = await body(req);
      const project = k.projectOf(b.project);
      markSeen(gather(k, project).outside.map((r) => r.seen));
      return { ok: true };
    }],
  ];
}
