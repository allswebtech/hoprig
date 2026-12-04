// A stand-in provider that speaks Claude's Messages API as a stream (message_start, one text or tool_use block,
// message_stop), for the router's tests and for tools/multiprov-real-run.mjs with the real Claude Code. It records each
// request it gets: method, path, model, the NAMES of the headers and which stand-in key came (by its name in `keys`),
// never a key itself. It answers by `answer(req)`: { text } | { tool: { name, input } } | { status, headers, body }.
// GET /v1/models answers `models` (its list of model ids), as a gateway's own list.
// It listens on 127.0.0.1 only, on the port given or one of the system's.
import http from 'node:http';

let seq = 0;
const sseOf = (model, block, stop) => {
  const id = `msg_standin_${++seq}`;
  const ev = [['message_start', { type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } }]];
  if (block.type === 'text') {
    ev.push(['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }]);
    ev.push(['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: block.text } }]);
  } else {
    ev.push(['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} } }]);
    ev.push(['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } }]);
  }
  ev.push(['content_block_stop', { type: 'content_block_stop', index: 0 }]);
  ev.push(['message_delta', { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } }]);
  ev.push(['message_stop', { type: 'message_stop' }]);
  return ev.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('');
};

/** A limit answer as Claude's API gives it: 429 with the unified reset (epoch seconds). */
export const limitAnswer = (resetS) => ({
  status: 429,
  headers: { 'content-type': 'application/json', 'anthropic-ratelimit-unified-status': 'rejected', 'anthropic-ratelimit-unified-reset': String(resetS), 'retry-after': String(Math.max(1, resetS - Math.floor(Date.now() / 1000))) },
  body: { type: 'error', error: { type: 'rate_limit_error', message: 'This request would exceed your rate limit.' } },
});

/**
 * Start a stand-in. `keys`: { <name>: <stand-in key> } (what x-api-key or the bearer may carry). `answer(r)`: r is
 * { method, path, model, json, agent, headers (names), key }. Resolves { url, port, log, close }.
 */
export async function claudeSse({ name = 'standin', keys = {}, answer = () => ({ text: 'ok' }), port = 0, models = [] } = {}) {
  const log = [];
  const keyOf = (h) => {
    const raw = `${h['x-api-key'] || ''} ${h.authorization || ''}`;
    const hit = Object.entries(keys).filter(([, k]) => k && raw.includes(k)).map(([n]) => n);
    return hit.length ? hit.join('+') : raw.trim() ? 'other' : 'none';
  };
  const srv = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let json = null;
      try {
        json = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        /* not JSON */
      }
      const h = req.headers;
      const r = {
        standin: name, method: req.method, path: req.url.split('?')[0], model: json && typeof json.model === 'string' ? json.model : null,
        agent: typeof h['x-claude-code-agent-id'] === 'string' ? h['x-claude-code-agent-id'] : null,
        agentType: typeof h['x-claude-code-agent-type'] === 'string' ? h['x-claude-code-agent-type'] : null,
        requestClass: typeof h['x-claude-code-request-class'] === 'string' ? h['x-claude-code-request-class'] : null,
        headers: Object.keys(h).sort(), key: keyOf(h), stream: !!(json && json.stream), at: Date.now(),
      };
      if (req.method === 'GET' && r.path === '/v1/models') {
        r.status = 200;
        log.push(r);
        return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: models.map((id) => ({ id, type: 'model' })), has_more: false }));
      }
      let a;
      try {
        a = /\/v1\/messages(\/count_tokens)?$/.test(r.path) && req.method === 'POST' ? answer({ ...r, json }) : { status: 404, body: { type: 'error', error: { type: 'not_found_error', message: 'not found' } } };
      } catch (e) {
        a = { status: 500, body: { type: 'error', error: { type: 'api_error', message: String(e.message) } } };
      }
      r.status = a.status || 200;
      log.push(r);
      if (/count_tokens$/.test(r.path) && !a.status) return void res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":10}');
      if (a.status) return void res.writeHead(a.status, { 'content-type': 'application/json', ...(a.headers || {}) }).end(JSON.stringify(a.body || {}));
      const block = a.tool ? { type: 'tool_use', id: `toolu_standin_${++seq}`, name: a.tool.name, input: a.tool.input || {} } : { type: 'text', text: String(a.text ?? 'ok') };
      const stop = a.tool ? 'tool_use' : 'end_turn';
      const model = r.model || 'standin';
      if (json && json.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        return void res.end(sseOf(model, block, stop));
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: `msg_standin_${++seq}`, type: 'message', role: 'assistant', model, content: [block], stop_reason: stop, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 } }));
    });
  });
  await new Promise((ok, no) => {
    srv.once('error', no);
    srv.listen(port, '127.0.0.1', ok);
  });
  const p = srv.address().port;
  return { url: `http://127.0.0.1:${p}`, port: p, log, close: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(() => r()); }) };
}
