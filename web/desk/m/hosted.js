// The hosted social inbox (the owner's): paste a Zernio API key, and see which of his social accounts it holds.
import { addCalls, addHook, api, fill, go, h, icon, S, toast, val, WORDS } from '../desk.js';

export const NETWORKS = { facebook: 'Facebook', instagram: 'Instagram', twitter: 'X', linkedin: 'LinkedIn', youtube: 'YouTube', tiktok: 'TikTok', reddit: 'Reddit', threads: 'Threads', bluesky: 'Bluesky', telegram: 'Telegram', whatsapp: 'WhatsApp' };
const named = (p) => NETWORKS[p] || p;
export const STEPS = [
  'Zernio (zernio.com) is a paid service of another company. It holds your social accounts and passes their messages and comments on; they go through its servers.',
  'Make an account there and connect your social accounts in it.',
  'In Zernio, make an API key and paste it here. The key stays on this computer.',
];

addCalls(
  { 'hosted-list': ['GET', '/api/hosted'], 'hosted-connect': ['POST', '/api/hosted'] },
  {
    'hosted-key': 'Zernio did not take this key. Check what you pasted.',
    'hosted-refused': 'Zernio refused this. Check your plan and billing there.',
    'hosted-unreachable': 'Zernio did not answer. Try again.',
    'hosted-wait': 'Zernio asks to wait. Try again later.',
    'hosted-already': 'This key is connected already.',
  },
);

const tagOf = (x) => (x?.extra?.hosted ? h('span.tag', named(x.extra.hosted.platform)) : null);
export function setup() {
  addHook('accounts', () => h('button.btn', { type: 'button', onclick: () => go('#/hosted') }, 'Hosted social inbox'));
  addHook('inboxRow', tagOf);
  addHook('chatHead', tagOf);
}

function keyForm(number, words) {
  const key = h('input.field', { type: 'password', autocomplete: 'off', 'aria-label': 'Zernio API key', placeholder: 'sk_…' });
  return h('form.stack', { onsubmit: async () => {
    await api('hosted-connect', { body: { key: val(key).trim(), ...(number ? { number } : {}) } });
    toast(WORDS.saved);
    await paint(S.panes.pagePane);
  } }, h('label.field-row', h('span.field-label', 'Zernio API key'), key), h('button.btn.primary', { type: 'submit' }, words));
}

const STATES = { open: 'Connected', token: 'The key no longer works', relink: 'The key no longer works', retrying: 'Cannot reach Zernio, trying again' };

export async function paint(pane) {
  const { inboxes } = await api('hosted-list');
  fill(pane,
    h('header.top', h('a.btn.icon.back', { href: '#/', 'aria-label': WORDS.app, title: WORDS.app }, icon('back')), h('h1.top-title', 'Hosted social inbox')),
    h('div.page-body',
      inboxes.map((i) => h('section.stack',
        h('div.muted', STATES[i.state] || 'Connecting'),
        h('ul.ways', i.accounts.map((a) => h('li', `${named(a.platform)}: ${a.username}${a.ok ? '' : ' (connect it again in Zernio)'}`))),
        i.accounts.length ? null : h('p.muted', 'No social account yet: connect one in Zernio.'),
        i.comments ? h('p.muted', `Comments could not be read: ${i.comments}`) : null,
        h('details', h('summary', 'Use a new key'), keyForm(i.number, 'Save key')))),
      inboxes.length ? h('p.muted', 'To disconnect, unlink it under Settings, Numbers.') : h('section.stack', h('ul.ways', STEPS.map((s) => h('li', s))), keyForm(null, 'Connect'))));
}
