// Telegram: the customer bot (a second bot, not the team's). See registry.mjs.
export default {
  kind: 'telegram',
  name: 'Telegram',
  tag: 'Bot',
  module: '../telegram/transport.mjs',
  publisher: '../telegram/publish.mjs',
  capabilities: { inbox: true, firstMessage: 'never', window: null, templates: false, campaigns: false, groups: true, media: true, subject: false, publicThreads: false, edit: false, publish: true },
};
