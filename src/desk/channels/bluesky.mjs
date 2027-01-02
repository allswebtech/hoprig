// Bluesky: mentions, replies, direct messages and posts. See registry.mjs.
export default {
  kind: 'bluesky',
  name: 'Bluesky',
  tag: 'Social',
  module: '../social/bluesky.mjs',
  publisher: '../social/bluesky.mjs',
  capabilities: { inbox: true, firstMessage: 'never', window: null, templates: false, campaigns: false, groups: false, media: false, subject: false, publicThreads: true, edit: false, publish: true },
};
