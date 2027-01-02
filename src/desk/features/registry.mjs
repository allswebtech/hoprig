// The features plugged into Desk beside the core routes. A feature is up to two files in this folder, and adding them
// changes no other file:
//
//   <name>.list.mjs  names and shapes only, as routes.list.mjs (it imports nothing of Desk but this contract's words):
//                    export const ROUTES = [...], RECORDS = {...}, PAGES = [...]   (each optional)
//   <name>.mjs       the server side, default export { HANDLERS, start, stop, onIngest, wipe, restored, unlink, inbox,
//                    decorateInbox, decorateChat } (each optional; docs in the feature contract below)
//
//   HANDLERS          route name → async (ctx), for the routes of its list
//   start(desk)       once, before any account starts (set jobs on desk.scheduler, add a send gate)
//   stop()            when Desk closes
//   onIngest(result, event, desk)   after a transport's event is stored, in order per account
//   wipe(desk)        Delete Desk's data: delete the feature's own files (the core tables are emptied by the core)
//   unlink(desk, number)            before an account is unlinked; a DeskError keeps it
//   restored(desk)    the store came back from a backup: nothing that waited to be sent goes by itself
//   inbox({ show, view, viewer, at }) → { sql, params } | null   one more AND of the inbox's WHERE (over chat, contact)
//   decorateInbox(rows, ctx), decorateChat(chat, ctx)            fill `extra` of InboxRow and Chat
//
// Only node: imports, so Desk's process loads it under its permissions.
import fs from 'node:fs';

const NAME = /^([a-z][a-z0-9-]{0,30})(\.list)?\.mjs$/;

/** The folder's feature files: [{ name, list, url }]. */
export function featureFiles(dir = new URL('./', import.meta.url)) {
  return fs.readdirSync(dir).sort().flatMap((file) => {
    const m = NAME.exec(file);
    return m && file !== 'registry.mjs' ? [{ name: m[1], list: !!m[2], url: new URL(file, dir).href }] : [];
  });
}

/** Every feature's names and shapes: [{ name, ROUTES, RECORDS, PAGES }]. */
export async function loadLists(dir) {
  const out = [];
  for (const f of featureFiles(dir).filter((x) => x.list)) {
    const m = await import(f.url);
    out.push({ name: f.name, ROUTES: m.ROUTES ?? [], RECORDS: m.RECORDS ?? {}, PAGES: m.PAGES ?? [] });
  }
  return out;
}

/** Every feature's server side: [{ name, ...default export }]. */
export async function loadFeatures(dir) {
  const out = [];
  for (const f of featureFiles(dir).filter((x) => !x.list)) out.push({ ...(await import(f.url)).default, name: f.name });
  return out;
}

/** The core's routes, records and pages with the lists' added; a name or a path said twice is an error. */
export function combine(core, lists) {
  const routes = [...core.ROUTES];
  const records = { ...core.RECORDS };
  const pages = [...(core.PAGES ?? [])];
  const seen = new Set(routes.flatMap((r) => [r.name, `${r.method} ${r.path}`]));
  for (const l of lists) {
    for (const r of l.ROUTES ?? []) {
      for (const key of [r.name, `${r.method} ${r.path}`]) {
        if (seen.has(key)) throw new Error(`Desk: ${l.name} lists ${key} again`);
        seen.add(key);
      }
      routes.push(r);
    }
    for (const [k, v] of Object.entries(l.RECORDS ?? {})) {
      if (Object.hasOwn(records, k)) throw new Error(`Desk: ${l.name} names the record ${k} again`);
      records[k] = v;
    }
    pages.push(...(l.PAGES ?? []));
  }
  return { ROUTES: Object.freeze(routes), RECORDS: Object.freeze(records), PAGES: Object.freeze(pages) };
}
