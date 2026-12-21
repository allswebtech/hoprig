// What answers at an address: cPanel, WHM or neither (no token sent), and what a token may do there.
//
// Without a token: the certificate is read and the panel's front page asked for, with no key. cPanel and WHM are
// served by cPanel's own web server, which names itself cpsrvd (assumed from its long-known answers; not in the spec),
// and their sign-in pages are titled "cPanel Login" and "WHM Login"; the port tells the rest (cPanel 2083, WHM 2087).
// With a token: a call that only that panel answers proves it (cPanel Variables/get_user_information, WHM version).
import { HostError, PORTS, get, readCertificate } from './client.mjs';
import { callOp } from './ops.mjs';
import { tokenKind, whmKind } from './token.mjs';

const WHM_PORTS = new Set([2086, 2087]);
const CPANEL_PORTS = new Set([2082, 2083]);

/** The kind of panel from its front page and its port: 'cpanel' | 'whm' | 'neither'. */
export function kindOfPage({ server = '', body = '' }, port) {
  const title = (/<title>([^<]{0,200})<\/title>/i.exec(body) || [])[1] || '';
  if (/\bWHM\b/.test(title)) return 'whm';
  if (/cPanel/i.test(title)) return 'cpanel';
  if (/^cpsrvd\b/i.test(server)) return WHM_PORTS.has(port) ? 'whm' : 'cpanel';
  if (CPANEL_PORTS.has(port) && /cpanel/i.test(body.slice(0, 20_000))) return 'cpanel';
  return 'neither';
}

/**
 * Who answers at { host, port } (port null: cPanel's and WHM's own ports are both tried). Nothing secret is sent.
 * → { host, found: [{ kind, port, server, cert }], tried: [{ port, error }] }; throws the first port's HostError when
 * none answers at all.
 */
export async function probeAddress({ host, port }, { ca, timeoutMs } = {}) {
  const ports = port ? [port] : [PORTS.cpanel, PORTS.whm];
  const found = [];
  const tried = [];
  await Promise.all(ports.map(async (p) => {
    try {
      const cert = await readCertificate({ host, port: p }, { ca, timeoutMs });
      // The front page is read even under a certificate not yet confirmed: no key goes with it.
      const res = await get({ host, port: p, pin: cert.fingerprint }, '/', { ca, timeoutMs, maxBytes: 512 * 1024 }).catch(() => null);
      const server = String(res?.headers?.server || '').slice(0, 80);
      found.push({ kind: res ? kindOfPage({ server, body: res.body }, p) : 'neither', port: p, server, cert });
    } catch (e) {
      tried.push({ port: p, error: e });
    }
  }));
  found.sort((a, b) => a.port - b.port);
  if (!found.length) throw tried.sort((a, b) => a.port - b.port)[0].error;
  return { host, found, tried };
}

/**
 * What the link's token reaches: proves the panel and reads the token's kind and the account.
 * → { panel, account: { user, domain }, token: tokenKind's result, shell, webapps, version }.
 */
export async function probeToken(link, token, { ca, timeoutMs, tokenName = null } = {}) {
  const o = { token, ca, timeoutMs };
  if (link.panel === 'cpanel') {
    const user = await callOp(link, 'user', {}, o);
    if (!user.ok) throw new HostError(`cPanel did not answer as an account would${user.errors[0] ? `: ${user.errors[0]}` : ''}`, 'not-panel');
    const [list, shell, webapps] = await Promise.all(['token-list', 'shell', 'webapp-feature'].map((id) => callOp(link, id, {}, o).catch(() => ({ ok: false }))));
    return {
      panel: 'cpanel', account: { user: String(user.data?.user || link.user), domain: String(user.data?.domain || '') },
      token: list.ok ? tokenKind(list.data, tokenName) : { kind: 'unknown', name: tokenName || '', expires: null, features: [] },
      shell: shell.ok ? Boolean(shell.data?.has_terminal_access) : null, webapps: webapps.ok ? Number(webapps.data?.has_feature) === 1 : null, version: '',
    };
  }
  const v = await callOp(link, 'version', {}, o);
  if (!v.ok) throw new HostError(`WHM did not answer${v.errors[0] ? `: ${v.errors[0]}` : ''}`, 'not-panel');
  const [privs, list] = await Promise.all(['privileges', 'token-list'].map((id) => callOp(link, id, {}, o).catch(() => ({ ok: false }))));
  return {
    panel: 'whm', account: { user: link.user, domain: '' },
    token: whmKind(privs.ok ? privs.data?.privileges : null, list.ok ? list.data?.tokens : null, tokenName), shell: null, webapps: null,
    version: String(v.data?.version || ''),
  };
}
