#!/usr/bin/env node
// A stand-in for Claude Code's control requests about connectors, as the real run recorded them (Claude Code 2.1.333,
// tools/connectors-real-run.mjs (5)): mcp_authenticate → { authUrl, … }, mcp_oauth_callback_url (refuses an address
// without code=), then "needs-auth" until mcp_reconnect → "connected"; mcp_clear_auth. A sign-in is kept in a file of
// FAKE_MCP_STORE, as Claude Code keeps it in its own store, so a later process is connected. It notes each request's
// subtype (never a value) in FAKE_MCP_NOTE, and the names of the variables that look like a provider key.
import fs from 'node:fs';
const store = process.env.FAKE_MCP_STORE;
const note = (o) => process.env.FAKE_MCP_NOTE && fs.appendFileSync(process.env.FAKE_MCP_NOTE, `${JSON.stringify(o)}\n`);
const argv = process.argv.slice(2);
const conf = JSON.parse(fs.readFileSync(argv[argv.indexOf('--mcp-config') + 1], 'utf8')).mcpServers;
const name = Object.keys(conf)[0];
let signed = !!(store && fs.existsSync(store));
let waiting = false;
note({ start: true, configDir: process.env.CLAUDE_CONFIG_DIR || null, strict: argv.includes('--strict-mcp-config'), providerVars: ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN'].filter((k) => process.env[k]) });
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const ok = (id, response = {}) => out({ type: 'control_response', response: { subtype: 'success', request_id: id, response } });
const no = (id, error) => out({ type: 'control_response', response: { subtype: 'error', request_id: id, error } });
let buf = '';
process.stdin.on('data', (c) => {
  buf += c;
  for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
    const m = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    if (m.type !== 'control_request') { note({ message: true }); continue; }
    const r = m.request;
    note({ subtype: r.subtype });
    if (r.subtype === 'initialize') ok(m.request_id, {});
    else if (r.subtype === 'mcp_status') ok(m.request_id, { mcpServers: [{ name, status: signed ? 'connected' : 'needs-auth', ...(signed ? { tools: [{ name: 'list_tickets', annotations: {} }, { name: 'read_ticket', annotations: {} }] } : {}) }] });
    else if (r.subtype === 'mcp_authenticate') { waiting = true; ok(m.request_id, { authUrl: 'https://auth.example.com/authorize?client_id=x&state=s1', requiresUserAction: true, callbackExpected: true, redirectScheme: 'localhost', state: 's1', callbackPort: 50123 }); }
    else if (r.subtype === 'mcp_oauth_callback_url') {
      const u = new URL(r.callbackUrl);
      if (!u.searchParams.has('code')) no(m.request_id, 'Invalid callback URL: missing authorization code.');
      else if (!waiting || u.searchParams.get('state') !== 's1') no(m.request_id, 'Callback URL not accepted');
      else { fs.writeFileSync(store, 'signed'); ok(m.request_id); }
    } else if (r.subtype === 'mcp_reconnect') { signed = !!(store && fs.existsSync(store)); ok(m.request_id); }
    else if (r.subtype === 'mcp_clear_auth') { fs.rmSync(store, { force: true }); signed = false; ok(m.request_id); }
    else no(m.request_id, 'not known');
  }
});
process.stdin.on('end', () => process.exit(0));
