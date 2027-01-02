// Social accounts (the owner's): connect Telegram, Bluesky, Mastodon, YouTube, X and LinkedIn, sign in again, and the
// channel a bot posts to and X's money cap.
import { addCalls, addHook, api, closeSheet, fill, go, h, icon, S, sheet, toast, val, WORDS } from '../desk.js';

const REDIRECT = 'http://127.0.0.1:53682/callback';
const field = (name, label, type = 'text') => ({ name, label, type });
export const NETWORKS = {
  telegram: { name: 'Telegram bot', fields: [field('token', 'Bot token', 'password')], steps: ['In Telegram, open @BotFather and make a new bot with /newbot.', 'It must be a second bot: not the one Hoprig uses for your team.', 'Paste its token here.'] },
  bluesky: { name: 'Bluesky', fields: [field('handle', 'Handle (name.bsky.social)'), field('token', 'App password', 'password'), field('server', 'Server (empty: bsky.social)')], steps: ['In Bluesky: Settings, Privacy and security, App passwords.', 'Allow direct messages on it if Inbox should show them.'] },
  mastodon: { name: 'Mastodon', fields: [field('server', 'Server (mastodon.social)'), field('token', 'Access token', 'password')], steps: ['On your server: Preferences, Development, New application.', 'Scopes: read:accounts, read:notifications, read:statuses, write:statuses, write:media.', 'Paste the access token.'] },
  youtube: { name: 'YouTube comments', fields: [field('clientId', 'OAuth client ID'), field('clientSecret', 'Client secret', 'password')], steps: ['In Google Cloud: a project with YouTube Data API v3 on.', 'Set the consent screen to "In production", or the sign-in ends after 7 days.', 'Make an OAuth client of type Desktop app and paste both values.'] },
  twitter: { name: 'X (paid)', fields: [field('clientId', 'OAuth 2.0 client ID'), field('clientSecret', 'Client secret (only for a confidential app)', 'password'), field('cap', 'Most to spend in a month, in US dollars', 'number')], steps: ['X charges for every call: a post $0.015, a post with a link $0.20, a mention read about $0.015.', `In the X developer console, set the callback address to ${REDIRECT} and buy credits.`] },
  linkedin: { name: 'LinkedIn (posts only)', fields: [field('token', 'Access token', 'password')], steps: ['Make an app on linkedin.com/developers and add "Share on LinkedIn" and "Sign In with LinkedIn using OpenID Connect".', 'In the token generator choose openid, profile and w_member_social, and paste the token.', 'It lasts 60 days; then paste a new one with Sign in again.'] },
};

addCalls(
  { 'social-accounts': ['GET', '/api/social/accounts'], 'social-connect': ['POST', '/api/social/connect'], 'social-finish': ['POST', '/api/social/finish'], 'social-set': ['POST', '/api/social/accounts/:number'] },
  {
    'social-refused': 'The network did not take this sign-in. Check what you pasted. A Telegram bot must be one nothing else reads.',
    'social-input': 'Something is missing or not in the right form.',
    'social-unreachable': 'The network did not answer. Try again.',
    'social-wait': 'The network asks to wait. Try again later.',
    'social-already': 'This account is connected already.',
    'social-other': 'That is another account. Sign in with the same one.',
    'social-expired': 'Paste the whole address the browser ended on, within 15 minutes of starting.',
  },
);

export function setup() {
  addHook('accounts', () => h('button.btn', { type: 'button', onclick: () => go('#/social') }, 'Social accounts'));
}

function connectSheet(kind, existing = null) {
  const net = NETWORKS[kind];
  const inputs = Object.fromEntries(net.fields.map((f) => [f.name, h('input.field', { type: f.type, autocomplete: 'off', 'aria-label': f.label, ...(f.type === 'number' ? { min: '1', step: '1' } : {}) })]));
  const box = h('div.stack');
  const done = async () => {
    closeSheet();
    toast(WORDS.saved);
    await paint(S.panes.pagePane);
  };
  const paste = (authUrl) => {
    const pasted = h('input.field', { type: 'text', autocomplete: 'off', 'aria-label': 'Address the browser ended on' });
    fill(box,
      h('p.sheet-text', 'Open the sign-in, allow it, and the browser will end on a page that cannot be reached. Copy the whole address from its address bar and paste it here.'),
      h('a.btn', { href: authUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Open the sign-in'),
      h('form.stack', { onsubmit: async () => (await api('social-finish', { body: { pasted: val(pasted).trim() } }), done()) },
        pasted, h('button.btn.primary', { type: 'submit' }, 'Connect')));
  };
  const submit = async () => {
    const body = { kind, ...(existing ? { number: existing.number } : {}) };
    for (const f of net.fields) {
      const v = val(inputs[f.name]).trim();
      if (f.name === 'cap') body.capCents = Math.round(Number(v) * 100) || 0;
      else if (v) body[f.name] = v;
    }
    const out = await api('social-connect', { body });
    if (out.authUrl) paste(out.authUrl);
    else await done();
  };
  fill(box,
    h('ul.ways', net.steps.map((s) => h('li', s))),
    h('form.stack', { onsubmit: submit },
      net.fields.map((f) => h('label.field-row', h('span.field-label', f.label), inputs[f.name])),
      h('button.btn.primary', { type: 'submit' }, 'Connect')));
  sheet(net.name, box);
}

function row(a) {
  const extra = [];
  if (a.kind === 'telegram') {
    const channel = h('input.field', { type: 'text', value: a.channel || '', placeholder: '@yourchannel', 'aria-label': 'Channel for posts' });
    extra.push(h('form.stack', { onsubmit: async () => (await api('social-set', { params: { number: a.number }, body: { channel: val(channel).trim() } }), toast(WORDS.saved)) },
      h('label.field-row', h('span.field-label', 'Channel for posts (the bot must be its admin)'), channel), h('button.btn.small', { type: 'submit' }, WORDS.save)));
  }
  if (a.kind === 'twitter') {
    const cap = h('input.field', { type: 'number', min: '0', step: '1', value: String((a.capCents || 0) / 100), 'aria-label': 'Most to spend in a month, in US dollars' });
    extra.push(h('form.stack', { onsubmit: async () => (await api('social-set', { params: { number: a.number }, body: { capCents: Math.round(Number(val(cap)) * 100) || 0 } }), await paint(S.panes.pagePane)) },
      h('div.muted', `Spent this month: ${'$' + ((a.spentMills || 0) / 1000).toFixed(3)}. 0 switches X off.`),
      h('label.field-row', h('span.field-label', 'Most to spend in a month, in US dollars'), cap), h('button.btn.small', { type: 'submit' }, WORDS.save)));
  }
  const bad = a.state === 'token' || a.state === 'relink';
  return h('div.num-row',
    h('div.num-head', h('span.row-name', a.label), h('span.tag', NETWORKS[a.kind].name), h(`span.st.st-${bad ? 'bad' : a.state === 'open' ? 'ok' : 'wait'}`, bad ? 'Sign in again' : a.state === 'open' ? 'Connected' : 'Connecting')),
    ...extra,
    h('div.num-acts',
      h('button.btn.small', { type: 'button', onclick: () => connectSheet(a.kind, a) }, 'Sign in again'),
      h('button.btn.small.ghost.danger-text', { type: 'button', onclick: () => sheet(`${WORDS.unlink} ${a.label}`, h('p.sheet-text', WORDS.removeSure), h('button.btn.danger', { type: 'button', onclick: async () => {
        await api('number-unlink', { params: { number: a.number }, body: {} });
        closeSheet();
        await paint(S.panes.pagePane);
      } }, WORDS.unlink)) }, WORDS.unlink)));
}

export async function paint(pane) {
  delete S.panes.listPane.dataset.built;
  const { accounts } = await api('social-accounts');
  fill(pane,
    h('header.top', h('a.btn.icon.back', { href: '#/', 'aria-label': WORDS.app, title: WORDS.app }, icon('back')), h('h1.top-title', 'Social accounts')),
    h('div.page-body',
      accounts.map(row),
      h('span.field-label', 'Add an account'),
      h('div.acts', Object.entries(NETWORKS).map(([kind, n]) => h('button.btn', { type: 'button', onclick: () => connectSheet(kind) }, n.name)))));
}
