// Settings → Phones: Connect a phone (the code of computers.js signIn) and every phone signed in to this dashboard
// with its name, when it was last used and Sign out. The routes: src/server/devicesfeature.mjs.
import { icon } from './icons.js';
import { signIn } from './computers.js';
import { ago, api, btn, fill, h, toast } from './lib.js';
import { registerSettingsPage } from './registry.js';
import { panel } from './shell.js';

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
  return [
    panel({ icon: 'user', title: 'Connect a phone' }, ...signIn({ isAlive, onUsed: load })),
    panel({ icon: 'lock', title: 'Signed in', desc: 'A new password signs every phone out.' }, list),
  ];
}

registerSettingsPage({
  id: 'phones', title: 'Phones', icon: 'user', order: 42, onlyHere: true,
  desc: 'Connect your phone, and sign phones out.',
  summary, render: phonesPage,
});
