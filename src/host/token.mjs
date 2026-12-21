// What a panel token may do, and a token made from one login.
//
// cPanel: Tokens/list names every token of the account with `readonly` and `has_full_access` (spec 11.140); the token
// itself is not in it, so ours is found by its name (a name not in the list: not known), or when the account has one
// token only, or when all of them agree. A read-only cPanel token "may only call operations that do not modify state" (the spec's words): the one
// advised first. WHM has no read-only flag: a token carries privileges (ACLs), all of root's when `all` is 1.
//
// Tokens/create_full_access (cPanel 80 and later; in the spec 11.140, x-readonly false) makes a token from the
// account's user name and password, given once at link: Hoprig asks for a read-only one that ends after 90 days and
// keeps no password. With two-factor sign-in on, a password alone is refused: the person pastes a token instead.
import crypto from 'node:crypto';
import { HostError } from './client.mjs';
import { callOp } from './ops.mjs';

export const TOKEN_DAYS = 90;
export const KIND_WORDS = {
  'read-only': 'read-only: it can look, never change',
  full: 'it can change everything the account can',
  limited: 'it can change some parts of the account',
  unknown: 'what it may do is not known',
};

/**
 * The kind of our cPanel token from Tokens/list: → { kind: 'read-only' | 'full' | 'limited' | 'unknown', name,
 * expires (epoch seconds or null), features }.
 */
export function tokenKind(tokens, name = null) {
  const list = Array.isArray(tokens) ? tokens.filter((t) => t && typeof t === 'object') : [];
  const of = (t) => ({
    kind: Number(t.readonly) === 1 ? 'read-only' : Number(t.has_full_access) === 1 ? 'full' : 'limited',
    name: String(t.name || ''), expires: Number(t.expires_at) > 0 ? Number(t.expires_at) : null,
    features: Array.isArray(t.features) ? t.features.map(String) : [],
  });
  const own = name ? list.find((t) => t.name === name) : list.length === 1 ? list[0] : null;
  if (own) return of(own);
  if (name) return { kind: 'unknown', name, expires: null, features: [] };
  const kinds = [...new Set(list.map((t) => of(t).kind))];
  return { kind: kinds.length === 1 ? kinds[0] : 'unknown', name: name || '', expires: null, features: [] };
}

/** The kind of a WHM token: from its own row of api_token_list when its name is known, else from myprivs. */
export function whmKind(privileges, tokens, name = null) {
  const row = name && tokens && typeof tokens === 'object' ? tokens[name] : null;
  const acls = row?.acls && typeof row.acls === 'object' ? row.acls : (Array.isArray(privileges) ? privileges[0] : privileges) || null;
  if (!acls || typeof acls !== 'object') return { kind: 'unknown', name: name || '', expires: null, features: [] };
  const on = Object.keys(acls).filter((k) => Number(acls[k]) === 1).sort();
  return { kind: on.includes('all') ? 'full' : 'limited', name: name || '', expires: Number(row?.expires_at) > 0 ? Number(row.expires_at) : null, features: on };
}

/** A token name cPanel takes: letters, digits, dashes, at most 50. */
export const newTokenName = (now = new Date()) => `hoprig-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex')}`;

/**
 * Make a cPanel token from one login. → { token, name, expires, kind }. The password is used for this one call and
 * kept nowhere. `canChange`: a token that may change the account (only when the person asks for one).
 */
export async function makeToken(link, password, { canChange = false, days = TOKEN_DAYS, now = Date.now(), ca } = {}) {
  if (link.panel !== 'cpanel') throw new HostError('Hoprig makes a token from a login on cPanel only: for WHM, make one in WHM » Development » Manage API Tokens and paste it', 'panel');
  const name = newTokenName(new Date(now));
  const expires = Math.floor(now / 1000) + days * 86_400;
  const auth = `Basic ${Buffer.from(`${link.user}:${password}`).toString('base64')}`;
  let r;
  try {
    r = await callOp(link, 'make-token', { name, readonly: canChange ? 0 : 1, expires_at: expires }, { auth, kinds: ['link'], ca });
  } catch (e) {
    if (e.code === 'token-refused') {
      throw new HostError('cPanel refused that user name and password. With two-factor sign-in on, a password alone is always refused: make a token in cPanel » Security » Manage API Tokens and paste it instead', 'login-refused');
    }
    throw e;
  }
  const token = r.ok && typeof r.data?.token === 'string' ? r.data.token : '';
  if (!token) {
    throw new HostError(`cPanel made no token${r.errors[0] ? `: ${r.errors[0]}` : ''}. Your host may have turned API tokens off for this account; ask them, or make one in cPanel » Security » Manage API Tokens`, 'no-token');
  }
  return { token, name, expires, kind: canChange ? 'full' : 'read-only' };
}
