// The code editor's server side, as a feature: { name, routes, start }. The page (Monaco, VS Code's editor core) is in
// web/editor/; its files come from node_modules (static.mjs). Every request names `root`, the folder the editor was
// opened on (inside the dashboard's roots); paths inside it are relative (paths.mjs checks them all).
//
//   GET  /api/code/tree?root&dir                      one level: { entries: [{ name, kind, link?, size? }], truncated }
//   GET  /api/code/file?root&path                     { text, version, size, eol } | { binary, version, size } | 413
//   GET  /api/code/versions?root&paths                the versions of open files (paths: one per line), to tell
//                                                     which changed on disk: { versions: { path: version | null } }
//   POST /api/code/file { root, path, text, version } save over `version` only (409 { code: 'changed', version });
//                                                     version null: a new file
//   POST /api/code/create { root, path, kind }        a new empty file or folder ('file' | 'dir')
//   POST /api/code/rename { root, from, to }          never over something that exists
//   POST /api/code/delete { root, path, confirm }     confirm must be true
//   GET  /api/code/search?root&q&regex&case&word&include&exclude   { engine, matches, truncated, timedOut }
//   GET  /api/code/files?root                       every file, for quick open: { files, truncated }
//   GET  /api/code/git/status?root                    { repo, branch, upstream, ahead, behind, staged, changes, untracked, conflicts, merging, remotes }
//   GET  /api/code/git/diff?root&path&staged          the two sides of a file for the diff editor
//   POST /api/code/git/stage | unstage { root, paths }
//   POST /api/code/git/discard { root, paths, confirm }   tracked files back to their staged state, new files deleted
//   POST /api/code/git/commit { root, message, amend? }
//   POST /api/code/git/merge-abort { root, confirm }  stop the merge that is going on (git merge --abort)
//   GET  /api/code/git/log?root&n&path                the newest commits, each with its whole message
//   GET  /api/code/git/branches?root                  the branches (read only)
//   GET  /api/code/raw?root&path&download             the file's bytes: a picture or a PDF shown, else a download (raw.mjs)
//   GET  /api/code/complete?path                      the Open box: names in a typed path's folder (openbox.mjs)
//   GET  /api/code/where?path                         where a full path opens: { dir } | { dir, file }
//
// Who may: the owner's login, or another computer's token through the relay (the same owner looking at this
// computer: a session there runs commands as this user already, so the files add no new power). Tia's token is
// refused: she opens the editor for the owner (a link), she does not read or write files through it. How far a
// request reaches (reach.mjs): the owner's own page every folder this user can open, anyone else the setting's folders.
import { stateDir } from '../paths.mjs';
import { cleanupVscode } from './cleanup.mjs';
import { complete, where } from './openbox.mjs';
import { sendRaw } from './raw.mjs';
import { editorRoots } from './reach.mjs';
import { MAX_BYTES, create, readFile, remove, rename, tree, versions, writeFile } from './files.mjs';
import { commit, diffSides, discard, gitBranches, gitLog, gitStatus, mergeAbort, stage, unstage } from './git.mjs';
import { fail } from './paths.mjs';
import { listFiles, search } from './search.mjs';

// A save carries the whole file as JSON text: room for the size limit and its escapes. Every other body is small.
const BODY_MAX = MAX_BYTES * 2 + 64 * 1024;
const SMALL_BODY = 64 * 1024;

/** A JSON body up to `max` bytes (the server's own reader stops at 64 KB, too small for a file). */
function readBody(req, max) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return reject(fail(415, 'send JSON'));
    if (Number(req.headers['content-length'] || 0) > max) return reject(fail(413, 'too large'));
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > max) {
        reject(fail(413, 'too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        const b = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        resolve(b && typeof b === 'object' && !Array.isArray(b) ? b : {});
      } catch {
        reject(fail(400, 'invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

const flag = (q, k) => ['1', 'true', 'yes'].includes(String(q.get(k) || '').toLowerCase());

/** `opts` (tests): cleanup (false: skip the one-time cleanup, or its options), searchEnv (PATH without rg). */
export function editorFeature(sctx, opts = {}) {
  const notTia = (req) => {
    if (/^Bearer\s+tia_/i.test(String((req.headers && req.headers.authorization) || ''))) throw fail(403, 'the editor\'s files are the owner\'s; Tia opens the editor with a link');
  };
  // Each handler gets the roots of its own request: (query or body, roots, res).
  const get = (fn) => async (req, m, q, res) => {
    notTia(req);
    return fn(q, await editorRoots(sctx, req), res);
  };
  const post = (fn, max = SMALL_BODY) => async (req) => {
    notTia(req);
    const r = await editorRoots(sctx, req);
    return fn(await readBody(req, max), r);
  };

  const routes = [
    ['GET', /^\/api\/code\/tree$/, get((q, roots) => tree(q.get('root'), q.get('dir'), roots))],
    ['GET', /^\/api\/code\/file$/, get((q, roots) => readFile(q.get('root'), q.get('path'), roots))],
    ['POST', /^\/api\/code\/file$/, post((b, roots) => writeFile(b.root, b.path, b.text, b.version, roots), BODY_MAX)],
    ['GET', /^\/api\/code\/versions$/, get((q, roots) => versions(q.get('root'), String(q.get('paths') || '').split('\n').filter(Boolean), roots))],
    ['POST', /^\/api\/code\/create$/, post((b, roots) => create(b.root, b.path, b.kind, roots))],
    ['POST', /^\/api\/code\/rename$/, post((b, roots) => rename(b.root, b.from, b.to, roots))],
    ['POST', /^\/api\/code\/delete$/, post((b, roots) => remove(b.root, b.path, b.confirm, roots))],
    ['GET', /^\/api\/code\/search$/, get((q, roots) => search(q.get('root'), {
      q: q.get('q'), regex: flag(q, 'regex'), caseSensitive: flag(q, 'case'), word: flag(q, 'word'),
      include: q.get('include') || '', exclude: q.get('exclude') || '',
    }, roots, { env: opts.searchEnv }))],
    ['GET', /^\/api\/code\/files$/, get((q, roots) => listFiles(q.get('root'), roots, { env: opts.searchEnv }))],
    ['GET', /^\/api\/code\/git\/status$/, get((q, roots) => gitStatus(q.get('root'), roots))],
    ['GET', /^\/api\/code\/git\/diff$/, get((q, roots) => diffSides(q.get('root'), q.get('path'), flag(q, 'staged'), roots))],
    ['POST', /^\/api\/code\/git\/stage$/, post((b, roots) => stage(b.root, b.paths, roots))],
    ['POST', /^\/api\/code\/git\/unstage$/, post((b, roots) => unstage(b.root, b.paths, roots))],
    ['POST', /^\/api\/code\/git\/discard$/, post((b, roots) => discard(b.root, b.paths, b.confirm, roots))],
    ['POST', /^\/api\/code\/git\/commit$/, post((b, roots) => commit(b.root, b.message, b.amend, roots))],
    ['POST', /^\/api\/code\/git\/merge-abort$/, post((b, roots) => mergeAbort(b.root, b.confirm, roots))],
    ['GET', /^\/api\/code\/git\/log$/, get((q, roots) => gitLog(q.get('root'), q.get('n'), q.get('path'), roots))],
    ['GET', /^\/api\/code\/git\/branches$/, get((q, roots) => gitBranches(q.get('root'), roots))],
    ['GET', /^\/api\/code\/raw$/, get((q, roots, res) => sendRaw(q.get('root'), q.get('path'), roots, res, { download: flag(q, 'download') }))],
    ['GET', /^\/api\/code\/complete$/, get((q, roots) => complete(q.get('path'), roots))],
    ['GET', /^\/api\/code\/where$/, get((q, roots) => where(q.get('path'), roots))],
  ];

  return {
    name: 'editor',
    routes,
    start() {
      if (opts.cleanup === false) return;
      // In the background: starting the dashboard never waits for a folder of hundreds of MB to be removed.
      cleanupVscode(stateDir(), { config: sctx.config, saveConfig: sctx.saveConfig, ...(opts.cleanup || {}) })
        .catch((e) => console.error(`VS Code Server cleanup: ${e.message}`));
    },
  };
}
