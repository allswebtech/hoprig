// Baileys' socket for one QR number: the options Desk opens it with, and nothing else (the transport, transport.mjs,
// listens to it). Why each option:
//   markOnlineOnConnect: false         the phone keeps its notifications, and the number does not look like a bot
//                                      that is always online
//   browser: Browsers.macOS('Desktop') with syncFullHistory, WhatsApp sends more of the earlier chats than to the
//   syncFullHistory: true              default Chrome profile (docs/advanced/history-sync.mdx)
//   cachedGroupMetadata                sends to a group read the members from Desk's cache (groups.mjs), not from
//                                      WhatsApp each time (docs/faq.mdx: else the rate limit comes fast)
//   no `version`                       the WhatsApp Web version Baileys ships; never fetchLatestWaWebVersion at a
//                                      connect (docs/faq.mdx)
//   persistAllMessageSecrets: false    Desk reads no encrypted reaction or edit, so no secret of every message is
//                                      written beside the keys
//   shouldIgnoreJid                    status posts and channels are not decrypted at all
//   logger                             silent: Baileys' debug lines carry ids and message parts, and Desk logs no
//                                      customer data
//   getMessage                         Desk keeps no copy of the protocol message: a retry asked after Baileys' own
//                                      cache of recent sends is answered with nothing (Baileys' documented choice)

/** Baileys' logger shape (Utils/logger.d.ts ILogger), saying nothing. */
export const SILENT_LOGGER = Object.freeze({
  level: 'silent',
  child() {
    return SILENT_LOGGER;
  },
  trace() {},
  debug() {},
  info() {},
  warn() {},
  error() {},
});

/** Status posts and channels: never Desk's. */
export const ignoreJid = (jid) => typeof jid === 'string' && (jid === 'status@broadcast' || jid.endsWith('@newsletter'));

/** The options of makeWASocket. `auth`: auth.mjs openAuth().state; `groups`: groups.mjs groupCache(). */
export function socketOptions(baileys, { auth, groups, logger = SILENT_LOGGER }) {
  if (typeof baileys?.Browsers?.macOS !== 'function') throw new Error('Baileys lacks Browsers.macOS');
  return {
    auth,
    logger,
    browser: baileys.Browsers.macOS('Desktop'),
    markOnlineOnConnect: false,
    syncFullHistory: true,
    cachedGroupMetadata: (jid) => groups.get(jid),
    shouldIgnoreJid: ignoreJid,
    emitOwnEvents: true,
    persistAllMessageSecrets: false,
    generateHighQualityLinkPreview: false,
    getMessage: async () => undefined,
  };
}

/** Open a socket: Baileys' makeWASocket with `options`. */
export function makeSocket(baileys, options) {
  const make = typeof baileys?.makeWASocket === 'function' ? baileys.makeWASocket : baileys?.default;
  if (typeof make !== 'function') throw new Error('Baileys lacks makeWASocket');
  return make(options);
}
