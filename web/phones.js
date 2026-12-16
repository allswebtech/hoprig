// Settings → Phones: Connect a phone in two steps (1: the code of computers.js signIn, shown at once; 2: for a phone
// on another network, the public link's own switch from publiclink.js) and every phone signed in to this dashboard
// with its name, when it was last used and Sign out. The routes: src/server/devicesfeature.mjs.
import { icon } from './icons.js';
import { signIn } from './computers.js';
import { ago, api, btn, fill, h, toast } from './lib.js';
import { publicLinkSwitch } from './publiclink.js';
import { registerSettingsPage } from './registry.js';
import { panel, steps } from './shell.js';

const phoneCount = (n) => (n ? `${n} phone${n === 1 ? '' : 's'} signed in` : 'No phone signed in');

async function summary() {
  try {
    return phoneCount(((await api('/api/devices')).devices || []).length);
  } catch {
    return '';
  }
}

function phonesPage({ isAlive }) {
  // The phones in an outlined list; with none, or when it fails, a plain line without the outline.
  const list = h('div');
  async function load() {
    let devices;
    try {
      devices = (await api('/api/devices')).devices || [];
    } catch (e) {
      return fill(list, h('p.form-error', e.message));
    }
    if (!devices.length) return fill(list, h('p.hint', 'No phone is signed in.'));
    fill(list, h('div.rows.phones-list', devices.map((d) => h('div.row.phone-row',
      h('span.row-icon', icon('user')),
      h('span.row-main', h('span.row-title', d.name), h('span.row-sub', d.lastUsed ? `Last used ${ago(d.lastUsed)}` : 'Not used yet')),
      h('span.row-end', btn('secondary', {
        label: 'Sign out',
        onclick: async () => {
          try {
            await api(`/api/devices/${d.id}/revoke`, {});
          } catch (e) {
            return toast(e.message, { kind: 'error' });
          }
          toast(`${d.name} is signed out`);
          load();
        },
      }))))));
  }
  load();
  // The public link turned on (or off): the phone's address changed, so the code on the screen is made again.
  let newCode = null;
  let linkOn = null;
  const onState = (st) => {
    const on = !!(st.on && st.state === 'on');
    if (linkOn !== null && on !== linkOn) newCode?.();
    linkOn = on;
  };
  // A phone signed in with its own key (the app) may not make a code or switch the public link (server.mjs
  // DEVICE_FORBIDDEN_POST): asked once, and then nothing is asked of the server that it would refuse.
  const mayMake = api('/api/devices').then((d) => !(d.devices || []).some((x) => x.current && x.platform !== 'browser'), () => true);
  const linkStep = h('div');
  mayMake.then((ok) => fill(linkStep, ok ? publicLinkSwitch({ isAlive, onState }) : h('p.hint', 'Turn it on at the computer: Settings → Public link.')));
  return [
    panel({ icon: 'user', title: 'Connect a phone' },
      steps(
        [h('p', 'Scan the code with your phone\'s camera.'), ...signIn({ isAlive, onUsed: load, now: true, renew: (fn) => (newCode = fn), mayMake })],
        [h('p', 'Phone not on the same network as this computer? Turn on the public link, then scan the new code.'), linkStep])),
    panel({ icon: 'lock', title: 'Signed in', desc: 'A new password signs every phone out.' }, list),
  ];
}

registerSettingsPage({
  id: 'phones', title: 'Phones', icon: 'phone', order: 42, onlyHere: true,
  desc: 'Connect your phone, and sign phones out.',
  summary, render: phonesPage,
});
