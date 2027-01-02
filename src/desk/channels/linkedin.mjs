// LinkedIn: posts only. See registry.mjs.
export default {
  kind: 'linkedin',
  name: 'LinkedIn',
  tag: 'Posts',
  module: null,
  publisher: '../social/linkedin.mjs',
  capabilities: { inbox: false, firstMessage: 'never', window: null, templates: false, campaigns: false, groups: false, media: false, subject: false, publicThreads: false, edit: false, publish: true },
};
