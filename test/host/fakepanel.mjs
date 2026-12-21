// A made-up cPanel and WHM on 127.0.0.1 for the tests of src/host: HTTPS with a throwaway certificate (self-signed,
// or from a throwaway authority the test trusts), answering each operation of the slice with the example of cPanel's
// own spec (test/host/fixtures, made by tools/host-ops.mjs) in the shape the panel answers. No real panel is touched.
// A change comes as a POST whose form body holds its values (src/host/ops.mjs); an answer given as a function is asked
// with the call's values and the operation's id, so a test can keep a panel's state (backups that grow, a crontab).
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCert } from '../machines/certs.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const fixtures = (panel) => JSON.parse(fs.readFileSync(path.join(here, 'fixtures', `${panel}.json`), 'utf8')).examples;
const opsOf = (panel) => JSON.parse(fs.readFileSync(path.join(here, '../../src/host/ops', `${panel}.json`), 'utf8')).ops;

// A token written as two joined strings: no value in the shape of a key stands in the tests.
export const TOKEN = ['TESTTOKEN', 'NOTREAL0001'].join('');

/**
 * Start one: { panel: 'cpanel' | 'whm', user, token, trusted (a certificate from the authority it returns as `ca`),
 * answers: { opId: data } over the examples, fail: { opId: errors[] }, password (Basic login for make-token) }.
 * → { port, ca, fingerprint, requests: [{ method, path, query, form, inAddress, auth }], close() }.
 */
export async function startPanel({ panel = 'cpanel', user = 'bob', token = TOKEN, trusted = false, answers = {}, fail = {}, password = null, status = null, html = false, dns = ['localhost'], ips = ['127.0.0.1'] } = {}) {
  const authority = trusted ? makeCert({ cn: 'Test Authority', ca: true }) : null;
  const leaf = makeCert({ cn: 'panel.test', issuer: authority, dns, ips });
  const ex = { ...fixtures('cpanel'), ...(panel === 'whm' ? fixtures('whm') : {}), ...answers };
  const cp = opsOf('cpanel');
  const byCall = (ops, call) => Object.entries(ops).find(([, o]) => o.call === call)?.[0];
  const requests = [];
  const scheme = panel === 'whm' ? 'whm' : 'cpanel';
  const srv = https.createServer({ key: leaf.keyPem, cert: leaf.cert }, async (req, res) => {
    const u = new URL(req.url, 'https://x');
    const parts = [];
    for await (const c of req) parts.push(c);
    const form = req.method === 'POST' ? Object.fromEntries(new URLSearchParams(Buffer.concat(parts).toString('utf8'))) : {};
    for (const [k, v] of Object.entries(form)) u.searchParams.set(k, v);
    requests.push({ method: req.method, path: u.pathname, query: Object.fromEntries(u.searchParams), form, inAddress: req.url, auth: req.headers.authorization || null });
    const values = Object.fromEntries(u.searchParams);
    const data = (id) => (typeof ex[id] === 'function' ? ex[id](values, id) : ex[id]);
    const json = (code, body) => {
      res.writeHead(code, { 'Content-Type': 'application/json', Server: 'cpsrvd/11.140.0.5' });
      res.end(JSON.stringify(body));
    };
    if (u.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html', Server: 'cpsrvd/11.140.0.5' });
      return res.end(`<html><head><title>${panel === 'whm' ? 'WHM Login' : 'cPanel Login'}</title></head></html>`);
    }
    const auth = req.headers.authorization || '';
    const basic = password && auth === `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
    if (auth !== `${scheme} ${user}:${token}` && !basic) {
      res.writeHead(401, { 'Content-Type': 'text/html' });
      return res.end('<html>Access denied</html>');
    }
    if (status) return json(status, {});
    if (html) {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end('<html>login</html>');
    }
    const uapi = (id) => (fail[id] ? { status: 0, data: null, errors: fail[id], messages: null, warnings: null, metadata: {} }
      : { status: 1, data: data(id), errors: null, messages: null, warnings: null, metadata: {} });
    const api2 = (id) => ({ cpanelresult: fail[id] ? { data: [], error: fail[id][0], event: { result: 0 } } : { data: data(id), event: { result: 1 } } });
    const m = /^\/execute\/(\w+)\/(\w+)$/.exec(u.pathname);
    if (m && panel === 'cpanel') {
      const id = byCall(cp, `${m[1]}/${m[2]}`);
      return id ? json(200, uapi(id)) : json(200, { status: 0, errors: ['Failed to load module'], data: null });
    }
    if (u.pathname === '/json-api/cpanel' && u.searchParams.get('cpanel_jsonapi_apiversion') === '2') {
      const id = byCall(cp, `api2:${u.searchParams.get('cpanel_jsonapi_module')}/${u.searchParams.get('cpanel_jsonapi_func')}`);
      return json(200, id ? api2(id) : { cpanelresult: { error: 'unknown', event: { result: 0 } } });
    }
    const w = /^\/json-api\/(\w+)$/.exec(u.pathname);
    if (w && panel === 'whm') {
      if (w[1] === 'uapi_cpanel') {
        const id = byCall(cp, `${u.searchParams.get('cpanel.module')}/${u.searchParams.get('cpanel.function')}`);
        return json(200, { data: { uapi: uapi(id) }, metadata: { command: 'uapi_cpanel', result: 1, reason: 'OK', version: 1 } });
      }
      const id = byCall(opsOf('whm'), w[1]);
      if (!id) return json(200, { metadata: { result: 0, reason: 'Unknown app requested' } });
      if (fail[id]) return json(200, { metadata: { command: w[1], result: 0, reason: fail[id][0], version: 1 } });
      return json(200, { data: data(id), metadata: { command: w[1], result: 1, reason: 'OK', version: 1 } });
    }
    json(404, {});
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return {
    port: srv.address().port, ca: authority?.cert || null, fingerprint: leaf.x509.fingerprint256, requests,
    close: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r); }),
  };
}
