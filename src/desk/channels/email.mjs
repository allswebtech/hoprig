// The channel of an email account (IMAP to read, SMTP to send, an app password: src/desk/mail/). See registry.mjs.
export default {
  kind: 'email',
  name: 'Email',
  tag: 'Mail',
  module: '../mail/transport.mjs',
  methods: ['older', 'part'],
  capabilities: { inbox: true, firstMessage: 'free', window: null, templates: false, campaigns: false, groups: false, media: true, subject: true, publicThreads: false, edit: false, publish: false },
};
