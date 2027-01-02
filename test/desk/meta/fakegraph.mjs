// A fake of the parts of Graph the Meta channels call, on 127.0.0.1: one made-up Page with an Instagram account. It
// checks the token and the appsecret_proof as Meta does and records each call. Nothing leaves the computer.
import crypto from 'node:crypto';
import http from 'node:http';

// Joined, so the repository holds nothing in the shape of a secret.
export const TOKEN = ['EAAfake', 'PAGETOKEN', '0123456789'].join('');
export const APP_SECRET = ['fake', 'APPSECRET', 'abcdef'].join('');
export const PAGE_ID = '1100000000001';
export const IG_ID = '17840000000000001';

export async function fakeGraph() {
  const calls = [];
  const fails = [];
  const st = {
    token: TOKEN,
    // answers by "GET /path" (with "?platform" for conversations); a test sets them
    data: {},
    made: 0,
  };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const u = new URL(req.url, 'http://127.0.0.1');
      const raw = Buffer.concat(chunks);
      const query = Object.fromEntries([...u.searchParams].filter(([k]) => k !== 'appsecret_proof'));
      const json = (code, v) => {
        res.writeHead(code, { 'content-type': 'application/json' });
        res.end(JSON.stringify(v));
      };
      if (u.pathname.startsWith('/bytes/')) {
        calls.push({ method: req.method, path: u.pathname, auth: req.headers.authorization ?? null });
        res.writeHead(200, { 'content-type': 'image/jpeg' });
        return res.end('made-up picture');
      }
      const path = u.pathname.replace(/^\/v27\.0/, '');
      const type = req.headers['content-type'] || '';
      const body = type.startsWith('application/json') ? JSON.parse(raw.toString('utf8')) : raw.length ? raw.toString('latin1') : null;
      calls.push({ method: req.method, path, query, body });
      const given = (req.headers.authorization || '').replace(/^Bearer /, '');
      if (given !== st.token) return json(401, { error: { code: 190, message: 'Session has expired.' } });
      if (u.searchParams.get('appsecret_proof') !== crypto.createHmac('sha256', APP_SECRET).update(given).digest('hex')) return json(400, { error: { code: 100, message: 'Invalid appsecret_proof' } });
      const key = `${req.method} ${path}${query.platform ? `?${query.platform}` : ''}`;
      const i = fails.findIndex((f) => f.re.test(key));
      if (i >= 0) {
        const [f] = fails.splice(i, 1);
        return json(f.status ?? 400, { error: { code: f.code ?? 100, error_subcode: f.subcode, message: f.message ?? 'refused' } });
      }
      const found = st.data[key];
      if (found !== undefined) return json(200, typeof found === 'function' ? found({ query, body }) : found);
      if (key === 'GET /me') return json(200, { id: PAGE_ID, name: 'Test Page', instagram_business_account: { id: IG_ID, username: 'testshop' } });
      if (key === `GET /${PAGE_ID}` || key === `GET /${IG_ID}`) return json(200, { id: path.slice(1) });
      if (req.method === 'POST') {
        st.made += 1;
        return json(200, { id: `made_${st.made}`, message_id: `mid_out_${st.made}` });
      }
      if (req.method === 'DELETE') return json(200, { success: true });
      return json(200, { data: [] });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    calls,
    st,
    failNext: (re, what = {}) => fails.push({ re, ...what }),
    close: () => new Promise((r) => {
      server.closeAllConnections();
      server.close(r);
    }),
  };
}
