// The computer itself: load above 1.5 per CPU, available memory under 10 %, a disk or the temporary folder at
// 85 % or more.
//
// Reads board.machine: { cpus, load1, memTotal, memAvailable, disks: [{ mount, usedPct }], tmp: { usedPct, mount } }
// (tmp.mount: the disk of the list it lies on, when known).
// Also board.machine.doctor (src/machines/doctornote.mjs): { ask: [label], owner: [label], failed: [{ label, said }],
// undone } for Health's one row.

import { act, makeItem } from '../item.mjs';
import { num } from './util.mjs';
import { detectComputer } from './computer.mjs';
import { bytesWords } from '../mends.mjs';

export const LOAD_PER_CPU = 1.5;
export const MEM_FREE_PCT = 10;
export const DISK_PCT = 85;
// From this use on, and when Hoprig has old files of its own (board.machine.ownTemp, bytes), the item offers to clean them.
export const CLEAN_PCT = 90;

const GiB = 1024 ** 3;
const gb = (b) => `${(b / GiB).toFixed(1)} GB`;
// How the Start-elsewhere hold ends (operator/where-hold.mjs), said on the item while it stands.
const CALM_END = 'It ends once this computer has been calm for 10 minutes (2 hours at most)';

/**
 * The mount a folder lies on: the longest of `mounts` it is at or under, or null. A name that only starts the same
 * ("/homework" and "/home") is not under it; a drive ("C:\\") holds what starts with it.
 */
export function mountOf(dir, mounts) {
  const p = String(dir || '');
  const under = (m) => (/[\\/]$/.test(m) ? p.toLowerCase().startsWith(m.toLowerCase()) : p === m || p.startsWith(`${m}/`) || p.startsWith(`${m}\\`));
  return mounts.filter((m) => typeof m === 'string' && m && under(m)).sort((a, b) => b.length - a.length)[0] || null;
}

const TMP_FACT = 'tests and builds fail when it fills up';

export function detectMachine(board, opts = {}) {
  const computers = detectComputer(board, opts);
  // A background job that failed, here or on a linked computer (setup/userunits.mjs): one row each, while it fails.
  const health = act('open', { href: '#/computer/health', label: 'Open Health' });
  const jobs = [];
  for (const u of board.machine?.units ?? []) jobs.push(makeItem({ kind: 'machine', cls: 'machine', subject: `job ${u.unit}`, since: u.since ?? null, state: ['unit', u.code], facts: [`background job ${u.unit} failed${u.code != null ? ` with exit code ${u.code}` : ''}`, u.missing ? 'a program it runs is missing' : null], acts: [health], why: 'Fix it or remove it; Health says how.' }));
  for (const c of board.computers ?? []) for (const n of (c.failed ?? []).slice(0, 5)) jobs.push(makeItem({ kind: 'machine', cls: 'machine', subject: `job ${n} on ${c.name}`, state: ['unit'], facts: [`background job ${n} failed on computer ${c.name}`], acts: [act('open', { href: '#/computers', label: 'Open Computers' })], why: 'Open its Health: it says how to fix it.', target: { computer: c.name } }));
  const m = board.machine;
  if (!m) return [...computers, ...jobs];
  const out = [...computers, ...jobs];
  // The keeper (src/keeper/keep.mjs) went back to an older version or gave up: one row, in its own words.
  if (m.keeper && typeof m.keeper.text === 'string') {
    out.push(makeItem({ kind: 'machine', cls: 'machine', subject: 'Hoprig start', state: m.keeper.kind, facts: [m.keeper.text], acts: [m.keeper.kind === 'rollback' ? act('open', { href: '#/settings/updates', label: 'Open Updates' }) : act('open', { href: '#/computer/health', label: 'Open Health' })], why: m.keeper.kind === 'rollback' ? 'Update again when you are ready.' : 'See what was tried, then restart.' }));
  }
  // Health's one row (src/machines/doctornote.mjs): fixes that wait for his yes, what only he can do, a fix Hoprig gave
  // up making by itself (it failed twice in a row: one fact each, with what it said), an update that was undone (and
  // that Automatic does not try that version again), the gateway's update that went only after a day without a quiet
  // moment (and why it waited). Fixes Hoprig makes by itself and updates that wait for a quiet moment are never a row.
  const d = m.doctor;
  const undone = d && d.undone && !(d.undone.id === 'hoprig' && m.keeper?.kind === 'rollback') ? d.undone : null; // the keeper's row says it
  const late = d && d.overdue ? d.overdue : null;
  if (d && (d.ask?.length || d.owner?.length || d.failed?.length || undone || late)) {
    const n = (k) => d[k]?.length || 0;
    out.push(makeItem({
      kind: 'machine', cls: 'machine', subject: 'Health', key: 'doctor', since: undone ? undone.at : late ? late.at : null, state: ['doctor', n('ask'), n('owner'), (d.failed || []).map((f) => f.label).join('|'), undone?.id ?? null, late ? `${late.id}@${late.at}` : null],
      facts: [
        n('ask') ? `${n('ask')} need${n('ask') === 1 ? 's' : ''} your yes: ${d.ask.join(', ')}` : null,
        n('owner') ? `${n('owner')} only you can do: ${d.owner.join(', ')}` : null,
        ...(d.failed || []).slice(0, 3).map((f) => `could not fix ${f.label} by itself${f.said ? `: ${f.said}` : ''}`),
        undone ? `the update of ${undone.title}${undone.to ? ` to ${undone.to}` : ''} was undone${undone.from ? `: ${undone.from} is back` : ''}` : null,
        undone && undone.to ? `Automatic does not try ${undone.to} again; a newer version goes by itself` : null,
        late ? `the update of ${late.title} waited ${late.hours} h for a quiet moment${late.why ? `: ${late.why}` : ''}` : null,
        late ? `then it went when no session here was working${late.ok && late.to ? `: now ${late.to}` : late.ok ? '' : ', and did not update'}` : null,
      ],
      acts: [health],
      why: n('ask') ? 'Fix on Health asks once for all of them.' : undone ? 'Update again on Health when you are ready.'
        : late ? `Something kept ${late.title} busy all that time: another computer, an open page of it, or anyone who can reach its address.`
          : n('failed') && !n('owner') ? 'Fix on Health tries it again; Hoprig tries again by itself after the next start.' : 'Health shows the exact step for each.',
    }));
  }
  const tasks = act('open', { href: '#/desktop/tasks', label: 'Open Tasks' });
  // A full disk: the Task manager on its Disks part (where the room of each disk is), never the list of processes.
  const disksAct = act('open', { href: '#/desktop/tasks?part=disks', label: 'Open Disks' });
  const cpus = num(m.cpus);
  const load = num(m.load1);
  if (cpus && load != null && load / cpus > LOAD_PER_CPU) {
    // board.elsewhere: an allowed computer with room (operator/where-hold.mjs); its act holds only Tia's new starts.
    const to = board.elsewhere;
    const held = board.elsewhereHeld;
    // Each line fits its limit (item.mjs: a fact 100, the why 160) with the longest label he can give (40), so none is cut.
    out.push(makeItem({ kind: 'machine', cls: 'machine', subject: 'load', state: 'over', facts: [`load ${load.toFixed(1)} on ${cpus} CPUs (${(load / cpus).toFixed(1)} per CPU)`, `above ${LOAD_PER_CPU} per CPU everything slows down`, to ? `${to.label} has room for Tia's new work; nothing that runs moves` : held ? `Tia's new work starts on ${held.label} since ${held.since.slice(11, 16)} UTC` : null, held && !to ? CALM_END : null], acts: to ? [act('elsewhere', { label: `Start new work on ${to.label}` }), tasks] : [tasks], target: to ? { to: to.name, label: to.label } : null, why: to ? `Start new work on ${to.label} until this computer has been calm for 10 minutes (2 hours at most). Undo is under Computers.` : 'See which processes take the CPU.' }));
  }
  const total = num(m.memTotal);
  const avail = num(m.memAvailable);
  if (total && avail != null && (avail / total) * 100 < MEM_FREE_PCT) {
    out.push(makeItem({ kind: 'machine', cls: 'machine', subject: 'memory', state: 'low', facts: [`${gb(avail)} of ${gb(total)} available (${Math.round((avail / total) * 100)} %)`], acts: [tasks], why: 'See which processes hold the memory.' }));
  }
  const own = num(m.ownTemp) > 0 ? m.ownTemp : 0;
  // The temporary folder on a disk of the list: that disk's card says it, and no second card counts the same disk.
  const tmpOn = typeof m.tmp?.mount === 'string' ? m.tmp.mount : null;
  const full = (place, pct, tmpHere = false) => {
    const clean = own > 0 && pct >= CLEAN_PCT;
    return makeItem({
      kind: 'machine', cls: 'machine', subject: place, state: ['full', clean], facts: [`${place} is ${Math.round(pct)} % full`, place === 'the temporary folder' ? TMP_FACT : tmpHere ? `the temporary folder is on it: ${TMP_FACT}` : null, clean ? `${bytesWords(own)} of it is Hoprig\'s own old files` : null],
      acts: clean ? [act('clean'), disksAct] : [disksAct], recommended: clean ? 'clean' : undefined, why: clean ? 'Hoprig removes only its own old logs and temporary folders, never your files.' : 'Free some room before work fails for it.',
      ...(clean ? { target: { clean: true } } : {}),
    });
  };
  const carded = new Set();
  for (const d of m.disks ?? []) {
    if (num(d.usedPct) < DISK_PCT) continue;
    carded.add(d.mount);
    out.push(full(`disk ${d.mount}`, d.usedPct, tmpOn != null && d.mount === tmpOn));
  }
  if (num(m.tmp?.usedPct) >= DISK_PCT && !(tmpOn != null && carded.has(tmpOn))) out.push(full('the temporary folder', m.tmp.usedPct));
  return out;
}
