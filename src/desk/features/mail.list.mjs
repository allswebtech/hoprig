// Email's routes (names and shapes only; features/mail.mjs answers them). The page is web/desk/m/mail.js.
const SECURITY = 'enum:tls|starttls|none';
const OK = { ok: 'bool' };

export const RECORDS = {
  MailPerson: { address: 'string:254', name: 'string:200?' },
  MailAccount: { number: 'id', label: 'string:60', address: 'string:254', aliases: ['string:254'] },
  MailFile: { part: 'string:20', name: 'string:200', type: 'string:120', size: 'int' },
  MailDraft: { id: 'id', number: 'id', to: 'string:4000', cc: 'string:4000', bcc: 'string:4000', from: 'string:254?', subject: 'string:1000', body: 'text', at: 'ms', file: 'MailDraftFile?' },
  MailDraftFile: { id: 'id', name: 'string:200' },
  MailWaiting: { outbox: 'id', chat: 'id', number: 'id', to: 'string:254', subject: 'string:1000', at: 'ms' },
};

const MAIL = { number: 'id', to: 'string:4000', cc: 'string:4000?', bcc: 'string:4000?', from: 'string:254?', subject: 'string:1000?', body: 'text?' };

export const ROUTES = [
  {
    name: 'mail-add', method: 'POST', path: '/api/mail/accounts', who: 'owner',
    body: { label: 'string:60', name: 'string:200?', address: 'string:254', user: 'string:254?', password: 'string:1024', imapHost: 'string:253', imapPort: 'int', imapSecurity: SECURITY, smtpHost: 'string:253', smtpPort: 'int', smtpSecurity: SECURITY, number: 'id?' },
    answer: { number: 'id' },
  },
  { name: 'mail-accounts', method: 'GET', path: '/api/mail/accounts', who: 'person', body: null, answer: { accounts: ['MailAccount'] } },
  { name: 'mail-settings', method: 'GET', path: '/api/mail/accounts/:number', who: 'owner', body: null, answer: { address: 'string:254', aliases: ['string:254'], blocked: ['string:254'] } },
  { name: 'mail-settings-save', method: 'POST', path: '/api/mail/accounts/:number', who: 'owner', body: { aliases: ['string:254'], blocked: ['string:254'] }, answer: OK },
  { name: 'mail-older', method: 'POST', path: '/api/mail/accounts/:number/older', who: 'owner', body: {}, answer: { count: 'int' } },
  { name: 'mail-block', method: 'POST', path: '/api/mail/chats/:chat/block', who: 'owner', body: { blocked: 'bool' }, answer: OK },
  { name: 'mail-message', method: 'GET', path: '/api/mail/messages/:message', who: 'person', body: null, answer: { from: 'MailPerson', to: ['MailPerson'], cc: ['MailPerson'], subject: 'string:1000?', html: 'html?', files: ['MailFile'], unverified: 'bool' } },
  { name: 'mail-file', method: 'GET', path: '/api/mail/messages/:message/files/:part', who: 'person', params: { part: 'string:20' }, body: null, answer: 'bytes' },
  { name: 'mail-drafts', method: 'GET', path: '/api/mail/drafts', who: 'person', body: null, answer: { drafts: ['MailDraft'], waiting: ['MailWaiting'] } },
  { name: 'mail-draft-save', method: 'POST', path: '/api/mail/drafts', who: 'person', body: { ...MAIL, id: 'id?', file: 'id?' }, answer: { id: 'id' } },
  { name: 'mail-draft-delete', method: 'POST', path: '/api/mail/drafts/:draft/delete', who: 'person', body: {}, answer: OK },
  // A file for a new mail, in pieces (a route's JSON body is small): base64, the first piece without `file`.
  { name: 'mail-attach', method: 'POST', path: '/api/mail/attach', who: 'person', body: { file: 'id?', name: 'string:200', type: 'string:120', data: 'string:65536' }, answer: { file: 'id' } },
  // `sendAt`: send later, or a few seconds on for Undo. Until then it is in `waiting` and can be taken back.
  { name: 'mail-send', method: 'POST', path: '/api/mail/send', who: 'person', body: { ...MAIL, key: 'string:100', draft: 'id?', file: 'id?', sendAt: 'ms?' }, answer: { outbox: 'id', chat: 'id' } },
  { name: 'mail-cancel', method: 'POST', path: '/api/mail/waiting/:outbox/cancel', who: 'person', body: {}, answer: { draft: 'id' } },
];

export const PAGES = [{ id: 'mail', module: 'mail', title: 'Email', who: 'person', eager: true }];
