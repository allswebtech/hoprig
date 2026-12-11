// The doctor's one line about the box (docs/BOX.md): an information line, never a cross and never a warning, whether
// this computer has a box or not. `hoprig doctor` (src/setup/cli.mjs) and Health (src/machines/health.mjs) pass it to
// the checks, so both show the same rows; the self-test's answer is kept 10 minutes (box.mjs boxCheck). The upkeep that
// asks for the doctor's checks gets no box line.
import { boxCheck } from './box.mjs';

/** The line for the doctor: { id, label, status: 'info', detail, fix }. `check` is the box's own; a test passes another. */
export async function boxLine(check = boxCheck) {
  let r;
  try {
    r = await check();
  } catch (e) {
    r = { ok: false, why: `the self-test could not run: ${e.message}`, step: '' };
  }
  const detail = r.ok
    ? `this computer has one (${r.kind}): commands can run with no network, without your home, seeing only the folders named`
    : `this computer has none: ${r.why}${r.step ? `; what would give it one: ${r.step}` : ''}`;
  return { id: 'box', label: 'A box for commands', status: 'info', detail, fix: '' };
}
