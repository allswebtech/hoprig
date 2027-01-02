// A Facebook Page's Messenger, through the owner's own Meta app (src/desk/meta/), polled. See registry.mjs.
export default {
  kind: 'messenger',
  name: 'Messenger',
  tag: 'Messenger',
  module: '../meta/transport.mjs',
  capabilities: { inbox: true, firstMessage: 'never', window: 86_400_000, templates: false, campaigns: false, groups: false, media: true, subject: false, publicThreads: false, edit: false, publish: false },
};
