// Add connector: step 1 "Add a connector" (search, up to five that fit the project, or one of your own: from an
// address, from a command, a pasted config), step 2 the review card "Add <name>?" with what runs or is called, what it
// needs (a key in a password field, sent once and cleared), for which projects and its name. Nothing runs before Add,
// and nothing starts after it by itself: the connector's sheet opens with Test as its main button. Also Copy to another
// computer (its definition through the review card there, without its key) and Copy its config.
//
// The review route (POST /api/connectors/review, builder B) answers { review, cards }; a card, as this page reads it:
//   { id, name, title, for, kind: 'program' | 'address', runs: { command } | { address },
//     package: { registry, name, version, repo } | null, pinned (a program with an exact version), plain (an http
//     address that is not this computer), needs: 'key' | 'signin' | 'none', secrets: [{ name, label, where, optional,
//     found }] (found: a value was in the pasted text: kept by the server for this review, never sent back),
//     source: { how, reviewed }, taken (a name the coding tool holds already), several (another account of its vendor
//     can be added under another name), terms (the vendor's terms line, from its second account on) }
import { add, api, at, btn, copyText, fill, h, openSheet, promptSheet, toast } from './lib.js';
import { pickLabel } from './connectorsuggest.js';

const NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const enc = encodeURIComponent;

export const RUN_WORDS = 'It runs as you, with what the coding tool can read. It starts with every chat that uses it and can do what you can: read files, use the network, start programs.';
export const CALL_WORDS = 'Your coding tool sends this service what a task needs. It runs on someone else\'s computers and cannot read this computer by itself.';
export const OWN_CALL_WORDS = 'Your coding tool sends your panel what a task needs. The panel runs on your own server and cannot read this computer by itself.';
export const PLAIN_WORDS = 'This address is not encrypted: anyone on the way can read what is sent, the key too.';
export const KEY_WORDS = 'Typed here, kept on this computer in a file only you can read, given only to this connector. Never shown again.';
export const NAME_HINT = 'a-z, 0-9, hyphen, 32 at most: it is part of every tool\'s name';
export const COMMAND_HINT = 'For when you know what the program does. It is started directly, not through a shell: no pipes, no &&.';
export const PASTE_HINT = 'Paste the part of another tool\'s config that names the connector.';
export const ALLOW_WORDS = 'This one comes with the project, in its file .mcp.json. Allow it to let chats and terminal sessions in this project start exactly what is shown here; when the file changes it, it waits for your yes again.';
export const ARG_WORDS = 'An argument is kept as you typed it, in Hoprig\'s list on this computer: a key belongs in a key field, not in the command.';
export const COPIED = 'Copied, without its key.';
// A panel on his own server (an entry whose host he gives): its address, or its line with a one-time code.
export const AUTHORS_WORDS = 'Made by the authors of Hoprig. Any other panel with a connector works too: Plesk, Hostinger, or one of your own from its address.';
// A posting service of the authors' (several accounts): optional, the others named.
export const AUTHORS_POST_WORDS = 'Made by the authors of Hoprig, and optional: Zernio or Buffer post the same way with your own account there.';
// A vendor whose accounts may be linked several times: a name for each brand or client.
export const SEVERAL_HINT = 'More than one account can be added, each under its own name: one for each brand or client.';
export const LINE_WORDS = 'On your panel, open Connect Hoprig and copy its line: the panel\'s address and a one-time code (it works once, for 10 minutes).';
export const LINE_HINT = 'https://panel.example.com K7QM-4XPA';
export const CODE_WORDS = 'The code you pasted. At Add, Hoprig gives it to your panel once and gets the panel\'s key back, kept on this computer in a file only you can read. The key never reaches a chat.';
export const HOST_WORDS = 'The address of your panel, as you open it in a browser.';

/**
 * What Review of a row of Hoprig's list sends; for an entry whose host he gives, first his panel's line (or its
 * address) in a small sheet. null when he cancels. Exported for tests.
 */
export async function pickBody(x, ask = promptSheet) {
  const body = { from: x.registry ? 'registry' : x.yours ? 'yours' : 'catalog', id: x.id };
  if (x.host !== 'yours') return body;
  const code = x.needs === 'code';
  const typed = await ask({ title: code ? `Link ${x.name}` : `Add ${x.name}`, text: code ? LINE_WORDS : HOST_WORDS, placeholder: code ? LINE_HINT : 'https://panel.example.com', label: code ? 'The line from your panel' : 'The address of your panel', ok: 'Review', check: (v) => (v.trim() ? '' : code ? 'Paste the line first.' : 'Type the address first.') });
  if (typed === null || typed === undefined) return null;
  return code ? { ...body, line: typed.trim() } : { ...body, address: typed.trim() };
}
export const COPY_THERE = 'Its key is not copied: type it there once.';

/** The program's line of the card: where it is downloaded from, and whether the version is kept. */
export function packageWords(card) {
  const p = card.package;
  if (!p || !p.name) return null;
  if (!card.pinned || !p.version) return 'This command takes the newest version at every start, so what runs can change without you seeing it. Add a version (name@1.4.2) to keep it fixed.';
  return `The program is downloaded from ${p.registry || 'npm'}: ${p.name}, version ${p.version}${p.repo ? ` (${p.repo})` : ''}. Hoprig keeps this version; a newer one is never taken by itself.`;
}

/** The parts of the review card, in order: [heading, …lines]. The fields (key, for, name) are drawn beside them. */
export function reviewParts(card) {
  const needs = card.pair ? CODE_WORDS : card.needs === 'signin' ? 'A sign-in: after adding, press Sign in.' : card.needs === 'key' || (card.secrets || []).length ? null : 'Nothing.';
  return [
    card.for ? ['What it does', card.for] : null,
    card.kind === 'address'
      ? ['What is called', card.runs && card.runs.address, card.ownHost ? OWN_CALL_WORDS : CALL_WORDS, card.plain ? PLAIN_WORDS : null]
      : ['What will run', card.runs && card.runs.command, ...(card.vars || []).map((v) => `With ${v.name}=${v.value}`), RUN_WORDS, packageWords(card), card.argKept ? ARG_WORDS : null],
    ['What it needs', needs],
  ].filter(Boolean).map((p) => p.filter((x, i) => i === 0 || x));
}

/** The name field's word: '' when the name can be used. */
export function nameCheck(name, card) {
  if (!NAME_RE.test(name)) return `A name of ${NAME_HINT}.`;
  if (card.taken && card.taken === name) return `A connector named ${name} is already set up in Claude Code itself.`;
  return '';
}

/**
 * The review card's body. ctx: { project, projectName, base (the API path start: '' here, '/m/<computer>' there),
 * values (Map of a secret's name → its value from step 1, held here only), added(name), close }. Exported for tests.
 */
export function reviewBody(review, card, ctx) {
  const err = h('p.form-error', { role: 'alert' });
  // A project's own .mcp.json entry: the card is his yes for exactly what it shows, never an add (no name, no key).
  if (card.allow) {
    const allowBtn = btn('primary', { label: 'Allow', onclick: async () => {
      allowBtn.disabled = true;
      fill(err);
      try {
        await api(`${ctx.base || ''}/api/connectors/${encodeURIComponent(card.name)}/allow`, { project: ctx.project, review, card: card.id });
        ctx.added(card.name);
      } catch (e) {
        fill(err, e.message);
      } finally {
        if (allowBtn.isConnected) allowBtn.disabled = false;
      }
    } });
    return h('div.cn-review',
      h('p.hint.cn-note', ALLOW_WORDS),
      h('dl.cn-facts', reviewParts(card).filter(([head]) => head !== 'What it needs').map(([head, ...lines]) => h('div.cn-fact', h('dt', head),
        h('dd', lines.map((l, i) => (i === 0 && head !== 'What it does' ? h('code.cn-mono', l) : h('span.cn-line', l))))))),
      h('div.sheet-actions', err, btn('secondary', { label: 'Cancel', onclick: () => ctx.close(false) }), allowBtn));
  }
  const keyFields = (card.secrets || []).map((s) => {
    const input = h('input.field.mono', { type: 'password', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: s.found ? 'Found in what you pasted' : '', 'aria-label': s.label || s.name });
    if (ctx.values && ctx.values.has(s.name)) input.value = ctx.values.get(s.name);
    return { s, input };
  });
  ctx.values && ctx.values.clear();
  // A panel on his own server holds a project's sites: it is for the picked project unless he says every project.
  let scope = ctx.project && card.ownHost ? 'project' : 'all';
  const scopeBox = ctx.project ? h('div.cn-scope', { role: 'radiogroup', 'aria-label': 'For' },
    [['all', 'Every project'], ['project', `Only ${ctx.projectName || 'this project'}`]].map(([v, label]) => h('label.toggle-line',
      h('input', { type: 'radio', name: `cn-scope-${card.id}`, value: v, checked: v === scope, onchange: () => {
        scope = v;
      } }), label))) : h('p.cn-line', 'Every project');
  const nameField = h('input.field.mono', { type: 'text', value: card.name || '', maxlength: 32, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'Name' });
  const taken = card.taken && card.taken === card.name ? nameCheck(card.name, card) : '';
  const nameSaid = h('p.hint.cn-namesaid', { role: 'status' }, taken);
  nameField.addEventListener('input', () => fill(nameSaid, nameCheck(nameField.value.trim(), card)));
  const addBtn = btn('primary', { label: 'Add', onclick: async () => {
    const name = nameField.value.trim();
    const bad = nameCheck(name, card);
    if (bad) return fill(err, bad);
    const secrets = {};
    for (const { s, input } of keyFields) {
      if (input.value) secrets[s.name] = input.value;
      else if (!s.optional && !s.found) return fill(err, `Type its ${(s.label || 'key').toLowerCase()} first.`);
    }
    addBtn.disabled = true;
    fill(err);
    try {
      await api(`${ctx.base || ''}/api/connectors/add`, { review, card: card.id, name, scope: scope === 'project' ? { project: ctx.project } : 'all', secrets });
      ctx.added(name);
    } catch (e) {
      fill(err, e.message);
    } finally {
      // The key is sent once: never kept in the field, the address or the page's kept state.
      for (const { input } of keyFields) input.value = '';
      if (addBtn.isConnected) addBtn.disabled = false;
    }
  } });
  return h('div.cn-review',
    card.source && card.source.how === 'registry' ? h('p.hint.cn-note', 'Not reviewed for Hoprig\'s list.') : null,
    card.authors ? h('p.hint.cn-note.cn-authors', card.several ? AUTHORS_POST_WORDS : AUTHORS_WORDS) : null,
    card.terms ? h('p.hint.cn-note.cn-terms', card.terms) : null,
    card.requires ? h('p.hint.cn-note', card.requires) : null,
    h('dl.cn-facts', reviewParts(card).map(([head, ...lines]) => h('div.cn-fact', h('dt', head),
      h('dd', lines.map((l, i) => (i === 0 && head !== 'What it does' && head !== 'What it needs' ? h('code.cn-mono', l) : h('span.cn-line', l))),
        head === 'What it needs' ? keyFields.map(({ s, input }) => h('label.fieldrow', h('span.field-label', `${s.label || 'Key'}${s.optional ? ', if it needs one' : ''}`), input,
          h('span.hint', KEY_WORDS, s.where && /^https:\/\//.test(s.where) ? [' ', h('a', { href: s.where, target: '_blank', rel: 'noopener noreferrer' }, 'Where to get it')] : null))) : null))),
      h('div.cn-fact', h('dt', 'For'), h('dd', scopeBox)),
      h('div.cn-fact', h('dt', 'Name'), h('dd', h('label.fieldrow', nameField, h('span.hint', NAME_HINT)), card.several ? h('p.hint', SEVERAL_HINT) : null, nameSaid))),
    h('div.sheet-actions', err, btn('secondary', { label: 'Cancel', onclick: () => ctx.close(false) }), addBtn));
}

/** Ask for a review and walk its cards one by one; resolves the names added. */
export async function reviewCards(body, ctx) {
  const r = await api(`${ctx.base || ''}/api/connectors/review`, body);
  const names = [];
  const cards = r.cards || [];
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    const got = await openSheet({ title: `Add ${card.title || card.name}?`, subtitle: cards.length > 1 ? `${i + 1} of ${cards.length}${ctx.there ? ` · on ${ctx.there}` : ''}` : ctx.there ? `On ${ctx.there}` : null, tall: true }, (close) =>
      reviewBody(r.review, card, { ...ctx, close, added: (name) => close(name) }));
    if (!got) break;
    names.push(got);
  }
  return names;
}

/** Step 1's three ways of one's own: their fields and what each sends to the review. Exported for tests. */
export function ownWays(go) {
  const values = new Map();
  const addr = h('input.field.mono', { type: 'url', placeholder: 'https://…', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'The address' });
  const line = h('input.field.mono', { type: 'text', placeholder: 'npx -y @example/tickets-mcp@1.4.2', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'The command' });
  const envRows = h('div.cn-envrows');
  const envRow = () => {
    const name = h('input.field.mono', { type: 'text', placeholder: 'NAME', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', 'aria-label': 'The key\'s name' });
    const value = h('input.field.mono', { type: 'password', placeholder: 'Its value', autocomplete: 'off', 'aria-label': 'The key\'s value' });
    add(envRows, h('div.cn-envrow', name, value));
  };
  const paste = h('textarea.field.mono', { rows: 6, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'The config' });
  const way = (title, hint, fields, send) => {
    const said = h('p.form-error', { role: 'alert' });
    const b = btn('secondary', { label: 'Review', onclick: async () => {
      b.disabled = true;
      fill(said);
      try {
        await go(send(), values);
      } catch (e) {
        fill(said, e.message);
      } finally {
        if (b.isConnected) b.disabled = false;
      }
    } });
    return h('details.cn-way', h('summary', title), h('div.cn-way-body', h('p.hint', hint), fields, said, b));
  };
  return h('div.cn-ways',
    way('From an address', 'https://… and, if it needs one, its key', addr, () => ({ from: 'address', address: addr.value.trim() })),
    way('From a command', COMMAND_HINT, [line, envRows, btn('small ghost', { icon: 'plus', label: 'A key it needs', onclick: envRow })], () => {
      const env = [];
      for (const row of envRows.children) {
        const [n, v] = row.children;
        const name = n.value.trim();
        if (!name) continue;
        env.push(name);
        if (v.value) values.set(name, v.value);
        v.value = ''; // held in memory until the card's key field, never sent to the review
      }
      return { from: 'command', line: line.value.trim(), env };
    }),
    way('Paste a config', PASTE_HINT, paste, () => {
      const text = paste.value;
      paste.value = ''; // cleared at once and never kept
      return { from: 'paste', text };
    }));
}

/** A row of step 1's list: name, sentence, why; Review (Add another for one added whose vendor takes several accounts),
 * or for a panel that gives a code Link with a code (the words of SixPanel's Connect Hoprig card: "In Hoprig, press
 * Link with a code"). Exported for tests. */
export const pickRow = (x, review) => h('div.row.static.col.mrow.cn-pick',
  h('div.mrow-top', h('span.row-main', h('span.row-title', x.name), x.for ? h('span.row-sub.cn-wrap', x.for) : null, x.why ? h('span.row-sub.cn-wrap', x.why) : null,
    x.authors ? h('span.row-sub.cn-wrap', 'Made by the authors of Hoprig') : null),
    x.added && !x.several ? h('span.badge.sk-done', 'Added') : btn('small primary', { label: x.needs === 'code' ? 'Link with a code' : pickLabel(x), onclick: (e) => review(x, e.currentTarget) })));

/**
 * Add connector. ctx: { project, projectName, reload(), openByName(name) }. Step 1 in a sheet, then the cards.
 */
export async function addConnector(ctx) {
  const go = async (body, values) => {
    const names = await reviewCards(body, { ...ctx, values });
    if (!names.length) return;
    toast(names.length === 1 ? `${names[0]} added. Test it to see its tools.` : `${names.join(', ')} added.`);
    await ctx.reload();
    ctx.openByName(names[names.length - 1]);
  };
  const review = (x, b) => {
    if (b) b.disabled = true;
    return pickBody(x).then((body) => body && go(body, null)).catch((e) => toast(e, { kind: 'error' })).finally(() => {
      if (b && b.isConnected) b.disabled = false;
    });
  };
  await openSheet({ title: 'Add a connector', tall: true }, () => {
    const out = h('div.cn-found', { 'aria-live': 'polite' });
    const search = h('input.field', { type: 'search', placeholder: 'Search by name: GitHub, Sentry, Postgres…', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'Search connectors' });
    let ask = 0;
    const paint = async () => {
      const n = ++ask;
      const q = search.value.trim();
      let s;
      try {
        s = await api(`/api/connectors/suggest?${new URLSearchParams({ ...(ctx.project ? { project: ctx.project } : {}), ...(q ? { q } : {}) })}`);
      } catch {
        return n === ask ? fill(out) : null;
      }
      if (n !== ask) return;
      const list = q ? [...s.fits, ...s.yours, ...s.every, ...s.known] : s.fits.slice(0, 5);
      fill(out, list.length
        ? [h('p.field-label', q ? 'Found' : `Fits ${ctx.projectName || 'your projects'}`), h('div.rows', list.map((x) => pickRow(x, review)))]
        : q ? h('p.hint', `Nothing found for "${q}". Add your own below.`) : null);
    };
    let t = null;
    search.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(paint, 250);
    });
    paint();
    return h('div.cn-add', search, out, h('p.field-label', 'Or add your own'), ownWays(go));
  });
}

/** Copy its config: the definition as text, without its key. */
export async function copyConfig(c) {
  const r = await api(`/api/connectors/${enc(c.name)}/config`);
  if (await copyText(r.text)) toast(COPIED);
}

/** Copy to another computer: the definition through the review card there. ctx: { computers: [{ machine, label }] }. */
export async function copyToComputer(c, m, label, ctx) {
  const r = await api(`/api/connectors/${enc(c.name)}/config`);
  const base = at(m, ''); // '~' for this dashboard's own computer, '/m/<name>' for another
  const names = await reviewCards({ from: 'copy', text: r.text }, { ...ctx, base, there: label, project: null, projectName: '' });
  if (names.length) toast(`${names[0]} added on ${label}. ${c.secret === 'signin' ? 'Sign in there once.' : c.secret === 'key' ? COPY_THERE : ''}`.trim());
}
