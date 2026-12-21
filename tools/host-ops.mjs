#!/usr/bin/env node
// The operations of `hoprig host` as data, made from cPanel's own OpenAPI files (src/host/ops/*.json), and the
// answers the tests play (test/host/fixtures/*.json), made from the examples in the same files.
//
//   curl -o <empty folder>/cpanel.openapi.json https://api.docs.cpanel.net/_spec/specifications/cpanel.openapi.json
//   curl -o <empty folder>/whm.openapi.json https://api.docs.cpanel.net/_spec/specifications/whm.openapi.json
//   node tools/host-ops.mjs <that folder>
//
// Only the slice below is written: an operation enters by its line here, never the whole file. A `read` line must be
// one the spec marks read-only (`x-readonly: true`), or one it leaves unmarked, said as `marked: false` in the data; a
// line the spec marks as a change is refused as `read`, and a `change` line must be one the spec marks as a change. The
// change operations run only from src/host/change.mjs, after the owner's yes on a card; nothing that reads (src/host/ops.mjs
// callOp with its default kinds) calls them. The spec files themselves are not kept in the repo: their address, version
// and sha256 are written into the data.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SOURCES = {
  cpanel: 'https://api.docs.cpanel.net/_spec/specifications/cpanel.openapi.json',
  whm: 'https://api.docs.cpanel.net/_spec/specifications/whm.openapi.json',
};

// id: [path in the spec, kind, fixed query values]. kinds: read (what a look runs), link (only the link step calls
// it: it makes a token), through (WHM runs a cPanel function as an account; only reads are sent through it), change
// (an act of src/host/change.mjs, sent only after the owner's yes).
export const SLICE = {
  cpanel: {
    'token-list': ['/Tokens/list', 'read'],
    user: ['/Variables/get_user_information', 'read'],
    features: ['/Features/list_features', 'read'],
    shell: ['/SSH/get_shell', 'read'],
    domains: ['/DomainInfo/list_domains', 'read'],
    docroots: ['/DomainInfo/domains_data', 'read'],
    disk: ['/Quota/get_quota_info', 'read'],
    bandwidth: ['/Stats/get_bandwidth', 'read'],
    usage: ['/ResourceUsage/get_usages', 'read'],
    mysql: ['/Mysql/list_databases', 'read'],
    postgres: ['/Postgresql/list_databases', 'read'],
    'email-count': ['/Email/count_pops', 'read'],
    ssl: ['/SSL/installed_hosts', 'read'],
    'autossl-problems': ['/SSL/get_autossl_problems', 'read'],
    php: ['/LangPHP/php_get_vhost_versions', 'read'],
    backups: ['/Backup/list_backups', 'read'],
    'webapp-feature': ['/WebApp/has_feature', 'read'],
    webapps: ['/WebApp/list', 'read'],
    'make-token': ['/Tokens/create_full_access', 'link'],
    'php-installed': ['/LangPHP/php_get_installed_versions', 'read'],
    'db-users': ['/Mysql/list_users', 'read'],
    'add-subdomain': ['/SubDomain/addsubdomain', 'change'],
    'add-addon': ['/AddonDomain/addaddondomain', 'change'],
    docroot: ['/SubDomain/changedocroot', 'change'],
    'php-set': ['/LangPHP/php_set_vhost_versions', 'change'],
    autossl: ['/SSL/start_autossl_check', 'change'],
    'db-create': ['/Mysql/create_database', 'change'],
    'db-user': ['/Mysql/create_user', 'change'],
    'db-grant': ['/Mysql/set_privileges_on_database', 'change'],
    'db-reset': ['/Mysql/set_password', 'change'],
    backup: ['/Backup/fullbackup_to_homedir', 'change', { homedir: 'include' }],
    'git-create': ['/VersionControl/create', 'change', { type: 'git' }],
    'git-update': ['/VersionControl/update', 'change'],
    'git-deploy': ['/VersionControlDeployment/create', 'change'],
  },
  whm: {
    version: ['/version', 'read'],
    privileges: ['/myprivs', 'read'],
    hostname: ['/gethostname', 'read'],
    accounts: ['/listaccts', 'read', { want: 'user,domain,diskused,disklimit,suspended,plan,email' }],
    account: ['/accountsummary', 'read'],
    bandwidth: ['/showbw', 'read'],
    'token-list': ['/api_token_list', 'read'],
    uapi: ['/uapi_cpanel', 'through'],
    api2: ['/cpanel', 'through'],
    'make-account': ['/createacct', 'change'],
    'remove-account': ['/removeacct', 'change'],
  },
};

// UAPI has no Cron module (no path of the 740 names cron). Its crontab is read and changed through cPanel API 2, which is
// not in the OpenAPI files: these entries are written by hand, and their parameters and answers are assumed from API 2's
// usual ones (remove_line takes the line's linekey as listcron gives it, in `line`).
const HAND = {
  cpanel: {
    cron: {
      call: 'api2:Cron/listcron', kind: 'read', marked: false, title: 'Return cron jobs (cPanel API 2: UAPI has no Cron module)',
      since: 'cPanel API 2', params: {}, fields: ['command', 'minute', 'hour', 'day', 'month', 'weekday', 'linekey', 'count'],
      example: [{ command: 'php /home/example/public_html/cron.php', minute: '0', hour: '*', day: '*', month: '*', weekday: '*', linekey: '1', count: 1 }],
    },
    'cron-add': {
      call: 'api2:Cron/add_line', kind: 'change', marked: false, title: 'Add a cron job (cPanel API 2)', since: 'cPanel API 2',
      params: Object.fromEntries(['command', 'minute', 'hour', 'day', 'month', 'weekday'].map((k) => [k, { type: 'string', required: true, maxLength: k === 'command' ? 1000 : 40 }])),
      fields: ['linekey', 'status', 'statusmsg'], example: [{ linekey: '2', status: 1, statusmsg: 'crontab installed' }],
    },
    'cron-remove': {
      call: 'api2:Cron/remove_line', kind: 'change', marked: false, title: 'Remove a cron job (cPanel API 2)', since: 'cPanel API 2',
      params: { line: { type: 'string', required: true, maxLength: 64 } }, fields: ['status', 'statusmsg'], example: [{ status: 1, statusmsg: 'crontab installed' }],
    },
  },
};

function resolver(spec) {
  const at = (ref) => ref.replace(/^#\//, '').split('/').reduce((o, k) => (o ? o[k.replace(/~1/g, '/').replace(/~0/g, '~')] : undefined), spec);
  const deref = (s, seen = new Set()) => {
    if (!s || typeof s !== 'object' || !s.$ref) return s;
    if (seen.has(s.$ref)) return {};
    seen.add(s.$ref);
    return deref(at(s.$ref), seen);
  };
  return deref;
}

// A long run of letters and digits (a modulus, a certificate, an id made of hashes) is kept out of the repo: it has
// the shape of a key, whatever it is.
const keyShaped = (v) => typeof v === 'string' && (/[A-Za-z0-9+/=_-]{32,}/.test(v) || v.includes('-----BEGIN'));
const scrub = (v) => (keyShaped(v) ? 'example-long-value' : Array.isArray(v) ? v.map(scrub)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrub(x)])) : v);

/** An example value for `schema`, from the spec's own examples; a value the spec marks sensitive is never copied. */
export function exampleOf(schema, deref = (s) => s, depth = 0) {
  const s = deref(schema);
  if (!s || typeof s !== 'object' || depth > 12) return null;
  if (s['x-sensitive']) return 'example-sensitive-value';
  if (depth === 0) return scrub(exampleOf(s, deref, 1));
  if (s.allOf) return Object.assign({}, ...s.allOf.map((p) => exampleOf(p, deref, depth + 1)).filter((v) => v && typeof v === 'object'));
  if (s.oneOf || s.anyOf) return exampleOf((s.oneOf || s.anyOf)[0], deref, depth + 1);
  if (s.type === 'array' || (s.items && !s.properties)) return s.example !== undefined && !s.items?.properties ? s.example : s.items ? [exampleOf(s.items, deref, depth + 1)] : [];
  if (s.properties) return Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, exampleOf(v, deref, depth + 1)]));
  if (s.example !== undefined) return s.example;
  if (s.type === 'object') return {};
  return { integer: 0, number: 0, boolean: false, string: '' }[s.type] ?? null;
}

/** The answer's `data` schema of one operation: UAPI keeps it in result.data, WHM API 1 in data. */
function dataSchema(op, panel, deref) {
  const s = deref(op.responses?.['200']?.content?.['application/json']?.schema);
  return deref(panel === 'whm' ? s?.properties?.data : deref(s?.properties?.result)?.properties?.data) || null;
}

function fieldsOf(schema, deref) {
  let s = deref(schema);
  while (s && (s.oneOf || s.anyOf)) s = deref((s.oneOf || s.anyOf)[0]);
  if (!s) return [];
  const obj = s.type === 'array' || s.items ? deref(s.items) : s;
  return obj?.properties ? Object.keys(obj.properties) : [];
}

function paramsOf(op, deref) {
  const out = {};
  for (const raw of op.parameters || []) {
    const p = deref(raw);
    if (!p || p.in !== 'query' || !/^[A-Za-z0-9_.-]+$/.test(p.name || '')) continue;
    const s = deref(p.schema) || {};
    out[p.name] = { type: s.type || 'string', required: p.required === true, ...(s.enum ? { enum: s.enum } : {}), ...(s.maxLength ? { maxLength: s.maxLength } : {}) };
  }
  return out;
}

/** The data of one panel's slice from its spec: { ops, examples }. Throws on a line the spec does not back. */
export function buildOps(spec, panel, slice = SLICE[panel]) {
  const deref = resolver(spec);
  const ops = {};
  const examples = {};
  for (const [id, [p, kind, fixed]] of Object.entries(slice)) {
    const op = spec.paths?.[p]?.get || spec.paths?.[p]?.post;
    if (!op) throw new Error(`${panel} ${id}: ${p} is not in the spec`);
    const ro = op['x-readonly'];
    if (kind === 'read' && ro === false) throw new Error(`${panel} ${id}: ${p} is marked as a change in the spec, not a read`);
    if (kind === 'change' && ro !== false) throw new Error(`${panel} ${id}: ${p} is not marked as a change in the spec`);
    if (op['x-cpanel-internal-only']) throw new Error(`${panel} ${id}: ${p} is internal only`);
    // A change is sent as a POST with its values in the body (UAPI and WHM API 1 take both): a password never stands in
    // an address, which a panel's access log keeps.
    const method = kind === 'change' || !spec.paths[p].get ? 'POST' : 'GET';
    const data = dataSchema(op, panel, deref);
    ops[id] = {
      call: p.slice(1), method, kind, marked: ro === true || ro === false, title: op.summary || '', since: op['x-cpanel-available-version'] || '',
      params: paramsOf(op, deref), ...(fixed ? { fixed } : {}), fields: fieldsOf(data, deref),
    };
    examples[id] = exampleOf(data, deref);
  }
  for (const [id, h] of Object.entries(HAND[panel] || {})) {
    const { example, ...op } = h;
    ops[id] = { method: op.kind === 'change' ? 'POST' : 'GET', ...op };
    examples[id] = example;
  }
  return { ops, examples };
}

function main(folder) {
  if (!folder) {
    console.error('usage: node tools/host-ops.mjs <folder with cpanel.openapi.json and whm.openapi.json>');
    return 2;
  }
  for (const panel of Object.keys(SLICE)) {
    const raw = fs.readFileSync(path.join(folder, `${panel}.openapi.json`));
    const spec = JSON.parse(raw);
    const { ops, examples } = buildOps(spec, panel);
    const head = { panel, spec: { source: SOURCES[panel], version: spec.info?.version || '', sha256: crypto.createHash('sha256').update(raw).digest('hex') } };
    const write = (file, body) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `${JSON.stringify(body, null, 1)}\n`);
    };
    write(path.join(ROOT, 'src/host/ops', `${panel}.json`), { ...head, ops });
    write(path.join(ROOT, 'test/host/fixtures', `${panel}.json`), { ...head, examples });
    console.log(`${panel}: ${Object.keys(ops).length} operations from spec ${head.spec.version}`);
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv[2]);
