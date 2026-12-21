// Several accounts of one vendor (catalog.mjs `several`): a person may link a posting service more than once, each
// account under a name he gives, for separate brands or clients. From the second link of the same vendor on, the
// review card proposes the next free numbered name (zernio-2) and says in one line that the vendor's terms do not
// allow more accounts to get around a plan limit. A definition counts as the vendor's when it calls an address on one
// of the entry's domains, whatever it was named. Nothing here reads or writes a file.
import { onDomains } from './catalog.mjs';

/** The one line of the card at a second account of `vendor` (the entry's name). */
export const TERMS = (vendor) => `${vendor}'s terms do not allow using more accounts to get around a plan limit: link another one for a separate brand or client.`;

/** The definitions of Hoprig's list that call `entry`'s vendor. */
export const sameVendor = (entry, defs) => (defs || []).filter((d) => d && d.kind === 'address' && typeof d.url === 'string' && onDomains(d.url, entry.domains));

/** The first of id, id-2, id-3, … that `taken(name)` says is free (32 characters at most, as every name); `from` 2: id-2 first. */
export function nextName(id, taken, from = 1) {
  if (from <= 1 && !taken(id)) return id;
  for (let n = Math.max(2, from); n < 1000; n++) {
    const suffix = `-${n}`;
    const name = `${id.slice(0, 32 - suffix.length).replace(/-+$/, '')}${suffix}`;
    if (!taken(name)) return name;
  }
  return id;
}

/**
 * For a review of catalog entry `entry`: { name, terms } when it may be linked several times and Hoprig's list
 * (`defs`) already holds an account of its vendor; null for a first link or an entry linked once only. `taken(name)`:
 * whether a name is in use (Hoprig's list or Claude Code's own).
 */
export function linkOf(entry, defs, taken) {
  if (!entry || entry.several !== true || !Array.isArray(entry.domains)) return null;
  if (!sameVendor(entry, defs).length) return null;
  const used = (n) => !!taken(n) || (defs || []).some((d) => d && d.name === n);
  return { name: nextName(entry.id, used, 2), terms: TERMS(entry.name) };
}
