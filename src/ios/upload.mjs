// The upload of a signed iPhone build to App Store Connect: handed over to the store part of Hoprig (`hoprig store`,
// its pinned `asc` program, src/store/asc.mjs), through this ONE function. Hoprig's iPhone part never talks to Apple's
// upload service itself, so there is one way up for every route (GitHub's Mac now, a Mac of his later).
//
//   uploadIpa({ ipa, key, root }, { asc }) → { ok, line, detail? }
//     root: the app's folder, whose store/store.json names the app in App Store Connect (ios.appId).
//     asc: the store part's function ({ ipa, keyFile, keyId, issuerId, appId }) → { ok, line, detail? }; tests give a fake.
//     Without the store part on this computer: { ok: false, code: 'no-store', line } and the build stays where it is.
export const NO_STORE = 'The upload to App Store Connect is done by the store part of Hoprig, which is not on this computer yet; the signed build is kept here.';

async function storeParts() {
  try {
    const [a, l] = await Promise.all([import('../store/asc.mjs'), import('../store/listing.mjs')]);
    return typeof a.uploadIpa === 'function' && typeof l.readIds === 'function' ? { upload: a.uploadIpa, readIds: l.readIds } : null;
  } catch {
    return null;
  }
}

export async function uploadIpa({ ipa, key, root = null }, { asc } = {}) {
  const store = await storeParts();
  const run = asc || (store && store.upload);
  if (!run) return { ok: false, code: 'no-store', line: NO_STORE };
  const ios = store && root ? store.readIds(root).ios : null;
  const r = await run({ ipa, keyFile: key.file, keyId: key.keyId, issuerId: key.issuerId, appId: ios ? ios.appId : null });
  return { ok: !!(r && r.ok), line: (r && typeof r.line === 'string' && r.line) || (r && r.ok ? 'Uploaded to App Store Connect.' : 'The upload to App Store Connect did not go through.'), ...(r && r.detail ? { detail: String(r.detail).slice(0, 200) } : {}) };
}
