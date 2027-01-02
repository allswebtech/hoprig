// A small IMAP and SMTP server for the tests, on 127.0.0.1, without TLS: just what Inbox's mail libraries ask for.
// Every value is made up. `boxes`: { INBOX: [mail], Sent: [mail] }; a mail is { uid, from, to, subject, id, date,
// text, html?, headers?, file? }.
import net from 'node:net';

export const USER = 'shop@mail.example.test';
export const PASS = ['made', 'up', 'app', 'password'].join('-');

const q = (s) => (s == null ? 'NIL' : `"${String(s).replace(/[\\"]/g, '\\$&')}"`);
const literal = (b) => `{${Buffer.byteLength(b)}}\r\n${b}`;
const addr = (a) => (a ? `((NIL NIL ${q(a.split('@')[0])} ${q(a.split('@')[1])}))` : 'NIL');
const leaf = (type, body, extra = 'NIL') => {
  const [a, b] = type.split('/');
  return `("${a}" "${b}" ("charset" "utf-8") NIL NIL "7bit" ${Buffer.byteLength(body)}${a === 'text' ? ' 1' : ''} NIL ${extra} NIL NIL)`;
};
const partsOf = (m) => [['text/plain', m.text], ...(m.html ? [['text/html', m.html]] : []), ...(m.file ? [['application/pdf', m.file, `("attachment" ("filename" "offer.pdf"))`]] : [])];
const structure = (m) => {
  const p = partsOf(m);
  return p.length === 1 ? leaf(...p[0]) : `(${p.map((x) => leaf(...x)).join('')} "mixed" ("boundary" "b") NIL NIL NIL)`;
};
const envelope = (m) => `(${q(new Date(m.date).toUTCString())} ${q(m.subject)} ${addr(m.from)} ${addr(m.from)} ${addr(m.from)} ${addr(m.to)} NIL NIL NIL ${q(`<${m.id}>`)})`;

const uidsOf = (set, mails) => {
  const top = mails.at(-1)?.uid ?? 0;
  const ranges = set.split(',').map((r) => r.split(':').map((x) => (x === '*' ? top : Number(x))));
  return mails.filter((m) => ranges.some(([a, b = a]) => m.uid >= Math.min(a, b) && m.uid <= Math.max(a, b)));
};

function fetchLine(m, n, items) {
  const out = [`UID ${m.uid}`];
  if (/\bFLAGS\b/.test(items)) out.push('FLAGS ()');
  if (/\bINTERNALDATE\b/.test(items)) out.push(`INTERNALDATE "${new Date(m.date).toUTCString().replace(/^\w+, (\d+) (\w+) (\d+) ([\d:]+) GMT$/, '$1-$2-$3 $4 +0000')}"`);
  if (/\bRFC822\.SIZE\b/.test(items)) out.push(`RFC822.SIZE ${Buffer.byteLength(m.text)}`);
  if (/\bENVELOPE\b/.test(items)) out.push(`ENVELOPE ${envelope(m)}`);
  if (/\bBODYSTRUCTURE\b/.test(items)) out.push(`BODYSTRUCTURE ${structure(m)}`);
  for (const [, section, from, count] of items.matchAll(/BODY\.PEEK\[([^\]]*)\](?:<(\d+)\.(\d+)>)?/g)) {
    if (/^HEADER\.FIELDS/.test(section)) {
      out.push(`BODY[${section}] ${literal(`${(m.headers ?? []).join('\r\n')}\r\n\r\n`)}`);
      continue;
    }
    const p = partsOf(m);
    const head = (type) => `Content-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: 7bit\r\n\r\n`;
    // A mail of one part is asked for as HEADER and TEXT, a part of several as n.MIME and n.
    const at = Number(/^\d+/.exec(section)?.[0] ?? 1) - 1;
    let body = section === 'HEADER' || /MIME$/.test(section) ? head(p[at][0]) : p[at][1];
    if (from !== undefined) body = Buffer.from(body).subarray(Number(from), Number(from) + Number(count)).toString('utf8');
    out.push(`BODY[${section}]${from !== undefined ? `<${from}>` : ''} ${literal(body)}`);
  }
  return `* ${n} FETCH (${out.join(' ')})\r\n`;
}

function imap(state, sock) {
  let buf = Buffer.alloc(0);
  let want = null;
  let box = null;
  const say = (s) => sock.write(s);
  say('* OK ready\r\n');
  const handle = (line) => {
    const [, tag, rest] = /^(\S+) (.*)$/s.exec(line) ?? [];
    if (!tag) return;
    state.log.push(rest);
    const word = rest.split(' ')[0].toUpperCase();
    const ok = (extra = '') => say(`${tag} OK ${extra}done\r\n`);
    if (word === 'CAPABILITY') {
      say('* CAPABILITY IMAP4rev1\r\n');
      return ok();
    }
    if (word === 'LOGIN') {
      if (!rest.includes(state.password)) return say(`${tag} NO [AUTHENTICATIONFAILED] wrong\r\n`);
      return ok();
    }
    if (word === 'LIST' || word === 'LSUB') {
      if (/"" ""$/.test(rest)) say(`* ${word} (\\Noselect) "/" ""\r\n`);
      else say(`* ${word} (\\HasNoChildren) "/" "INBOX"\r\n* ${word} (\\HasNoChildren \\Sent) "/" "Sent"\r\n`);
      return ok();
    }
    if (word === 'SELECT' || word === 'EXAMINE') {
      box = /sent/i.test(rest) ? 'Sent' : 'INBOX';
      const mails = state.boxes[box];
      say(`* FLAGS (\\Seen)\r\n* ${mails.length} EXISTS\r\n* 0 RECENT\r\n* OK [UIDVALIDITY 7] ok\r\n* OK [UIDNEXT ${(mails.at(-1)?.uid ?? 0) + 1}] ok\r\n`);
      return ok('[READ-WRITE] ');
    }
    if (word === 'APPEND') {
      state.appended.push(line);
      return ok();
    }
    if (word === 'UID') {
      const [, verb, args] = /^UID (\S+) (.*)$/is.exec(rest);
      const mails = state.boxes[box];
      if (verb.toUpperCase() === 'SEARCH') {
        const set = /\bUID ([\d:*,]+)/i.exec(args)?.[1];
        say(`* SEARCH ${(set ? uidsOf(set, mails) : mails).map((m) => m.uid).join(' ')}\r\n`);
        return ok();
      }
      if (verb.toUpperCase() === 'FETCH') {
        const [, set, items] = /^(\S+) (.*)$/s.exec(args);
        for (const m of uidsOf(set, mails)) say(fetchLine(m, mails.indexOf(m) + 1, items));
        return ok();
      }
    }
    if (word === 'LOGOUT') {
      say('* BYE\r\n');
      ok();
      return sock.end();
    }
    return ok();
  };
  let held = '';
  sock.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (want !== null) {
        if (buf.length < want) return;
        held += buf.subarray(0, want).toString('utf8');
        buf = buf.subarray(want);
        want = null;
        continue;
      }
      const at = buf.indexOf('\r\n');
      if (at < 0) return;
      const line = buf.subarray(0, at).toString('utf8');
      buf = buf.subarray(at + 2);
      const lit = /\{(\d+)(\+?)\}$/.exec(line);
      if (lit) {
        held += `${line}\n`;
        want = Number(lit[1]);
        if (!lit[2]) say('+ go\r\n');
        continue;
      }
      handle(held + line);
      held = '';
    }
  });
}

function smtp(state, sock) {
  let buf = '';
  let mail = null;
  let data = false;
  const say = (s) => sock.write(`${s}\r\n`);
  say('220 ready');
  sock.on('data', (d) => {
    buf += d.toString('utf8');
    for (;;) {
      if (data) {
        const end = buf.indexOf('\r\n.\r\n');
        if (end < 0) return;
        state.sent.push({ ...mail, raw: buf.slice(0, end) });
        buf = buf.slice(end + 5);
        data = false;
        say('250 queued');
        continue;
      }
      const at = buf.indexOf('\r\n');
      if (at < 0) return;
      const line = buf.slice(0, at);
      buf = buf.slice(at + 2);
      if (/^EHLO/i.test(line)) say('250-fake\r\n250 AUTH PLAIN');
      else if (/^AUTH PLAIN/i.test(line)) say(Buffer.from(line.split(' ')[2] ?? '', 'base64').toString().endsWith(`\0${state.password}`) ? '235 ok' : '535 wrong');
      else if (/^MAIL FROM/i.test(line)) {
        mail = { from: /<([^>]*)>/.exec(line)[1], to: [] };
        say('250 ok');
      } else if (/^RCPT TO/i.test(line)) {
        mail.to.push(/<([^>]*)>/.exec(line)[1]);
        say('250 ok');
      } else if (/^DATA/i.test(line)) {
        data = true;
        say('354 go');
      } else if (/^QUIT/i.test(line)) {
        say('221 bye');
        sock.end();
      } else say('250 ok');
    }
  });
}

/** → { boxes, sent, appended, log, password, imap: port, smtp: port, close() } */
export async function fakeMail() {
  const state = { boxes: { INBOX: [], Sent: [] }, sent: [], appended: [], log: [], password: PASS };
  const socks = new Set();
  const servers = [imap, smtp].map((f) => net.createServer((s) => {
    socks.add(s);
    s.on('error', () => {});
    f(state, s);
  }));
  for (const s of servers) await new Promise((r) => s.listen(0, '127.0.0.1', r));
  return Object.assign(state, {
    imap: servers[0].address().port,
    smtp: servers[1].address().port,
    async close() {
      for (const s of socks) s.destroy();
      await Promise.all(servers.map((s) => new Promise((r) => s.close(r))));
    },
  });
}
