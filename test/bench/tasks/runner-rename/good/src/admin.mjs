import { loadUser } from './users.mjs';

// Whether the person may change settings (loadUser gives null for an unknown id).
export function isAdmin(id) {
  const u = loadUser(id);
  return !!(u && u.admin);
}
