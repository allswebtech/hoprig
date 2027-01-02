// Email: the page (accounts, writing a mail, drafts, mails that wait to go) and what a mail adds to a chat (its
// formatted view and files). A mail's HTML was rewritten on this computer (src/desk/mail/clean.mjs) and is shown only in
// a sandboxed frame: no script, no picture from outside, nothing of this page reachable.
import { WORDS, icon, addCalls, addHook, api, callUrl, closeSheet, dateOf, go, h, fill, chatHash, isOwner, menuItem, paintInbox, sheet, timeOf, toast, val, S } from '../desk.js';

const UNDO_MS = 10_000;
const CHUNK = 48_000;

export const MAIL_WORDS = Object.freeze({
  add: 'Add email', write: 'Write a mail', older: 'Get older mails', settings: 'Aliases and blocked', view: 'Formatted view and files',
  password: 'App password', passwordHint: 'An app password from your mail provider, not your normal password. It stays on this computer.',
  unverified: 'Your mail provider could not confirm who sent this. Be careful.', block: 'Block this sender', unblock: 'Unblock this sender',
  waiting: 'Waiting to go', drafts: 'Drafts', none: 'No email account yet.', sent: 'Sending in a few seconds.', later: 'Send later',
});

const ERRORS = {
  'mail-address': 'Check the email address.', 'mail-signin': 'The server did not take this address and app password.',
  'mail-server': 'The mail server did not answer. Check the server names and ports.', 'mail-exists': 'This address is added already.',
  'mail-insecure': 'Check the server name and port. Without encryption only a server on this computer is allowed.',
  'mail-libs': 'The mail libraries were not installed. Is this computer online, and is the dashboard running?',
  'mail-later': 'Send later: at most a year on.', 'mail-gone': 'That mail has gone already.',
};

const PRESETS = [
  [/@(gmail|googlemail)\.com$/, 'imap.gmail.com', 'smtp.gmail.com'],
  [/@(outlook|hotmail|live)\.[a-z.]+$/, 'outlook.office365.com', 'smtp.office365.com', 587, 'starttls'],
  [/@yahoo\.[a-z.]+$/, 'imap.mail.yahoo.com', 'smtp.mail.yahoo.com'],
  [/@(icloud|me|mac)\.com$/, 'imap.mail.me.com', 'smtp.mail.me.com', 587, 'starttls'],
  [/@zoho(mail)?\.[a-z.]+$/, 'imap.zoho.com', 'smtp.zoho.com'],
];
/** The usual servers of an address. */
export function serversOf(address) {
  const domain = String(address).split('@')[1] || '';
  const [, imap, smtp, port = 465, security = 'tls'] = PRESETS.find(([re]) => re.test(address)) || [null, domain && `imap.${domain}`, domain && `smtp.${domain}`];
  return { imapHost: imap, imapPort: 993, imapSecurity: 'tls', smtpHost: smtp, smtpPort: port, smtpSecurity: security };
}

const isEmail = (numberId) => S.numbers.some((n) => n.id === numberId && n.kind === 'email');
const field = (label, attrs = {}) => h('input.field', { type: 'text', 'aria-label': label, placeholder: label, ...attrs });
const newKey = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`);

async function reload() {
  const me = await api('me');
  S.numbers = me.numbers;
}

export function addSheet(number = null) {
  const label = field('Name in Inbox', { maxLength: 60 });
  const name = field('Your name on mails', { maxLength: 200 });
  const address = field('Email address', { type: 'email', maxLength: 254 });
  const password = field(MAIL_WORDS.password, { type: 'password', autocomplete: 'off', maxLength: 1024 });
  const user = field('User name, if not the address', { maxLength: 254 });
  const host = { imap: field('IMAP server'), imapPort: field('IMAP port', { type: 'number' }), smtp: field('SMTP server'), smtpPort: field('SMTP port', { type: 'number' }) };
  const secure = (l) => h('select.field', { 'aria-label': l }, ['tls', 'starttls', 'none'].map((v) => h('option', { value: v }, v.toUpperCase())));
  const imapSecurity = secure('IMAP security');
  const smtpSecurity = secure('SMTP security');
  const preset = () => {
    const s = serversOf(val(address).trim().toLowerCase());
    host.imap.value = s.imapHost;
    host.imapPort.value = String(s.imapPort);
    imapSecurity.value = s.imapSecurity;
    host.smtp.value = s.smtpHost;
    host.smtpPort.value = String(s.smtpPort);
    smtpSecurity.value = s.smtpSecurity;
  };
  address.addEventListener('change', preset);
  sheet(MAIL_WORDS.add, h('form.stack', { onsubmit: async () => {
    if (!val(host.imap)) preset();
    await api('mail-add', { body: {
      label: val(label).trim() || val(address).trim().slice(0, 60), name: val(name).trim() || null, address: val(address).trim(), user: val(user).trim() || null, password: val(password),
      imapHost: val(host.imap).trim(), imapPort: Number(val(host.imapPort)), imapSecurity: val(imapSecurity) || 'tls',
      smtpHost: val(host.smtp).trim(), smtpPort: Number(val(host.smtpPort)), smtpSecurity: val(smtpSecurity) || 'tls', ...(number ? { number } : {}),
    } });
    closeSheet();
    await reload();
    go('#/mail');
  } }, label, address, name, password, h('p.muted', MAIL_WORDS.passwordHint),
  h('details', h('summary', 'Server settings'), h('div.stack', user, host.imap, host.imapPort, imapSecurity, host.smtp, host.smtpPort, smtpSecurity)),
  h('button.btn.primary', { type: 'submit' }, MAIL_WORDS.add)));
}

const base64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i]);
  return btoa(s);
};
/** A file to Desk in pieces → its id. */
export async function attach(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let id = null;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    ({ file: id } = await api('mail-attach', { body: { ...(id ? { file: id } : {}), name: file.name.slice(0, 200), type: (file.type || 'application/octet-stream').slice(0, 120), data: base64(bytes.subarray(i, i + CHUNK)) } }));
  }
  return id;
}

export async function composeSheet(start = {}) {
  const { accounts } = await api('mail-accounts');
  if (!accounts.length) return toast(MAIL_WORDS.none);
  const froms = accounts.flatMap((a) => [a.address, ...a.aliases].map((address) => ({ number: a.number, address })));
  const from = h('select.field', { 'aria-label': 'From' }, froms.map((f, i) => h('option', { value: String(i) }, f.address)));
  from.value = String(Math.max(0, froms.findIndex((f) => f.number === start.number && (!start.from || f.address === start.from))));
  const to = field('To', { value: start.to || '' });
  const cc = field('Cc', { value: start.cc || '' });
  const bcc = field('Bcc', { value: start.bcc || '' });
  const subject = field('Subject', { value: start.subject || '', maxLength: 1000 });
  const body = h('textarea.field', { rows: 8, 'aria-label': 'Message', maxLength: 65536, value: start.body || '' });
  const file = h('input.field', { type: 'file', 'aria-label': 'Attach a file' });
  const later = field(MAIL_WORDS.later, { type: 'datetime-local' });
  let draft = start.id || null;
  // The file of a mail taken back stays with its draft until another is chosen or it is removed.
  let kept = start.file || null;
  const keptRow = h('p.muted', kept ? [`Attached: ${kept.name} `, h('button.btn.small', { type: 'button', onclick: () => {
    kept = null;
    keptRow.hidden = true;
  } }, 'Remove')] : null);
  keptRow.hidden = !kept;
  const key = newKey();
  const mail = () => {
    const f = froms[Number(val(from) || 0)];
    return { number: f.number, from: f.address, to: val(to), cc: val(cc), bcc: val(bcc), subject: val(subject), body: val(body), ...(kept ? { file: kept.id } : {}) };
  };
  const send = async () => {
    const chosen = file.files?.[0];
    const at = val(later) ? new Date(val(later)).getTime() : null;
    const { outbox } = await api('mail-send', { body: { ...mail(), key, ...(draft ? { draft } : {}), ...(chosen ? { file: await attach(chosen) } : {}), sendAt: at || Date.now() + UNDO_MS } });
    closeSheet();
    if (!at) {
      toast(MAIL_WORDS.sent, { label: 'Undo', run: async () => {
        const back = await api('mail-cancel', { params: { outbox }, body: {} });
        const { drafts } = await api('mail-drafts');
        await composeSheet(drafts.find((d) => d.id === back.draft) || {});
      } });
    }
    await repaint();
  };
  sheet(MAIL_WORDS.write, h('form.stack', { onsubmit: send }, from, to, cc, bcc, subject, body, keptRow, file, h('label.field-label', MAIL_WORDS.later), later,
    h('div.card-acts',
      h('button.btn.primary.small', { type: 'submit' }, 'Send'),
      h('button.btn.small', { type: 'button', onclick: async () => {
        ({ id: draft } = await api('mail-draft-save', { body: { ...mail(), ...(draft ? { id: draft } : {}) } }));
        closeSheet();
        await repaint();
      } }, 'Save draft'))));
}

async function settingsSheet(number) {
  const s = await api('mail-settings', { params: { number } });
  const lines = (label, list) => h('textarea.field', { rows: 4, 'aria-label': label, value: list.join('\n') });
  const aliases = lines('Your other addresses, one a line', s.aliases);
  const blocked = lines('Blocked: an address, or @domain', s.blocked);
  const split = (el) => val(el).split(/\s+/).filter(Boolean);
  sheet(s.address, h('form.stack', { onsubmit: async () => {
    await api('mail-settings-save', { params: { number }, body: { aliases: split(aliases), blocked: split(blocked) } });
    closeSheet();
    toast('Saved.');
  } }, h('label.field-label', 'Your other addresses, one a line'), aliases, h('label.field-label', 'Blocked: an address, or @domain'), blocked,
  h('button.btn.primary', { type: 'submit' }, 'Save'),
  h('button.btn.small', { type: 'button', onclick: () => addSheet(number) }, 'Change password or servers')));
}

let shown = null;
const repaint = async () => {
  if (shown && S.root?.dataset.screen === 'page') await paint(shown);
};

export async function paint(pane) {
  shown = pane;
  const [{ accounts }, { drafts, waiting }] = await Promise.all([api('mail-accounts'), api('mail-drafts')]);
  fill(pane,
    h('header.top', h('a.btn.icon.back', { href: '#/', 'aria-label': WORDS.app, title: WORDS.app }, icon('back')), h('h1.top-title', 'Email')),
    h('div.page-body',
      h('div.card-acts',
        accounts.length ? h('button.btn.primary.small', { type: 'button', onclick: () => composeSheet() }, MAIL_WORDS.write) : null,
        isOwner() ? h('button.btn.small', { type: 'button', onclick: () => addSheet() }, MAIL_WORDS.add) : null),
      accounts.length ? accounts.map((a) => h('div.mail-item', h('strong', a.label), h('span.muted', a.address),
        isOwner() ? h('div.card-acts',
          h('button.btn.small', { type: 'button', onclick: async () => {
            const { count } = await api('mail-older', { params: { number: a.number }, body: {} });
            toast(count ? `${count} older mails are in.` : 'Nothing older.');
          } }, MAIL_WORDS.older),
          h('button.btn.small', { type: 'button', onclick: () => settingsSheet(a.number) }, MAIL_WORDS.settings)) : null)) : h('p.empty', MAIL_WORDS.none),
      waiting.length ? [h('h2', MAIL_WORDS.waiting), waiting.map((w) => h('div.mail-item', h('a', { href: chatHash(w.chat) }, w.subject || w.to), h('span.muted', `${w.to} · ${dateOf(w.at)} ${timeOf(w.at)}`),
        h('button.btn.small', { type: 'button', onclick: async () => {
          await api('mail-cancel', { params: { outbox: w.outbox }, body: {} });
          await paint(pane);
        } }, 'Cancel')))] : null,
      drafts.length ? [h('h2', MAIL_WORDS.drafts), drafts.map((d) => h('div.mail-item',
        h('button.menu-item', { type: 'button', onclick: () => composeSheet(d) }, d.subject || d.to || 'Draft'),
        h('button.btn.small.ghost', { type: 'button', onclick: async () => {
          await api('mail-draft-delete', { params: { draft: d.id }, body: {} });
          await paint(pane);
        } }, 'Delete')))] : null));
}

const who = (p) => (p.name ? `${p.name} <${p.address}>` : p.address);

/** A mail's sheet: who, its HTML in the sandboxed frame, its files. */
export async function viewMail(id) {
  const m = await api('mail-message', { params: { message: id } });
  sheet(m.subject || 'Mail', h('div.stack',
    m.unverified ? h('p.danger-text', MAIL_WORDS.unverified) : null,
    h('p.muted', `From ${who(m.from)}`),
    m.to.length ? h('p.muted', `To ${m.to.map(who).join(', ')}`) : null,
    m.cc.length ? h('p.muted', `Cc ${m.cc.map(who).join(', ')}`) : null,
    // No allow-scripts and no allow-same-origin: only a link may open a new tab.
    m.html ? h('iframe.mail-frame', { sandbox: 'allow-popups allow-popups-to-escape-sandbox', referrerpolicy: 'no-referrer', title: 'Mail', srcdoc: m.html }) : null,
    m.files.map((f) => h('a.file', { href: callUrl('mail-file', { message: id, part: f.part }), download: f.name }, h('span', f.name), h('span.muted', `${Math.max(1, Math.round(f.size / 1024))} KB`)))));
}

function chatItems(chat) {
  if (!isEmail(chat.number)) return null;
  const last = [...S.messages].reverse().find((m) => m.direction === 'in' && isEmail(m.number));
  const block = (blocked) => async () => {
    await api('mail-block', { params: { chat: chat.id }, body: { blocked } });
    await paintInbox();
    if (blocked) go('#/');
  };
  return [
    menuItem(MAIL_WORDS.write, async () => {
      const m = last ? await api('mail-message', { params: { message: last.id } }) : null;
      const subject = m?.subject ? (/^re:/i.test(m.subject) ? m.subject : `Re: ${m.subject}`) : '';
      await composeSheet({ number: last?.number ?? chat.number, to: m?.from.address ?? '', subject });
    }),
    isOwner() ? menuItem(MAIL_WORDS.block, block(true)) : null,
    isOwner() ? menuItem(MAIL_WORDS.unblock, block(false)) : null,
  ];
}

export function setup() {
  addCalls({
    'mail-add': ['POST', '/api/mail/accounts'], 'mail-accounts': ['GET', '/api/mail/accounts'], 'mail-settings': ['GET', '/api/mail/accounts/:number'],
    'mail-settings-save': ['POST', '/api/mail/accounts/:number'], 'mail-older': ['POST', '/api/mail/accounts/:number/older'], 'mail-block': ['POST', '/api/mail/chats/:chat/block'],
    'mail-message': ['GET', '/api/mail/messages/:message'], 'mail-file': ['GET', '/api/mail/messages/:message/files/:part'],
    'mail-drafts': ['GET', '/api/mail/drafts'], 'mail-draft-save': ['POST', '/api/mail/drafts'], 'mail-draft-delete': ['POST', '/api/mail/drafts/:draft/delete'],
    'mail-attach': ['POST', '/api/mail/attach'], 'mail-send': ['POST', '/api/mail/send'], 'mail-cancel': ['POST', '/api/mail/waiting/:outbox/cancel'],
  }, ERRORS);
  addHook('accounts', () => h('button.btn', { type: 'button', onclick: () => addSheet() }, MAIL_WORDS.add));
  addHook('message', (m) => (m.id.startsWith('m_') && isEmail(m.number) ? h('button.btn.small.ghost', { type: 'button', onclick: () => viewMail(m.id) }, MAIL_WORDS.view) : null));
  addHook('chatMenu', chatItems);
  addHook('change', () => void repaint());
}
