// The Connectors routes of Hoprig's own list (builder A): add, switch, secret, sign-in, remove, undo. Each is a [method, pattern, handler] as every feature's routes; the owner's own page only.
// A change reaches a running chat at its reply's end (D9): its process starts again with the conversation resumed, and
// the chat gets one line; an idle chat's process ends at once, so its next message starts with the new list.
import { NAME_RE } from './model.mjs';
import { reviewCard, useCard } from './reviews.mjs';
import { badValue, deleteSecrets, writeSecrets } from './secrets.mjs';
import { addDef, brokenArg, droppedVar, forFolder, getDef, offFor, removeDef, switchChat, switchProject, undoRemove, updateDef } from './store.mjs';
import { TOKEN_SECRET, exchange, parseLinkLine } from './pair.mjs';
import { forgetHosting } from './hosting.mjs';

const ONE = /^\/api\/connectors\/([a-z0-9-]{1,32})\//;
export const CHANGED = (what) => `Connectors changed: ${what}. It takes effect with the next reply.`;

/** `k`: the feature's kit ({ ctx, opts, ownerOnly, projectOf, fail, mine }) → the routes. */
export function ownRoutes(k) {
  const { ctx, opts, ownerOnly, projectOf, fail } = k;
  const body = async (req) => {
    const b = await ctx.readJson(req);
    return b && typeof b === 'object' ? b : {};
  };
  const nameOf = (m) => {
    if (!NAME_RE.test(m[1])) throw fail(400, 'a connector name is a-z, 0-9 and hyphens, 32 at most');
    return m[1];
  };
  const defOr404 = (name) => getDef(name) || (() => { throw fail(404, 'there is no such connector'); })();
  // The chat feature's cards name a chat by `chatId` (its `name` is the session's); a stand-in may say `id`.
  const chats = () => (opts.chat && opts.chat.cards ? opts.chat.cards() : []).map((x) => opts.chat.held(x.chatId || x.id)).filter((c) => c && k.mine(c));

  /** The chats `hit(c)` names get the change: now when idle, at the reply's end when busy. → 'now' | 'reply-end' */
  function reach(hit, what) {
    let later = false;
    for (const c of chats()) {
      if (!c.session || !hit(c)) continue;
      // A question waiting for his OK is part of the reply: stopping now would lose it (chat.mjs settle waits for both).
      if (c.busy() || (c.pending && c.pending.size)) {
        c.restart = true; // chat.mjs settle: the process ends at the reply's end, the next message starts it again
        c.push({ kind: 'setup-line', id: `cn_${Date.now().toString(36)}`, text: CHANGED(what), undo: false });
        c.changed();
        later = true;
      } else c.stop();
    }
    return later ? 'reply-end' : 'now';
  }
  const uses = (d) => (c) => forFolder(d, c.cwd) && !offFor(d, c.cwd);
  k.reach = reach; // a yes for a project's entry (routes-look.mjs allow) reaches its chats the same way

  return [
    ['POST', /^\/api\/connectors\/add$/, async (req) => {
      const b = await body(req);
      ownerOnly(req, 'Adding a connector');
      const card = reviewCard(b.review, b.card);
      if (!card) throw fail(404, 'that review is not known any more (a review is kept 30 minutes): review it again');
      if (card.allow) throw fail(409, 'this card is a yes for the project\'s file: press Allow on it');
      // What Hoprig's list would not keep of a program (store.mjs brokenArg, droppedVar) is refused before anything is
      // kept, never dropped without a word: an argument said by its position, a variable the card shows by its name.
      const program = card.def && card.def.kind === 'program';
      const broken = program ? brokenArg(card.def.args) : null;
      if (broken) throw fail(400, `argument ${broken.at} of its command holds ${broken.what}, ${broken.why}: nothing was added`);
      const dropped = program ? droppedVar(card.def.vars) : null;
      if (dropped) throw fail(400, `the variable ${dropped.name} ${dropped.why}: nothing was added`);
      const name = typeof b.name === 'string' ? b.name : card.name;
      if (!NAME_RE.test(String(name))) throw fail(400, 'a name is a-z, 0-9 and hyphens, 32 at most');
      const scope = b.scope && typeof b.scope === 'object' ? { project: projectOf(b.scope.project) || (() => { throw fail(400, 'say the project'); })() } : 'all';
      const wanted = new Set((card.secrets || []).map((s) => s.name));
      // A key found in a pasted config was kept with the review (review.mjs `found`); what he typed wins.
      const secrets = { ...(card.found || {}), ...(b.secrets && typeof b.secrets === 'object' ? b.secrets : {}) };
      for (const [n, v] of Object.entries(secrets)) {
        if (!wanted.has(n)) throw fail(400, `this connector does not ask for ${String(n).slice(0, 40)}`);
        const bad = badValue(v);
        if (bad) throw fail(400, bad);
      }
      if (getDef(name)) throw fail(409, `a connector named ${name} is already set up in Hoprig`);
      // A key the card marks optional ("Its key, if it needs one") and that was not typed is not a key it needs.
      let needed = (card.secrets || []).filter((x) => !x.optional || typeof secrets[x.name] === 'string');
      let link = null;
      if (card.pair) {
        // A panel's one-time code (pair.mjs): traded now for the panel's key, which goes only into the key file.
        const got = await exchange(card.pair, { fetchImpl: opts.pairFetch });
        if (got.error) throw fail(400, got.error);
        useCard(b.review, b.card); // the code is used up at the panel, whatever happens next
        needed = [TOKEN_SECRET];
        secrets.token = got.token;
        link = { expires: got.expires, reach: got.reach };
      }
      // An account of a vendor that may be linked several times is titled by its name, so two of them read apart.
      const title = card.several && card.title && name !== card.several ? `${card.title} (${name})` : !card.title || card.title === card.name ? name : card.title;
      const def = addDef({ ...card.def, name, secrets: needed, signin: card.signin === true, scope, title, for: card.for, source: card.source, ...(link ? { link } : {}), ...(card.panel ? { panel: card.panel } : {}) }); // a title that was only the suggested name follows the name he typed
      if (Object.keys(secrets).length) writeSecrets(name, secrets);
      useCard(b.review, b.card); // the other cards of a paste of several stay to be added
      return { ok: true, name: def.name, when: reach(uses(def), `${def.name} added`) };
    }],
    ['POST', /^\/api\/connectors\/undo$/, async (req) => {
      const b = await body(req);
      ownerOnly(req, 'Undo of a remove');
      const def = undoRemove(String(b.undo || ''));
      return { ok: true, name: def.name, when: reach(uses(def), `${def.name} put back`) };
    }],
    ['POST', new RegExp(`${ONE.source}switch$`), async (req, m) => {
      const b = await body(req);
      ownerOnly(req, 'Turning a connector on or off');
      const name = nameOf(m);
      const d = defOr404(name);
      if (typeof b.on !== 'boolean') throw fail(400, 'say on: true or false');
      const what = `${name} turned ${b.on ? 'on' : 'off'}`;
      if (typeof b.chat === 'string' && b.chat) {
        const c = opts.chat && opts.chat.held ? opts.chat.held(b.chat) : null;
        if (!c) throw fail(404, 'there is no such chat');
        switchChat(name, c.id, b.on);
        return { ok: true, when: reach((x) => x.id === c.id && uses(d)(x), what) };
      }
      const project = projectOf(b.project);
      if (!project) throw fail(400, 'say the project or the chat');
      switchProject(name, project, b.on);
      return { ok: true, when: reach((x) => forFolder(d, x.cwd) && (x.cwd === project || x.cwd.startsWith(`${project}/`)), what) };
    }],
    ['POST', new RegExp(`${ONE.source}secret$`), async (req, m) => {
      const b = await body(req);
      ownerOnly(req, 'A connector\'s key');
      const d = defOr404(nameOf(m));
      const wanted = new Set(d.secrets.map((s) => s.name));
      let secrets = b.secrets && typeof b.secrets === 'object' ? b.secrets : {};
      // The sheet's one field sends { key }: for a connector with one key it is that key.
      if (Object.keys(secrets).length === 1 && 'key' in secrets && !wanted.has('key') && d.secrets.length === 1) secrets = { [d.secrets[0].name]: secrets.key };
      if (!Object.keys(secrets).length) throw fail(400, 'type the key');
      for (const [n, v] of Object.entries(secrets)) {
        if (!wanted.has(n)) throw fail(400, `this connector does not ask for ${String(n).slice(0, 40)}`);
        const bad = badValue(v);
        if (bad) throw fail(400, bad);
      }
      writeSecrets(d.name, secrets);
      return { ok: true, when: reach(uses(d), `the key of ${d.name} replaced`) };
    }],
    // Link again: a new line from the same panel (its Connect Hoprig card) replaces the key that ends. Only for a
    // connector that was linked with a code, and only with a line of the panel it calls.
    ['POST', new RegExp(`${ONE.source}pair$`), async (req, m) => {
      const b = await body(req);
      ownerOnly(req, 'Linking a connector again');
      const d = defOr404(nameOf(m));
      if (!d.link || d.kind !== 'address') throw fail(400, 'this connector was not linked with a code: replace its key instead');
      const l = parseLinkLine(typeof b.line === 'string' ? b.line : '');
      if (l.error) throw fail(400, l.error);
      const u = new URL(d.url);
      if (l.origin !== u.origin) throw fail(400, `that line is for ${new URL(l.origin).host}, and ${d.name} calls ${u.host}: paste the line of that panel`);
      const got = await exchange({ origin: l.origin, door: `${u.pathname.replace(/\/+$/, '')}/pair`, code: l.code }, { fetchImpl: opts.pairFetch });
      if (got.error) throw fail(400, got.error);
      writeSecrets(d.name, { token: got.token });
      updateDef(d.name, { link: { expires: got.expires, reach: got.reach } });
      forgetHosting();
      return { ok: true, expires: got.expires, when: reach(uses(d), `${d.name} linked again`) };
    }],
    ['POST', new RegExp(`${ONE.source}signin$`), async (req, m) => {
      const b = await body(req);
      ownerOnly(req, 'Signing in to a connector');
      const d = defOr404(nameOf(m));
      const project = projectOf(b.project); // its chats' provider decides the Claude Code folder it is kept in
      if (b.step === 'start') return k.signin.start(d, project);
      if (b.step === 'finish') return k.signin.finish(d, typeof b.address === 'string' ? b.address.slice(0, 4096) : '');
      if (b.step === 'out') return k.signin.out(d, project);
      throw fail(400, 'say the step: start, finish or out');
    }],
    ['POST', new RegExp(`${ONE.source}remove$`), async (req, m) => {
      const b = await body(req);
      ownerOnly(req, 'Removing a connector');
      if (!getDef(nameOf(m)) && k.outsideRemove) return k.outsideRemove(m[1], b); // one the tools hold: claude mcp remove (routes-look.mjs)
      const d = defOr404(nameOf(m));
      const undo = removeDef(d.name);
      deleteSecrets(d.name);
      void k.signin.forget(d); // D6: a browser sign-in is signed out (mcp_clear_auth), its allowances forgotten
      return { ok: true, undo, when: reach(uses(d), `${d.name} removed`) };
    }],
  ];
}
