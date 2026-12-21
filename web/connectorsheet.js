// A connector's sheet (#/connectors/c/<name>): what it runs or calls, where it came from, what it brings and costs,
// what it can reach, its key or sign-in, and the presses it allows (Test, Turn off for this project, Remove, Move to
// Hoprig). Opened from a row of the Connectors page and from a chat's Connectors row (then also "Turn off in this chat").
import { api, btn, chooseSheet, confirmSheet, fill, h, openSheet, TOOL_NAMES, toast, dateOf, dayMs, fullTime } from './lib.js';
import { copyConfig, copyToComputer, reviewCards } from './connectoradd.js';

const enc = encodeURIComponent;
/** "Fri 4 Dec" (the year when it is another one) from a time in ms or a "2026-12-04" day. */
export function dayWords(v) {
  const m = typeof v === 'string' ? /^\d{4}-\d\d-\d\d/.exec(v) : null;
  const t = m ? dayMs(m[0]) : new Date(v).getTime();
  return Number.isFinite(t) ? dateOf(t) : '';
}
const clock = (ms) => fullTime(ms);
export const num = (n) => Number(n).toLocaleString('en-US');
export const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** What a connector is, in the page's words. */
export const KIND_WORDS = { program: 'A program on this computer', address: 'An address on the internet' };
/** Where a connector came from when it is not Hoprig's own list. */
export function originOf(c) {
  const how = c.source && c.source.how;
  if (how === 'claude-user' || how === 'claude-local') return 'Added in Claude Code';
  if (how === 'project-file') return 'From this project\'s file .mcp.json';
  if (how === 'opencode') return 'OpenCode\'s own';
  if (how === 'tool') return 'Claude Code brought this one itself (a plugin or your Claude account)';
  return null;
}
const SOURCE = { catalog: null, yours: 'From your own list', registry: 'From the public registry: not reviewed for Hoprig\'s list', typed: 'Typed by you', pasted: 'Typed by you', hoprig: 'Comes with Hoprig' };
/** An address with its query hidden (a key is often in it). */
export const bareAddress = (a) => String(a || '').replace(/\?.*$/s, '?…');

/** The sheet's rows: [label, line, line…] in order; a row with nothing to say is left out. */
export function sheetRows(c, { projectName = '' } = {}) {
  const s = c.source || {};
  const b = c.brings || {};
  const pkg = s.package ? `${s.package}${s.version ? ` ${s.version}` : ''}${/^npx\s/.test((c.runs && c.runs.command) || '') ? ' from npm' : ''}${s.repo ? ` · ${s.repo}` : ''}` : s.repo || null;
  const how = s.how === 'catalog' ? (s.reviewed ? `Reviewed for Hoprig's list on ${dayWords(s.reviewed)}` : 'From Hoprig\'s list') : SOURCE[s.how] || originOf(c);
  const tok = Number.isFinite(b.tokens) ? `${b.how === 'measured' ? '' : 'about '}${num(b.tokens)} tokens` : null;
  const brings = Number.isFinite(b.tools)
    ? `${plural(b.tools, 'tool')}${tok ? `, ${tok}` : ''}${tok ? (b.how === 'measured' ? ' (measured in a chat)' : ' (estimated from its tool list)') : ''}`
    : c.can && c.can.test ? 'Not known yet: Test shows it.' : 'Not known yet.';
  const key = c.link ? linkWords(c)
    : c.secret === 'key' ? (c.state === 'key' ? 'It needs a key, kept on this computer once you type it.' : 'A key, kept on this computer.')
    : c.secret === 'signin' ? (c.signedIn ? 'Signed in through a browser.' : 'A sign-in through a browser: not signed in yet.') : null;
  const at = c.added && c.added.at ? ` on ${dayWords(c.added.at)}` : '';
  return [
    c.kind === 'address' ? ['Runs', KIND_WORDS.address, bareAddress(c.runs && c.runs.address)] : ['Runs', KIND_WORDS.program, c.runs && c.runs.command],
    ['Source', pkg, how],
    Array.isArray(c.tools) && c.tools.length > 1 ? ['Used by', c.tools.map((t) => TOOL_NAMES[t] || t).join(', ')] : null,
    ['For', c.scope === 'project' ? projectName || 'This project' : 'Every project'],
    ['Brings', brings],
    c.held === 'own' ? null : ['Can reach', c.link && c.link.reach ? `What your panel gave its key: ${c.link.reach}.` : c.kind === 'address' ? 'Only what your coding tool sends it, and the account you sign in with.' : 'Everything your account on this computer can: files, the network, other programs.'],
    key ? ['Key', key] : null,
    ['Added', c.added && c.added.by === 'outside' ? `Outside Hoprig, first seen${at}` : `By you${at}`],
    c.error && c.error.text ? ['Last error', `${c.error.at ? `${clock(c.error.at)}: ` : ''}${c.error.text}`] : null,
  ].filter((r) => r && r.slice(1).some(Boolean));
}

/** The key of a connector linked with a panel's code (HG6): from the panel, and when it ends. */
export function linkWords(c) {
  const day = c.link && c.link.expires ? dayWords(c.link.expires) : '';
  if (c.link && c.link.ends === 'ended') return `The key your panel gave ended${day ? ` on ${day}` : ''}: make a new code on the panel's Connect Hoprig card, then press Link again.`;
  if (c.link && c.link.ends === 'soon') return `The key your panel gave ends on ${day}: make a new code on the panel's Connect Hoprig card, then press Link again.`;
  return `A key your panel gave for a code, kept on this computer${day ? `. It ends on ${day}; Hoprig says so a week before` : ''}.`;
}

/** The fold under Brings: the tools by name and what each does; null when none is known. */
export function toolList(c) {
  const names = (c.brings && c.brings.names) || [];
  return names.length ? { title: `The ${plural(names.length, 'tool')}`, items: names } : null;
}

/** The presses this connector allows here: [{ id, label }], the one it needs first. A project's entry waiting for a
 * yes is never started: its only press is Review (his yes, through the review card). */
export function sheetActions(c, { project = null, chat = null, computers = null } = {}) {
  const can = c.can || {};
  const waiting = c.held === 'project' && c.state === 'waiting';
  if (waiting) return [{ id: 'review', label: 'Review' }];
  const mine = c.held === 'hoprig';
  const signin = c.secret === 'signin' && can.signin;
  const key = c.secret === 'key' && mine;
  const link = mine && can.link === true;
  return [
    link && c.link && c.link.ends ? { id: 'link', label: 'Link again' } : null,
    signin && !c.signedIn ? { id: 'signin', label: 'Sign in' } : null,
    key && c.state === 'key' ? { id: 'key', label: 'Add its key' } : null,
    can.test ? { id: 'test', label: 'Test' } : null,
    signin && c.signedIn ? { id: 'signout', label: 'Sign out' } : null,
    link && !(c.link && c.link.ends) ? { id: 'link', label: 'Link again' } : null,
    key && c.state !== 'key' && !link ? { id: 'key', label: 'Replace its key' } : null,
    can.switch && project ? { id: 'switch', label: c.offHere ? 'Turn on for this project' : 'Turn off for this project' } : null,
    can.switch && chat ? { id: 'chat', label: 'Turn off in this chat' } : null,
    c.held !== 'own' && computers && computers.length ? { id: 'copy', label: 'Copy to another computer' } : null,
    c.held !== 'own' ? { id: 'config', label: 'Copy its config' } : null,
    c.held === 'project' && c.yes ? { id: 'unallow', label: 'Take your yes back' } : null,
    can.remove ? { id: 'remove', label: 'Remove' } : null,
    can.move ? { id: 'move', label: 'Move to Hoprig' } : null,
  ].filter(Boolean);
}

/** Why a press is missing, said on the sheet; null when nothing is missing. */
export function sheetNote(c) {
  const how = c.source && c.source.how;
  if (c.held === 'tool' && c.secret === 'signin' && !c.signedIn && (how === 'claude-user' || how === 'claude-local')) return `Claude Code holds this one itself: sign in with claude mcp login ${c.name} --no-browser in a terminal session, or move it to Hoprig and sign in here.`;
  if (c.held === 'tool' && c.secret === 'signin' && !c.signedIn && how === 'opencode') return `Sign in for OpenCode in a terminal session: opencode mcp auth ${c.name}.`;
  if (c.held === 'project' && c.state === 'waiting') return 'This one is in the project\'s file .mcp.json, which belongs to the project. Review it to give your yes; remove it there.';
  if (c.held === 'project') return 'This one is in the project\'s file .mcp.json, which belongs to the project. Remove it there; here you can take your yes back.';
  if (c.held === 'tool' && !(c.can && c.can.switch)) return 'Claude Code holds this one itself, so it is on in every project. Move it to Hoprig to switch it per project.';
  return null;
}

// ---------- Sign in: a link, and the address the browser ended on pasted back ----------
export const PASTE_LABEL = 'The address your browser ended on';
export const SIGNED_IN = 'Signed in.';
export const SIGNIN_LATE = 'The sign-in ran out of time. Start again.';
const NOT_THE_END = 'That is not the address the sign-in ends on: it starts with http://localhost and holds code=.';
/** A sign-in page's address Hoprig opens: https, or http on this computer (a stand-in's own pages); else null. */
const safeLink = (u) => {
  try {
    const x = new URL(String(u || ''));
    return x.protocol === 'https:' || (x.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(x.hostname)) ? x : null;
  } catch {
    return null;
  }
};
/** The sheet's title and steps. */
export function signinSteps(name, address) {
  const x = safeLink(address);
  return {
    title: `Sign in to ${name}`,
    steps: ['1. Open the sign-in page.', `It opens ${x ? x.host : 'an address that is not https'}: check that this is the service you expect.`, '2. Sign in there and allow access.',
      '3. Your browser then goes to an address that starts with http://localhost. On a phone or away from the server that page does not load: that is expected. Copy the whole address from the browser\'s address bar and paste it here.'],
  };
}
/** '' when the pasted text is the address a sign-in ends on. */
export function pastedCheck(text) {
  try {
    const x = new URL(String(text || '').trim());
    return x.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(x.hostname) && x.searchParams.has('code') ? '' : NOT_THE_END;
  } catch {
    return NOT_THE_END;
  }
}

/** The sign-in sheet of `c`; resolves true when signed in. On the server's own screen it ends by itself (the list says so). */
export async function signinSheet(c, ctx) {
  const path = `/api/connectors/${enc(c.name)}/signin`;
  let r;
  try {
    r = await api(path, { step: 'start', ...(ctx.project ? { project: ctx.project } : {}) });
  } catch (e) {
    toast(e, { kind: 'error' });
    return false;
  }
  const address = r.link || r.authUrl;
  const x = safeLink(address);
  const s = signinSteps(c.title || c.name, address);
  let watch = null;
  const ok = await openSheet({ title: s.title, tall: true }, (close) => {
    const said = h('p.cn-said', { role: 'status' });
    const field = h('input.field.mono', { type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': PASTE_LABEL, placeholder: 'http://localhost…' });
    const finish = btn('primary', { label: 'Finish', onclick: async () => {
      const text = field.value.trim();
      const bad = pastedCheck(text);
      if (bad) return fill(said, bad);
      finish.disabled = true;
      try {
        await api(path, { step: 'finish', address: text, ...(ctx.project ? { project: ctx.project } : {}) });
        field.value = ''; // the pasted address holds a code: not kept
        fill(said, SIGNED_IN);
        close(true);
      } catch (e) {
        fill(said, e.status === 410 ? SIGNIN_LATE : e.message);
      } finally {
        field.value = '';
        if (finish.isConnected) finish.disabled = false;
      }
    } });
    // Signed in on the server's own screen: Claude Code takes the address itself; the list then says signed in.
    watch = setInterval(async () => {
      const d = await api(`/api/connectors${ctx.project ? `?project=${enc(ctx.project)}` : ''}`).catch(() => null);
      const now = d && d.connectors.find((y) => y.name === c.name);
      if (now && now.signedIn) close(true);
    }, 4000);
    return h('div.cn-signin',
      h('p', s.steps[0]),
      x ? h('a.btn.primary.cn-open', { href: x.href, target: '_blank', rel: 'noopener noreferrer' }, 'Open') : h('p.form-error', 'The sign-in page is not a safe address, so Hoprig does not open it.'),
      h('p.hint', s.steps[1]),
      h('p', s.steps[2]),
      h('p', s.steps[3]),
      h('label.fieldrow', h('span.field-label', PASTE_LABEL), field),
      said,
      h('div.sheet-actions', btn('secondary', { label: 'Cancel', onclick: () => close(false) }), finish));
  });
  clearInterval(watch);
  if (ok) toast(SIGNED_IN);
  return ok === true;
}

/** Link again: the panel's new line in one field, sent once to its route and cleared. opts: { done() }. */
export function linkForm(c, { done }) {
  const said = h('p.form-error', { role: 'alert' });
  const field = h('input.field.mono', { type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'https://panel.example.com K7QM-4XPA', 'aria-label': 'The line from your panel' });
  const go = btn('primary', { label: 'Link', onclick: async () => {
    if (!field.value.trim()) return fill(said, 'Paste the line first.');
    go.disabled = true;
    try {
      await api(`/api/connectors/${enc(c.name)}/pair`, { line: field.value.trim() });
      done();
    } catch (e) {
      fill(said, e.message);
    } finally {
      field.value = '';
      if (go.isConnected) go.disabled = false;
    }
  } });
  return h('div.cn-keyform', h('label.fieldrow', h('span.field-label', 'The line from your panel'), field, h('span.hint', 'On your panel, open Connect Hoprig and copy its line: the panel\'s address and a new one-time code.')), said, go);
}

/** The key's form on the sheet: a password field, sent once to its route and cleared. opts: { done() }. */
export function keyForm(c, { done }) {
  const said = h('p.form-error', { role: 'alert' });
  const field = h('input.field.mono', { type: 'password', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'Its key' });
  const keep = btn('primary', { label: 'Keep it', onclick: async () => {
    if (!field.value) return fill(said, 'Type its key first.');
    keep.disabled = true;
    try {
      await api(`/api/connectors/${enc(c.name)}/secret`, { secrets: { key: field.value } });
      done();
    } catch (e) {
      fill(said, e.message);
    } finally {
      field.value = '';
      if (keep.isConnected) keep.disabled = false;
    }
  } });
  return h('div.cn-keyform', h('label.fieldrow', h('span.field-label', 'Its key'), field, h('span.hint', 'Typed here, kept on this computer in a file only you can read, given only to this connector. Never shown again.')), said, keep);
}

export const TESTING = 'Testing… Hoprig starts it once and asks for its tools.';
/** The answer of Test in words. */
export function testWords(r) {
  if (r.state === 'works') return `Works: ${plural(r.tools || 0, 'tool')}${Number.isFinite(r.tokens) ? `, about ${num(r.tokens)} tokens` : ''}.`;
  if (r.state === 'signin') return 'Needs a sign-in.';
  if (r.state === 'key') return 'Needs its key.';
  return `Failed: ${(r.error && r.error.text) || 'no reason given'}.`;
}
export const removeWords = (c) => (c.held === 'tool'
  ? `Remove ${c.name} from Claude Code's own list? Hoprig runs claude mcp remove ${c.name} for you. It is then gone for Claude Code outside Hoprig too.`
  : `Remove ${c.name}? Hoprig forgets it and deletes its key from this computer. Running chats keep it until their reply ends.`);
export const moveWords = (c) => `Move ${c.name} to Hoprig? Hoprig copies it with its key into its own list and runs claude mcp remove ${c.name}. It then works in chats and terminals Hoprig starts, not in a claude started elsewhere.`;
/** After a switch: { on, when, chat }. */
export const switchWords = (r, projectName) => `${r.on ? 'On' : 'Off'} ${r.chat ? 'in this chat' : `for ${projectName || 'this project'}`}.${r.when === 'reply-end' ? ' It takes effect with the next reply.' : ''}`;
/** A question and what follows it: the title and the text of a confirm sheet. */
const ask = (s) => {
  const i = s.indexOf('? ');
  return { title: s.slice(0, i + 1), text: s.slice(i + 2) };
};

/**
 * The sheet of connector `c`. ctx: { project, projectName, chat, reload(), removed(name, undo) }. Resolves when closed.
 */
export function connectorSheet(c, ctx) {
  const STATE_WORDS = ctx.stateWord;
  return openSheet({ title: c.title || c.name, subtitle: STATE_WORDS ? STATE_WORDS(c) : null, tall: true }, (close) => {
    const said = h('p.cn-said', { role: 'status' });
    const keyBox = h('div');
    const note = sheetNote(c);
    const list = toolList(c);
    const rows = sheetRows(c, ctx).map(([label, ...lines]) => h('div.cn-fact',
      h('dt', label),
      h('dd', lines.filter(Boolean).map((l, i) => (label === 'Runs' && i === 1 ? h('code.cn-mono', l) : h('span.cn-line', l))),
        label === 'Brings' && list ? h('details.cn-tools', h('summary', list.title), h('ul', list.items.map((t) => h('li', h('code.cn-mono', t.name), t.what ? h('span', ` ${t.what}`) : null)))) : null)));
    const path = `/api/connectors/${enc(c.name)}`;
    const press = async (b, fn) => {
      const label = b.querySelector('span') ? b.querySelector('span').textContent : '';
      b.disabled = true;
      try {
        await fn();
      } catch (e) {
        fill(said, e.message);
      } finally {
        if (b.isConnected) b.disabled = false;
        if (label && b.querySelector('span')) b.querySelector('span').textContent = label;
      }
    };
    const act = {
      test: (b) => press(b, async () => {
        fill(said, TESTING);
        const r = await api(`${path}/test`, ctx.project ? { project: ctx.project } : {});
        fill(said, testWords(r));
        ctx.reload();
      }),
      switch: (b) => press(b, async () => {
        const on = c.offHere;
        const r = await api(`${path}/switch`, { project: ctx.project, on });
        toast(switchWords({ ...r, on }, ctx.projectName));
        close(true);
        ctx.reload();
      }),
      chat: (b) => press(b, async () => {
        const r = await api(`${path}/switch`, { chat: ctx.chat, on: false });
        toast(switchWords({ ...r, on: false, chat: true }, ctx.projectName));
        close(true);
        ctx.reload();
      }),
      remove: async (b) => {
        if (!(await confirmSheet({ ...ask(removeWords(c)), ok: 'Remove', danger: true }))) return;
        await press(b, async () => {
          const r = await api(`${path}/remove`, ctx.project ? { project: ctx.project } : {});
          ctx.removed(c.name, r.undo || null);
        });
      },
      config: (b) => press(b, () => copyConfig(c)),
      signin: async () => {
        if (await signinSheet(c, ctx)) {
          await ctx.reload();
          ctx.openByName(c.name);
        }
      },
      signout: (b) => press(b, async () => {
        await api(`${path}/signin`, { step: 'out', ...(ctx.project ? { project: ctx.project } : {}) });
        toast(`Signed out of ${c.name}.`);
        close(true);
        ctx.reload();
      }),
      link: () => fill(keyBox, linkForm(c, { done: () => {
        fill(keyBox);
        fill(said, 'Linked again: the new key is kept.');
        ctx.reload();
      } })),
      key: () => fill(keyBox, keyForm(c, { done: () => {
        fill(keyBox);
        fill(said, 'Its key is kept.');
        ctx.reload();
      } })),
      unallow: (b) => press(b, async () => {
        await api(`/api/connectors/${enc(c.name)}/allow`, { project: ctx.project, on: false });
        toast(`Your yes for ${c.name} is taken back. Chats here start without it.`);
        close(true);
        ctx.reload();
      }),
      review: (b) => press(b, async () => {
        const names = await reviewCards({ from: 'outside', name: c.name, ...(ctx.project ? { project: ctx.project } : {}) }, ctx);
        if (names.length) {
          await ctx.reload();
          ctx.openByName(names[0]);
        }
      }),
      copy: async (b) => {
        const m = ctx.computers.length === 1 ? ctx.computers[0].machine : await chooseSheet({ title: 'Copy to which computer?', subtitle: 'Its definition goes through the review card there.', items: ctx.computers.map((x) => ({ value: x.machine, label: x.label, icon: 'cpu' })) });
        if (!m) return;
        const there = ctx.computers.find((x) => x.machine === m);
        await press(b, () => copyToComputer(c, m, there ? there.label : m, ctx));
      },
      move: async (b) => {
        if (!(await confirmSheet({ ...ask(moveWords(c)), ok: 'Move' }))) return;
        await press(b, async () => {
          await api(`${path}/move`, {});
          toast(`${c.name} is in Hoprig's list now.`);
          ctx.reload();
        });
      },
    };
    const acts = sheetActions(c, ctx);
    const first = acts[0];
    const buttons = acts.map((a) => btn(a.id === 'remove' ? 'danger' : a === first ? 'primary' : 'secondary', { label: a.label, onclick: (e) => act[a.id](e.currentTarget) }));
    return h('div.cn-sheet',
      c.for ? h('p.sheet-text', c.for) : null,
      note ? h('p.hint.cn-note', note) : null,
      h('dl.cn-facts', rows),
      keyBox,
      said,
      buttons.length ? h('div.sheet-actions.cn-actions', buttons) : null);
  });
}
