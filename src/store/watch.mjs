// The stores' reviews in Work's Progress (src/work/pulse.mjs workUnits): one row for each release a store reviews or
// reviewed, from the release files of the workspace's apps (store/releases/*.json) and nothing else: no store is asked
// here (the dashboard's look, feature.mjs, keeps those files new). A row says what the review says: in review,
// approved (his press in the store releases it), rejected with the reason; a release that went live is done.
import { appsIn } from './apps.mjs';
import { STORES, listStates } from './state.mjs';
import { REVIEW, STORE_NAME, WAITING } from './words.mjs';

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** The line under a row: what the store's review says, in words. */
export function watchLine(review) {
  if (review.state === 'rejected') return `Rejected${review.reason ? `: ${review.reason}` : ''}`;
  if (review.state === 'approved') return 'Approved: release it in the store when you want it out';
  return cap(REVIEW[review.state] || REVIEW.unknown);
}

/** Progress units of type "store" for the apps under `projectsDir`. */
export function storeUnits(projectsDir) {
  const out = [];
  for (const a of appsIn(projectsDir)) {
    for (const s of listStates(a.root)) {
      for (const st of STORES) {
        const r = s[st].review;
        if (!r || !r.state) continue;
        const live = r.state === 'live';
        // Only what waits (for the store or for him) and what went live; a release taken back or never sent is no news.
        if (!live && !WAITING.includes(r.state) && r.state !== 'approved' && r.state !== 'rejected') continue;
        out.push({
          id: `store:${a.name}:${s.version}:${st}`, type: 'store', title: `${STORE_NAME[st]}: ${a.name} ${s.version}`, project: a.project, kind: 'store',
          state: live ? 'done' : 'waiting', startedAt: r.at || null, endedAt: live ? r.at || null : null, reason: watchLine(r), tokens: null, steps: null,
          lastAt: r.at || null, waitsSince: live ? null : r.at || null, item: null, run: null, schedule: null, scheduleLabel: null, model: null, mine: true,
          review: { store: st, state: r.state, link: typeof r.link === 'string' ? r.link : null },
        });
      }
    }
  }
  return out;
}
