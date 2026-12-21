// The words of the backup (docs/BACKUP.md), as data: the Settings row's line, the line of "Before you format this
// computer", the set-up's choices and the recovery code's sheet. No page elements here (web/backup.js draws them).
import { ago, bytes } from './lib.js';

export const DESC = 'A sealed copy of Hoprig\'s own settings, providers, connectors, Tia and chats, kept off this computer. Your projects stay in git.';
export const ROW_TITLE = 'Back up Hoprig';
export const WHERE_TO_KEEP = 'Keep it where you keep your passwords, not on this computer: without it no backup opens, and Hoprig cannot show it again.';
export const CODE_TITLE = 'Your recovery code';
export const CODE_TEXT = 'It opens every backup of this computer. Hoprig shows it only now.';
export const CODE_DONE = 'I have kept it';

export const WHERE = Object.freeze([
  { kind: 'github', label: 'Your private GitHub repository', hint: 'Made for you if it is not there. A public one is refused.' },
  { kind: 'folder', label: 'A folder', hint: 'A folder on this disk does not survive a lost computer: pick a disk you sync or carry.' },
  { kind: 's3', label: 'An S3 bucket', hint: 'Any S3-compatible service: its address, the bucket and its key.' },
]);
export const DEFAULT_FOLDER = '~/Workspace/backups/hoprig';
export const DEFAULT_TIME = '03:30';

/** Where backups go, short: "GitHub", "a folder", "the bucket shop-backups". */
export function whereShort(t) {
  if (!t) return 'nowhere yet';
  if (t.kind === 'github') return 'GitHub';
  if (t.kind === 'folder') return t.path || 'a folder';
  return `the bucket ${t.bucket}`;
}

/** The Settings row's one line. */
export function summaryLine(v, now = Date.now()) {
  if (!v || !v.set) return 'Off';
  const when = v.daily ? `Daily at ${v.daily}` : 'When you say';
  const last = !v.last ? '' : v.last.ok ? ` · last ${ago(v.last.at, now, { dates: true })}` : ' · the last one failed';
  return `${when} to ${whereShort(v.target)}${last}`;
}

/** The line under "Back up Hoprig": the last backup, or what to do. */
export function lastLine(v, now = Date.now()) {
  if (v && v.running) return 'Making a backup now…';
  if (!v || !v.set) return 'No backup yet. Set it up once: after that it runs by itself every day.';
  if (!v.last) return `Set up to ${whereShort(v.target)}. No backup made yet.`;
  if (!v.last.ok) return `The last backup failed ${ago(v.last.at, now, { dates: true })}: ${v.last.error}`;
  const left = v.last.left && v.last.left.length ? ` Left out: ${v.last.left.join(', ')}.` : '';
  return `Last backup ${ago(v.last.at, now, { dates: true })} to ${whereShort(v.target)}, ${bytes(v.last.bytes)}.${left}`;
}

/** The one command that brings a backup back on a new computer, for the place set up. */
export function restoreLine(v) {
  const t = v && v.target;
  if (t && t.kind === 'github') return `On a new computer, one command brings it back: hoprig backup import github:${t.repo}`;
  if (t && t.kind === 's3') return 'On a new computer: hoprig backup setup with the same bucket, then hoprig backup import latest';
  return 'On a new computer, one command brings it back: hoprig backup import <the backup file>';
}
