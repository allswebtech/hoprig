// A fake of Meta's Graph API for one made-up WhatsApp Cloud API number, on 127.0.0.1 (port 0 unless one is asked for
// from the API tests' range 8465 to 8471). It answers what Desk's Graph client calls, checks the token and the appsecret_proof
// on every call the way Meta does, and records each call without its token. Nothing leaves the computer.
//
//   const g = await fakeGraph();            // g.base: http://127.0.0.1:<port>
//   g.failNext(/\/messages$/, { status: 400, code: 131047, message: 'Re-engagement message' });
//   g.calls                                 // [{ method, path, query, body }]
//   await g.close();
import crypto from 'node:crypto';
import http from 'node:http';
import * as F from './fixtures/meta.mjs';

const V = '/v25.0';
const DAY = 24 * 60 * 60;

export const TEMPLATES = [
  { id: '1', name: 'hello_world', language: 'en_US', status: 'APPROVED', category: 'UTILITY', components: [{ type: 'HEADER', format: 'TEXT', text: 'Hello World' }, { type: 'BODY', text: 'Welcome and congratulations!!' }] },
  { id: '2', name: 'order_ready', language: 'en', status: 'APPROVED', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hi {{1}}, your order {{2}} is ready.' }] },
  { id: '3', name: 'offer_named', language: 'hi', status: 'APPROVED', category: 'MARKETING', parameter_format: 'NAMED', components: [{ type: 'BODY', text: 'Namaste {{name}}, {{offer}} today. {{name}}!' }] },
  { id: '4', name: 'still_pending', language: 'en', status: 'PENDING', category: 'UTILITY', components: [{ type: 'BODY', text: 'Pending' }] },
  { id: '5', name: 'with_picture', language: 'en', status: 'APPROVED', category: 'MARKETING', components: [{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'Look' }] },
  { id: '6', name: 'login_code', language: 'en', status: 'APPROVED', category: 'AUTHENTICATION', components: [{ type: 'BODY', text: '{{1}} is your code.' }] },
];

export async function fakeGraph({ port = 0, token = F.TOKEN, appSecret = F.APP_SECRET, expiresAt = Math.floor(Date.UTC(2027, 1, 19) / 1000), scopes = ['business_management', 'whatsapp_business_messaging', 'whatsapp_business_management'] } = {}) {
  const calls = [];
  const fails = [];
  const media = new Map([['1003383421387256', { type: 'image/jpeg', bytes: Buffer.from('made-up picture bytes') }]]);
  let sent = 0;
  const proof = (t) => crypto.createHmac('sha256', appSecret).update(t).digest('hex');
  const st = { token, expiresAt, scopes, number: { id: F.PHONE_NUMBER_ID, display_phone_number: '+1 555-078-3881', verified_name: 'Test Shop', name_status: 'APPROVED', quality_rating: 'GREEN', code_verification_status: 'VERIFIED', platform_type: 'CLOUD_API', status: 'CONNECTED' }, templates: TEMPLATES, mediaUrl: null };

  const json = (res, code, v) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(v));
  };
  const error = (res, status, code, message, subcode) => json(res, status, { error: { message, type: 'OAuthException', code, ...(subcode ? { error_subcode: subcode } : {}), fbtrace_id: 'FAKE' } });

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const u = new URL(req.url, 'http://127.0.0.1');
      const raw = Buffer.concat(chunks);
      const query = Object.fromEntries([...u.searchParams].filter(([k]) => k !== 'appsecret_proof' && k !== 'input_token'));
      let body = null;
      if ((req.headers['content-type'] || '').startsWith('application/json')) body = JSON.parse(raw.toString('utf8') || 'null');
      else if (raw.length) body = { multipart: raw.toString('latin1') };
      calls.push({ method: req.method, path: u.pathname, query, body });
      if (u.pathname.startsWith('/bytes/')) {
        const m = media.get(u.pathname.slice('/bytes/'.length));
        if (!m) return json(res, 404, {});
        res.writeHead(200, { 'content-type': m.type });
        return res.end(m.bytes);
      }
      const given = (req.headers.authorization || '').replace(/^Bearer /, '');
      if (given !== st.token) return error(res, 401, 190, 'Error validating access token: Session has expired.', 463);
      if (u.searchParams.get('appsecret_proof') !== proof(given)) return error(res, 400, 100, 'Invalid appsecret_proof provided in the API argument');
      const f = fails.findIndex((x) => x.re.test(`${req.method} ${u.pathname}`));
      if (f >= 0) {
        const [x] = fails.splice(f, 1);
        if (x.hang) return; // never answers
        return error(res, x.status ?? 400, x.code ?? 100, x.message ?? 'refused', x.subcode);
      }
      const p = u.pathname.startsWith(V) ? u.pathname.slice(V.length) : null;
      if (p === '/debug_token') {
        if (u.searchParams.get('input_token') !== st.token) return error(res, 400, 190, 'Invalid OAuth access token.');
        return json(res, 200, { data: { app_id: '9000000000001', type: 'SYSTEM_USER', application: 'Test App', expires_at: st.expiresAt, is_valid: true, scopes: st.scopes, granular_scopes: st.scopes.filter((s) => s.startsWith('whatsapp')).map((scope) => ({ scope, target_ids: [F.WABA_ID] })) } });
      }
      if (p === `/${F.PHONE_NUMBER_ID}` && req.method === 'GET') return json(res, 200, st.number);
      if (p === `/${F.WABA_ID}/phone_numbers`) return json(res, 200, { data: [{ id: F.PHONE_NUMBER_ID, display_phone_number: st.number.display_phone_number }] });
      if (p === `/${F.WABA_ID}/message_templates`) {
        const want = u.searchParams.get('status');
        return json(res, 200, { data: st.templates.filter((t) => !want || t.status === want) });
      }
      if (p === `/${F.PHONE_NUMBER_ID}/messages` && req.method === 'POST') {
        sent += 1;
        return json(res, 200, { messaging_product: 'whatsapp', contacts: [{ input: body?.to || body?.recipient, wa_id: body?.to || '' }], messages: [{ id: `wamid.FAKEOUT${String(sent).padStart(6, '0')}` }] });
      }
      if (p === `/${F.PHONE_NUMBER_ID}/media` && req.method === 'POST') return json(res, 200, { id: `20000000000000${calls.length}` });
      if (p && /^\/[0-9]+$/.test(p) && media.has(p.slice(1))) {
        const id = p.slice(1);
        const m = media.get(id);
        return json(res, 200, { messaging_product: 'whatsapp', url: st.mediaUrl ?? `${base}/bytes/${id}`, mime_type: m.type, sha256: 'made-up', file_size: m.size ?? m.bytes.length, id });
      }
      return error(res, 400, 100, `Unsupported request ${req.method} ${u.pathname}`, 33);
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    calls,
    state: st,
    media,
    DAY,
    failNext(re, x = {}) {
      fails.push({ re, ...x });
    },
    sends: () => calls.filter((c) => c.method === 'POST' && c.path.endsWith('/messages')),
    close: () => new Promise((r) => {
      server.closeAllConnections?.();
      server.close(() => r());
    }),
  };
}
