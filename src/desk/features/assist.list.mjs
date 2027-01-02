// Assist: names and shapes only (routes.list.mjs says how to read them). The server side is assist.mjs.

export const LANGS = ['en', 'hi', 'hinglish'];
export const HOWS = ['reply', 'polite', 'shorter', 'en', 'hi', 'hinglish', 'own'];

export const ROUTES = [
  { name: 'assist-card', method: 'POST', path: '/api/assist/chats/:chat/card', who: 'person', body: {}, answer: { ok: 'bool' } },
  { name: 'assist-translate', method: 'POST', path: '/api/assist/chats/:chat/translate', who: 'person', body: { message: 'id', lang: `enum:${LANGS.join('|')}` }, answer: { text: 'text' } },
  // `draft`: what stands in the composer; `ask`: what the person says the message should say (how: own).
  { name: 'assist-write', method: 'POST', path: '/api/assist/chats/:chat/write', who: 'person', body: { how: `enum:${HOWS.join('|')}`, draft: 'string?', ask: 'string:500?' }, answer: { text: 'text', blanks: ['string:20'] } },
  { name: 'assist-transcribe', method: 'POST', path: '/api/assist/messages/:message/transcribe', who: 'person', body: {}, answer: { text: 'text' } },
];

export const PAGES = [{ id: 'assist', module: 'assist', title: 'Tia\'s help', who: 'person', eager: true, menu: false, address: false }];
