// A social account reached through AllsWeb Social, the vendor that keeps the time itself (src/desk/posts/allsweb.mjs).
// Publish only: nothing is attached and nothing is read. See registry.mjs.
export default {
  kind: 'allsweb',
  name: 'AllsWeb Social',
  tag: 'Social',
  module: null,
  publisher: '../posts/allsweb.mjs',
  capabilities: { inbox: false, firstMessage: 'never', window: null, templates: false, campaigns: false, groups: false, media: true, subject: false, publicThreads: false, edit: false, publish: true },
};
