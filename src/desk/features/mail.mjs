// Email's server side: adding an account, a mail's formatted view and files, drafts, writing a new mail, send later and
// taking it back, aliases and the block list. The mail itself is read and sent by the transport (../mail/transport.mjs).
// A person sees only the accounts his view sees; the password goes to the account's key file and nowhere else.
import fs from 'node:fs';
import path from 'node:path';
import { uploadsDir } from '../paths.mjs';
import { queueOut } from '../outbox.mjs';
import { actorOf, chatSeen, DeskError, MEDIA_MAX, no, notFound, numberSeen, ownKey, queued, RAW } from '../routes.mjs';
import { ID_PREFIX, newId, SYSTEM } from '../store.mjs';
import { SendError } from '../transport.mjs';
import { readAccount, serverOk, writeAccount } from '../mail/account.mjs';
import { mailInstalled } from '../mail/libs.mjs';
import { addressList, addressOf, isAddress, threadOf } from '../mail/parse.mjs';
import { stateOf } from '../mail/state.mjs';
import { authFailed, imapClient, smtpTransport } from '../mail/transport.mjs';

const SEND_LATER_MAX = 365 * 24 * 3_600_000;

/** Signs in on both servers once, so a wrong password or server is said at the press. */
export async function checkSignIn(cfg) {
  try {
    const imap = await imapClient(cfg);
    await imap.connect();
    await imap.logout();
    const smtp = await smtpTransport(cfg);
    try {
      await smtp.verify();
    } finally {
      smtp.close?.();
    }
  } catch (e) {
    no(502, authFailed(e) ? 'mail-signin' : 'mail-server');
  }
}

const emails = (view) => view.all("SELECT id, label FROM number WHERE kind = 'email' AND id IN (SELECT id FROM seen) AND removed_at IS NULL ORDER BY created_at");
const emailSeen = (view, id) => numberSeen(view, id, { kind: 'email' });

function account(desk, n) {
  const cfg = readAccount(n.id);
  return { number: n.id, label: n.label, address: cfg?.address ?? '', aliases: stateOf(desk.store, n.id).get('aliases', []) };
}

function messageSeen(view, id) {
  const m = view.get(
    `SELECT message.subject, message.html, message.extra, chat.number_id FROM message JOIN chat ON chat.id = message.chat_id JOIN number ON number.id = chat.number_id
     WHERE message.id = ? AND number.kind = 'email' AND chat.number_id IN (SELECT id FROM seen)`,
    id,
  );
  if (!m) notFound();
  return { ...m, extra: m.extra ? JSON.parse(m.extra) : null };
}

/** The draft of `id` this person may touch: his own, or any for the owner. */
function draftSeen(ctx, id) {
  const d = ctx.view.get('SELECT * FROM mail_draft WHERE id = ? AND number_id IN (SELECT id FROM seen)', id);
  if (!d) notFound();
  const data = JSON.parse(d.data || '{}');
  if (ctx.viewer.role !== 'owner' && data.by !== ctx.viewer.id) notFound();
  return { ...d, ...data };
}

function saveDraft(ctx, { id, number, chat = null, to, cc = '', bcc = '', from = null, subject = '', body = '', file = null }) {
  if (file) uploadOf(ctx, file);
  if (id) draftSeen(ctx, id);
  const draft = id ?? newId(ID_PREFIX.draft);
  ctx.view.run(
    `INSERT INTO mail_draft (id, number_id, chat_id, recipients, subject, body, data, updated_at) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ? IN (SELECT id FROM seen)
     ON CONFLICT (id) DO UPDATE SET number_id = excluded.number_id, recipients = excluded.recipients, subject = excluded.subject, body = excluded.body, data = excluded.data, updated_at = excluded.updated_at`,
    draft, number, chat, to, subject ?? '', body ?? '', JSON.stringify({ cc: cc ?? '', bcc: bcc ?? '', from: from || null, by: ctx.viewer.id, ...(file ? { file } : {}) }), ctx.desk.now(), number,
  );
  return draft;
}

/** The chat with `address` on the account, made when there is none (a first mail). → its row */
function chatWith(desk, number, address) {
  const sys = desk.store.view(SYSTEM);
  const thread = threadOf(address);
  const find = () => sys.get('SELECT id, contact_id FROM chat WHERE number_id = ? AND thread = ? AND number_id IN (SELECT id FROM seen)', number, thread);
  const have = find();
  if (have) return have;
  const identity = sys.get('SELECT id, contact_id FROM identity WHERE number_id = ? AND external_id = ? AND number_id IN (SELECT id FROM seen)', number, thread);
  let contact = identity?.contact_id;
  if (!contact) {
    contact = newId(ID_PREFIX.contact);
    sys.run('INSERT INTO contact (id, name, created_at) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM seen)', contact, address, desk.now());
    if (identity) sys.run('UPDATE identity SET contact_id = ? WHERE id = ? AND number_id IN (SELECT id FROM seen)', contact, identity.id);
    else sys.run('INSERT INTO identity (id, number_id, external_id, contact_id, name) SELECT ?, ?, ?, ?, ? WHERE ? IN (SELECT id FROM seen)', newId(ID_PREFIX.identity), number, thread, contact, null, number);
  }
  sys.run("INSERT INTO chat (id, number_id, kind, thread, contact_id, last_at) SELECT ?, ?, 'direct', ?, ?, ? WHERE ? IN (SELECT id FROM seen)", newId(ID_PREFIX.chat), number, thread, contact, desk.now(), number);
  return find();
}

const uploadFile = (id) => path.join(uploadsDir(), id);
function uploadOf(ctx, id) {
  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(`${uploadFile(id)}.json`, 'utf8'));
  } catch {
    notFound();
  }
  if (meta.by !== ctx.viewer.id) notFound();
  return meta;
}

/** A draft's kept file for the page, or null when it is gone. */
function fileOf(id) {
  try {
    return { id, name: JSON.parse(fs.readFileSync(`${uploadFile(id)}.json`, 'utf8')).name };
  } catch {
    return null;
  }
}

const transportOf = (ctx, number) => {
  const t = ctx.desk.transports.get(number);
  if (!t) no(409, 'not-linked');
  return t;
};

export default {
  HANDLERS: {
    async 'mail-add'(ctx) {
      const { desk, body, view } = ctx;
      const address = body.address.trim().toLowerCase();
      if (!isAddress(address)) no(400, 'mail-address');
      const cfg = {
        address, name: body.name?.trim() || null, user: body.user?.trim() || address, password: body.password,
        imap: { host: body.imapHost.trim(), port: body.imapPort, security: body.imapSecurity },
        smtp: { host: body.smtpHost.trim(), port: body.smtpPort, security: body.smtpSecurity },
      };
      for (const s of [cfg.imap, cfg.smtp]) if (!serverOk(s.host, s.port, s.security)) no(400, 'mail-insecure');
      const again = body.number ? emailSeen(view, body.number) : null;
      if (emails(view).some((n) => n.id !== again?.id && readAccount(n.id)?.address === address)) no(409, 'mail-exists');
      if (!mailInstalled()) {
        const got = await desk.dashboard('POST /api/desk/mail-libs', {}).catch(() => null);
        if (!got?.ok) no(502, 'mail-libs');
      }
      await (desk.parts.mailCheck ?? checkSignIn)(cfg);
      if (again) {
        await desk.detach(again.id);
        writeAccount(again.id, cfg);
        await desk.attach(again.id, 'email');
        desk.changed({ kind: 'number', id: again.id }, again.id);
        return { number: again.id };
      }
      return { number: await desk.addAccount({ kind: 'email', label: body.label.trim() || address.slice(0, 60), actor: actorOf(ctx.viewer), prepare: async (id) => writeAccount(id, cfg) }) };
    },
    'mail-accounts': async (ctx) => ({ accounts: emails(ctx.view).map((n) => account(ctx.desk, n)) }),
    async 'mail-settings'(ctx) {
      const n = emailSeen(ctx.view, ctx.params.number);
      return { address: readAccount(n.id)?.address ?? '', aliases: stateOf(ctx.desk.store, n.id).get('aliases', []), blocked: stateOf(ctx.desk.store, n.id).get('blocked', []) };
    },
    async 'mail-settings-save'(ctx) {
      const n = emailSeen(ctx.view, ctx.params.number);
      const aliases = ctx.body.aliases.map((a) => a.trim().toLowerCase()).filter(Boolean);
      const blocked = ctx.body.blocked.map((a) => a.trim().toLowerCase()).filter(Boolean);
      if (aliases.length > 50 || !aliases.every(isAddress)) no(400, 'mail-address');
      if (blocked.length > 1000 || !blocked.every((a) => isAddress(a) || /^@[^\s@]{1,253}$/.test(a))) no(400, 'mail-address');
      const state = stateOf(ctx.desk.store, n.id);
      state.set('aliases', [...new Set(aliases)]);
      state.set('blocked', [...new Set(blocked)]);
      return { ok: true };
    },
    async 'mail-older'(ctx) {
      const n = emailSeen(ctx.view, ctx.params.number);
      const t = transportOf(ctx, n.id);
      const count = await t.older().catch(() => no(502, 'mail-server'));
      ctx.desk.changed({ kind: 'inbox' }, n.id);
      return { count };
    },
    async 'mail-block'(ctx) {
      const c = chatSeen(ctx.view, ctx.params.chat);
      if (c.number_kind !== 'email' || c.kind !== 'direct') notFound();
      const address = addressOf(c.thread);
      const state = stateOf(ctx.desk.store, c.number_id);
      const others = state.get('blocked', []).filter((a) => a !== address);
      state.set('blocked', ctx.body.blocked ? [...others, address] : others);
      ctx.view.run('UPDATE chat SET hidden = ? WHERE id = ? AND number_id IN (SELECT id FROM seen)', ctx.body.blocked ? 1 : 0, c.id);
      ctx.desk.changed({ kind: 'inbox', id: c.id }, c.number_id);
      return { ok: true };
    },
    async 'mail-message'(ctx) {
      const m = messageSeen(ctx.view, ctx.params.message);
      // A mail this computer sent has no record from the server yet.
      const x = m.extra ?? {};
      return { from: x.from ?? { address: '', name: null }, to: x.to ?? [], cc: x.cc ?? [], subject: m.subject, html: m.html, files: x.attachments ?? [], unverified: !!x.spoof };
    },
    async 'mail-file'(ctx) {
      const m = messageSeen(ctx.view, ctx.params.message);
      const t = transportOf(ctx, m.number_id);
      let got;
      try {
        got = await t.part(m.extra, ctx.params.part, { maxBytes: MEDIA_MAX });
      } catch (e) {
        if (e instanceof SendError && e.code === 'too-big') no(413, 'too-big');
        if (e instanceof SendError) notFound();
        throw new DeskError(502, 'mail-server');
      }
      // Always a download: a stranger's file is never shown by Inbox's own origin.
      const name = (got.name || 'file').replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '_').slice(0, 100);
      ctx.res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': got.bytes.length, 'content-disposition': `attachment; filename="${name}"`, 'content-security-policy': "sandbox; default-src 'none'" });
      ctx.res.end(got.bytes);
      return RAW;
    },
    async 'mail-drafts'(ctx) {
      const mine = ctx.viewer.role === 'owner' ? null : ctx.viewer.id;
      const drafts = ctx.view.all('SELECT * FROM mail_draft WHERE number_id IN (SELECT id FROM seen) ORDER BY updated_at DESC LIMIT 200')
        .map((d) => ({ d, x: JSON.parse(d.data || '{}') }))
        .filter(({ x }) => !mine || x.by === mine)
        .map(({ d, x }) => ({ id: d.id, number: d.number_id, to: d.recipients, cc: x.cc ?? '', bcc: x.bcc ?? '', from: x.from ?? null, subject: d.subject, body: d.body, at: d.updated_at, file: x.file ? fileOf(x.file) : null }));
      const waiting = ctx.view.all(
        `SELECT outbox.id, outbox.chat_id, outbox.number_id, outbox.subject, outbox.next_at, outbox.author_id, chat.thread FROM outbox JOIN chat ON chat.id = outbox.chat_id JOIN number ON number.id = outbox.number_id
         WHERE number.kind = 'email' AND outbox.state = 'queued' AND outbox.author = 'person' AND outbox.next_at > ? AND outbox.number_id IN (SELECT id FROM seen) ORDER BY outbox.next_at LIMIT 200`,
        ctx.desk.now(),
      ).filter((o) => !mine || o.author_id === mine).map((o) => ({ outbox: o.id, chat: o.chat_id, number: o.number_id, to: addressOf(o.thread).slice(0, 254), subject: o.subject ?? '', at: o.next_at }));
      return { drafts, waiting };
    },
    async 'mail-draft-save'(ctx) {
      emailSeen(ctx.view, ctx.body.number);
      return { id: saveDraft(ctx, ctx.body) };
    },
    async 'mail-draft-delete'(ctx) {
      const d = draftSeen(ctx, ctx.params.draft);
      ctx.view.run('DELETE FROM mail_draft WHERE id = ? AND number_id IN (SELECT id FROM seen)', d.id);
      return { ok: true };
    },
    async 'mail-attach'(ctx) {
      const { body, viewer, desk } = ctx;
      if (!emails(ctx.view).length) notFound();
      const bytes = Buffer.from(body.data, 'base64');
      let id = body.file;
      let size = 0;
      if (id) {
        size = uploadOf(ctx, id).size;
      } else id = newId('u');
      if (size + bytes.length > MEDIA_MAX) no(413, 'too-big');
      if (!bytes.length) no(400, 'empty');
      fs.mkdirSync(uploadsDir(), { recursive: true, mode: 0o700 });
      fs.appendFileSync(uploadFile(id), bytes, { mode: 0o600 });
      const type = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(body.type) ? body.type.toLowerCase() : 'application/octet-stream';
      fs.writeFileSync(`${uploadFile(id)}.json`, JSON.stringify({ chat: null, by: viewer.id, type, name: body.name, size: size + bytes.length, at: desk.now() }), { mode: 0o600 });
      return { file: id };
    },
    async 'mail-send'(ctx) {
      const { view, body, desk, viewer } = ctx;
      const n = emailSeen(view, body.number);
      // A retry of a press that was taken: before anything it used (its file is gone once sent).
      const key = ownKey(viewer, body.key);
      const done = view.get('SELECT id, chat_id FROM outbox WHERE key = ? AND number_id IN (SELECT id FROM seen)', key);
      if (done) return { outbox: done.id, chat: done.chat_id };
      const [to, cc, bcc] = [body.to, body.cc, body.bcc].map(addressList);
      if (!to || !cc || !bcc || !to.length) no(400, 'mail-address');
      const state = stateOf(desk.store, n.id);
      const from = body.from || null;
      if (from && from !== readAccount(n.id)?.address && !state.get('aliases', []).includes(from)) no(400, 'mail-address');
      const at = desk.now();
      const sendAt = Math.max(at, body.sendAt ?? at);
      if (sendAt - at > SEND_LATER_MAX) no(400, 'mail-later');
      let media = null;
      if (body.file) {
        const meta = uploadOf(ctx, body.file);
        media = { path: uploadFile(body.file), type: meta.type, name: meta.name, size: meta.size };
      }
      if (!media && !body.body?.trim()) no(400, 'nothing-to-send');
      if (body.draft) draftSeen(ctx, body.draft);
      const { chat, outbox } = desk.store.tx(() => {
        // The first address is the chat; the others of `to` go as copies in the same mail.
        const c = chatWith(desk, n.id, to[0]);
        state.set(`send:${key}`, { cc: [...to.slice(1), ...cc], bcc, from });
        const id = queueOut(view, { key, chat: c.id, number: n.id, author: 'person', authorId: viewer.id, body: body.body || null, media, subject: body.subject ?? '', at, sendAt });
        if (body.draft) view.run('DELETE FROM mail_draft WHERE id = ? AND number_id IN (SELECT id FROM seen)', body.draft);
        return { chat: c, outbox: id };
      });
      queued(ctx, { id: chat.id, number_id: n.id }, outbox);
      return { outbox, chat: chat.id };
    },
    async 'mail-cancel'(ctx) {
      const { view, viewer, desk } = ctx;
      const o = view.get("SELECT outbox.*, chat.thread FROM outbox JOIN chat ON chat.id = outbox.chat_id JOIN number ON number.id = outbox.number_id WHERE outbox.id = ? AND number.kind = 'email' AND outbox.author = 'person' AND outbox.number_id IN (SELECT id FROM seen)", ctx.params.outbox);
      if (!o || (viewer.role !== 'owner' && o.author_id !== viewer.id)) notFound();
      const state = stateOf(desk.store, o.number_id);
      const carried = state.get(`send:${o.key}`, {});
      const file = o.media ? path.basename(JSON.parse(o.media).path) : null;
      const draft = desk.store.tx(() => {
        const gone = view.run("DELETE FROM outbox WHERE id = ? AND state = 'queued' AND number_id IN (SELECT id FROM seen)", o.id);
        if (Number(gone.changes) !== 1) no(409, 'mail-gone');
        state.drop(`send:${o.key}`);
        return saveDraft(ctx, { number: o.number_id, to: addressOf(o.thread), cc: (carried.cc ?? []).join(', '), bcc: (carried.bcc ?? []).join(', '), from: carried.from, subject: o.subject ?? '', body: o.body ?? '', file: file && fileOf(file) ? file : null });
      });
      desk.changed({ kind: 'chat', id: o.chat_id }, o.number_id);
      return { draft };
    },
  },
};
