// Mastodon: mentions, direct mentions and posts. See registry.mjs.
export default {
  kind: 'mastodon',
  name: 'Mastodon',
  tag: 'Social',
  module: '../social/mastodon.mjs',
  publisher: '../social/mastodon.mjs',
  capabilities: { inbox: true, firstMessage: 'never', window: null, templates: false, campaigns: false, groups: false, media: false, subject: false, publicThreads: true, edit: false, publish: true },
};
