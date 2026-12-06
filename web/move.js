// Move Hoprig to another computer (src/move/routes.mjs). Two small parts, no page of their own:
//   moveSheet()  on Computers → Before you format this computer: the dry run (what moves, what stays and why), three
//                switches in one closed fold, Next, then the new computer's name typed, then Move
//   moveCard()   at the top of Computers, only while there is something to say: on the new computer the card
//                "Make this my hub / Discard"; on the old one the line that it is no hub any more, with Undo (its sheet:
//                Move Hoprig back here, and the lost one restored); on the new hub, while the old one asks for Hoprig
//                back, one card: Move it back (the dry run, then its name typed) and Not now. Nothing is drawn when there is nothing.
import { api, btn, bytes, fill, h, toast } from './lib.js';
import { errorBox, field, fold, groupHead, toggle } from './shell.js';

const POLL_MS = 3000;
const DEFAULTS = { signIn: false, gatewayLogs: false, conversations: true, credentials: true };

const rowText = (r) => [r.name, r.kind || null, r.how || null, r.state && r.state !== 'unknown' ? r.state : null, r.count !== undefined && r.count !== null ? String(r.count) : null, r.size ? bytes(r.size) : null].filter(Boolean).join(' · ');

/** The sheet of the move on the old computer. `done()`: called when the sheet is closed. */
export function moveSheet({ done = () => {} } = {}) {
  const box = h('div.move-sheet');
  let options = { ...DEFAULTS };
  let alive = true;
  let timer = null;

  const close = () => {
    alive = false;
    clearTimeout(timer);
    fill(box, null);
    done();
  };

  async function look() {
    fill(box, h('p.hint', 'Looking at what moves…'));
    try {
      paintLook(await api('/api/move/look', { options }));
    } catch (e) {
      fill(box, errorBox(e.message, look));
    }
  }

  function paintLook(v) {
    const set = (k) => async (on) => {
      options = { ...options, [k]: on };
      await look();
      return false;
    };
    const mine = v.groups.find((g) => g.id === 'links');
    const receivers = mine ? mine.rows.filter((r) => r.own) : [];
    fill(box,
      groupHead('What moves'),
      v.groups.map((g) => h('div.move-group', h('strong', g.title), g.rows.map((r) => h('div.move-row', rowText(r))))),
      v.tooBig ? h('p.hint', v.tooBigWords) : null,
      v.notes.map((n) => h('p.hint', n)),
      groupHead('What stays, and why'),
      v.stays.map((s) => h('div.move-row', h('strong', s.what), h('span.hint', ` ${s.why}`))),
      toggle(v.signIn.words, v.signIn.on, set('signIn'), v.signIn.on ? 'The login file moves and is deleted here, without signing out at the maker.' : null),
      fold('move-advanced', 'Advanced',
        toggle('Gateway logs and backups', v.advanced.gatewayLogs.on, set('gatewayLogs'), v.advanced.gatewayLogs.size ? bytes(v.advanced.gatewayLogs.size) : null),
        toggle('Claude Code conversations', v.advanced.conversations.on, set('conversations'), v.advanced.conversations.count ? `${v.advanced.conversations.count} conversations` : null),
        toggle('Workspace credentials', v.advanced.credentials.on, set('credentials'), v.advanced.credentials.count ? `${v.advanced.credentials.count} files` : null)),
      h('div.savebar.start',
        btn('primary', { label: 'Next', disabled: v.tooBig || !receivers.length, onclick: () => paintName(v, receivers) }),
        btn('ghost', { label: 'Cancel', onclick: close })),
      receivers.length ? null : h('p.hint', 'No computer of yours is linked yet: add the new one first (Computers, Add a computer).'));
  }

  function paintName(v, receivers) {
    let to = receivers[0].name;
    const typed = h('input', { type: 'text', autocomplete: 'off', 'aria-label': 'Name of the new computer', placeholder: to });
    const go = btn('primary', { label: 'Move', disabled: true, onclick: async () => {
      go.disabled = true;
      try {
        const r = await api('/api/move/start', { to, typed: typed.value.trim(), seen: v.seen, options });
        paintWaiting(r);
      } catch (e) {
        toast(e, { kind: 'error' });
        go.disabled = false;
      }
    } });
    const label = h('span.field-label', `Type ${to} to move`);
    const pick = receivers.length > 1 ? h('select', { 'aria-label': 'The new computer', onchange: (e) => { to = e.target.value; label.textContent = `Type ${to} to move`; typed.placeholder = to; go.disabled = typed.value.trim() !== to; } }, receivers.map((r) => h('option', { value: r.name }, r.name))) : null;
    typed.addEventListener('input', () => { go.disabled = typed.value.trim() !== to; });
    fill(box, pick, h('label.fieldrow', label, typed), h('div.savebar.start', go, btn('ghost', { label: 'Back', onclick: () => paintLook(v) })));
  }

  function paintWaiting(r) {
    fill(box, h('p', r.words), h('p.hint', `On ${r.to}, open Computers and press Make this my hub. This computer stays your hub until then.`),
      h('div.savebar.start', btn('ghost', { label: 'Close', onclick: close })));
    const poll = async () => {
      if (!alive) return;
      try {
        const s = await api('/api/move/state');
        if (s.moved) return fill(box, h('p', s.moved.words), h('div.savebar.start', btn('ghost', { label: 'Close', onclick: close })));
      } catch {
        /* the next look */
      }
      timer = setTimeout(poll, POLL_MS);
    };
    timer = setTimeout(poll, POLL_MS);
  }

  look();
  return { el: box, close };
}

/** The card at the top of Computers: only while a move waits, this computer handed Hoprig over, or the old hub asks. */
export function moveCard() {
  const box = h('div.move-card');
  let alive = true;
  let timer = null;
  // An open sheet (Undo, Move it back, Restore here) is left alone by the timed look: the owner types and presses there.
  let sheetOpen = false;
  const later = () => (sheetOpen ? (timer = setTimeout(later, POLL_MS * 2)) : paint());
  async function paint() {
    if (!alive) return;
    sheetOpen = false;
    let s = null;
    try {
      s = await api('/api/move/state');
    } catch {
      s = null;
    }
    if (!alive) return;
    const parts = [];
    if (s && s.incoming && s.incoming.status === 'staged') {
      parts.push(h('section.card.panel',
        h('p', s.incoming.words),
        h('div.savebar.start',
          btn('primary', { label: 'Make this my hub', onclick: async () => {
            try {
              const r = await api('/api/move/confirm', {});
              toast(r.follow ? `This computer is your hub now. ${r.follow} ${r.follow === 1 ? 'computer follows' : 'computers follow'}.` : 'This computer is your hub now.');
            } catch (e) {
              toast(e, { kind: 'error' });
            }
            paint();
          } }),
          btn('ghost', { label: 'Discard', onclick: async () => {
            try {
              await api('/api/move/discard', {});
            } catch (e) {
              toast(e, { kind: 'error' });
            }
            paint();
          } }))));
    }
    if (s && s.moved) {
      const u = s.undo || {};
      const busy = u.phase && !['asked', 'refused'].includes(u.phase);
      parts.push(h('section.card.panel',
        h('p', u.over ? u.words : s.moved.words),
        !u.over && u.words ? h('p.hint', u.words) : null,
        s.backup && s.undo && s.backup.lastDay && !u.over ? h('p.hint', 'The backup is deleted tomorrow.') : null,
        u.over || busy || !s.undo ? null : h('div.savebar.start',
          btn('secondary', { label: `Undo (${u.daysLeft} ${u.daysLeft === 1 ? 'day' : 'days'} left)`, onclick: () => undoSheet(s) }))));
    }
    if (s && s.backAsk) {
      const a = s.backAsk;
      parts.push(h('section.card.panel',
        h('p', a.status === 'ready' ? `${a.label} takes Hoprig now.` : `${a.label} asks to have Hoprig back.`),
        a.status === 'ready' ? null : h('div.savebar.start',
          btn('primary', { label: `Move it back to ${a.label}`, onclick: () => backSheet(a.label) }),
          btn('ghost', { label: 'Not now', onclick: async () => {
            try {
              await api('/api/move/back/refuse', {});
            } catch (e) {
              toast(e, { kind: 'error' });
            }
            paint();
          } }))));
    }
    if (s && s.hub && s.foldersWaiting) parts.push(s.foldersWaiting ? h('p.hint', s.foldersWaiting.words) : null);
    if (s && s.hub && s.follow) parts.push(h('p.hint', `${s.follow} ${s.follow === 1 ? 'computer still has to' : 'computers still have to'} follow: keep the old hub on until they do.`));
    fill(box, parts);
    clearTimeout(timer);
    // A move that waits is looked at again, so the card goes when it is pressed elsewhere; nothing is asked while there is nothing.
    if (parts.length && alive) timer = setTimeout(later, POLL_MS * 2);
  }

  /** On the old hub: Move Hoprig back here (asks the new hub), or the new one is lost: restore here. */
  function undoSheet(s) {
    const name = s.moved.label;
    sheetOpen = true;
    fill(box, h('section.card.panel',
      h('p', `Undo the move to ${name}?`),
      h('div.savebar.start',
        btn('primary', { label: 'Move Hoprig back here', onclick: async () => {
          try {
            const r = await api('/api/move/undo', {});
            toast(r.words || `${name} was asked to move Hoprig back.`);
          } catch (e) {
            toast(e, { kind: 'error' });
          }
          paint();
        } }),
        s.backup ? btn('ghost', { label: `${name} is lost: restore here`, onclick: () => restoreSheet(name) }) : null,
        btn('ghost', { label: 'Cancel', onclick: paint }))));
  }

  /** On the new hub: the same dry run as a move, then the old hub's name typed, then Move it back. */
  async function backSheet(name) {
    sheetOpen = true;
    fill(box, h('p.hint', 'Looking at what moves…'));
    let v;
    try {
      v = await api('/api/move/look', { options: DEFAULTS });
    } catch (e) {
      return fill(box, errorBox(e.message, paint));
    }
    const typed = h('input', { type: 'text', autocomplete: 'off', 'aria-label': `Type ${name} to move Hoprig back`, placeholder: name });
    const go = btn('primary', { label: 'Move it back', disabled: true, onclick: async () => {
      go.disabled = true;
      try {
        const r = await api('/api/move/back', { typed: typed.value.trim(), options: DEFAULTS });
        toast(r.words);
      } catch (e) {
        toast(e, { kind: 'error' });
      }
      paint();
    } });
    typed.addEventListener('input', () => { go.disabled = typed.value.trim() !== name || v.tooBig; });
    fill(box, h('section.card.panel',
      groupHead('What moves'),
      v.groups.map((g) => h('div.move-group', h('strong', g.title), g.rows.map((r) => h('div.move-row', rowText(r))))),
      v.tooBig ? h('p.hint', v.tooBigWords) : null,
      h('p.hint', `What you do here after this press stays on this computer only.`),
      field(`Type ${name} to move Hoprig back`, typed),
      h('div.savebar.start', go, btn('ghost', { label: 'Cancel', onclick: paint }))));
  }

  function restoreSheet(name) {
    sheetOpen = true;
    const typed = h('input', { type: 'text', autocomplete: 'off', 'aria-label': `Type ${name} to restore here`, placeholder: name });
    const go = btn('primary', { label: 'Restore here', disabled: true, onclick: async () => {
      try {
        await api('/api/move/undo', { restore: true, typed: typed.value.trim() });
        toast('Hoprig is back on this computer. Link the computers that followed again with a code.');
      } catch (e) {
        toast(e, { kind: 'error' });
      }
      paint();
    } });
    typed.addEventListener('input', () => { go.disabled = typed.value.trim() !== name; });
    fill(box, h('section.card.panel', field(`Type ${name} to restore here`, typed), h('div.savebar.start', go, btn('ghost', { label: 'Cancel', onclick: paint }))));
  }

  paint();
  return { el: box, stop: () => { alive = false; clearTimeout(timer); } };
}
