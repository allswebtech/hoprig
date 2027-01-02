// A hosted social inbox through Zernio (zernio.com) with the owner's own API key: direct messages and comments of the
// accounts he connected there, for the networks that have no way of their own here. See registry.mjs.
export default {
  kind: 'hosted',
  name: 'Social',
  tag: 'Zernio',
  module: '../hosted/transport.mjs',
  capabilities: { inbox: true, firstMessage: 'never', window: null, templates: false, campaigns: false, groups: true, media: true, subject: false, publicThreads: true, edit: false, publish: false },
};
