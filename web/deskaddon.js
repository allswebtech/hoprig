// Desk in the dashboard (src/desk/dashfeature.mjs): its one item in the menu while Desk is on (none while it is off),
// a small page that says where Desk is and opens it, and Open Desk for the Add-ons row and Today's Needs you row. Desk's
// own pages are on its own address (web/desk/, its own sign-in): the dashboard only opens them, signed in once by a
// ticket of 60 seconds in the address's #fragment.
import { api, btn, h, toast } from './lib.js';
import { navChanged, registerPage } from './registry.js';

let state = { on: false, running: false, url: null };

/** Desk's state for the menu (GET /api/addons/desk/state); the menu is drawn again when it changes. */
export async function deskState() {
  let r = null;
  try {
    r = await api('/api/addons/desk/state');
  } catch {
    r = null;
  }
  const next = { on: !!(r && r.on === true), running: !!(r && r.running === true), url: r && typeof r.url === 'string' ? r.url : null };
  const changed = next.on !== state.on || next.running !== state.running;
  state = next;
  if (changed) navChanged();
  return state;
}

/**
 * Open Desk in a tab of its own. The tab opens at the press (a browser blocks one opened later), then goes to Desk's
 * address once the dashboard gave the ticket; it does not keep a handle on this page (opener).
 */
export async function openDesk() {
  const w = window.open('', '_blank');
  try {
    const r = await api('/api/addons/desk/open', {});
    if (!w) {
      toast('Your browser did not open a new tab: allow pop-ups for this page, then press Open Inbox again.', { kind: 'error' });
      return;
    }
    w.opener = null;
    w.location.href = r.url;
  } catch (e) {
    if (w) w.close();
    toast(e, { kind: 'error' });
  }
}

/** The menu's Desk page: where Desk is, Open Desk, and where it is turned off. */
function viewDesk({ frame }) {
  const line = h('p.hint', 'Looking at Inbox…');
  frame({
    title: 'Inbox',
    page: 'desk',
    intro: 'Your WhatsApp inbox, for you and the people of your team. It opens on its own address, in a tab of its own.',
    primary: { label: 'Open Inbox', icon: 'external', onclick: openDesk },
    body: [line, h('p.hint', 'Turn it off in Settings, Add-ons. Its chats stay on this computer.')],
  });
  deskState().then((s) => {
    line.textContent = !s.on ? 'Inbox is off: turn it on in Settings, Add-ons.' : !s.running ? 'Inbox is on but does not answer: turn it on again in Settings, Add-ons.'
      : s.url ? `Inbox's address: ${s.url}` : 'Inbox runs on this computer only: set up the public link to open it from your phone.';
  });
  return () => {};
}

registerPage({ id: 'desk', title: 'Inbox', icon: 'comment', group: 'more', order: 95, visible: () => state.on, render: viewDesk });

// The menu knows at once whether Desk is on, and again after a change in Settings (its pages send "saved").
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function' && typeof window.dispatchEvent === 'function') {
  deskState();
  window.addEventListener('saved', () => deskState());
}

/** The Add-ons row's buttons for Desk: Turn on (installs first when it must), Open Desk, Turn off. `act(action)` runs one job. */
export function deskButtons(a, act, busy) {
  const on = a.on === true;
  return [
    !on || !a.running ? btn('small secondary', {
      icon: 'power', label: 'Turn on', disabled: busy,
      onclick: async () => {
        if (!a.installed) {
          const r = await act('install');
          if (!r || !r.ok) return;
        }
        await act('start');
        deskState();
      },
    }) : null,
    on && a.running ? btn('small secondary', { icon: 'external', label: 'Open Inbox', disabled: busy, onclick: openDesk }) : null,
    on ? btn('small ghost', { icon: 'stop', label: 'Turn off', disabled: busy, onclick: async () => { await act('stop'); deskState(); } }) : null,
  ];
}

/** The Add-ons row's line under Desk: where it is, or what turning it on does. */
export function deskLine(a) {
  if (a.on && a.running) return a.url ? `Inbox runs at ${a.url}` : 'Inbox runs on this computer only: set up the public link (Settings) to open it from elsewhere.';
  if (a.on) return 'Inbox is on but does not answer: Turn on starts it again.';
  return a.installed ? 'Turn on starts it. Its chats and numbers stay on this computer.' : 'Turn on installs its libraries the first time, then starts it.';
}
