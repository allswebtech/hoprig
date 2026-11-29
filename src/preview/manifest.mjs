// A project's own words for starting its preview (docs/PREVIEW.md): the "preview" block of its project.json, in the
// style of "check" and "live":
//
//   "preview": { "run": ["npm", "run", "dev", "--", "--port", "{port}"], "port": "{port}" }
//
// "run" is a list of words, run without a shell (a string is refused). "port" is "{port}" (Hoprig picks a free one and
// puts it where {port} stands; the default when a word holds {port}), or a number (the project's own fixed port).
// They are someone else's words until the owner confirms them (src/ship/allow.mjs, kind "preview").
import fs from 'node:fs';
import path from 'node:path';

const FILE_MAX = 256 * 1024;
const WORDS_MAX = 64;
const WORD_MAX = 2000;
export const PORT_WORD = '{port}';
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Check the shape of a preview block: { block } (canonical) or { error } in plain words. */
export function cleanPreview(v) {
  if (!isObj(v)) return { error: '"preview" must be { "run": [...words] }' };
  for (const k of Object.keys(v)) if (!['run', 'port'].includes(k)) return { error: `"preview": "${String(k).slice(0, 30)}" is not something it takes` };
  if (typeof v.run === 'string') return { error: '"preview.run" is one string: write it as a list of words, ["npm", "run", "dev"] (it runs without a shell)' };
  if (!Array.isArray(v.run) || !v.run.length || v.run.length > WORDS_MAX) return { error: `"preview.run" must be a list of 1 to ${WORDS_MAX} words` };
  if (v.run.some((w) => typeof w !== 'string' || !w.length || w.length > WORD_MAX || /[\0\r\n]/.test(w))) return { error: '"preview.run": every word is text of one line' };
  let port = v.run.some((w) => w.includes(PORT_WORD)) ? PORT_WORD : 'auto';
  if (v.port !== undefined) {
    if (v.port === PORT_WORD || v.port === 'auto') port = v.port === 'auto' ? 'auto' : PORT_WORD;
    else if (Number.isInteger(v.port) && v.port >= 1 && v.port <= 65535) port = v.port;
    else return { error: '"preview.port" is "{port}" or a port number from 1 to 65535' };
  }
  return { block: { run: [...v.run], port } };
}

/** The "preview" block of `<dir>/project.json`: { block } | { error } | { none: true }. Nothing else of the file is read. */
export function readPreview(dir) {
  let text;
  try {
    const f = path.join(dir, 'project.json');
    if (fs.statSync(f).size > FILE_MAX) return { error: 'project.json is too large to read' };
    text = fs.readFileSync(f, 'utf8');
  } catch {
    return { none: true };
  }
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    return { none: true };
  }
  if (!isObj(j) || !Object.hasOwn(j, 'preview')) return { none: true };
  return cleanPreview(j.preview);
}
