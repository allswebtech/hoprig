// Makes test/store/fixtures/androidpublisher-v3.json, the Play mock's source (test/store/playmock.mjs), from Google's
// discovery document of the Android Publisher API:
//
//   curl -o discovery.json 'https://androidpublisher.googleapis.com/$discovery/rest?version=v3'
//   node tools/play-discovery-trim.mjs discovery.json test/store/fixtures/androidpublisher-v3.json
//
// It keeps the revision, the root address, the methods src/store/play.mjs calls (with their paths, HTTP methods,
// parameters and upload protocols) and every schema those methods reach, and nothing else: the whole document is about
// 650 kB. Run it again when Google's revision moves and the Play client is changed with it.
import fs from 'node:fs';

/** The methods of the Play client, as resource paths in the document. */
export const USED = Object.freeze([
  'edits.insert', 'edits.get', 'edits.delete', 'edits.commit', 'edits.validate',
  'edits.bundles.upload', 'edits.bundles.list',
  'edits.tracks.get', 'edits.tracks.update', 'edits.tracks.list',
  'edits.listings.get', 'edits.listings.update', 'edits.listings.list',
  'edits.images.upload', 'edits.images.deleteall', 'edits.images.list',
  'applications.tracks.releases.list',
]);

function methodAt(doc, dotted) {
  const parts = dotted.split('.');
  let node = doc;
  for (const p of parts.slice(0, -1)) node = node && node.resources && node.resources[p];
  return node && node.methods && node.methods[parts[parts.length - 1]];
}

function refsOf(value, out) {
  if (Array.isArray(value)) for (const v of value) refsOf(v, out);
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) (k === '$ref' ? out.add(v) : refsOf(v, out));
  return out;
}

/** The trimmed document of `doc`. */
export function trim(doc) {
  const methods = {};
  for (const name of USED) {
    const m = methodAt(doc, name);
    if (!m) throw new Error(`the document has no method ${name}`);
    methods[name] = { id: m.id, path: m.path, flatPath: m.flatPath || null, httpMethod: m.httpMethod, parameters: m.parameters || {}, request: m.request || null, response: m.response || null, mediaUpload: m.mediaUpload || null };
  }
  const schemas = {};
  const todo = [...refsOf(methods, new Set())];
  while (todo.length) {
    const id = todo.pop();
    if (schemas[id]) continue;
    const s = doc.schemas && doc.schemas[id];
    if (!s) throw new Error(`the document has no schema ${id}`);
    schemas[id] = s;
    for (const r of refsOf(s, new Set())) if (!schemas[r]) todo.push(r);
  }
  return { what: 'Android Publisher v3, trimmed by tools/play-discovery-trim.mjs', revision: doc.revision, rootUrl: doc.rootUrl, version: doc.version, methods, schemas };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).pop())) {
  const [from, to] = process.argv.slice(2);
  if (!from || !to) {
    console.error('usage: node tools/play-discovery-trim.mjs <discovery.json> <out.json>');
    process.exit(2);
  }
  const out = trim(JSON.parse(fs.readFileSync(from, 'utf8')));
  fs.writeFileSync(to, `${JSON.stringify(out, null, 1)}\n`);
  console.log(`revision ${out.revision}: ${Object.keys(out.methods).length} methods, ${Object.keys(out.schemas).length} schemas`);
}
