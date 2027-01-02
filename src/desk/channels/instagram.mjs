// Instagram's direct messages, the comments on the owner's posts, and publishing, through his own Meta app
// (src/desk/meta/). Polled: no callback address is needed. See registry.mjs.
export default {
  kind: 'instagram',
  name: 'Instagram',
  tag: 'Instagram',
  module: '../meta/transport.mjs',
  publisher: '../meta/publish-instagram.mjs',
  capabilities: { inbox: true, firstMessage: 'never', window: 86_400_000, templates: false, campaigns: false, groups: false, media: false, subject: false, publicThreads: true, edit: false, publish: true },
};
