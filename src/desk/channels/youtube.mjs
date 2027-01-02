// YouTube: comments on the owner's videos. See registry.mjs.
export default {
  kind: 'youtube',
  name: 'YouTube',
  tag: 'Comments',
  module: '../social/youtube.mjs',
  capabilities: { inbox: true, firstMessage: 'never', window: null, templates: false, campaigns: false, groups: false, media: false, subject: false, publicThreads: true, edit: false, publish: false },
};
