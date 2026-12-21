// The changes Hoprig makes on a linked hosting panel (cPanel, WHM): one entry per act. Each is run only by the
// dashboard's route of that act (src/host/feature.mjs, POST /api/host/<link>/<act>), which the person's own press or his
// yes on Tia's card reaches: Tia and a coding session ask through do_act, which stages the card (the door,
// src/assistant/door.mjs, lets such a route through only for the card he confirmed, with exactly its values). Nothing
// here runs without that.
//
// Each act has its fields (checked here again, whatever the caller checked: the route is the trust boundary), the
// words of its card (what will change, on which panel and account; `danger` in red words for one that cannot be taken
// back: a removal, a new database password), and its run: the operations of src/host/ops (kind `change`, a POST), a
// journal entry (src/host/journal.mjs) written before each part, and the way back said in it.
//
// A password Hoprig makes (a database user's, a test account's) is made here, sent once in a POST body, kept in the key
// folder (links.mjs keepSecret) and never shown, logged or put into an answer.
import crypto from 'node:crypto';
import { HostError } from './client.mjs';
import { closeEntry, notePart, openEntry } from './journal.mjs';
import { getLink, keepSecret, readKey, secretFile, updateLink } from './links.mjs';
import { callOp, panelLine } from './ops.mjs';

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const DOMAIN = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
// A folder inside the account's home: relative, no "." or ".." part, plain characters.
const DIR = /^(?!\/)(?!.*(^|\/)\.{1,2}(\/|$))[A-Za-z0-9._/-]{1,200}$/;
const DB = /^[a-z0-9_]{1,64}$/;
const ACCOUNT = /^[a-z][a-z0-9]{0,15}$/;
const BRANCH = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,100}$/;
const CRON_TIME = /^[0-9*/,-]{1,40}$/;
const PHP = /^((ea|alt)-php[0-9]{2,3}|inherit)$/;
const LINE = /^[A-Za-z0-9_-]{1,64}$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;

/** A clone address with no password or token in it: https:// without a user, ssh:// or user@host:path. */
function cloneUrl(v) {
  const s = String(v);
  if (/[\s\0]/.test(s) || s.length > 500) return false;
  if (/^[a-z0-9_.-]+@[a-z0-9.-]+:[A-Za-z0-9._/~-]+$/i.test(s)) return true;
  let u;
  try {
    u = new URL(s);
  } catch {
    return false;
  }
  if (u.protocol === 'https:') return !u.username && !u.password;
  return u.protocol === 'ssh:' && !u.password;
}

// The fields of the acts: [check, what a person reads when it fails, maxLength of the acts row's schema].
const F = {
  name: [(v) => LABEL.test(v), 'the first part of the new name: a-z, 0-9 and dashes', 63],
  domain: [(v) => DOMAIN.test(v), 'a domain of the account, as example.com', 253],
  dir: [(v) => DIR.test(v), 'a folder inside the account\'s home, as public_html/shop (no leading /, no ..)', 200],
  version: [(v) => PHP.test(v), 'a PHP version as cPanel names it, as ea-php83, or inherit', 20],
  database: [(v) => DB.test(v), 'a database name with the account\'s prefix, as bob_shop: a-z, 0-9 and _', 64],
  user: [(v) => DB.test(v), 'a database user with the account\'s prefix, as bob_shop: a-z, 0-9 and _', 64],
  account: [(v) => ACCOUNT.test(v), 'an account name: a-z first, then a-z and 0-9, 16 at most', 16],
  minute: [(v) => CRON_TIME.test(v), 'a cron time field: digits, *, /, comma and -', 40],
  hour: [(v) => CRON_TIME.test(v), 'a cron time field: digits, *, /, comma and -', 40],
  day: [(v) => CRON_TIME.test(v), 'a cron time field: digits, *, /, comma and -', 40],
  month: [(v) => CRON_TIME.test(v), 'a cron time field: digits, *, /, comma and -', 40],
  weekday: [(v) => CRON_TIME.test(v), 'a cron time field: digits, *, /, comma and -', 40],
  command: [(v) => v.length >= 1 && v.length <= 1000 && !/[\r\n\0]/.test(v), 'one line of at most 1000 characters', 1000],
  line: [(v) => LINE.test(v), 'the line key of a cron job, as the look lists it', 64],
  repo: [(v) => NAME.test(v), 'a name for the repository: letters, digits, . _ and -', 100],
  url: [cloneUrl, 'a clone address (https:// without a user, ssh:// or git@host:path): never a password or token in it', 500],
  branch: [(v) => BRANCH.test(v), 'a branch name', 100],
  backup: [(v) => typeof v === 'boolean', 'true or false', null],
};

const cron = (a) => `${a.minute} ${a.hour} ${a.day} ${a.month} ${a.weekday} ${a.command}`;
const where = (a) => (a.dir ? `, its files in ${a.dir}` : '');
/** A password cPanel takes as strong: 32 letters and digits. */
export const newPassword = () => {
  const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  return Array.from(crypto.randomBytes(32), (b) => ABC[b % ABC.length]).join('');
};
const KEPT = 'Hoprig keeps its password in its key folder and never shows it.';
// The done line names the file: the owner opens it in his own terminal to put the password into the site's settings.
const keptIn = (link, label) => `Hoprig keeps its password in ${secretFile(link, label)} and never shows it: open that file in your own terminal when a site's settings need it.`;

/**
 * The acts: { panel, need (required fields), may (optional fields), words(a) → what will change, danger(a) → red words or
 * null, run(ctx, a) → { said, back } }. ctx: { call(op, params), read(op, params), link, journal part(name, state, said) }.
 */
export const CHANGES = {
  subdomain: {
    panel: 'cpanel', need: ['name', 'domain'], may: ['dir'],
    words: (a) => [`Make the subdomain ${a.name}.${a.domain}${where(a)}.`],
    run: async (c, a) => {
      await c.call('add-subdomain', { domain: a.name, rootdomain: a.domain, ...(a.dir ? { dir: a.dir } : {}) });
      return { said: `${a.name}.${a.domain} was made.`, back: `Remove it in cPanel » Domains if it is not wanted (${a.name}.${a.domain}).` };
    },
  },
  addon: {
    panel: 'cpanel', need: ['domain'], may: ['dir'],
    words: (a) => [`Add the domain ${a.domain} to the account${where(a)}.`, 'Its DNS must point to this server before it answers there.'],
    run: async (c, a) => {
      // cPanel keeps an add-on domain as a subdomain of the main one: its name is the first label of the domain.
      const sub = a.domain.split('.')[0].replace(/[^a-z0-9-]/g, '').slice(0, 63) || 'addon';
      await c.call('add-addon', { newdomain: a.domain, subdomain: sub, ...(a.dir ? { dir: a.dir } : {}) });
      return { said: `${a.domain} was added.`, back: `Remove it in cPanel » Domains if it is not wanted (${a.domain}).` };
    },
  },
  docroot: {
    panel: 'cpanel', need: ['domain', 'dir'], may: [],
    words: (a) => [`Serve ${a.domain} from the folder ${a.dir}.`],
    run: async (c, a) => {
      const before = await c.docrootOf(a.domain);
      await c.call('docroot', { domain: a.domain, docroot: a.dir });
      return { said: `${a.domain} is served from ${a.dir} now.`, back: before ? `Set its folder back to ${before}.` : 'Its folder before was not read: look at it in cPanel » Domains.' };
    },
  },
  php: {
    panel: 'cpanel', need: ['domain', 'version'], may: [],
    words: (a) => [`Run ${a.domain} on PHP ${a.version}.`],
    run: async (c, a) => {
      const installed = (await c.read('php-installed', {})).versions;
      if (a.version !== 'inherit' && Array.isArray(installed) && !installed.includes(a.version)) {
        throw new HostError(`${a.version} is not installed on this server: it has ${installed.join(', ') || 'none'}`, 'param');
      }
      const now = await c.read('php', { vhost: a.domain });
      const before = Array.isArray(now) ? now.find((v) => v && v.vhost === a.domain)?.version : null;
      await c.call('php-set', { vhost: a.domain, version: a.version });
      return { said: `${a.domain} runs on ${a.version} now.`, back: before ? `Set it back to ${panelLine(before)}.` : 'Its version before was not read: look at it in cPanel » MultiPHP Manager.' };
    },
  },
  autossl: {
    panel: 'cpanel', need: [], may: [],
    words: () => ['Run AutoSSL now for every domain of the account: it asks for free certificates where one is missing or ends soon.'],
    run: async (c) => {
      await c.call('autossl', {});
      return { said: 'AutoSSL started; it takes a few minutes. The look shows its problems.', back: 'Nothing to take back: AutoSSL only installs certificates.' };
    },
  },
  database: {
    panel: 'cpanel', need: ['database', 'user'], may: [],
    words: (a) => [`Make the MySQL database ${a.database} and its user ${a.user}, with every right on it.`, `A new password is made for ${a.user}. ${KEPT}`],
    run: async (c, a) => {
      await c.call('db-create', { name: a.database });
      const pw = newPassword();
      await c.call('db-user', { name: a.user, password: pw });
      keepSecret(c.link.name, `db-${a.user}`, pw);
      await c.call('db-grant', { database: a.database, user: a.user, privileges: 'ALL PRIVILEGES' });
      return { said: `${a.database} and its user ${a.user} were made. ${keptIn(c.link.name, `db-${a.user}`)}`, back: `Remove the database and the user in cPanel » MySQL Databases if they are not wanted.` };
    },
  },
  'db-reset': {
    panel: 'cpanel', need: ['user'], may: [],
    words: (a) => [`Give the MySQL user ${a.user} a new password. ${KEPT}`],
    danger: (a) => `A site that uses ${a.user} cannot reach its database until its settings get the new password.`,
    run: async (c, a) => {
      const users = await c.read('db-users', {});
      if (Array.isArray(users) && !users.some((u) => u && u.user === a.user)) throw new HostError(`the account has no database user ${a.user}`, 'param');
      const pw = newPassword();
      await c.call('db-reset', { user: a.user, password: pw });
      keepSecret(c.link.name, `db-${a.user}`, pw);
      return { said: `${a.user} has a new password. ${keptIn(c.link.name, `db-${a.user}`)}`, back: 'The old password is not kept: put the new one into the site\'s settings.' };
    },
  },
  'cron-add': {
    panel: 'cpanel', need: ['minute', 'hour', 'day', 'month', 'weekday', 'command'], may: [],
    words: (a) => [`Add the cron job: ${cron(a)}`],
    run: async (c, a) => {
      const r = await c.call('cron-add', { minute: a.minute, hour: a.hour, day: a.day, month: a.month, weekday: a.weekday, command: a.command });
      const key = Array.isArray(r) && r[0] && r[0].linekey ? panelLine(r[0].linekey) : '';
      return { said: `The cron job was added${key ? ` (line ${key})` : ''}.`, back: key ? `Remove it: the cron job of line ${key}.` : 'Remove it in cPanel » Cron Jobs.' };
    },
  },
  'cron-remove': {
    panel: 'cpanel', need: ['line'], may: [],
    words: (a) => [`Remove the cron job of line ${a.line} (as the look lists it).`],
    danger: (a) => `The cron job of line ${a.line} stops running and is removed from the crontab.`,
    run: async (c, a) => {
      const jobs = await c.read('cron', {});
      const job = Array.isArray(jobs) ? jobs.find((j) => j && String(j.linekey) === a.line) : null;
      if (!job) throw new HostError(`the crontab has no line ${a.line}: look at the cron jobs again`, 'param');
      await c.call('cron-remove', { line: a.line });
      const was = panelLine(`${job.minute} ${job.hour} ${job.day} ${job.month} ${job.weekday} ${job.command}`);
      return { said: `The cron job was removed: ${was}`, back: `Add it again: ${was}` };
    },
  },
  backup: {
    panel: 'cpanel', need: [], may: [],
    words: () => ['Make a full backup of the account into its home folder (a file backup-<date>_<account>.tar.gz; it takes room on the account\'s disk).'],
    run: async (c) => {
      const file = await c.backup();
      return { said: `The backup is made${file ? `: ${file}` : ''}.`, back: 'It is a backup: remove the file from the home folder when it is not needed.' };
    },
  },
  'git-repo': {
    panel: 'cpanel', need: ['repo', 'dir', 'url'], may: [],
    words: (a) => [`Make the Git repository ${a.repo} in ${a.dir}, cloned from ${a.url} (cPanel » Git Version Control).`, 'A deploy needs a .cpanel.yml at the top of the repository.'],
    run: async (c, a) => {
      const root = await c.home(a.dir);
      await c.call('git-create', { name: a.repo, repository_root: root, source_repository: JSON.stringify({ remote_name: 'origin', url: a.url }) });
      return { said: `The repository ${a.repo} is in ${a.dir}; cPanel clones it now.`, back: 'Remove it in cPanel » Git Version Control if it is not wanted (the files of the folder stay).' };
    },
  },
  deploy: {
    panel: 'cpanel', need: ['dir'], may: ['branch', 'backup'],
    words: (a) => [
      ...(a.backup === false ? [] : ['First a full backup of the account into its home folder.']),
      `Then pull ${a.branch ? `the branch ${a.branch}` : 'the repository\'s branch'} into the repository in ${a.dir} and deploy it by its .cpanel.yml.`,
    ],
    danger: (a) => (a.backup === false ? 'No backup is made first: what the deploy overwrites cannot be put back from a backup of Hoprig\'s.' : null),
    run: async (c, a) => {
      let file = null;
      if (a.backup !== false) {
        c.part('backup', 'running', 'a full backup of the account');
        file = await c.backup();
        c.part('backup', 'done', file || 'the backup is made');
      }
      c.part('deploy', 'running', `pull and deploy ${a.dir}`);
      const root = await c.home(a.dir);
      const up = await c.call('git-update', { repository_root: root, ...(a.branch ? { branch: a.branch } : {}) });
      if (up && Number(up.deployable) !== 1) {
        throw new HostError('cPanel says this repository cannot be deployed: it needs a .cpanel.yml at its top, at least one branch and no changed files in its folder', 'not-deployable');
      }
      const was = up && up.last_deployment && up.last_deployment.repository_state ? panelLine(up.last_deployment.repository_state.identifier).slice(0, 12) : '';
      const now = up && up.last_update ? panelLine(up.last_update.identifier).slice(0, 12) : '';
      const d = await c.call('git-deploy', { repository_root: root });
      c.part('deploy', 'done', `deploy ${panelLine(d && d.deploy_id) || 'queued'}${now ? ` of ${now}` : ''}`);
      const back = [file ? `Restore the backup ${file} (cPanel » Backup)` : null, was ? `or deploy ${was} again (revert in the project, push, deploy)` : null].filter(Boolean).join(', ');
      return { said: `Deployed${now ? ` ${now}` : ''}; cPanel's log of it: ${panelLine(d && d.log_path) || 'not given'}.`, back: back ? `${back}.` : 'No backup was made: go back by deploying the commit before.' };
    },
  },
  'test-account': {
    panel: 'whm', need: ['account', 'domain'], may: [],
    words: (a) => [`Make the cPanel account ${a.account} for ${a.domain} on this WHM server, as a test account that Hoprig may remove again.`, `A new password is made for it. ${KEPT}`],
    run: async (c, a) => {
      const pw = newPassword();
      await c.call('make-account', { username: a.account, domain: a.domain, password: pw });
      keepSecret(c.link.name, `account-${a.account}`, pw);
      updateLink(c.link.name, (l) => ({ ...l, made: [...new Set([...(Array.isArray(l.made) ? l.made : []), a.account])] }));
      return { said: `The test account ${a.account} (${a.domain}) was made. ${keptIn(c.link.name, `account-${a.account}`)}`, back: `Remove it: the act that removes the test account ${a.account}.` };
    },
  },
  'test-account-remove': {
    panel: 'whm', need: ['account'], may: [],
    words: (a) => [`Remove the test account ${a.account} that Hoprig made on this WHM server.`],
    danger: (a) => `The account ${a.account} and every file, database and e-mail in it are deleted for good.`,
    run: async (c, a) => {
      if (!(Array.isArray(c.link.made) && c.link.made.includes(a.account))) {
        throw new HostError(`${a.account} is not a test account Hoprig made on this link: Hoprig removes only those`, 'not-made');
      }
      await c.call('remove-account', { username: a.account });
      updateLink(c.link.name, (l) => ({ ...l, made: (Array.isArray(l.made) ? l.made : []).filter((x) => x !== a.account) }));
      return { said: `The test account ${a.account} was removed.`, back: 'It cannot be taken back: make a new test account if one is needed.' };
    },
  },
};

export const ACT_NAMES = Object.freeze(Object.keys(CHANGES));
const PANEL = { cpanel: 'cPanel', whm: 'WHM' };

/** The JSON Schema of an act's fields, as its row in the acts file holds it (a test holds the two the same). */
export function inputSchema(act) {
  const ch = CHANGES[act];
  const props = { target: { type: 'string', maxLength: 32 } };
  for (const k of [...ch.need, ...ch.may]) props[k] = F[k][2] === null ? { type: 'boolean' } : { type: 'string', maxLength: F[k][2] };
  return { type: 'object', additionalProperties: false, properties: props, required: ['target', ...ch.need] };
}

/** The fields of a call of `act`, checked: → { field: value }, or a HostError (code param) that names the field. */
export function checkFields(act, body) {
  const ch = CHANGES[act];
  if (!ch) throw new HostError(`no act ${act}`, 'op');
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HostError('send the fields as one object', 'param');
  const known = new Set([...ch.need, ...ch.may]);
  const out = {};
  for (const [k, v] of Object.entries(body)) {
    if (k === 'target') continue;
    if (!known.has(k)) throw new HostError(`${act} takes no field ${k.slice(0, 30)} (it takes ${[...known].join(', ') || 'none'})`, 'param');
    if (v === undefined || v === null) continue;
    const [ok, say] = F[k];
    if (F[k][2] !== null && typeof v !== 'string') throw new HostError(`${k} is text: ${say}`, 'param');
    if (!ok(v)) throw new HostError(`${k}: ${say}`, 'param');
    out[k] = v;
  }
  for (const k of ch.need) if (out[k] === undefined) throw new HostError(`${act} needs ${k}: ${F[k][1]}`, 'param');
  return out;
}

/**
 * The words of the card for `act` with fields `a` on link `link` (its public facts, or null when the link is on another
 * computer): { question, changes: [lines], panel, account, at, danger }.
 */
export function cardWords(act, a, link) {
  const ch = CHANGES[act];
  let fields;
  try {
    fields = checkFields(act, a);
  } catch {
    fields = a || {};
  }
  const on = link ? `${PANEL[link.panel] || link.panel} ${link.panel === 'whm' ? `as ${link.user}` : `account ${link.user}`} at ${link.host}` : `the panel linked as ${a && a.target}`;
  return {
    question: `Change ${on}?`,
    changes: ch.words(fields),
    panel: link ? PANEL[link.panel] || link.panel : null,
    account: link ? link.user : null,
    at: link ? `${link.host}:${link.port}` : null,
    danger: ch.danger ? ch.danger(fields) : null,
  };
}

/** The public facts of a link for a card and its before-state: no token, no password. */
export const linkFacts = (l) => (l ? { name: l.name, panel: l.panel, host: l.host, port: l.port, user: l.user } : null);

/**
 * Run act `act` on link `name` with `body`. → { entry, done } at once: the journal entry is written before anything is
 * sent, `done` resolves with the closed entry (a failure is an entry with outcome failed, never a throw). A wrong field,
 * a missing link, a read-only token or a link of the other panel throws a HostError before anything is written.
 * opts: { ca, timeoutMs, pollMs, waitMs (the wait for a backup), now }.
 */
export function runChange(name, act, body, opts = {}) {
  const ch = CHANGES[act];
  if (!ch) throw new HostError(`no act ${act}`, 'op');
  const a = checkFields(act, body);
  const link = getLink(name);
  if (!link) throw new HostError(`no link named ${name}: hoprig host list shows them`, 'no-link');
  if (link.panel !== ch.panel) throw new HostError(`${act} is an act of ${PANEL[ch.panel]}, and ${name} is a ${PANEL[link.panel]} link`, 'panel');
  if (link.token && link.token.kind === 'read-only') {
    throw new HostError(`the token of ${name} is read-only: it can look, never change. Link it again with a token that may change (hoprig host link ${link.host}${link.panel === 'whm' ? ' --whm' : ' --can-change'})`, 'read-only');
  }
  const token = readKey(name);
  if (!token) throw new HostError(`${name} has no token on this computer any more: link it again (hoprig host link ${link.host})`, 'no-key');
  const net = { token, ca: opts.ca || null, ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}) };
  const entry = openEntry({ act, link, what: ch.words(a).join(' '), now: opts.now });
  const fail = (r, id) => new HostError(`${PANEL[link.panel]} refused ${id}: ${r.errors[0] || 'it did not say why'}`, 'panel-refused');
  const c = {
    link,
    part: (p, state, said) => notePart(entry, p, state, said),
    async call(id, params) {
      const r = await callOp(link, id, params, { ...net, kinds: ['change'] });
      if (!r.ok) throw fail(r, id);
      return r.data;
    },
    async read(id, params) {
      const r = await callOp(link, id, params, net);
      if (!r.ok) throw fail(r, id);
      return r.data;
    },
    /** A folder of the account as cPanel's Git functions take it: under its home, which the panel says. */
    async home(dir) {
      const u = await c.read('user', {});
      const home = u && typeof u.home === 'string' && u.home.startsWith('/') ? u.home.replace(/\/+$/, '') : null;
      if (!home) throw new HostError('cPanel did not say where the account\'s home folder is', 'panel-error');
      return `${home}/${dir}`;
    },
    async docrootOf(domain) {
      try {
        const d = await c.read('docroots', {});
        // The main domain is one object in the answer, or a list of one in the spec's example: both are read.
        const all = d && typeof d === 'object' ? [].concat(d.main_domain || [], d.sub_domains || [], d.addon_domains || []) : [];
        const hit = all.find((x) => x && x.domain === domain);
        return hit && typeof hit.documentroot === 'string' ? panelLine(hit.documentroot) : null;
      } catch {
        return null;
      }
    },
    /** A full backup, waited for: → its file name when the list of backups shows a new one, or null. */
    async backup() {
      const before = await c.read('backups', {}).catch(() => null);
      await c.call('backup', {});
      const n = Array.isArray(before) ? before.length : null;
      const pollMs = opts.pollMs ?? 15_000;
      const end = Date.now() + (opts.waitMs ?? 30 * 60_000);
      // cPanel makes the file in the background; it is in the list once it is written (assumed from the spec's words).
      while (n !== null && Date.now() < end) {
        await new Promise((r) => setTimeout(r, pollMs));
        const list = await c.read('backups', {}).catch(() => null);
        if (Array.isArray(list) && list.length > n) {
          const added = list.filter((x) => !before.includes(x));
          return panelLine(added[added.length - 1] || list[list.length - 1]);
        }
      }
      if (n !== null) throw new HostError('the backup did not show up in the list of backups in time: nothing else was done; look at cPanel » Backup', 'backup-late');
      return null;
    },
  };
  const done = (async () => {
    try {
      const r = await ch.run(c, a);
      for (const p of entry.parts) if (p.state === 'running') notePart(entry, p.part, 'done', p.said);
      return closeEntry(entry, 'done', r.said, r.back);
    } catch (e) {
      for (const p of entry.parts) if (p.state === 'running') notePart(entry, p.part, 'failed', e.message);
      const did = entry.parts.filter((p) => p.state === 'done').map((p) => p.part);
      const back = did.includes('backup') ? `Nothing was deployed; the backup ${entry.parts.find((p) => p.part === 'backup').said} was made.` : 'Look at the panel: a part may have been made before the failure.';
      return closeEntry(entry, 'failed', e instanceof HostError ? e.message : `it failed: ${panelLine(e && e.message)}`, back);
    }
  })();
  return { entry, done };
}
