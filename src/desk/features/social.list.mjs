// The routes and page of the social accounts (social.mjs): connect, sign in again, and the two settings an account has.
const KINDS = 'enum:telegram|bluesky|mastodon|youtube|twitter|linkedin';

export const ROUTES = [
  { name: 'social-accounts', method: 'GET', path: '/api/social/accounts', who: 'owner', body: null, answer: { accounts: ['SocialAccount'] } },
  {
    name: 'social-connect', method: 'POST', path: '/api/social/connect', who: 'owner',
    body: { kind: KINDS, label: 'string:60?', number: 'id?', token: 'string:4000?', handle: 'string:300?', server: 'string:300?', clientId: 'string:300?', clientSecret: 'string:300?', capCents: 'int?' },
    answer: { number: 'id?', authUrl: 'string:2000?' },
  },
  { name: 'social-finish', method: 'POST', path: '/api/social/finish', who: 'owner', body: { pasted: 'string:4000' }, answer: { number: 'id' } },
  { name: 'social-set', method: 'POST', path: '/api/social/accounts/:number', who: 'owner', body: { channel: 'string:100?', capCents: 'int?' }, answer: { ok: 'bool' } },
];

export const RECORDS = {
  // spentMills: this month's X spend in thousandths of a dollar.
  SocialAccount: { number: 'id', kind: KINDS, label: 'string:60', state: 'string:20', channel: 'string:100?', capCents: 'int?', spentMills: 'int?' },
};

export const PAGES = [{ id: 'social', module: 'social', title: 'Social accounts', who: 'owner', eager: true, menu: false }];
