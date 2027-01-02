// The comments on a Facebook Page's posts, and publishing on the Page, through the owner's own Meta app
// (src/desk/meta/), polled. See registry.mjs.
export default {
  kind: 'fbpage',
  name: 'Facebook Page',
  tag: 'Page',
  module: '../meta/transport.mjs',
  publisher: '../meta/publish-page.mjs',
  capabilities: { inbox: true, firstMessage: 'never', window: null, templates: false, campaigns: false, groups: false, media: false, subject: false, publicThreads: true, edit: false, publish: true },
};
