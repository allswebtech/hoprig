// Connect Facebook and Instagram (the owner's), with his own Meta app's Page token and app secret.
import { addCalls, addHook, api, go, h, fill, icon, toast, val, WORDS } from '../desk.js';

const MINE = ['messenger', 'fbpage', 'instagram'];

const secret = (label) => h('input.field', { type: 'password', autocomplete: 'off', required: true, 'aria-label': label });
const row = (label, input) => h('label.field-row', h('span.field-label', label), input);

export function setup() {
  addCalls(
    { 'meta-connect': ['POST', '/api/meta/connect'], 'meta-token': ['POST', '/api/meta/:number/token'] },
    {
      'meta-token': 'Meta refused the token or the app secret.',
      'meta-permission': 'The token lacks a permission for what you chose.',
      'meta-no-instagram': 'This Page has no Instagram professional account linked.',
      'meta-already': 'This one is connected already.',
      'meta-other-page': 'This token is of another Page.',
      'meta-nothing': 'Choose what to connect.',
      'meta-unreached': 'Meta did not answer. Try again.',
    },
  );
  addHook('accounts', () => h('button.btn', { type: 'button', onclick: () => go('#/meta') }, 'Connect Facebook or Instagram'));
}

export async function paint(pane) {
  const { numbers } = await api('numbers');
  const token = secret('Page access token');
  const appSecret = secret('App secret');
  const boxes = Object.fromEntries([['messenger', 'Messenger messages'], ['fbpage', 'Page comments and posts'], ['instagram', 'Instagram messages, comments and posts']]
    .map(([k, w]) => [k, { input: h('input', { type: 'checkbox', checked: true }), w }]));
  const connect = h('form.stack', { onsubmit: async () => {
    await api('meta-connect', { body: { token: val(token).trim(), appSecret: val(appSecret).trim(), ...Object.fromEntries(MINE.map((k) => [k, !!boxes[k].input.checked])) } });
    toast(WORDS.saved);
    go('#/');
  } },
  h('p.sheet-text', 'Needs your own app at developers.facebook.com and the Page access token of your Page. Both stay on this computer.'),
  row('Page access token', token), row('App secret', appSecret),
  MINE.map((k) => h('label.toggle', boxes[k].input, h('span', boxes[k].w))),
  h('button.btn.primary', { type: 'submit' }, 'Connect'));
  const renew = (n) => {
    const t = secret('Page access token');
    const s = secret('App secret');
    return h('form.stack.panel', { onsubmit: async () => {
      await api('meta-token', { params: { number: n.id }, body: { token: val(t).trim(), appSecret: val(s).trim() } });
      toast(WORDS.saved);
      await paint(pane);
    } }, h('h2.sheet-title', `${n.label} needs a new token`), row('Page access token', t), row('App secret', s), h('button.btn', { type: 'submit' }, 'Save'));
  };
  fill(pane,
    h('header.top', h('a.btn.icon.back', { href: '#/', 'aria-label': WORDS.app, title: WORDS.app }, icon('back')), h('h1.top-title', 'Facebook and Instagram')),
    h('div.page-body',
      numbers.filter((n) => MINE.includes(n.kind) && (n.state === 'token' || n.state === 'relink')).map(renew),
      connect));
}
