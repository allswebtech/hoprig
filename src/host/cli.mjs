// `hoprig host …`: link this computer to a hosting panel (cPanel, WHM) and look at its sites. Reads only: the changes
// (deploy, backup, database, SSL) are acts with a confirm card (src/host/change.mjs), never run from here.
//
// A token or password is asked on the person's own terminal (not shown, never an argument: an argument stays in the
// shell's history and in a session's context), or read from the input when it is not a terminal. In a shell that a
// coding tool or Hoprig started, linking is refused before anything is asked or read: the session never sees a key.
import { CODING_TOOL_VARS } from '../addons/gatewaycli.mjs';
import { NAME_RE } from '../connectors/model.mjs';
import { HostError, normalPin, parseAddress } from './client.mjs';
import { findAccount, lookAccount, lookServer } from './look.mjs';
import { getLink, listLinks, nameFor, readKey, removeLink, saveLink } from './links.mjs';
import { probeAddress, probeToken } from './probe.mjs';
import { KIND_WORDS, makeToken } from './token.mjs';

export const USAGE = `usage: hoprig host link <address> [--user <name>] [--name <name>] [--whm] [--pin <fingerprint>]
                         [--token-name <name>] [--can-change]
                              link a cPanel account (or a WHM server with --whm): Hoprig asks for a token, or
                                 makes a read-only one from the account's password, once; it keeps the token in
                                 its key folder and never shows it
       hoprig host list [--json]       the panels this computer is linked to
       hoprig host look <name> [<domain or account>] [--json]
                              a site's domains, disk, bandwidth, databases, e-mail, SSL, PHP, cron, backups
                                 and web apps; a WHM link: the server's accounts, or one account inside
       hoprig host probe <address> [--json]
                              what answers there: cPanel, WHM or neither, and its certificate (no key is sent)
       hoprig host unlink <name>       forget a link and its token on this computer`;

const PANEL = { cpanel: 'cPanel', whm: 'WHM' };
const VALUED = new Set(['--user', '--name', '--pin', '--token-name']);
const FLAGS = new Set(['--whm', '--can-change', '--json']);
const USER_RE = /^[A-Za-z0-9._-]{1,64}$/;
const shown = (host, port) => `${host.includes(':') ? `[${host}]` : host}:${port}`;
const day = (sec) => (sec ? new Date(sec * 1000).toISOString().slice(0, 10) : '');
const usage = () => Object.assign(new HostError(USAGE, 'usage'), { usage: true });

function parse(args) {
  const words = [];
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (VALUED.has(a)) {
      if (i + 1 >= args.length) throw usage();
      opts[a.slice(2)] = args[++i];
    } else if (FLAGS.has(a)) opts[a.slice(2)] = true;
    else if (a.startsWith('-')) throw usage();
    else words.push(a);
  }
  return { words, opts };
}

/** What a link shows: everything but the token. */
export const publicLink = (l) => ({
  name: l.name, panel: l.panel, host: l.host, port: l.port, user: l.user, pinned: Boolean(l.pin), ...(l.pin ? { fingerprint: l.pin } : {}),
  token: { kind: l.token?.kind || 'unknown', name: l.token?.name || '', expires: l.token?.expires || null, made: l.token?.made || 'pasted' }, linked: l.linked || null,
});
const tokenWords = (t, now = Date.now()) => [t.kind === 'read-only' ? 'read-only' : t.kind === 'full' ? 'can change' : t.kind, t.expires
  ? (t.expires * 1000 < now ? `ENDED ${day(t.expires)}` : `ends ${day(t.expires)}`) : 'never ends'].join(', ');

/** The terminal's questions, or a HostError that says where to run the link. */
// Also with the token on the input: a token handed through a session has been in its context.
function asker(io) {
  const tool = CODING_TOOL_VARS.find((k) => io.env[k]);
  if (tool) throw new HostError(`this takes a token or a password: run hoprig host link in your own terminal, not in a session or a terminal of the dashboard (${tool} is set here), so that no session sees the key`, 'coding-tool');
  return io.tty ? { ask: io.ask, askHidden: io.askHidden } : null;
}

async function link(words, opts, io) {
  if (words.length !== 1) throw usage();
  if (opts.name && !NAME_RE.test(opts.name)) throw new HostError('a link name is a-z, 0-9 and dashes, 32 characters at most', 'name');
  const addr = parseAddress(words[0]);
  const q = asker(io);
  const probe = await probeAddress(addr, io.net);
  const want = opts.whm ? 'whm' : null;
  const hit = want ? probe.found.find((f) => f.kind === 'whm') : probe.found.find((f) => f.kind === 'cpanel') || probe.found.find((f) => f.kind === 'whm');
  if (!hit) {
    const f = probe.found[0];
    throw new HostError(want && f.kind === 'cpanel'
      ? `${shown(addr.host, f.port)} is cPanel, not WHM: leave --whm out to link the account, or give WHM's port (2087)`
      : `${shown(addr.host, f.port)} answers, but not as cPanel or WHM: give the address and port your browser opens the panel with`, 'neither');
  }
  const panel = hit.kind;
  const at = shown(addr.host, hit.port);
  let pin = null;
  if (!hit.cert.trusted) {
    pin = opts.pin ? normalPin(opts.pin) : null;
    if (opts.pin && !pin) throw new HostError('a fingerprint is the 64 hexadecimal digits of SHA-256, with or without colons', 'pin');
    if (!pin) {
      const lines = [`The certificate of ${at} is not trusted: ${hit.cert.why}.`, 'Nothing was sent. Its SHA-256 fingerprint:', `  ${hit.cert.fingerprint}`,
        'If it is your panel\'s own (your browser shows the same fingerprint for this address), link with it:',
        `  hoprig host link ${words[0]}${opts.whm ? ' --whm' : ''} --pin ${hit.cert.fingerprint}`];
      const other = hit.cert.names.find((n) => !n.startsWith('*') && n !== addr.host && /[a-z]/.test(n));
      if (/made for/.test(hit.cert.why) && other) lines.push(`Or use the name it is made for, without a pin: hoprig host link ${other}:${hit.port}${opts.whm ? ' --whm' : ''}`);
      throw new HostError(lines.join('\n'), 'certificate');
    }
    if (pin !== hit.cert.fingerprint) throw new HostError(`that is not the fingerprint of ${at}'s certificate (it shows ${hit.cert.fingerprint}); nothing was sent`, 'pin');
  }
  let user = opts.user;
  if (!user) {
    if (!q) throw new HostError(`name the ${PANEL[panel]} user: --user <name>`, 'user');
    user = (await q.ask(panel === 'whm' ? 'WHM user name (Enter: root): ' : 'cPanel user name: ')) ?? '';
    if (!user && panel === 'whm') user = 'root';
  }
  if (!USER_RE.test(user)) throw new HostError('a user name is letters, digits, dots, dashes and underscores', 'user');
  const name = opts.name || nameFor(panel === 'whm' ? `whm-${addr.host}` : addr.host);
  const old = getLink(name);
  if (old && (old.host !== addr.host || old.user !== user || old.panel !== panel)) throw new HostError(`a link named ${name} is already there (${PANEL[old.panel]} ${old.user} at ${old.host}): give another with --name`, 'name');
  const base = { name, panel, host: addr.host, port: hit.port, user, pin };

  let token = null;
  let made = null;
  if (!q) token = String((await io.readInput()) || '').trim();
  else if (panel === 'cpanel') {
    token = (await q.askHidden('Paste a cPanel API token, or press Enter to sign in once with the account\'s password\n(Hoprig then makes a read-only token that ends in 90 days, and keeps no password): ')) ?? null;
    if (token === null) return 1;
    if (!token) {
      const password = await q.askHidden(`Password of ${user} (it is not shown and not kept): `);
      if (!password) return 1;
      made = await makeToken(base, password, { canChange: Boolean(opts['can-change']), ca: io.net.ca, now: io.now() });
      token = made.token;
    }
  } else {
    token = (await q.askHidden('Paste a WHM API token (WHM » Development » Manage API Tokens; it is not shown): ')) ?? null;
    if (token === null) return 1;
  }
  if (!token) throw new HostError('no token was given: nothing was linked', 'no-token');
  const seen = await probeToken(base, token, { ...io.net, tokenName: made?.name || opts['token-name'] || null });
  const kind = made && seen.token.kind === 'unknown' ? made.kind : seen.token.kind;
  const saved = { ...base, token: { name: made?.name || seen.token.name || opts['token-name'] || '', kind, expires: made?.expires || seen.token.expires || null, made: made ? 'hoprig' : 'pasted' }, linked: new Date(io.now()).toISOString() };
  saveLink(saved, token);
  const who = panel === 'cpanel' ? `cPanel account ${seen.account.user}${seen.account.domain ? `, ${seen.account.domain},` : ''}` : `WHM ${seen.version ? `${seen.version} ` : ''}as ${user}`;
  io.out(`Linked ${name}: ${who} at ${at}${pin ? ' (its certificate pinned)' : ''}.`);
  io.out(`Token: ${KIND_WORDS[kind]}${made ? '; made by Hoprig' : ''}; ${saved.token.expires ? `ends ${day(saved.token.expires)}` : 'never ends'}.`);
  io.out('Hoprig keeps it in its key folder and never shows it again.');
  if (kind !== 'read-only' && panel === 'cpanel') io.out('A read-only token is enough to look: link again and press Enter at the token question, and Hoprig makes one.');
  if (kind === 'full' && panel === 'whm') io.out('This token has every privilege of root: one with only the privileges you need is safer (WHM » Manage API Tokens).');
  if (!saved.token.expires) io.out('This token never ends: one with an end date is safer.');
  const whm = panel === 'cpanel' && probe.found.find((f) => f.kind === 'whm');
  if (whm) io.out(`WHM answers on ${shown(addr.host, whm.port)} too: hoprig host link ${addr.host} --whm links it.`);
  io.out(`Look at it: hoprig host look ${name}`);
  return 0;
}

function list(opts, io) {
  const links = listLinks().map(publicLink);
  if (opts.json) return io.out(JSON.stringify(links, null, 1)), 0;
  if (!links.length) return io.out('No panel is linked. Link one: hoprig host link <address>'), 0;
  const rows = links.map((l) => [l.name, PANEL[l.panel] || l.panel, l.user, shown(l.host, l.port) + (l.pinned ? ' (pinned)' : ''), tokenWords(l.token, io.now())]);
  const w = [0, 1, 2, 3].map((i) => Math.max(...[['name', 'panel', 'user', 'address'][i], ...rows.map((r) => r[i])].map((s) => s.length)));
  for (const r of [['name', 'panel', 'user', 'address', 'token'], ...rows]) io.out(r.map((c, i) => (i < 4 ? c.padEnd(w[i]) : c)).join('  ').trimEnd());
  return 0;
}

async function look(words, opts, io) {
  if (words.length < 1 || words.length > 2) throw usage();
  const l = getLink(words[0]);
  if (!l) throw new HostError(`no link named ${words[0]}: hoprig host list shows them`, 'no-link');
  const token = readKey(l.name);
  if (!token) throw new HostError(`${l.name} has no token on this computer any more: link it again (hoprig host link ${l.host}${l.panel === 'whm' ? ' --whm' : ''})`, 'no-key');
  const what = words[1] || null;
  let res;
  let head;
  if (l.panel === 'cpanel') {
    res = await lookAccount(l, token, { domain: what, ...io.net, now: io.now() });
    head = `${l.name}: cPanel account ${l.user} at ${shown(l.host, l.port)}${what ? `, domain ${what}` : ''}`;
  } else if (what) {
    const a = await findAccount(l, token, what, io.net);
    res = { account: a, ...(await lookAccount(l, token, { as: a.user, domain: what === a.domain ? what : null, ...io.net, now: io.now() })) };
    head = `${l.name}: account ${a.user} (${a.domain}${a.suspended ? ', suspended' : ''}) on WHM at ${shown(l.host, l.port)}`;
  } else {
    res = await lookServer(l, token, io.net);
    head = `${l.name}: WHM at ${shown(l.host, l.port)}`;
  }
  if (opts.json) return io.out(JSON.stringify({ link: publicLink(l), ...res }, null, 1)), 0;
  io.out(`${head} (token ${tokenWords(l.token, io.now())})`);
  const w = Math.max(...res.rows.map((r) => r.title.length));
  for (const r of res.rows) io.out(`  ${r.title.padEnd(w)}  ${r.text}`);
  if (res.accounts && !res.account) {
    const shownN = res.accounts.slice(0, 50);
    for (const a of shownN) io.out(`    ${a.user.padEnd(16)} ${a.domain.padEnd(32)} ${`${a.diskUsed} of ${a.diskLimit}`.padEnd(20)} ${a.suspended ? 'suspended' : ''}`.trimEnd());
    if (res.accounts.length > shownN.length) io.out(`    and ${res.accounts.length - shownN.length} more (--json lists every one)`);
    if (res.accounts.length) io.out(`  Look inside one: hoprig host look ${l.name} <account or domain>`);
  }
  return 0;
}

async function probeCmd(words, opts, io) {
  if (words.length !== 1) throw usage();
  const addr = parseAddress(words[0]);
  const r = await probeAddress(addr, io.net);
  if (opts.json) {
    io.out(JSON.stringify({ host: r.host, found: r.found, tried: r.tried.map((t) => ({ port: t.port, error: t.error.message })) }, null, 1));
    return 0;
  }
  for (const f of r.found) {
    io.out(`${shown(addr.host, f.port)}: ${f.kind === 'neither' ? 'neither cPanel nor WHM' : PANEL[f.kind]}${f.server ? ` (${f.server})` : ''}`);
    io.out(f.cert.trusted ? '  certificate: trusted' : `  certificate: not trusted, ${f.cert.why}; SHA-256 ${f.cert.fingerprint}`);
  }
  for (const t of r.tried) io.out(`${shown(addr.host, t.port)}: ${t.error.message}`);
  return 0;
}

function unlink(words, io) {
  if (words.length !== 1) throw usage();
  const l = getLink(words[0]);
  if (!removeLink(words[0])) throw new HostError(`no link named ${words[0]}: hoprig host list shows them`, 'no-link');
  io.out(`Removed ${l.name} and its token from this computer.`);
  io.out(`The token still works on the panel until it ends or is revoked: ${l.panel === 'whm' ? 'WHM » Development » Manage API Tokens' : 'cPanel » Security » Manage API Tokens'}${l.token?.name ? ` (named ${l.token.name})` : ''}.`);
  return 0;
}

async function readAll(stream) {
  const parts = [];
  for await (const c of stream) parts.push(c);
  return Buffer.concat(parts).toString('utf8');
}

/** The terminal and the outside of a run; a test hands its own. */
async function defaultIo() {
  const { ask, askHidden } = await import('../menu.mjs');
  return {
    out: (s) => process.stdout.write(`${s}\n`), err: (s) => process.stderr.write(`${s}\n`), env: process.env, now: () => Date.now(),
    tty: Boolean(process.stdin.isTTY && process.stdout.isTTY), ask, askHidden, readInput: () => readAll(process.stdin), net: {},
  };
}

/** `hoprig host <args>` → exit code. */
export async function main(args, io = null) {
  io = io || (await defaultIo());
  const [sub, ...rest] = args;
  try {
    const { words, opts } = parse(rest);
    switch (sub) {
      case 'link': return await link(words, opts, io);
      case 'list': return list(opts, io);
      case 'look': return await look(words, opts, io);
      case 'probe': return await probeCmd(words, opts, io);
      case 'unlink': return unlink(words, io);
      default: throw usage();
    }
  } catch (e) {
    if (e.usage) {
      io.err(USAGE);
      return 2;
    }
    if (!(e instanceof HostError)) throw e;
    io.err(`hoprig host: ${e.message}`);
    return 1;
  }
}
