// The trust notice's folder, as Claude Code draws it on a narrow terminal: a long path wraps over several lines, and
// the card shows it whole (src/askcard.mjs trustWords).
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { noticeOnScreen } = await import('../src/askcard.mjs');

test('LBL-47: a folder wrapped over lines is read whole, up to the question', () => {
  const screen = [' Accessing workspace:', '', ' /home/someone/.cache/hoprig-work/scratch/audit', ' -2026-12-02/chats/home/workspace/projects/app', '',
    ' Quick safety check: Is this a project you created or one you trust? (Like your own code)',
    ' Claude Code\'ll be able to read, edit, and execute files here.', ' ❯ No, exit', '   Yes, I trust this folder', ' Enter to confirm · Esc to cancel'].join('\n');
  const n = noticeOnScreen(screen);
  assert.equal(n.notice.folder, '/home/someone/.cache/hoprig-work/scratch/audit-2026-12-02/chats/home/workspace/projects/app');
  // One line stays one line.
  assert.equal(noticeOnScreen(screen.replace(/audit\n -2026-12-02\/chats\/home\/workspace\/projects\/app/, 'audit')).notice.folder, '/home/someone/.cache/hoprig-work/scratch/audit');
});
