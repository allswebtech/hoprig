// The channels Desk knows. A channel is one file in this folder (default export, as qr.mjs): a new channel adds its
// file and nothing else here. A channel file is a description: it imports only node: modules and ../paths.mjs, and names
// its transport module by path, so nothing of a channel loads until an account of its kind exists.
//
//   kind          the store's `number.kind`, and the file's name
//   name, tag     what a person reads
//   module        the transport (transport.mjs), relative to this folder; null for a channel that only publishes
//   methods       what the transport has beyond the contract's five
//   capabilities  what the network allows (transport.mjs CAPABILITIES): pages and rules read these, not the kind
//   relinkAfterRestore  true when a backup cannot carry its sign-in (a QR link). Default false: the key files of an
//                 account are in a sealed backup (src/backup/content.mjs)
//   forget(id)    delete the account's keys (the default: its folder under accountsDir())
import fs from 'node:fs';
import { accountDir } from '../paths.mjs';
import { checkCapabilities } from '../transport.mjs';

const found = new Map();
for (const file of fs.readdirSync(new URL('./', import.meta.url)).sort()) {
  if (!file.endsWith('.mjs') || file === 'registry.mjs') continue;
  const { default: c } = await import(new URL(file, import.meta.url).href);
  if (c?.kind !== file.slice(0, -4) || !/^[a-z]{2,20}$/.test(c.kind)) throw new Error(`Desk: the channel file ${file} does not name its own kind`);
  found.set(c.kind, Object.freeze({
    methods: [],
    relinkAfterRestore: false,
    forget: (id) => fs.rmSync(accountDir(id), { recursive: true, force: true }),
    ...c,
    capabilities: Object.freeze(checkCapabilities(c.capabilities)),
    module: c.module ? new URL(c.module, import.meta.url).href : null,
  }));
}

export const CHANNEL_KINDS = Object.freeze([...found.keys()]);
/** The channel of a kind, or null (a number of a kind this build does not know stays off). */
export const channelOf = (kind) => found.get(kind) ?? null;
/** What the pages are told of the channels. */
export const channelList = () => [...found.values()].map((c) => ({ kind: c.kind, name: c.name, tag: c.tag, ...c.capabilities }));
