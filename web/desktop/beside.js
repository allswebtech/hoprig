// The Editor's Open to the Side on the desktop: a second window of the same app beside the one it was asked in, the
// two as the left and right halves of the area. The Editor has one tab group, so this is its "two files side by side".
import { toast } from '../lib.js';
import { appById } from './apps.js';
import { MIN_W } from './layout.js';

/**
 * A second window of the app of window `fromId` at `hash` (an address of this page, its computer in it), snapped to
 * the right half and `fromId` to the left. Where two halves would be narrower than a window can be, or past the window
 * limit, nothing opens (said once). → the new window's id, or null.
 */
export function openBeside(wm, area, fromId, hash) {
  const from = wm.list().find((w) => w.id === fromId);
  if (!from) return null;
  if (area.clientWidth < 2 * MIN_W) {
    toast('Two windows side by side do not fit here: make the browser window wider.', { kind: 'info' });
    return null;
  }
  if (!wm.canOpen()) return null;
  wm.setSnap(fromId, 'l');
  return wm.open(from.app, hash, { title: appById(from.app).title, snap: 'r' });
}
