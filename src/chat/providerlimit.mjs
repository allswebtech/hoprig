// A chat at a usage limit marks its provider the way a terminal session's limit does: with markLimited, the one mark
// the launcher and the watcher write (src/autoswitch.mjs), so Home, the provider lists, Tia and every default that
// picks a provider see it. The mark goes the same ways: its reset time passes, another Claude account signs in, or a
// turn on that provider goes well and really answers (here). A limit of one model ("You've hit your Fable limit") marks
// the provider for that family only (autoswitch.mjs markLimited); only a good turn on that family clears it.
import fs from 'node:fs';
import path from 'node:path';
import { profilesDir } from '../paths.mjs';
import { clearLimited, limitedProfiles, markLimited, markModels, parseResets } from '../autoswitch.mjs';
import { clearRefused, fileTag, handoffSince, noteRefused, refusedOf } from '../routerstate.mjs';
import { detectLimit, modelFamily } from '../server/limits.mjs';

/**
 * A Claude Code turn that ended on the provider's usage limit, not on another error a chat also shows as a limit (a full context,
 * a per-minute 429): the plan's windows refused, or the message is one the terminal watcher reads as a limit
 * (src/server/limits.mjs), or one of Claude Code's -p forms ("Claude AI usage limit reached|<time>", "5-hour limit
 * reached ∙ resets 2am", "Weekly limit reached ∙ …").
 */
export const usageLimitText = (text) => !!detectLimit(text) || /\b(?:usage|5-hour|weekly|fable|haiku|mythos|opus|sonnet) limit reached\b/i.test(text);

// When the plan's windows that refused start again (epoch ms), from what the chat last read.
const refusedWindows = (c) => Object.values(c.limits || {}).filter((w) => w && w.status === 'rejected' && Number.isFinite(w.resetsAt)).map((w) => w.resetsAt);

// The router handed this chat's conversation to another subscription during the turn that just ended (Auto mode: the
// router may not use a subscription's token itself, so it answers with a limit and writes the hand-off down). The words
// it answers with are made up, so Hoprig's own record is the fact, not the words.
const handedOff = (c) => !!(c.conversationId && handoffSince(c.conversationId, ((c.limit && c.limit.at) || Date.now()) - 120_000));

/**
 * The model chat `c` works on, for the marks of one model (autoswitch.mjs holdsModel): the one the owner chose (a live
 * change sets it at once), else the one Claude Code said it started on (its own default resolved), else '' (not known).
 */
export const chatModel = (c) => (c && (c.model || c.liveModel)) || '';

/** The turn of chat `c` ended at the provider's usage limit (the test above, one place for the marker and the mover). */
export function endedOnUsageLimit(c) {
  const claude = ((c.engine && c.engine.id) || 'claude') === 'claude';
  return c.lastEnd === 'limit' && (!claude || c.limit?.error === 'auth' || refusedWindows(c).length > 0 || usageLimitText((c.limit && c.limit.text) || '') || handedOff(c));
}

// A turn that went well AND asked the model something. At a limit Claude Code ends the turns that a background task's
// notice starts as "success" without any request (no output): such a turn says nothing about the provider's limit.
const answered = (c, ev) => ((c.engine && c.engine.id) || 'claude') !== 'claude' || !!(ev.usage && ev.usage.output > 0);

/**
 * After a turn of chat `c` (ev: how the turn ended). The reset time is the one Claude Code's message says, else the
 * latest reset of the plan's windows that refused (c.limits), else the cooldown of the settings. o: { auto (the name of
 * Auto mode: the router marks its own providers), poke() (the dashboard looks again) }.
 */
export function limitMark(c, ev, o = {}) {
  if (!c.profile || c.profile === o.auto) return;
  try {
    // Only a turn that really ended at a usage limit. Another coding tool's turn ends at one only when its engine says
    // so (hear.mjs: ev.limited), and that is the answer. A Claude Code turn that hear.mjs shows as a limit marks only
    // when the plan's window refused or the words are Claude Code's for a usage limit: a full context or a per-minute
    // 429 also ends as one in the chat, and another provider would not help there.
    const text = (c.limit && c.limit.text) || '';
    const refused = refusedWindows(c);
    if (c.lastEnd === 'limit' && c.limit?.error === 'auth') {
      if (oldSignin(c, c.profile)) return; // its process holds the token from before a new sign-in: it starts again (automove.mjs)
      // Claude refused this provider's sign-in: every chooser skips it until its token is renewed (routerstate.mjs).
      noteRefused(c.profile, text);
      o.poke?.();
    } else if (endedOnUsageLimit(c)) {
      if (oldSignin(c, c.profile)) return; // the limit of the account signed in before: the new one is not at it
      markLimited(c.profile, { until: parseResets(text) || (refused.length ? Math.max(...refused) : null), reason: 'chat', text });
      o.poke?.();
    } else if (ev && ev.ok && answered(c, ev) && (limitedProfiles()[c.profile] || refusedOf(c.profile))) {
      // A mark of one model goes only with a good turn on that family: one on another model says nothing of it (and
      // a model not known neither).
      const l = limitedProfiles()[c.profile];
      const fams = l ? markModels(l) : [];
      if (l && (!fams.length || fams.includes(modelFamily(chatModel(c))))) clearLimited(c.profile);
      clearRefused(c.profile);
      o.poke?.();
    }
  } catch {
    /* a state folder that cannot be written does not break the chat */
  }
}

/**
 * The one test for a new sign-in: chat `c`'s process runs as subscription `as` with an older sign-in than the one in its
 * file now (by short hash). With no process: the one work is owed under (c.signinOwed, automove.mjs carryOn).
 */
export function oldSignin(c, as) {
  if (!c || !as) return false;
  const tag = c.session ? c.startTag : c.signinOwed && c.signinOwed.as === as ? c.signinOwed.tag : '';
  if (!tag) return false;
  const now = fileTag(as);
  return !!now && now !== tag;
}

/**
 * The provider's file was written after this chat's process started. Only for a process that started with no
 * subscription token (a key, a gateway: no tag to compare); a subscription's sign-in is oldSignin's.
 */
export function tokenRenewed(c) {
  try {
    if (!c.session || !c.envStamp || !c.profile || c.profile === 'auto') return false;
    return fs.statSync(path.join(profilesDir(), `${c.profile}.env`)).mtimeMs > c.envStamp;
  } catch {
    return false;
  }
}
