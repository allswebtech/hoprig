import { fetchUser } from './users.mjs';

// Whether the person may change settings (fetchUser gives null for an unknown id).
export function isAdmin(id) {
  const u = fetchUser(id);
  return !!(u && u.admin);
}
