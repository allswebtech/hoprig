// Work → Team → People (src/team): the people a task can be given to. A task whose "Who does it" names a person (or
// his role) goes to his Telegram chat once; he answers there with Done, a note or a question, and the task follows.
// Each person links his chat once with a one-time code (ten minutes). The bot itself is set up once in Settings →
// Team chat (teamchat.js). Phone first: one row a person, one press opens what can be done with him.
import { icon } from './icons.js';
import { api, btn, chooseSheet, confirmSheet, copyText, fill, h, openSheet, toast } from './lib.js';
import { emptyState, errorBox, field, groupHead } from './shell.js';

export const PEOPLE_HINT = 'Give a task to a person: it goes to his Telegram, and his Done, note or question comes back to the task.';
export const NO_BOT = 'To tell people on Telegram, set up the bot once in Settings, Team chat.';

const personSub = (p) => [p.role ? `Role: ${p.role}` : null, p.linked ? `Telegram linked${p.chatName ? ` (${p.chatName})` : ''}` : 'Telegram not linked yet'].filter(Boolean).join(' · ');

/** The People part, drawn into `slot`. → { refresh }. */
export function paintPeople(slot) {
  let alive = true;
  async function load() {
    let d;
    try {
      d = await api('/api/work/team');
    } catch (e) {
      if (alive) fill(slot, errorBox(`Could not load the team: ${e.message}`, load));
      return;
    }
    if (!alive) return;
    const add = btn('secondary small', { icon: 'plus', label: 'Add a person', onclick: () => personSheet(null).then((ok) => ok && load()) });
    const noBot = !d.bot.set ? h('p.hint.wt-nobot', icon('info', { size: 14 }), ' ', h('a', { href: '#/settings/team-chat' }, NO_BOT)) : null;
    const botError = d.bot.set && d.bot.error ? h('p.form-error', `The team chat: ${d.bot.error}`) : null;
    if (!d.people.length) {
      fill(slot, h('section.wk-section', groupHead('People', 0), h('div.card.wk-start', emptyState('user', PEOPLE_HINT, add)), noBot));
      return;
    }
    const row = (p) => h('button.row.wt-person', { type: 'button', dataset: { key: `person:${p.id}` }, onclick: () => personMenu(p, d).then((ok) => ok && load()) },
      h('span.row-icon', icon(p.linked ? 'check' : 'user')),
      h('span.row-main', h('span.row-title', p.name), h('span.row-sub', personSub(p))),
      h('span.row-end', icon('chevronRight', { size: 18 })));
    fill(slot, h('section.wk-section', groupHead('People', d.people.length), h('p.hint.wk-hint', PEOPLE_HINT), botError, h('div.rows', d.people.map(row)), h('div.wt-actions', add), noBot));
  }
  const ready = load();
  return { refresh: load, stop: () => (alive = false), ready };
}

/** What can be done with one person: link or unlink his chat, change him, remove him. → true when something changed. */
async function personMenu(p, d) {
  const items = [
    p.linked ? { value: 'unlink', label: 'Unlink his Telegram', icon: 'logout', sub: 'Tasks stop going to his chat.' } : { value: 'link', label: 'Link his Telegram', icon: 'send', sub: d.bot.set ? 'A code for him, valid ten minutes.' : NO_BOT, disabled: !d.bot.set },
    { value: 'edit', label: 'Change name or role', icon: 'pencil' },
    { value: 'remove', label: 'Remove from the team', icon: 'trash', danger: true },
  ];
  const what = await chooseSheet({ title: p.name, subtitle: personSub(p), items });
  try {
    if (what === 'link') return await linkSheet(p);
    if (what === 'edit') return await personSheet(p);
    if (what === 'unlink') {
      await api(`/api/work/team/people/${encodeURIComponent(p.id)}/unlink`, {});
      toast(`${p.name}'s Telegram is unlinked`);
      return true;
    }
    if (what === 'remove' && await confirmSheet({ title: `Remove ${p.name}?`, text: 'His tasks stay as they are; they are no longer sent to him.', ok: 'Remove', danger: true })) {
      await api(`/api/work/team/people/${encodeURIComponent(p.id)}/remove`, {});
      return true;
    }
  } catch (e) {
    toast(e.message, { kind: 'error' });
  }
  return false;
}

/** Add a person (p null) or change one: a name and a role. → true when saved. */
function personSheet(p) {
  return openSheet({ title: p ? `Change ${p.name}` : 'Add a person' }, (close) => {
    const name = h('input.field', { value: p ? p.name : '', autofocus: true, autocomplete: 'off', maxlength: 60, 'aria-label': 'Name' });
    const role = h('input.field', { value: p ? p.role : '', placeholder: 'design', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false', maxlength: 31, 'aria-label': 'Role' });
    const err = h('p.form-error', { role: 'alert' });
    return h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          const body = { name: name.value.trim(), role: role.value.trim() };
          await api(p ? `/api/work/team/people/${encodeURIComponent(p.id)}` : '/api/work/team/people', body);
          close(true);
        } catch (x) {
          err.textContent = x.message;
        }
      },
    },
    field('Name', name, p ? null : 'A task\'s "Who does it" can then name him.'),
    field('Role', role, 'Optional, one word. A task given to a role goes to everyone who has it.'),
    err,
    h('div.sheet-actions', h('button.btn.secondary', { type: 'button', onclick: () => close(false) }, 'Cancel'), h('button.btn.primary', { type: 'submit' }, p ? 'Save' : 'Add')));
  });
}

/** The one-time code for his chat: the Telegram address to send him, and the code; closes by itself once he linked. */
async function linkSheet(p) {
  const c = await api(`/api/work/team/people/${encodeURIComponent(p.id)}/link`, {});
  let watch = null;
  const done = await openSheet({ title: `Link ${p.name}'s Telegram` }, (close) => {
    const state = h('p.hint', { role: 'status' }, `Valid ten minutes, for one use. Waiting for ${p.name}…`);
    watch = setInterval(async () => {
      try {
        const d = await api('/api/work/team');
        const me = d.people.find((x) => x.id === p.id);
        if (me && me.linked) close(true);
        else if (!d.code || d.code.person !== p.id) state.textContent = 'This code is no longer valid. Close and make a new one.';
      } catch {
        /* the next look */
      }
    }, 3000);
    const steps = h('ol.wt-steps',
      h('li', c.open ? ['Send him this address. He opens it on his phone and presses Start in Telegram:', h('div.wt-copy', h('code.mono', c.open), btn('small secondary', { icon: 'copy', label: 'Copy', onclick: async () => toast(await copyText(c.open) ? 'Copied' : 'Could not copy: select it and copy') }))] : 'He opens your bot in Telegram.'),
      h('li', ['Or he sends the bot this message:', h('div.wt-copy', h('code.mono.wt-code', c.send), btn('small secondary', { icon: 'copy', label: 'Copy', onclick: async () => toast(await copyText(c.send) ? 'Copied' : 'Could not copy') }))]));
    return [steps, state, h('div.sheet-actions', h('button.btn.secondary', { type: 'button', onclick: () => close(false) }, 'Close'))];
  });
  clearInterval(watch);
  if (done) toast(`${p.name}'s Telegram is linked`);
  return true;
}
