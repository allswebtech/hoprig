// X: mentions and posts, paid per call under the owner's money cap. See registry.mjs.
export default {
  kind: 'twitter',
  name: 'X',
  tag: 'Paid',
  module: '../social/x.mjs',
  publisher: '../social/x.mjs',
  capabilities: { inbox: true, firstMessage: 'never', window: null, templates: false, campaigns: false, groups: false, media: false, subject: false, publicThreads: true, edit: false, publish: true },
};
