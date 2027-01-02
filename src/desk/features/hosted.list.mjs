// The routes and page of the hosted social inbox (hosted.mjs): connect with an API key, and what is connected.
export const ROUTES = [
  { name: 'hosted-list', method: 'GET', path: '/api/hosted', who: 'owner', body: null, answer: { inboxes: ['HostedInbox'] } },
  { name: 'hosted-connect', method: 'POST', path: '/api/hosted', who: 'owner', body: { key: 'string:400', number: 'id?' }, answer: { number: 'id' } },
];

export const RECORDS = {
  HostedAccount: { platform: 'string:60', username: 'string:200', ok: 'bool' },
  HostedInbox: { number: 'id', state: 'string:20', accounts: ['HostedAccount'], comments: 'string:200?' },
};

export const PAGES = [{ id: 'hosted', module: 'hosted', title: 'Hosted social inbox', who: 'owner', eager: true, menu: false }];
