// A fake of Baileys 7.2.4 for the QR tests: makeWASocket gives a socket whose `ev` is an EventEmitter that
// the test drives with the event shapes of Baileys' own types (Types/Events.d.ts, Types/State.d.ts, Types/Message.d.ts):
// connection.update with a QR, open and each close code (a Boom-like error with output.statusCode), messages.upsert
// notify and append (the echo of our own send comes on the next tick, as Socket/messages-send.js emitOwnMessage does),
// messages.update, messaging-history.set and .status, groups.upsert and .update, group-participants.update,
// lid-mapping.update. Nothing leaves the process; no number, no account.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

export const boom = (code) => Object.assign(new Error(`closed ${code}`), { output: { statusCode: code } });

export function fakeBaileys() {
  const sockets = [];
  const authCalls = [];
  const credsByFile = new Map();
  const media = new Map();
  let latestCalls = 0;
  const lib = {
    Browsers: { macOS: (b) => ['Mac OS', b, '14.4.1'], ubuntu: (b) => ['Ubuntu', b, '22.04'] },
    DisconnectReason: { loggedOut: 401, connectionReplaced: 440, restartRequired: 515 },
    makeWASocket(opts) {
      const s = fakeSocket(opts, lib);
      sockets.push(s);
      return s;
    },
    async useSqliteAuthState(opts) {
      authCalls.push({ ...opts });
      fs.mkdirSync(path.dirname(opts.dbPath), { recursive: true });
      if (!fs.existsSync(opts.dbPath)) credsByFile.delete(opts.dbPath);
      fs.writeFileSync(opts.dbPath, 'made-up keys');
      if (!credsByFile.has(opts.dbPath)) credsByFile.set(opts.dbPath, { registrationId: 1234 });
      const creds = credsByFile.get(opts.dbPath);
      let saves = 0;
      return { state: { creds, keys: { get: async () => ({}), set: async () => {} } }, saveCreds: async () => (saves += 1), close: () => {}, get saves() { return saves; } };
    },
    makeCacheableSignalKeyStore: (keys) => keys,
    async fetchLatestWaWebVersion() {
      latestCalls += 1;
      return { version: [2, 3000, 1] };
    },
    async downloadMediaMessage(msg, type) {
      const bytes = media.get(msg.key.id) || Buffer.from('made-up media');
      return type === 'stream' ? Readable.from([bytes.subarray(0, Math.ceil(bytes.length / 2)), bytes.subarray(Math.ceil(bytes.length / 2))]) : bytes;
    },
    // ---- for the tests ----
    sockets,
    authCalls,
    media,
    get last() {
      return sockets[sockets.length - 1];
    },
    get latestCalls() {
      return latestCalls;
    },
  };
  return lib;
}

let ids = 0;
function fakeSocket(opts) {
  const ev = new EventEmitter();
  ev.setMaxListeners(100);
  const s = {
    opts,
    ev,
    user: undefined,
    authState: { creds: opts.auth.creds },
    sent: [],
    presences: [],
    pairCalls: [],
    metaCalls: [],
    groupsAll: {},
    failNext: null,
    ended: false,
    loggedOut: false,
    async sendMessage(jid, content, o = {}) {
      if (s.failNext) {
        const e = s.failNext;
        s.failNext = null;
        throw e;
      }
      const id = o.messageId || `3EB0${String((ids += 1)).padStart(18, '0')}`;
      s.sent.push({ jid, content, options: o });
      const message = content.text ? { conversation: content.text } : content.image ? { imageMessage: { caption: content.caption, mimetype: content.mimetype, directPath: '/x' } } : { documentMessage: { fileName: content.fileName, mimetype: content.mimetype, directPath: '/x' } };
      const msg = { key: { remoteJid: jid, fromMe: true, id }, messageTimestamp: Math.floor(Date.now() / 1000), message };
      if (opts.emitOwnEvents) process.nextTick(() => ev.emit('messages.upsert', { messages: [msg], type: 'append' }));
      return msg;
    },
    async sendPresenceUpdate(type, jid) {
      s.presences.push([type, jid]);
    },
    async requestPairingCode(phone) {
      s.pairCalls.push(phone);
      return 'ABCD1234';
    },
    async logout() {
      s.loggedOut = true;
      s.close(401);
    },
    async end() {
      if (s.ended) return;
      s.ended = true;
      ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: boom(428), date: new Date() } });
    },
    async groupFetchAllParticipating() {
      return s.groupsAll;
    },
    async groupMetadata(jid) {
      s.metaCalls.push(jid);
      return s.groupsAll[jid] || { id: jid, subject: 'Fetched Group', owner: undefined, participants: [{ id: '100000000009@lid', phoneNumber: '919990000009@s.whatsapp.net' }] };
    },
    async updateMediaMessage(m) {
      return m;
    },
    // ---- the driver: what WhatsApp and the phone would do ----
    qr(str = '2@made-up-qr,AAAA,BBBB,CCCC') {
      ev.emit('connection.update', { qr: str });
    },
    open(user = { id: '918880000001:5@s.whatsapp.net', lid: '900000000001:5@lid', name: 'Test Shop' }) {
      s.user = user;
      opts.auth.creds.me = { id: user.id, lid: user.lid, name: user.name };
      ev.emit('creds.update', { me: opts.auth.creds.me });
      ev.emit('connection.update', { connection: 'open', isNewLogin: false });
    },
    close(code) {
      ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: code == null ? new Error('socket hang up') : boom(code), date: new Date() } });
    },
    upsert(messages, type = 'notify') {
      ev.emit('messages.upsert', { messages, type });
    },
    emit(name, payload) {
      ev.emit(name, payload);
    },
  };
  return s;
}

/** A Baileys message from a made-up person `i` (LID with the phone beside it), direct or in a group. */
export function waText(i, text, { group = null, at = Math.floor(Date.now() / 1000), id = null, name = `Test Person ${i}` } = {}) {
  const lid = `1000000000${String(i).padStart(2, '0')}@lid`;
  const pn = `9199900000${String(i).padStart(2, '0')}@s.whatsapp.net`;
  const key = group ? { remoteJid: group, participant: lid, participantAlt: pn, fromMe: false, id: id || `3A${String((ids += 1)).padStart(10, '0')}` } : { remoteJid: lid, remoteJidAlt: pn, fromMe: false, id: id || `3A${String((ids += 1)).padStart(10, '0')}` };
  return { key, pushName: name, messageTimestamp: at, message: { conversation: text } };
}
