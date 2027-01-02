// An email account as a transport of the contract (../transport.mjs): IMAP to read, SMTP to send, with an app password.
// No connection is held open: each round of the poll scheduler connects, reads what is new in the inbox and the sent
// folder, and logs out. What a mail says is a stranger's data: cut and cleaned (parse.mjs, clean.mjs), never run.
//
// A chat is one correspondent (the thread is his address). The first round brings the last 30 days as history (no rule,
// no draft, no unread); `older` brings earlier ones. Files stay on the server until a person asks for one (`part`).
// A blocked sender's mail is not stored at all.
//
// A rule's reply (no person pressed) is refused for a list, a newsletter or a machine, for a mail older than a day, and
// more than once a day to one address: two machines must never answer each other.
//
// What is logged: nothing here. Never a password, an address or a word of a mail.
import fs from 'node:fs';
import { SYSTEM } from '../store.mjs';
import { SendError } from '../transport.mjs';
import { readAccount } from './account.mjs';
import { cleanHtml, textOfHtml } from './clean.mjs';
import { importMail } from './libs.mjs';
import { addressOf, clean, envelopeOf, HEADERS, headerMap, isAddress, isBlocked, isBulk, isSpoofed, newMessageId, partsOf, threadOf } from './parse.mjs';
import { stateOf } from './state.mjs';

const DAY = 24 * 3_600_000;
const FIRST_MAX = 100;
const ROUND_MAX = 100;
const TEXT_BYTES = 1024 * 1024;
const TIMEOUTS = { connectionTimeout: 20_000, greetingTimeout: 20_000, socketTimeout: 60_000 };
/** These servers put a sent mail in the Sent folder themselves. */
const SAVES_SENT = /(^|\.)(gmail\.com|googlemail\.com|office365\.com|outlook\.com)$/i;

export async function imapClient(cfg, load = importMail) {
  const { ImapFlow } = await load('imapflow');
  const client = new ImapFlow({
    host: cfg.imap.host, port: cfg.imap.port, secure: cfg.imap.security === 'tls', doSTARTTLS: cfg.imap.security === 'starttls' ? true : cfg.imap.security === 'none' ? false : undefined,
    auth: { user: cfg.user, pass: cfg.password }, logger: false, disableAutoIdle: true, ...TIMEOUTS,
  });
  // An error between two commands must not end Desk: the next command says it.
  client.on('error', () => {});
  return client;
}
export async function smtpTransport(cfg, load = importMail) {
  const mod = await load('nodemailer');
  const nodemailer = mod.default ?? mod;
  return nodemailer.createTransport({
    host: cfg.smtp.host, port: cfg.smtp.port, secure: cfg.smtp.security === 'tls', requireTLS: cfg.smtp.security === 'starttls', ignoreTLS: cfg.smtp.security === 'none',
    auth: { user: cfg.user, pass: cfg.password }, disableFileAccess: true, disableUrlAccess: true, ...TIMEOUTS,
  });
}
/** A mail as its bytes (the same for SMTP and for the Sent folder). */
async function composeRaw(fields, load) {
  const mod = await load('nodemailer');
  const nodemailer = mod.default ?? mod;
  const made = await nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows', disableFileAccess: true, disableUrlAccess: true }).sendMail(fields);
  return made.message;
}
export const authFailed = (e) => e?.authenticationFailed === true || e?.code === 'EAUTH' || e?.responseCode === 535;

async function bytesOf(client, uid, part, maxBytes) {
  const got = await client.download(String(uid), part, { uid: true, maxBytes });
  if (!got?.content) return { type: null, bytes: Buffer.alloc(0) };
  const chunks = [];
  for await (const c of got.content) chunks.push(c);
  return { type: got.meta?.contentType ?? null, bytes: Buffer.concat(chunks) };
}

export function createTransport({ number, kind, store, poll }, { load = importMail, now = Date.now } = {}) {
  const state = stateOf(store, number);
  let onEvent = null;
  let link = 'off';
  let since = now();
  let stopped = false;
  // One IMAP connection at a time: a round and a person's fetch never cross.
  let turn = Promise.resolve();
  const inTurn = (fn) => {
    const out = turn.then(fn);
    turn = out.catch(() => {});
    return out;
  };
  const setLink = (to) => {
    link = to;
    since = now();
  };

  const config = () => readAccount(number) ?? (() => {
    throw new SendError('not-linked');
  })();
  const own = (cfg) => new Set([cfg.address, ...state.get('aliases', [])]);

  async function withImap(cfg, fn) {
    const client = await imapClient(cfg, load);
    try {
      await client.connect();
      return await fn(client);
    } finally {
      try {
        await client.logout();
      } catch {
        client.close?.();
      }
    }
  }
  const sentBox = async (client) => (await client.list()).find((b) => b.specialUse === '\\Sent')?.path ?? null;

  /** One fetched mail → { chat, message }, or null for a blocked sender. */
  async function item(client, cfg, box, validity, m, blocked) {
    const env = envelopeOf(m.envelope, own(cfg));
    if (env.direction === 'in' && isBlocked(blocked, env.peer.address)) return null;
    const parts = partsOf(m.bodyStructure);
    const words = async (part) => (part ? (await bytesOf(client, m.uid, part, TEXT_BYTES)).bytes.toString('utf8') : '');
    const rawHtml = await words(parts.html);
    const body = (parts.text ? await words(parts.text) : textOfHtml(rawHtml)).replace(/\u0000/g, '').slice(0, 65_536);
    const headers = headerMap(m.headers);
    const at = Math.min(new Date(m.internalDate ?? m.envelope?.date ?? now()).getTime() || now(), now());
    const who = { externalId: threadOf(env.peer.address), name: env.peer.name };
    return {
      chat: { thread: who.externalId, kind: 'direct', peer: who },
      message: {
        externalId: env.messageId ?? `${validity}.${m.uid}.${box === 'INBOX' ? 'in' : 'sent'}`,
        direction: env.direction,
        from: env.direction === 'in' ? who : null,
        at,
        kind: 'text',
        body: body || null,
        subject: env.subject,
        html: rawHtml ? cleanHtml(rawHtml) : null,
        replyTo: env.replyTo,
        extra: {
          box, validity, uid: m.uid, from: env.from, to: env.to, cc: env.cc, bulk: isBulk(headers, env.from.address), spoof: env.direction === 'in' && isSpoofed(headers),
          attachments: parts.files,
        },
      },
    };
  }

  async function fetched(client, uids) {
    const out = [];
    if (!uids.length) return out;
    for await (const m of client.fetch(uids.join(','), { uid: true, envelope: true, bodyStructure: true, internalDate: true, headers: HEADERS }, { uid: true })) out.push(m);
    return out.sort((a, b) => a.uid - b.uid);
  }
  async function history(items) {
    if (items.length) await onEvent({ type: 'history', number, at: now(), batch: { index: 0, done: true, total: items.length }, items });
  }

  /** What is new in one mailbox since the last round. → how many */
  async function readBox(client, cfg, box) {
    const lock = await client.getMailboxLock(box);
    try {
      const validity = String(client.mailbox.uidValidity);
      const top = Number(client.mailbox.uidNext) - 1;
      const cursor = state.get(`cursor:${box}`);
      const blocked = state.get('blocked', []);
      const first = !cursor || cursor.validity !== validity;
      let uids;
      if (first) uids = ((await client.search({ since: new Date(now() - 30 * DAY) }, { uid: true })) || []).sort((a, b) => a - b).slice(-FIRST_MAX);
      else if (top > cursor.uid) uids = ((await client.search({ uid: `${cursor.uid + 1}:*` }, { uid: true })) || []).filter((u) => u > cursor.uid).sort((a, b) => a - b).slice(0, ROUND_MAX);
      else return 0;
      const mails = await fetched(client, uids);
      const items = [];
      for (const m of mails) {
        const it = await item(client, cfg, box, validity, m, blocked);
        if (!it) continue;
        if (first) items.push(it);
        else await onEvent({ type: 'message', number, at: now(), ...it });
      }
      if (first) {
        await history(items);
        state.set(`oldest:${box}`, { validity, uid: uids[0] ?? top + 1 });
      }
      // The cursor moves only after the store took everything; a round cut short is read again (one message is stored once).
      state.set(`cursor:${box}`, { validity, uid: first || uids.length < ROUND_MAX ? Math.max(top, uids.at(-1) ?? 0) : uids.at(-1) });
      return uids.length;
    } finally {
      lock.release();
    }
  }

  async function round() {
    if (stopped) return false;
    const cfg = readAccount(number);
    if (!cfg) return ended();
    try {
      const found = await withImap(cfg, async (client) => {
        if (link !== 'open') {
          setLink('open');
          await onEvent({ type: 'linked', number, at: now(), self: { externalId: threadOf(cfg.address), name: null } });
        }
        let n = await readBox(client, cfg, 'INBOX');
        const sent = await sentBox(client);
        if (sent) n += await readBox(client, cfg, sent);
        return n;
      });
      return found > 0;
    } catch (e) {
      if (stopped) return false;
      if (authFailed(e)) return ended();
      if (link !== 'retrying') {
        setLink('retrying');
        await onEvent({ type: 'link', number, at: now(), state: 'retrying' });
      }
      return false;
    }
  }
  /** The password was refused (or the keys are gone): the account waits for the owner. */
  async function ended() {
    poll?.stop();
    setLink('ended');
    await onEvent({ type: 'ended', number, at: now(), reason: 'logged-out', relink: true });
    return false;
  }

  /** The newest mail that came in on a chat's thread, and what Desk knows of it. */
  const lastIn = (thread) => {
    const m = store.view(SYSTEM).get(
      `SELECT message.external_id, message.subject, message.extra, message.at FROM message JOIN chat ON chat.id = message.chat_id
       WHERE chat.number_id = ? AND chat.thread = ? AND message.direction = 'in' AND chat.number_id IN (SELECT id FROM seen) ORDER BY message.at DESC LIMIT 1`,
      number, thread,
    );
    return m ? { ...m, extra: m.extra ? JSON.parse(m.extra) : {} } : null;
  };

  async function send(chat, message, { author = 'person' } = {}) {
    if (link === 'off' || link === 'ended') throw new SendError('not-linked');
    const cfg = config();
    const done = state.get(`sent:${message.key}`);
    if (done) return { externalId: done };
    const address = addressOf(chat.thread);
    if (!isAddress(address)) throw new SendError('rejected');
    const last = lastIn(chat.thread);
    if (author === 'rule') {
      if (!last || last.extra.bulk || last.extra.spoof || now() - last.at > DAY || now() - state.get(`ruled:${chat.thread}`, 0) < DAY) throw new SendError('rejected');
    }
    const carried = state.get(`send:${message.key}`, {});
    const aliases = state.get('aliases', []);
    // Answered from the address he wrote to, when it is one of the account's aliases.
    const wroteTo = (last?.extra.to ?? []).map((p) => p.address).find((a) => aliases.includes(a));
    const from = [carried.from, wroteTo].find((a) => a && (a === cfg.address || aliases.includes(a))) ?? cfg.address;
    const id = newMessageId(message.key, from);
    const inReplyTo = message.replyTo ?? (message.subject ? null : last?.external_id) ?? null;
    const subject = message.subject ?? (last?.subject ? (/^re:/i.test(last.subject) ? last.subject : `Re: ${last.subject}`) : '');
    const fields = {
      from: cfg.name ? { name: cfg.name, address: from } : from,
      to: address, cc: carried.cc, subject: clean(subject, 1000), text: message.body ?? '', messageId: `<${id}>`,
      ...(inReplyTo?.includes('@') ? { inReplyTo: `<${inReplyTo}>`, references: `<${inReplyTo}>` } : {}),
      ...(author === 'rule' ? { headers: { 'Auto-Submitted': 'auto-replied' } } : {}),
    };
    if (message.media) {
      let content;
      try {
        content = fs.readFileSync(message.media.path);
      } catch {
        throw new SendError('rejected');
      }
      fields.attachments = [{ filename: message.media.name || 'file', contentType: message.media.type, content }];
    }
    let raw;
    let smtp;
    try {
      raw = await composeRaw(fields, load);
      smtp = await smtpTransport(cfg, load);
      await smtp.sendMail({ envelope: { from, to: [address, ...(carried.cc ?? []), ...(carried.bcc ?? [])] }, raw });
    } catch (e) {
      if (authFailed(e)) throw new SendError('token');
      if (e?.responseCode === 552) throw new SendError('too-big');
      // A refusal, or the mail's text went and no answer came: sending again could deliver it twice.
      if (e?.responseCode >= 500 || (e?.command === 'DATA' && !e?.responseCode)) throw new SendError('rejected');
      throw new SendError('network');
    } finally {
      smtp?.close?.();
    }
    state.set(`sent:${message.key}`, id);
    state.drop(`send:${message.key}`);
    if (author === 'rule') state.set(`ruled:${chat.thread}`, now());
    if (cfg.saveSent ?? !SAVES_SENT.test(cfg.smtp.host)) {
      // The mail is gone already: a Sent folder that does not take it changes nothing.
      await inTurn(() => withImap(cfg, async (client) => {
        const box = await sentBox(client);
        if (box) await client.append(box, raw, ['\\Seen']);
      })).catch(() => {});
    }
    return { externalId: id };
  }

  /** Earlier mails of the inbox, from before the oldest read so far. → how many */
  async function older() {
    const cfg = config();
    return inTurn(() => withImap(cfg, async (client) => {
      const lock = await client.getMailboxLock('INBOX');
      try {
        const validity = String(client.mailbox.uidValidity);
        const from = state.get('oldest:INBOX');
        if (!from || from.validity !== validity || from.uid <= 1) return 0;
        const uids = ((await client.search({ uid: `1:${from.uid - 1}` }, { uid: true })) || []).filter((u) => u < from.uid).sort((a, b) => a - b).slice(-FIRST_MAX);
        const blocked = state.get('blocked', []);
        const items = [];
        for (const m of await fetched(client, uids)) {
          const it = await item(client, cfg, 'INBOX', validity, m, blocked);
          if (it) items.push(it);
        }
        await history(items);
        state.set('oldest:INBOX', { validity, uid: uids[0] ?? 1 });
        return items.length;
      } finally {
        lock.release();
      }
    }));
  }

  /** One file of a stored mail (its `extra`), fetched from the server now. */
  async function part(extra, id, { maxBytes }) {
    const file = (extra?.attachments ?? []).find((a) => a.part === id);
    if (!file) throw new SendError('rejected');
    // base64 on the server is a third larger than the file.
    if (file.size > maxBytes * 1.4) throw new SendError('too-big');
    const cfg = config();
    return inTurn(() => withImap(cfg, async (client) => {
      const lock = await client.getMailboxLock(extra.box);
      try {
        if (String(client.mailbox.uidValidity) !== extra.validity) throw new SendError('rejected');
        const got = await bytesOf(client, extra.uid, id, maxBytes + 1);
        if (got.bytes.length > maxBytes) throw new SendError('too-big');
        return { type: file.type, name: file.name, bytes: got.bytes };
      } finally {
        lock.release();
      }
    }));
  }

  return Object.freeze({
    kind,
    number,
    async start(handler) {
      onEvent = handler;
      stopped = false;
      setLink('connecting');
      poll?.every(() => inTurn(round), { activeMs: 60_000, idleMs: 5 * 60_000 });
    },
    async stop() {
      stopped = true;
      poll?.stop();
      setLink('off');
      await turn;
    },
    send,
    status: () => ({ state: link, since }),
    async media() {
      // A mail's files are listed in its record and fetched by `part`.
      throw new SendError('rejected');
    },
    older,
    part,
    /** One round now (the tests, and a person who waits). */
    sync: () => inTurn(round),
  });
}
