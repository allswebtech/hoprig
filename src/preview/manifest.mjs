// A project's own words for starting its preview (docs/PREVIEW.md): the "preview" block of its project.json, in the
// style of "check" and "live":
//
//   "preview": { "run": ["npm", "run", "dev", "--", "--port", "{port}"], "port": "{port}" }
//
// "run" is a list of words, run without a shell (a string is refused). "port" is "{port}" (Hoprig picks a free one and
// puts it where {port} stands; the default when a word holds {port}), or a number (the project's own fixed port).
// It may also carry what a recipe takes (src/preview/recipe.mjs): "address_env" (the names of the settings that get the
// preview's address: KEY, or KEY={address}/path), "setup" and "seed" (commands before the first start, each a list of
// words), "health" (the path that must answer before the link is given) and "signin" (a hint shown beside the link).
// A block without them reads to the same block as before, so a yes kept for it stays.
// They are someone else's words until the owner confirms them (src/ship/allow.mjs, kind "preview").
import fs from 'node:fs';
import path from 'node:path';

const FILE_MAX = 256 * 1024;
const WORDS_MAX = 64;
const WORD_MAX = 2000;
export const PORT_WORD = '{port}';
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const BLOCK_KEYS = ['run', 'port', 'address_env', 'setup', 'seed', 'health', 'signin'];
/** A setting name that gets the preview's address: KEY, or KEY={address}/path. */
export const ADDRESS_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,79}(=\{address\}(\/[^\s]{0,200})?)?$/;

/** Check the shape of a preview block: { block } (canonical) or { error } in plain words. */
export function cleanPreview(v) {
  if (!isObj(v)) return { error: '"preview" must be { "run": [...words] }' };
  for (const k of Object.keys(v)) if (!BLOCK_KEYS.includes(k)) return { error: `"preview": "${String(k).slice(0, 30)}" is not something it takes` };
  if (typeof v.run === 'string') return { error: '"preview.run" is one string: write it as a list of words, ["npm", "run", "dev"] (it runs without a shell)' };
  if (!Array.isArray(v.run) || !v.run.length || v.run.length > WORDS_MAX) return { error: `"preview.run" must be a list of 1 to ${WORDS_MAX} words` };
  if (v.run.some((w) => typeof w !== 'string' || !w.length || w.length > WORD_MAX || /[\0\r\n]/.test(w))) return { error: '"preview.run": every word is text of one line' };
  let port = v.run.some((w) => w.includes(PORT_WORD)) ? PORT_WORD : 'auto';
  if (v.port !== undefined) {
    if (v.port === PORT_WORD || v.port === 'auto') port = v.port === 'auto' ? 'auto' : PORT_WORD;
    else if (Number.isInteger(v.port) && v.port >= 1 && v.port <= 65535) port = v.port;
    else return { error: '"preview.port" is "{port}" or a port number from 1 to 65535' };
  }
  const block = { run: [...v.run], port };
  if (v.address_env !== undefined) {
    if (!Array.isArray(v.address_env) || v.address_env.length > 10 || v.address_env.some((n) => typeof n !== 'string' || !ADDRESS_NAME.test(n))) return { error: '"preview.address_env" is a list of setting names such as SITE_URL, or SITE_URL={address}/path (at most 10)' };
    block.address_env = [...new Set(v.address_env)];
  }
  for (const k of ['setup', 'seed']) {
    if (v[k] === undefined) continue;
    if (!Array.isArray(v[k]) || v[k].length > 10) return { error: `"preview.${k}" is the commands before the start, at most 10, each a list of words` };
    const steps = [];
    for (const step of v[k]) {
      if (!Array.isArray(step) || !step.length || step.length > WORDS_MAX) return { error: `"preview.${k}": each command is a list of words, ["npm", "ci"] (it runs without a shell)` };
      if (step.some((w) => typeof w !== 'string' || !w.length || w.length > WORD_MAX || /[\0\r\n]/.test(w))) return { error: `"preview.${k}": every word is text of one line` };
      steps.push([...step]);
    }
    block[k] = steps;
  }
  if (v.health !== undefined) {
    if (typeof v.health !== 'string' || !/^\/[^\s]{0,200}$/.test(v.health)) return { error: '"preview.health" is a path that starts with / and has no space' };
    block.health = v.health;
  }
  if (v.signin !== undefined) {
    if (typeof v.signin !== 'string' || v.signin.length > 200 || /[\r\n]/.test(v.signin)) return { error: '"preview.signin" is a sign-in hint of one line, at most 200 characters' };
    block.signin = v.signin;
  }
  return { block };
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
