// The backup in the dashboard, as a server feature: { name: 'backup', routes } (docs/BACKUP.md).
//
//   GET  /api/backup            where backups go, when, how many stay, the last one (its age, size, what it left out)
//   POST /api/backup/now        one backup now, in the background; the page asks GET again to see it end
//   POST /api/backup/setup { target, daily, keep, conversations, newCode, s3Key }
//                               set it up or change it; without a key yet a recovery code is made, and this answer
//                               is the only one that ever holds it
// The two presses are the owner's own page only (whomay.mjs): never Tia, a token or a linked computer. A restore is the
// owner's terminal only (`hoprig backup import`). No answer holds a key, a passphrase or the bucket's key.
import os from 'node:os';
import { tildeText } from '../pcsetup/feature.mjs';
import { tokenIdOf } from '../machines/index.mjs';
import { ownerPageOnly } from '../workspace/whomay.mjs';

export function backupFeature(sctx, opts = {}) {
  const fail = (status, message) => (sctx.HttpError ? new sctx.HttpError(status, message) : Object.assign(new Error(message), { status }));
  const mine = (req, what) => ownerPageOnly(req, sctx, what, { tokenId: tokenIdOf, card: false });
  const R = async () => opts.run || (await import('./run.mjs'));
  const home = () => opts.home || os.homedir();

  /** The page's view: named fields only, a folder's path from "~". */
  const view = async () => {
    const s = (await R()).backupStatus();
    const t = s.target;
    const last = s.last;
    return {
      set: Boolean(t),
      target: !t ? null : t.kind === 'folder' ? { kind: 'folder', path: tildeText(t.path, home()) } : t.kind === 'github' ? { kind: 'github', repo: t.repo } : { kind: 's3', endpoint: t.endpoint, bucket: t.bucket, ...(t.prefix ? { prefix: t.prefix } : {}) },
      daily: s.daily, keep: s.keep, conversations: s.conversations, sealed: s.sealed, running: s.running === true,
      last: !last ? null : { at: last.at, ok: last.ok === true, ...(last.ok ? { bytes: last.bytes, left: Array.isArray(last.left) ? last.left : [], gateway: last.gateway && last.gateway.included === true } : { error: String(last.error || '').slice(0, 300) }) },
    };
  };

  const routes = [
    // Read by the page, and by Tia to say how the last backup went: it holds no key, code or passphrase.
    ['GET', /^\/api\/backup$/, async () => view()],
    ['POST', /^\/api\/backup\/now$/, async (req) => {
      await mine(req, 'a backup');
      const r = await R();
      if (r.backupStatus().running) throw fail(409, 'a backup is being made right now');
      if (!r.backupStatus().target) throw fail(409, 'set up where backups go first');
      // In the background: a large state takes minutes; the record of the run is what GET shows.
      r.backupNow(opts.deps ? { deps: opts.deps } : {}).catch(() => {});
      return { started: true, ...(await view()) };
    }],
    ['POST', /^\/api\/backup\/setup$/, async (req) => {
      await mine(req, 'the backup\'s set-up');
      const b = await sctx.readJson(req);
      if (!b || typeof b !== 'object' || Array.isArray(b)) throw fail(400, 'send what to set up');
      for (const k of Object.keys(b)) if (!['target', 'daily', 'keep', 'conversations', 'newCode', 's3Key'].includes(k)) throw fail(400, `"${String(k).slice(0, 30)}" is not part of the backup's set-up`);
      const r = await R();
      let target = b.target;
      if (target && target.kind === 'folder' && typeof target.path === 'string' && /^~(\/|$)/.test(target.path)) target = { ...target, path: home() + target.path.slice(1) };
      let out;
      try {
        out = await r.setUpBackup({
          ...(target !== undefined ? { target } : {}),
          ...(b.daily !== undefined ? { daily: b.daily } : {}),
          ...(b.keep !== undefined ? { keep: b.keep } : {}),
          ...(b.conversations !== undefined ? { conversations: b.conversations } : {}),
          ...(b.newCode === true ? { secret: { kind: 'code' } } : {}),
          ...(b.s3Key && typeof b.s3Key === 'object' ? { s3Key: { id: String(b.s3Key.id || ''), secret: String(b.s3Key.secret || '') } } : {}),
          ...(opts.setupRun ? { run: opts.setupRun } : {}),
        });
      } catch (e) {
        throw fail(e.status || 500, String(e.message || e).slice(0, 300));
      }
      return { ...(await view()), ...(out.code ? { code: out.code } : {}) };
    }],
  ];
  return { name: 'backup', routes };
}
