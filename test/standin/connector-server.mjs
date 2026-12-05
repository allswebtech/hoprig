// A stand-in connector: the made-up `tickets` with two tools (list_tickets, read_ticket), for the connectors' tests
// and for tools/connectors-real-run.mjs with the real Claude Code. Two ways, as a connector comes:
//   node connector-server.mjs --stdio [--note <file>]          a program on stdio (one JSON-RPC message per line)
//   startAddress({ key, note }) → { url, port, notes, close }  an address (POST /mcp, JSON answers) that wants
//                                                              "Authorization: Bearer <key>" when a key is given
//   startAddress({ oauth: true })                              the same address behind a made-up sign-in of its own
//     on loopback: 401 naming its metadata, a client registration, a sign-in page (/authorize) whose "Allow" link
//     (/authorize/allow) sends the browser to the client's redirect address with ?code=&state=, a token exchange with
//     PKCE; the address then takes the token it gave. `signedOut()` forgets every token (the service's own sign-out).
// It notes what it was sent: the method, the tool's name, whether a key came and whether it was the right one; never
// a value of a key or of an argument. A note is one JSON line, appended to `note` (a file) when one is given.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';

export const TOOLS = [
  { name: 'list_tickets', description: 'List the open tickets.', inputSchema: { type: 'object', properties: {} } },
  { name: 'read_ticket', description: 'Read one ticket.', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
];
const TICKETS = [{ id: 'T-1', title: 'The login page is slow' }, { id: 'T-2', title: 'A typo on the help page' }];

/** One JSON-RPC message in → its answer, or null for a notification. */
export function answer(msg) {
  const ok = (result) => ({ jsonrpc: '2.0', id: msg.id, result });
  if (msg.id === undefined || msg.id === null) return null;
  if (msg.method === 'initialize') return ok({ protocolVersion: (msg.params && msg.params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'tickets', version: '1.4.2' } });
  if (msg.method === 'tools/list') return ok({ tools: TOOLS });
  if (msg.method === 'ping') return ok({});
  if (msg.method === 'tools/call') {
    const name = msg.params && msg.params.name;
    if (name === 'list_tickets') return ok({ content: [{ type: 'text', text: TICKETS.map((t) => `${t.id}: ${t.title}`).join('\n') }] });
    if (name === 'read_ticket') {
      const t = TICKETS.find((x) => x.id === (msg.params.arguments || {}).id);
      return ok({ content: [{ type: 'text', text: t ? `${t.id}: ${t.title}` : 'no such ticket' }], isError: !t });
    }
  }
  return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'not known' } };
}

const noteOf = (msg, extra = {}) => ({ at: Date.now(), method: msg.method || null, tool: msg.method === 'tools/call' && msg.params ? String(msg.params.name) : null, ...extra });

/** The address way: resolves when it listens on 127.0.0.1. `key`: the bearer it wants (none: it takes any request). */
export function startAddress({ key = null, note = null, port = 0, oauth = false } = {}) {
  const notes = [];
  const keep = (n) => {
    notes.push(n);
    if (note) fs.appendFileSync(note, `${JSON.stringify(n)}\n`);
  };
  const tokens = new Set(); // the sign-in's tokens it gave
  const codes = new Map(); // code → { challenge, redirect }
  let origin = '';
  const json = (res, status, body, headers = {}) => res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
  const signin = (req, res, body) => {
    const u = new URL(req.url, origin);
    const meta = { issuer: origin, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, registration_endpoint: `${origin}/register`, response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'] };
    if (req.method === 'GET' && u.pathname.startsWith('/.well-known/oauth-protected-resource')) return json(res, 200, { resource: `${origin}/mcp`, authorization_servers: [origin] }), true;
    if (req.method === 'GET' && (u.pathname.startsWith('/.well-known/oauth-authorization-server') || u.pathname.startsWith('/.well-known/openid-configuration'))) return json(res, 200, meta), true;
    if (req.method === 'POST' && u.pathname === '/register') {
      let b = {};
      try {
        b = JSON.parse(body);
      } catch {
        /* none */
      }
      return json(res, 201, { ...b, client_id: 'standin-client', token_endpoint_auth_method: 'none' }), true;
    }
    if (req.method === 'GET' && u.pathname === '/authorize') {
      res.writeHead(200, { 'content-type': 'text/html' }).end(`<p>Sign in to tickets</p><a id="allow" href="/authorize/allow${u.search}">Allow</a>`);
      return true;
    }
    if (req.method === 'GET' && u.pathname === '/authorize/allow') {
      const code = crypto.randomBytes(12).toString('hex');
      codes.set(code, { challenge: u.searchParams.get('code_challenge'), redirect: u.searchParams.get('redirect_uri') });
      const to = new URL(u.searchParams.get('redirect_uri'));
      to.searchParams.set('code', code);
      if (u.searchParams.get('state')) to.searchParams.set('state', u.searchParams.get('state'));
      res.writeHead(302, { location: to.href }).end();
      return true;
    }
    if (req.method === 'POST' && u.pathname === '/token') {
      const f = new URLSearchParams(body);
      const give = () => {
        const t = crypto.randomBytes(16).toString('hex');
        tokens.add(t);
        return json(res, 200, { access_token: t, token_type: 'Bearer', expires_in: 3600, refresh_token: crypto.randomBytes(16).toString('hex') });
      };
      if (f.get('grant_type') === 'refresh_token') return give(), true;
      const c = codes.get(f.get('code') || '');
      const proof = c && crypto.createHash('sha256').update(f.get('code_verifier') || '').digest('base64url') === c.challenge;
      if (!proof) return json(res, 400, { error: 'invalid_grant' }), true;
      codes.delete(f.get('code'));
      return give(), true;
    }
    return false;
  };
  const server = http.createServer((req, res) => {
    const auth = String(req.headers.authorization || '');
    const came = auth.startsWith('Bearer ');
    const right = oauth ? came && tokens.has(auth.slice(7)) : !!key && auth === `Bearer ${key}`;
    if (oauth && !req.url.startsWith('/mcp')) {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        keep({ at: Date.now(), method: `${req.method} ${req.url.split('?')[0]}`, key: false, right: false });
        if (!signin(req, res, body)) res.writeHead(404).end();
      });
      return;
    }
    if (req.method !== 'POST' || !req.url.startsWith('/mcp')) {
      keep({ at: Date.now(), method: `${req.method} ${req.url.split('?')[0]}`, key: came, right });
      res.writeHead(405).end();
      return;
    }
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      let msg = {};
      try {
        msg = JSON.parse(body);
      } catch {
        /* answered below */
      }
      keep(noteOf(msg, { key: came, right }));
      if (oauth && !right) {
        json(res, 401, { error: 'unauthorized' }, { 'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"` });
        return;
      }
      if (key && !right) {
        res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      const a = answer(msg);
      if (!a) {
        res.writeHead(202).end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'standin-session' }).end(JSON.stringify(a));
    });
  });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const p = server.address().port;
      origin = `http://127.0.0.1:${p}`;
      resolve({ url: `${origin}/mcp`, port: p, notes, signedOut: () => tokens.clear(), close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }) });
    });
  });
}

/** The program way: JSON-RPC on stdin and stdout, one message per line. */
function runStdio(note) {
  // The names of the variables that look like a key it was started with (never a value): a key reaches it, or not.
  const envKeys = Object.keys(process.env).filter((k) => /KEY|TOKEN|SECRET/.test(k)).sort();
  if (note) fs.appendFileSync(note, `${JSON.stringify({ at: Date.now(), method: 'start', pid: process.pid, envKeys })}\n`);
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => {
    buf += d;
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (note) fs.appendFileSync(note, `${JSON.stringify(noteOf(msg))}\n`);
      const a = answer(msg);
      if (a) process.stdout.write(`${JSON.stringify(a)}\n`);
    }
  });
  process.stdin.on('end', () => process.exit(0));
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href && process.argv.includes('--stdio')) {
  const i = process.argv.indexOf('--note');
  runStdio(i > 0 ? process.argv[i + 1] : null);
}
