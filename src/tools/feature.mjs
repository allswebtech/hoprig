// The Tools page, as a server feature (docs/TOOLS.md). Nothing is downloaded, started or even imported until a press:
// GET /api/tools reads the catalog and what was added; a tool's module is imported when it is added or run.
//
//   GET  /api/tools                              { tools: [{ id, title, does, page, needsAdd, size, installed, update,
//                                                 runs: { ok, why }, adding: { done, total } | null, failed }] }
//   POST /api/tools/<id>/add                     download and set up, in the background → { started: true }
//   POST /api/tools/<id>/stop                    stop an add that is running
//   POST /api/tools/<id>/remove                  delete it from the disk → { freed }
//   POST /api/tools/<id>/upload                  raw bytes, name in x-file-name → { file }
//   POST /api/tools/<id>/run                     { options, file? } → the job
//   GET  /api/tools/jobs/<job>                   { id, tool, state, progress, ahead, error, result: { text, files } }
//   POST /api/tools/jobs/<job>/stop
//   GET  /api/tools/jobs/<job>/files/<name>      a result file
//   GET  /api/tools/<id>/files/<name>            a file of the added tool that its page loads (`serve: true`)
import fs from 'node:fs';
import path from 'node:path';
import { saveUpload } from '../server/uploads.mjs';
import { createJobs, exec, resultsDir, sweep } from './job.mjs';
import { CATALOG_FILE, canRun, filesFor, installed, needsAdd, readCatalog, remove, toolDir } from './store.mjs';

const UPLOAD_MAX_MB = 200;
const TYPES = { '.wasm': 'application/wasm', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.webm': 'video/webm', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4' };

const fail = (status, message) => Object.assign(new Error(message), { status });
const moduleOf = (tool) => import(new URL(`./${tool.module}`, import.meta.url).href);

/** Stream a file as the answer. */
function sendToolFile(res, file, headers) {
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    throw fail(404, 'no such file');
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Content-Length': st.size, ...headers });
  const s = fs.createReadStream(file);
  s.on('error', () => res.destroy());
  res.on('close', () => s.destroy());
  s.pipe(res);
}

/**
 * `opts` (tests, the demo): catalog (the entries), load(tool) → its module, get (a getter for the download), install
 * (a stand-in for fetch.mjs addTool).
 */
export function toolsFeature(sctx, opts = {}) {
  const load = opts.load || moduleOf;
  const jobs = createJobs();
  const adds = new Map(); // id → { abort, done, total, error, running }
  sweep();

  const catalog = () => opts.catalog || readCatalog(CATALOG_FILE);
  const toolOf = (id) => {
    const t = catalog().find((x) => x.id === id);
    if (!t) throw fail(404, 'no such tool');
    return t;
  };
  const ready = (t) => !needsAdd(t) || installed(t.id) !== null;

  function view(t) {
    const have = installed(t.id);
    const a = adds.get(t.id);
    return {
      id: t.id, title: t.title, does: t.does, page: t.page, needsAdd: needsAdd(t),
      size: filesFor(t).reduce((n, f) => n + f.size, 0),
      installed: have,
      update: Boolean(have) && have.version !== t.version,
      runs: canRun(t),
      adding: a?.running ? { done: a.done, total: a.total } : null,
      failed: a && !a.running ? a.error : null,
    };
  }

  async function add(t) {
    if (!needsAdd(t)) throw fail(400, `${t.title} needs nothing added`);
    const can = canRun(t);
    if (!can.ok) throw fail(409, can.why);
    if (adds.get(t.id)?.running || jobs.busy(t.id)) throw fail(409, `${t.title} is busy; wait until it finishes`);
    const a = { abort: new AbortController(), done: 0, total: 0, error: null, running: true };
    adds.set(t.id, a);
    (async () => {
      const install = opts.install || (await import('./fetch.mjs')).addTool;
      const setup = t.setup ? (await load(t)).install : null;
      await install(t, { get: opts.get, setup, signal: a.abort.signal, exec: (argv, o) => exec(argv, { signal: a.abort.signal, ...o }), onProgress: (done, total) => Object.assign(a, { done, total }) });
    })()
      .catch((e) => {
        a.error = a.abort.signal.aborted ? null : String(e.message || e).slice(0, 500);
      })
      .finally(() => {
        a.running = false;
      });
    return { started: true };
  }

  const inputDir = (id) => path.join(resultsDir(), `in-${id}`);

  /** The uploaded file a run names, as a path. Only a name in this tool's own upload folder. */
  function inputOf(id, name) {
    if (name === undefined || name === null) return null;
    if (typeof name !== 'string' || name !== path.basename(name) || name.startsWith('.')) throw fail(400, 'bad file name');
    const file = path.join(inputDir(id), name);
    if (!fs.existsSync(file)) throw fail(404, 'that file is no longer here; choose it again');
    return file;
  }

  async function run(t, body) {
    if (!t.module) throw fail(400, `${t.title} runs in your browser`);
    if (adds.get(t.id)?.running) throw fail(409, `${t.title} is being added; wait until it finishes`);
    if (!ready(t)) throw fail(409, `Add ${t.title} first`);
    const can = canRun(t);
    if (!can.ok) throw fail(409, can.why);
    const mod = await load(t);
    const input = inputOf(t.id, body.file);
    // The module's own closed lists: throws (status 400) for anything it does not take.
    const options = await mod.check({ options: body.options || {}, input });
    return jobs.add(t.id, (io) => mod.run({ ...io, options, input, toolDir: toolDir(t.id) }), input ? () => fs.rmSync(input, { force: true }) : null);
  }

  const job = (id) => {
    const j = jobs.get(id);
    if (!j) throw fail(404, 'no such job');
    return j;
  };

  const ID = '([a-z][a-z0-9-]{0,30})';
  const JOB = '([0-9a-f]{24})';
  const NAME = '([^/]{1,200})';
  const re = (s) => new RegExp(`^/api/tools${s}$`);
  const named = (m) => {
    let name;
    try {
      name = decodeURIComponent(m);
    } catch {
      throw fail(400, 'bad file name');
    }
    if (name !== path.basename(name) || name.includes('\\') || name.startsWith('.')) throw fail(400, 'bad file name');
    return name;
  };

  const routes = [
    ['GET', re(''), async () => ({ tools: catalog().map(view) })],
    ['POST', re(`/${ID}/add`), async (req, m) => {
      await sctx.readJson(req);
      return add(toolOf(m[1]));
    }],
    ['POST', re(`/${ID}/stop`), async (req, m) => {
      await sctx.readJson(req);
      adds.get(toolOf(m[1]).id)?.abort.abort();
      return { ok: true };
    }],
    ['POST', re(`/${ID}/remove`), async (req, m) => {
      await sctx.readJson(req);
      const t = toolOf(m[1]);
      if (adds.get(t.id)?.running || jobs.busy(t.id)) throw fail(409, `${t.title} is busy; wait until it finishes`);
      adds.delete(t.id);
      return { freed: remove(t.id) };
    }],
    ['POST', re(`/${ID}/upload`), async (req, m) => {
      const t = toolOf(m[1]);
      if (!t.module || !ready(t)) throw fail(409, `Add ${t.title} first`);
      let fileName = 'upload';
      try {
        fileName = decodeURIComponent(String(req.headers['x-file-name'] || 'upload'));
      } catch {
        /* keep the default */
      }
      sweep();
      fs.mkdirSync(resultsDir(), { recursive: true, mode: 0o700 });
      const saved = await saveUpload(req, { cwd: resultsDir(), dirName: `in-${t.id}`, fileName, maxBytes: (t.maxUploadMB || UPLOAD_MAX_MB) * 1048576, ignoreFile: false });
      return { file: saved.name };
    }],
    ['POST', re(`/${ID}/run`), async (req, m) => {
      const body = await sctx.readJson(req);
      return run(toolOf(m[1]), body);
    }],
    ['GET', re(`/jobs/${JOB}`), async (req, m) => job(m[1])],
    ['POST', re(`/jobs/${JOB}/stop`), async (req, m) => {
      await sctx.readJson(req);
      job(m[1]);
      jobs.stop(m[1]);
      return { ok: true };
    }],
    ['GET', re(`/jobs/${JOB}/files/${NAME}`), async (req, m, q, res) => {
      const name = named(m[2]);
      if (!job(m[1]).result?.files.some((f) => f.name === name)) throw fail(404, 'no such file');
      sendToolFile(res, path.join(resultsDir(), m[1], name), { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, 'Cache-Control': 'private, no-store' });
    }],
    ['GET', re(`/${ID}/files/${NAME}`), async (req, m, q, res) => {
      const t = toolOf(m[1]);
      const name = named(m[2]);
      if (!filesFor(t).some((f) => f.serve === true && f.name === name) || !installed(t.id)) throw fail(404, 'no such file');
      // The page asks with ?v=<installed version>: the file never changes under that address.
      sendToolFile(res, path.join(toolDir(t.id), name), { 'Cache-Control': 'private, max-age=31536000, immutable' });
    }],
  ];

  return {
    name: 'tools',
    routes,
    close() {
      for (const a of adds.values()) a.abort.abort();
      jobs.close();
    },
  };
}
