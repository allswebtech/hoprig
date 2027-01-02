// The channel of a WhatsApp number on Meta's Cloud API (src/desk/api/). See registry.mjs.
import fs from 'node:fs';
import { apiKeyFile } from '../paths.mjs';

export default {
  kind: 'api',
  name: 'WhatsApp',
  tag: 'API',
  module: '../api/transport.mjs',
  methods: ['templates'],
  capabilities: { inbox: true, firstMessage: 'template', window: 86_400_000, templates: true, campaigns: true, groups: false, media: true, subject: false, publicThreads: false, edit: false, publish: false },
  forget: (id) => fs.rmSync(apiKeyFile(id), { force: true }),
};
