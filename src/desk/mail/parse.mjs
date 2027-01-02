// Reading a mail's envelope, headers and parts into Desk's records. Every value here is a stranger's: it is cut to the
// contract's sizes, its control characters taken out. Only node: imports.
import crypto from 'node:crypto';

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
export const clean = (v, max) => String(v ?? '').replace(CONTROL, ' ').slice(0, max);
const hash = (v) => crypto.createHash('sha256').update(String(v)).digest('base64url');
const PRINTABLE = /^[\x21-\x7e]{1,256}$/;

const ADDRESS = /^[^\s<>()[\]\\,;:"@]{1,64}@[^\s<>()[\]\\,;:"@]{1,253}$/;
export const isAddress = (a) => typeof a === 'string' && a.length <= 254 && ADDRESS.test(a) && !/[\u0000-\u001f\u007f]/.test(a);
/** A list a person typed ("a@x.test, b@y.test") → the addresses, or null when one is not an address. */
export function addressList(text) {
  const all = String(text ?? '').split(/[,;\s]+/).filter(Boolean).map((a) => a.toLowerCase());
  return all.length <= 50 && all.every(isAddress) ? all : null;
}

/** An address as a chat's thread and a person's id: itself, or encoded when it is not plain printable ASCII. */
export const threadOf = (address) => (PRINTABLE.test(address) && !address.startsWith('u:') ? address : `u:${Buffer.from(address).toString('base64url')}`.slice(0, 256));
export const addressOf = (thread) => (thread.startsWith('u:') ? Buffer.from(thread.slice(2), 'base64url').toString('utf8') : thread);

/** A Message-ID as the store's id of the message: without its brackets, hashed when it is not one. */
export function idOf(messageId) {
  const id = String(messageId ?? '').trim().replace(/^<|>$/g, '');
  if (!id) return null;
  return PRINTABLE.test(id) ? id : `h:${hash(id)}`;
}
export const newMessageId = (key, address) => `hoprig.${hash(key).slice(0, 32)}@${/^[A-Za-z0-9.-]+$/.test(address.split('@')[1] ?? '') ? address.split('@')[1] : 'localhost'}`;

const people = (list) => (list ?? []).filter((p) => p?.address).slice(0, 50).map((p) => ({ address: clean(p.address, 254).toLowerCase(), name: clean(p.name, 200) || null }));

/** The headers block of a fetch → a Map of lower-case name → first value, unfolded. */
export function headerMap(buffer) {
  const out = new Map();
  for (const line of String(buffer ?? '').replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const at = line.indexOf(':');
    const name = line.slice(0, at).toLowerCase();
    if (at > 0 && !out.has(name)) out.set(name, line.slice(at + 1).trim());
  }
  return out;
}
export const HEADERS = ['list-id', 'list-unsubscribe', 'precedence', 'auto-submitted', 'authentication-results'];
/** A list, a newsletter or a machine: a rule never answers it. */
export const isBulk = (h, from) => h.has('list-id') || h.has('list-unsubscribe') || /^(bulk|list|junk)/i.test(h.get('precedence') ?? '')
  || (h.has('auto-submitted') && !/^no\b/i.test(h.get('auto-submitted'))) || /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?)([+.@-]|$)/i.test(from);
/** The receiving server's own DMARC check said the sender is not who it says. */
export const isSpoofed = (h) => /\bdmarc=fail\b/i.test(h.get('authentication-results') ?? '');

/** The parts of a bodyStructure: the plain and the HTML text, and the files. */
export function partsOf(root) {
  const out = { text: null, html: null, files: [] };
  let seen = 0;
  const walk = (node, depth) => {
    if (!node || depth > 10 || (seen += 1) > 200) return;
    if (node.childNodes && !String(node.type).startsWith('message/')) return node.childNodes.forEach((c) => walk(c, depth + 1));
    const part = node.part ?? '1';
    const type = clean(node.type, 120).toLowerCase();
    const name = clean(node.dispositionParameters?.filename ?? node.parameters?.name, 200) || null;
    const file = node.disposition === 'attachment' || (!!name && !/^text\/(plain|html)$/.test(type));
    if (!file && type === 'text/plain' && !out.text) out.text = part;
    else if (!file && type === 'text/html' && !out.html) out.html = part;
    else if ((file || !type.startsWith('text/')) && out.files.length < 20) out.files.push({ part, name: name ?? 'file', type: type || 'application/octet-stream', size: Number.isSafeInteger(node.size) ? node.size : 0 });
  };
  walk(root, 0);
  return out;
}

/**
 * One fetched mail → { direction, peer, from, to, cc, subject, messageId, replyTo }. `own`: the account's addresses
 * (its own and its aliases), lower case.
 */
export function envelopeOf(envelope, own) {
  const from = people(envelope?.from)[0] ?? { address: 'unknown@invalid', name: null };
  const to = people(envelope?.to);
  const cc = people(envelope?.cc);
  const out = own.has(from.address);
  const peer = out ? [...to, ...cc].find((p) => !own.has(p.address)) ?? to[0] ?? from : from;
  return { direction: out ? 'out' : 'in', peer, from, to, cc, subject: clean(envelope?.subject, 1000) || null, messageId: idOf(envelope?.messageId), replyTo: idOf(envelope?.inReplyTo) };
}

/** Is `address` on the block list? An entry is an address, or `@domain` for the whole domain. */
export const isBlocked = (blocked, address) => blocked.includes(address) || blocked.includes(address.slice(address.indexOf('@')));
