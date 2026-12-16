// How far the editor reaches for one request. The owner's own page (this dashboard's signed-in page, or the page of a
// main computer of his that relays it with its page mark: workspace/whomay.mjs ownerPageOnly) opens every folder this
// user can open, as a terminal can; anyone else (another dashboard's plain token, Tia's door) keeps to the folders of
// the setting (server.roots and server.reach, folders.mjs reachRoots). Either way paths.mjs keeps its locks: Hoprig's
// own folders, the files and folders that hold a sign-in, private folders (no-ai), git's own folders, all judged after
// symlinks are resolved.
import { diskRoots, reachRoots } from '../server/folders.mjs';

let deps = null;
const load = async () => {
  if (!deps) {
    // Late, as folders.mjs does: both import modules that import this folder's paths.mjs.
    const [{ ownerPageOnly }, { tokenIdOf }] = await Promise.all([import('../workspace/whomay.mjs'), import('../machines/index.mjs')]);
    deps = { ownerPageOnly, tokenIdOf };
  }
  return deps;
};

/** True when `req` comes from the owner's own page (here or relayed by a main computer of his). */
export async function isOwnerPage(sctx, req) {
  const { ownerPageOnly, tokenIdOf } = await load();
  try {
    await ownerPageOnly(req, sctx, 'Opening any folder in the editor', { tokenId: tokenIdOf });
    return true;
  } catch {
    return false;
  }
}

/** The roots for this request: the tops of every disk for the owner's page, else the setting's folders. */
export async function editorRoots(sctx, req) {
  return (await isOwnerPage(sctx, req)) ? diskRoots() : reachRoots(sctx.config().server);
}
