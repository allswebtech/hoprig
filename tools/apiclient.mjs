// The hand-run tools' way to their own dashboard: sign in once, then JSON calls with that cookie.

/** Sign in at `base` with `password`. → api(method, path, body) → { json, headers }; throws on an answer that is not ok. */
export async function signIn(base, password) {
  let cookie = '';
  async function api(method, p, body) {
    const r = await fetch(base + p, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json', Origin: base } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const t = await r.text();
    let json = null;
    try {
      json = JSON.parse(t);
    } catch {
      /* not JSON */
    }
    if (!r.ok) throw new Error(`${method} ${p}: ${r.status} ${t.slice(0, 300)}`);
    return { json, headers: r.headers };
  }
  cookie = (await api('POST', '/api/login', { password })).headers.get('set-cookie').split(';')[0];
  return api;
}
