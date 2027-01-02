// Connect Facebook and Instagram with the owner's own Meta app (src/desk/meta/). Names and shapes only.
export const ROUTES = [
  { name: 'meta-connect', method: 'POST', path: '/api/meta/connect', who: 'owner', body: { token: 'string:2048', appSecret: 'string:200', messenger: 'bool', fbpage: 'bool', instagram: 'bool' }, answer: { numbers: ['id'] } },
  { name: 'meta-token', method: 'POST', path: '/api/meta/:number/token', who: 'owner', body: { token: 'string:2048', appSecret: 'string:200' }, answer: { number: 'id' } },
  // Instagram fetches a post's file here, by a ticket that lasts half an hour (meta/tickets.mjs).
  { name: 'meta-media', method: 'GET', path: '/api/meta/media/:ticket', who: 'public', params: { ticket: 'string:64' }, body: null, answer: 'page' },
];

export const PAGES = [{ id: 'meta', module: 'meta', title: 'Facebook and Instagram', who: 'owner', eager: true, menu: false }];
