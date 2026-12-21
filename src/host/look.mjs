// A look at a site on a linked panel: what a person needs to see of it, from the read operations only (kind `read`
// in src/host/ops). cPanel: one account (a WHM link looks inside one of its accounts through WHM). WHM alone: the
// server and its accounts. Each row says what it read, or why it could not ("not on this account", the panel's own
// line); one row that fails never ends the look, a refused token does.
//
// What a panel answers is data (a cron line, a web app's name): every text here is cut to one plain line.
import { HostError } from './client.mjs';
import { callOp, panelLine } from './ops.mjs';

const AT_ONCE = 4;

/** Run `jobs` (functions → promises) at most `n` at a time; results in their order. */
async function pool(jobs, n = AT_ONCE) {
  const out = new Array(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, async () => {
    while (next < jobs.length) {
      const i = next++;
      out[i] = await jobs[i]();
    }
  }));
  return out;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const strs = (v) => (Array.isArray(v) ? v.map((x) => panelLine(x)).filter(Boolean) : []);
const day = (sec) => (Number(sec) > 0 ? new Date(Number(sec) * 1000).toISOString().slice(0, 10) : '');
export function bytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let x = v / 1024;
  let u = 0;
  while (x >= 1024 && u < units.length - 1) {
    x /= 1024;
    u++;
  }
  return `${x >= 100 ? Math.round(x) : x.toFixed(1)} ${units[u]}`;
}
const notRead = (r) => `not read: ${r.errors?.[0] || 'the panel did not say why'}`;
const list = (names, n = 3) => (names.length ? `${names.slice(0, n).join(', ')}${names.length > n ? `, and ${names.length - n} more` : ''}` : '');

// The rows of a cPanel account, each from the answers of its operations.
const ROWS = [
  { id: 'domains', title: 'Domains', ops: ['domains'], make: ([d], f) => {
    const v = { main: panelLine(d.data?.main_domain), addon: strs(d.data?.addon_domains), sub: strs(d.data?.sub_domains), parked: strs(d.data?.parked_domains) };
    const parts = [v.main || 'no main domain'];
    if (v.addon.length) parts.push(`${plural(v.addon.length, 'addon')} (${list(v.addon)})`);
    if (v.sub.length) parts.push(plural(v.sub.length, 'subdomain'));
    if (v.parked.length) parts.push(`${v.parked.length} parked`);
    return { value: v, text: f ? `${f}, of this account: ${parts.join('; ')}` : parts.join('; ') };
  } },
  { id: 'disk', title: 'Disk', ops: ['disk'], make: ([d]) => {
    const used = Number(d.data?.megabytes_used) || 0;
    const limit = Number(d.data?.megabyte_limit) || 0;
    return { value: { usedMB: used, limitMB: limit || null }, text: limit ? `${used} MB used of ${limit} MB (${Math.round((100 * used) / limit)}%)` : `${used} MB used, no limit` };
  } },
  { id: 'bandwidth', title: 'Bandwidth', ops: ['bandwidth'], make: ([d], f) => {
    const rows = Array.isArray(d.data) ? d.data : [];
    const month = Math.max(0, ...rows.map((r) => Number(r.month_start) || 0));
    const sum = rows.filter((r) => Number(r.month_start) === month && (!f || r.domain === f)).reduce((a, r) => a + (Number(r.bytes) || 0), 0);
    return { value: { bytes: sum, since: day(month) || null }, text: `${bytes(sum)} this month${f ? ` for ${f}` : ''}` };
  } },
  { id: 'databases', title: 'Databases', ops: ['mysql', 'postgres'], partial: true, make: ([m, p]) => {
    const names = (r) => (r.ok ? (Array.isArray(r.data) ? r.data : []).map((x) => panelLine(x.database)).filter(Boolean) : null);
    const v = { mysql: names(m), postgres: names(p) };
    const say = (label, n, r) => `${label}: ${n === null ? (/not enabled|feature|disabled/i.test(r.errors?.[0] || '') ? 'not on this account' : notRead(r)) : n.length ? `${n.length} (${list(n)})` : 'none'}`;
    return { value: v, text: `${say('MySQL', v.mysql, m)}; ${say('PostgreSQL', v.postgres, p)}` };
  } },
  { id: 'email', title: 'E-mail', ops: ['email-count'], make: ([d]) => ({ value: { accounts: Number(d.data) || 0 }, text: plural(Number(d.data) || 0, 'account') }) },
  { id: 'ssl', title: 'SSL', ops: ['ssl', 'autossl-problems'], partial: true, make: ([s, a], f, now) => {
    const hosts = s.ok && Array.isArray(s.data) ? s.data : [];
    const certs = hosts.map((h) => {
      const c = h.certificate || {};
      const names = strs(c.domains?.length ? c.domains : h.domains);
      const until = Number(c.not_after) || 0;
      const state = until && until * 1000 < now ? 'expired' : Number(c.is_self_signed) === 1 ? 'self-signed' : 'valid';
      return { host: panelLine(h.servername) || names[0] || '', names, until: day(until) || null, state, autossl: Number(c.is_autossl) === 1 };
    }).filter((c) => !f || c.host === f || c.names.includes(f));
    const problems = a.ok && Array.isArray(a.data) ? a.data.filter((p) => !f || p.domain === f).map((p) => ({ domain: panelLine(p.domain), problem: panelLine(p.problem) })) : [];
    const one = (c) => `${c.host}: ${c.state === 'valid' ? `until ${c.until}` : c.state === 'expired' ? `expired ${c.until}` : `self-signed, until ${c.until}`}${c.autossl ? ' (AutoSSL)' : ''}`;
    const parts = [s.ok ? (certs.length ? certs.slice(0, 4).map(one).join('; ') + (certs.length > 4 ? `; and ${certs.length - 4} more` : '') : `no certificate${f ? ` for ${f}` : ''}`) : notRead(s)];
    if (problems.length) parts.push(`${plural(problems.length, 'AutoSSL problem')}: ${problems[0].domain}: ${problems[0].problem.slice(0, 100)}`);
    return { value: { certificates: certs, autosslProblems: problems }, text: parts.join('; ') };
  } },
  { id: 'php', title: 'PHP', ops: ['php'], make: ([d], f) => {
    const v = (Array.isArray(d.data) ? d.data : []).map((x) => ({ vhost: panelLine(x.vhost), version: panelLine(x.version), fpm: Number(x.php_fpm) === 1 })).filter((x) => !f || x.vhost === f);
    const by = {};
    for (const x of v) (by[x.version] ||= []).push(x.vhost);
    return { value: v, text: Object.entries(by).map(([ver, hosts]) => `${ver} (${list(hosts, 2)})`).join('; ') || 'not told' };
  } },
  { id: 'cron', title: 'Cron', ops: ['cron'], make: ([d]) => {
    const v = (Array.isArray(d.data) ? d.data : []).filter((j) => j && typeof j.command === 'string' && j.command)
      .map((j) => ({ when: ['minute', 'hour', 'day', 'month', 'weekday'].map((k) => panelLine(j[k]) || '*').join(' '), command: panelLine(j.command) }));
    return { value: v, text: v.length ? `${plural(v.length, 'job')}: ${v.slice(0, 2).map((j) => `${j.when} ${j.command.slice(0, 60)}`).join('; ')}${v.length > 2 ? '; …' : ''}` : 'none' };
  } },
  { id: 'backups', title: 'Backups', ops: ['backups'], make: ([d]) => {
    const v = strs(d.data).sort();
    return { value: v, text: v.length ? `${v.length} in the home folder, newest ${v.at(-1).slice(0, 10)}` : 'none in the home folder' };
  } },
  { id: 'webapps', title: 'Web apps', ops: ['webapp-feature', 'webapps'], partial: true, make: ([h, w]) => {
    if (h.ok && Number(h.data?.has_feature) !== 1) return { value: null, text: 'not offered on this account' };
    if (!w.ok) return { value: null, text: /module|not.*(found|available)|unknown/i.test(w.errors?.[0] || h.errors?.[0] || '') ? 'not on this panel (cPanel 138 and later)' : notRead(w) };
    const v = (Array.isArray(w.data) ? w.data : []).map((a) => ({ name: panelLine(a.name), domain: panelLine(a.domain), health: panelLine(a.health || a.status), runtime: panelLine(a.runtime) }));
    return { value: v, text: v.length ? `${v.length}: ${v.slice(0, 3).map((a) => `${a.name} (${a.health || 'state not told'})${a.domain ? ` at ${a.domain}` : ''}`).join('; ')}` : 'none' };
  } },
];
export const ROW_IDS = ROWS.map((r) => r.id);

/** One read; a refused token or a broken line ends the look (they are the same for every row), the rest is a row's. */
async function read(link, id, params, o) {
  try {
    return await callOp(link, id, params, o);
  } catch (e) {
    if (['token-refused', 'certificate', 'certificate-changed', 'not-found', 'refused', 'timeout', 'not-https', 'no-key'].includes(e.code)) throw e;
    return { ok: false, data: null, errors: [panelLine(e.message)], warnings: [] };
  }
}

/**
 * The look at a cPanel account: link (cPanel, or WHM with `as` the account), `domain` to look at one of its domains.
 * → { rows: [{ id, title, ok, value, text }] }. `now` for the tests.
 */
export async function lookAccount(link, token, { domain = null, as = null, ca, timeoutMs, now = Date.now() } = {}) {
  const o = { token, as, ca, timeoutMs };
  const ids = [...new Set(ROWS.flatMap((r) => r.ops))];
  const answers = Object.fromEntries((await pool(ids.map((id) => () => read(link, id, {}, o)))).map((r, i) => [ids[i], r]));
  const doms = answers.domains;
  if (domain && doms.ok) {
    const all = [doms.data?.main_domain, ...(doms.data?.addon_domains || []), ...(doms.data?.sub_domains || []), ...(doms.data?.parked_domains || [])].map(String);
    if (!all.includes(domain)) throw new HostError(`${domain} is not a domain of this account: its domains are ${list(all.map(panelLine), 5) || 'none'}`, 'not-here');
  }
  const rows = ROWS.map((r) => {
    const got = r.ops.map((id) => answers[id]);
    const ok = r.partial ? got.some((g) => g.ok) : got.every((g) => g.ok);
    if (!ok) return { id: r.id, title: r.title, ok: false, value: null, text: notRead(got.find((g) => !g.ok)) };
    return { id: r.id, title: r.title, ok: true, ...r.make(got, domain, now) };
  });
  return { rows };
}

/** WHM's accounts (listaccts), each as { user, domain, diskUsed, diskLimit, suspended, plan }. */
export async function whmAccounts(link, token, o = {}) {
  const r = await callOp(link, 'accounts', {}, { token, ...o });
  if (!r.ok) throw new HostError(`WHM did not list its accounts: ${r.errors[0] || 'it did not say why'}`, 'panel-error');
  return (Array.isArray(r.data?.acct) ? r.data.acct : []).map((a) => ({
    user: panelLine(a.user), domain: panelLine(a.domain), diskUsed: panelLine(a.diskused), diskLimit: panelLine(a.disklimit) || 'unlimited',
    suspended: Number(a.suspended) === 1, plan: panelLine(a.plan),
  })).filter((a) => a.user);
}

/** The look at a WHM server: its name and version, and its accounts. → { rows, accounts }. */
export async function lookServer(link, token, { ca, timeoutMs } = {}) {
  const o = { token, ca, timeoutMs };
  const [v, h] = await Promise.all(['version', 'hostname'].map((id) => read(link, id, {}, o)));
  const accounts = await whmAccounts(link, token, { ca, timeoutMs });
  const susp = accounts.filter((a) => a.suspended).length;
  return {
    accounts,
    rows: [
      { id: 'server', title: 'Server', ok: v.ok, value: { hostname: h.ok ? panelLine(h.data?.hostname) : null, version: v.ok ? panelLine(v.data?.version) : null },
        text: `${h.ok ? panelLine(h.data?.hostname) : 'name not read'}, ${v.ok ? `cPanel & WHM ${panelLine(v.data?.version)}` : notRead(v)}` },
      { id: 'accounts', title: 'Accounts', ok: true, value: { count: accounts.length, suspended: susp }, text: `${accounts.length}${susp ? `, ${susp} suspended` : ''}` },
    ],
  };
}

/** The account of a WHM server that `what` names (its user name or one of its main domains), or a HostError. */
export async function findAccount(link, token, what, o = {}) {
  const all = await whmAccounts(link, token, o);
  const a = all.find((x) => x.user === what) || all.find((x) => x.domain === String(what).toLowerCase());
  if (!a) throw new HostError(`${what} is no account of this server (by user name or main domain): hoprig host look ${link.name} lists them`, 'not-here');
  return a;
}
