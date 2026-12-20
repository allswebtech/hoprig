// `hoprig skills kit [use case]`: the tool of the bundled skill coding-kit. For each use case of the kit, the catalog
// skills it uses as companions (catalog.json `companions`): installed for you, in the project, or not; whether the
// project's manifests call for it; and the exact command that adds a missing one. No network and no AI: the
// installed folders, the project's manifests and the catalog that ships with Hoprig. It installs nothing.
import { catalogEntry } from './catalog.mjs';
import { detectProject, signalEvidence } from './detect.mjs';
import { listInstalled, scopeOf } from './store.mjs';

export const KIT = 'coding-kit';

/** A path as one shell word, for a command a person copies: quoted when it holds anything but plain characters. */
export const shellArg = (p) => (/^[\w@%+=:,./\\-]+$/.test(p) ? p : `"${p}"`);

/** The kit's use cases in their order: { "<use case>": [catalog ids] }. */
export const kitUseCases = () => catalogEntry(KIT)?.companions || {};

/**
 * { project, cases: [{ use, companions: [{ id, skill, for, where: 'you' | 'project' | null, fits: [why], command,
 * scripts }] }] }. `use`: one use case, or all of them. `project`: the project folder, or null (then "fits" is empty
 * and every command adds the skill for you); the command line passes its folder, unless that is the home folder.
 */
export function kitStatus({ use = null, project = null, allowed = null } = {}) {
  const all = kitUseCases();
  if (use && !Object.hasOwn(all, use)) {
    const e = new Error(`"${use}" is not a use case of the kit: ${Object.keys(all).join(', ')}`);
    e.status = 400;
    throw e;
  }
  const mine = new Set(listInstalled(scopeOf({}, allowed)).map((s) => s.name));
  const proj = project ? scopeOf({ project }, allowed) : null;
  const theirs = new Set(proj ? listInstalled(proj).map((s) => s.name) : []);
  const det = proj ? detectProject(proj.root) : null;
  const cases = Object.entries(all).filter(([u]) => !use || u === use).map(([u, ids]) => ({
    use: u,
    companions: ids.map((id) => {
      const e = catalogEntry(id);
      const where = mine.has(e.skill) ? 'you' : theirs.has(e.skill) ? 'project' : null;
      const fits = det ? [...new Set(e.signals.map((s) => signalEvidence(det, s)).filter(Boolean))] : [];
      // A project skill goes into the project when there is one; else (and for a skill of yours) for you.
      const command = proj && e.scope !== 'user' ? `hoprig skills add ${id} --project ${shellArg(proj.root)}` : `hoprig skills add ${id} --user`;
      return { id, skill: e.skill, for: e.for, where, fits, command, scripts: e.scripts === true };
    }),
  }));
  return { project: proj ? proj.root : null, cases };
}

/** The status as lines for the terminal (and for a session that runs the command). */
export function kitLines(st) {
  const out = [`The coding kit${st.project ? ` for ${st.project}` : ''}: the skills it uses where they are installed.`];
  for (const c of st.cases) {
    out.push('', `${c.use}:`);
    for (const k of c.companions) {
      const state = k.where === 'you' ? 'installed for you' : k.where === 'project' ? 'installed in the project' : 'not installed';
      out.push(`  ${k.id.padEnd(26)} ${state}${k.fits.length ? `; fits: ${k.fits.join('; ')}` : ''}`);
      if (!k.where) out.push(`      ${k.for}`, `      add (after reading its review${k.scripts ? '; it ships scripts' : ''}): ${k.command}`);
    }
  }
  out.push('', 'The kit works without any of them. A session never installs one: you review and add it.');
  return out;
}
