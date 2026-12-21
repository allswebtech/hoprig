// A stand-in SixPanel for Hoprig's panel link (HG6), with no network: a `fetch` of its own that answers the two doors
// Hoprig calls, as SixPanel 1.6.0 draws them (lane SX7's panel/routes/ai.js and lib/ai/pair.js):
//   POST <panel>/mcp/pair            the code as "Authorization: Bearer <code>", a code it holds, once: 200 { token,
//                                    url, name, permission, approval, projects, makes, compact, expiresAt }; a wrong
//                                    or used code: the gate's bare 404; the sixth wrong try: 429 here (the panel
//                                    locks the address; Hoprig says to wait)
//   POST <panel>/mcp                 MCP with "Authorization: Bearer <token>": initialize, tools/list (find_tools,
//                                    list_projects), tools/call list_projects → its websites, as list_projects answers
// It notes what it was sent (the door, the method, the tool, whether the token was right), never a code's or a key's
// value. `panelStandin(o)`: o = { origin, codes: [code], token, expires, projects, makes, permission, websites,
// fenced, down, copies (what test_copy list answers: its copies of the project asked) } →
// { fetch, notes, codes }.
export function panelStandin(o = {}) {
  const origin = o.origin || 'https://panel.example.com';
  const codes = new Set(o.codes || []);
  const notes = [];
  let wrong = 0;
  const json = (status, v, headers = {}) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json', ...headers } });
  const websites = o.websites || [];
  async function answer(url, init = {}) {
    if (o.down) throw new TypeError('fetch failed');
    const u = new URL(url);
    if (u.origin !== origin) throw new TypeError('fetch failed');
    if (init.redirect !== 'manual') notes.push({ door: u.pathname, redirect: init.redirect || 'follow' });
    const body = typeof init.body === 'string' && init.body ? JSON.parse(init.body) : {};
    const bearer = (/^Bearer\s+(\S+)$/i.exec(String((init.headers || {}).authorization || (init.headers || {}).Authorization || '')) || [])[1] || '';
    if (u.pathname === '/mcp/pair' && init.method === 'POST') {
      const ok = codes.has(bearer);
      notes.push({ door: 'pair', ok, inBody: JSON.stringify(body) !== '{}' });
      if (!ok) return ++wrong > 5 ? json(429, { error: 'too many tries' }) : new Response('', { status: 404 });
      codes.delete(bearer); // one use
      return json(200, { token: o.token, url: `${origin}/mcp`, name: 'Hoprig', permission: o.permission || 'operate', approval: true, projects: o.projects || [], makes: o.makes === true, compact: true, expiresAt: o.expires });
    }
    if (u.pathname === '/mcp' && init.method === 'POST') {
      const right = bearer === o.token;
      notes.push({ door: 'mcp', method: body.method, tool: body.params && body.params.name, ...(body.params && body.params.name === 'test_copy' ? { args: body.params.arguments } : {}), right });
      if (!right) return new Response('', { status: 404 }); // the panel's gate: a bare 404 for a wrong token
      if (body.id === undefined) return new Response('', { status: 202 });
      if (body.method === 'initialize') return json(200, { jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'sixpanel', version: '1.6.0' } } });
      if (body.method === 'tools/list') return json(200, { jsonrpc: '2.0', id: body.id, result: { tools: [{ name: 'find_tools', description: 'Find tools.' }, { name: 'list_projects', description: 'Every project on this server.' }] } });
      if (body.method === 'tools/call' && body.params && body.params.name === 'list_projects') {
        const text = JSON.stringify({ sixammart: [], websites });
        return json(200, { jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: o.fenced ? `<untrusted source="panel">${text}</untrusted>` : text }] } });
      }
      if (body.method === 'tools/call' && body.params && body.params.name === 'test_copy' && o.copies && (body.params.arguments || {}).action === 'list') {
        const of = (body.params.arguments || {}).project;
        const mine = o.copies.filter((c) => !of || c.copyOf === of);
        return json(200, { jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: JSON.stringify({ copiesOf: of, count: mine.length, copies: mine }) }] } });
      }
      if (body.method === 'tools/call') return json(200, { jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: 'Error: there is no tool here' }], isError: true } });
      return json(200, { jsonrpc: '2.0', id: body.id, error: { code: -32601, message: 'no such method' } });
    }
    return new Response('', { status: 404 });
  }
  return { fetch: answer, notes, codes };
}
