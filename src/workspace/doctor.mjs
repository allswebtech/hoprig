// The workspace in `hoprig doctor`: the tree in one line, the AI brain's git server (and whether it is in step with
// it, as of the last fetch: the doctor does not fetch), and whether the map matches what is on this computer. git's
// name and e-mail and the GitHub sign-in are the doctor's GitHub lines already (pcsetup/status.mjs).
import path from 'node:path';
import { gitRead } from '../gitread.mjs';
import { repoInfo } from '../pcsetup/workspace.mjs';
import { capture } from '../setup/system.mjs';
import { isGitRepo, workspaceLine, workspaceStatus } from './layout.mjs';
import { mapStatus } from './map.mjs';
import { problemOf } from './brainkeep.mjs';

const check = (id, label, status, detail, fix = '') => ({ id, label, status, detail, fix });

/** → [{ id, label, status, detail, fix }] */
export async function workspaceChecks({ run = capture } = {}) {
  const st = workspaceStatus();
  const out = [{ id: 'workspace', label: 'Workspace', ...workspaceLine(st) }];
  const brain = path.join(st.dir, 'ai_brain');
  if (!isGitRepo(brain)) return out;
  const r = await gitRead(brain, ['config', '--get', 'remote.origin.url'], { run, timeout: 10_000 });
  if (!r.ok) out.push(check('workspace-brain', 'AI brain', 'warn', 'not on a git server yet: other computers cannot get it', 'hoprig workspace git   (GitHub), or: git -C <brain> remote add origin <address> && git -C <brain> push -u origin HEAD'));
  else {
    const s = await repoInfo(brain, run);
    const parts = s.ok ? [s.ahead ? `${s.ahead} to push` : '', s.behind ? `${s.behind} to pull` : '', s.changes ? `${s.changes} not committed` : '', s.upstream ? '' : 'no upstream'].filter(Boolean) : [s.error];
    out.push(check('workspace-brain', 'AI brain', parts.length ? 'warn' : 'ok', `on a git server${parts.length ? `: ${parts.join(', ')}` : ', in step (as of the last fetch)'}`, parts.length ? 'hoprig workspace sync' : ''));
  }
  // Hoprig's own files there that the last round could not keep on the git server: one line until a round gets through.
  const kept = problemOf();
  if (kept) out.push(check('workspace-brain-keep', 'Hoprig files in the AI brain', 'warn', `not on the git server yet: ${kept.why}`, 'the files stay here; Hoprig tries again by itself'));
  const ms = await mapStatus({ dir: st.dir, projects: st.projectsDir, run });
  if (ms.errors) out.push(check('workspace-map', 'Workspace map', 'fail', `refused: ${ms.errors[0]}`, 'fix ai_brain/workspace.json, or: hoprig workspace map'));
  else if (!ms.exists) out.push(check('workspace-map', 'Workspace map', 'info', 'none yet: a new computer could not get your repositories from it', 'hoprig workspace map'));
  else {
    const c = ms.counts;
    const off = [c.missing ? `${c.missing} not on this computer` : '', c.notFollowed ? `${c.notFollowed} behind a link that leads out (not followed)` : '', c.unmapped ? `${c.unmapped} not in the map` : '', c.different ? `${c.different} different here` : ''].filter(Boolean);
    // A folder behind a link is here: its fix names the link (one at a time; status lists them all).
    const linked = ms.entries.find((e) => e.state === 'notFollowed');
    const fix = c.unmapped ? 'hoprig workspace map' : c.missing ? 'hoprig workspace restore <brain address>' : linked ? linked.fix.slice(linked.fix.indexOf('hoprig workspace mylink')) : '';
    out.push(check('workspace-map', 'Workspace map', off.length ? 'warn' : 'ok', off.length ? off.join(', ') : `matches this computer (${c.here || 0} repositories)`, fix));
  }
  return out;
}
