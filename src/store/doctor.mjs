// `hoprig store doctor`: what is missing per store for this app, each said as the next step with its link where the step
// is on a website. Reads files only, unless `online`: then one dry edit of Play (made and dropped again, nothing
// changes) says whether the key reaches the app and whether its first upload was made in the Play Console.
import { ascPlatform, isPinned, ascPlace, loadPin } from './asc.mjs';
import { appleKey, findAppleKeys, playKey } from './keys.mjs';
import { appleListing, builtFiles, playListing, readIds } from './listing.mjs';
import { LINKS, next } from './words.mjs';

const item = (ok, what, step = null, link = null) => ({ ok, what, ...(ok ? {} : { next: step }), ...(link && !ok ? { link } : {}) });

/**
 * o: { tools (the tools folder), play (a client, for `online`), online, home }. → { play: [item], apple: [item], ready:
 * { play, apple } } where an item is { ok, what, next?, link? }.
 */
export async function doctor(root, o = {}) {
  const ids = readIds(root);
  const built = builtFiles(root);
  const play = [];
  const apple = [];
  if (ids.problems.length) for (const p of ids.problems) play.push(item(false, p, next.idsFile));

  play.push(item(!!ids.android, 'the Android package in store/store.json', next.idsFile));
  play.push(item(!!playKey(), 'a Play key given to Hoprig', next.playKey, LINKS.playAccess));
  const pl = playListing(root);
  play.push(item(Object.keys(pl.locales).length > 0, 'the Play listing files', next.playListing));
  for (const p of pl.problems) play.push(item(false, p, 'Make the text shorter'));
  play.push(item(!!built.aab, 'an app bundle (.aab)', next.aab));
  if (o.online && ids.android && o.play) {
    try {
      const e = await o.play.insertEdit(ids.android.package);
      await o.play.deleteEdit(ids.android.package, e.id).catch(() => {});
      play.push(item(true, 'Play takes the key for this app'));
    } catch (e) {
      if (e.status === 403 || e.status === 404) play.push(item(false, 'Play takes the key for this app', `${next.firstUpload}. If it was made: ${next.playInvite}`, LINKS.playConsole));
      else play.push(item(false, 'Play takes the key for this app', `Play could not be asked (${e.message}): run hoprig store doctor --online again later`));
    }
  }
  // Not a step Hoprig can check (the account's kind is not in the API): said once, as a note.
  play.push({ ok: true, what: 'production on a new personal account', note: next.testers, link: LINKS.playTesters });

  apple.push(item(!!ids.ios, 'the App Store Connect app in store/store.json', next.appId, LINKS.ascApps));
  const key = appleKey();
  const found = key ? [] : findAppleKeys(o.home);
  apple.push(item(!!key, 'an App Store Connect key given to Hoprig', found.length ? next.appleFound(found[0].file, found[0].keyId) : next.appleKey, LINKS.ascKeys));
  const p = ascPlatform(o.platform, o.arch);
  const pin = loadPin();
  if (!p) apple.push(item(false, 'asc for this computer', next.ascPlatform));
  else apple.push({ ok: true, what: 'asc for this computer', ...(pin && o.tools && (await isPinned(ascPlace(o.tools, pin.version, p), pin.platforms[p])) ? {} : { note: next.ascLater }) });
  const al = appleListing(root);
  apple.push(item(Object.keys(al.locales).length > 0, 'the App Store texts', next.appleListing));
  for (const x of al.problems) apple.push(item(false, x, 'Make the text shorter'));
  apple.push(item(!!built.ipa, 'an .ipa built on a Mac', next.ipa));
  apple.push({ ok: true, what: 'App Privacy', note: next.privacy, link: LINKS.ascApps });

  const ready = (list) => list.every((x) => x.ok);
  return { play, apple, ready: { play: !!ids.android && ready(play), apple: !!ids.ios && ready(apple) } };
}

/** The doctor's answer as lines for a terminal: a mark, what, and the next step under it. */
export function doctorLines(d) {
  const lines = [];
  for (const [s, name] of [['play', 'Google Play'], ['apple', 'App Store']]) {
    lines.push(`${name}: ${d.ready[s] ? 'ready' : 'not ready yet'}`);
    for (const x of d[s]) {
      lines.push(`  ${x.ok ? (x.note ? '-' : 'ok') : 'NO'}  ${x.what}`);
      if (x.next) lines.push(`      next: ${x.next}`);
      if (x.note) lines.push(`      note: ${x.note}`);
      if (x.link) lines.push(`      ${x.link}`);
    }
  }
  return lines;
}
