// Inbox tools: names and shapes only (routes.list.mjs says how to read them). The server side is organise.mjs.

const OK = { ok: 'bool' };
export const ACTIONS = ['done', 'reopen', 'snooze', 'star', 'unstar', 'pin', 'unpin', 'label', 'unlabel', 'read'];

export const RECORDS = {
  OrganiseLabel: { id: 'id', name: 'string:40' },
  OrganiseReply: { id: 'id', title: 'string:60', body: 'string:4000' },
};

export const ROUTES = [
  { name: 'organise-lists', method: 'GET', path: '/api/organise', who: 'person', body: null, answer: { labels: ['OrganiseLabel'], replies: ['OrganiseReply'] } },
  // One chat or many: a contact's direct chats are marked together. `until`: snooze; `label`: label and unlabel.
  { name: 'organise-mark', method: 'POST', path: '/api/organise/mark', who: 'person', body: { chats: ['id'], action: `enum:${ACTIONS.join('|')}`, until: 'ms?', label: 'id?' }, answer: OK },
  { name: 'organise-label-save', method: 'POST', path: '/api/organise/labels', who: 'owner', body: { id: 'id?', name: 'string:40' }, answer: OK },
  { name: 'organise-label-delete', method: 'POST', path: '/api/organise/labels/:label/delete', who: 'owner', body: {}, answer: OK },
  { name: 'organise-reply-save', method: 'POST', path: '/api/organise/replies', who: 'owner', body: { id: 'id?', title: 'string:60', body: 'string:4000' }, answer: OK },
  { name: 'organise-reply-delete', method: 'POST', path: '/api/organise/replies/:reply/delete', who: 'owner', body: {}, answer: OK },
  // A person's message that goes later: at `at`, or (without it) after the few seconds of Undo.
  { name: 'organise-later', method: 'POST', path: '/api/organise/chats/:chat/send', who: 'person', body: { key: 'string:100', text: 'text', at: 'ms?', number: 'id?' }, answer: { outbox: 'id', at: 'ms' } },
  { name: 'organise-unsend', method: 'POST', path: '/api/organise/outbox/:outbox/undo', who: 'person', body: {}, answer: { text: 'text?' } },
];

// `eager`: its hooks are in the inbox and the chat from the start. For every person: a member reads the lists.
export const PAGES = [{ id: 'organise', module: 'organise', title: 'Labels and saved replies', who: 'person', eager: true }];
