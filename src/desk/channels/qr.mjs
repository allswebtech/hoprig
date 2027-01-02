// The channel of a WhatsApp number linked by QR (unofficial, Baileys: src/desk/qr/). See registry.mjs.
import fs from 'node:fs';
import { linkDir } from '../paths.mjs';

export default {
  kind: 'qr',
  name: 'WhatsApp',
  tag: 'QR',
  module: '../qr/transport.mjs',
  methods: ['pair', 'logout'],
  // `press`: Desk starts a chat here only by a person's press, capped, and never by a rule or a campaign.
  // Its WhatsApp link is never in a backup: after a restore it is linked again.
  relinkAfterRestore: true,
  capabilities: { inbox: true, firstMessage: 'press', window: 86_400_000, templates: false, campaigns: false, groups: true, media: true, subject: false, publicThreads: false, edit: false, publish: false },
  forget: (id) => fs.rmSync(linkDir(id), { recursive: true, force: true }),
};
