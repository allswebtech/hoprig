// After the confirm the new computer turns the old hub s token into a back right: that token then reaches only the four
// back routes, and the gate answers anything else with 403 token-forbidden (the relay makes it bad-answer). The old hub s
// look must take that as the move being done and queue the follow notices (found by the first real run with three
// dashboards: no computer followed). It must never take it as the receiver going back to waiting (two hubs).
import assert from "node:assert/strict";
import test from "node:test";
import { fullMove, moveWorld } from "./world.mjs";

const W = await moveWorld("hmove-backright-follow");
test.after(() => W.cleanup());
const { readOutgoing } = await import("../../src/move/send.mjs");
const { movedMode } = await import("../../src/move/mode.mjs");
const { classifyRefusal } = await import("../../src/machines/relay.mjs");
const { tokenMayReach } = await import("../../src/machines/index.mjs");
const T = await import("../../src/machines/tokens.mjs");
const { loadConfig, saveConfig } = await import("../../src/config.mjs");

test("the old hub queues the follow notices when its token on the new hub became a back right", async () => {
  const id = "c".repeat(12);
  W.callTokenId = id;
  W.N.use();
  const s = loadConfig().server || {};
  saveConfig({ server: { ...s, tokens: [...(s.tokens || []), { id, hash: "e".repeat(64), name: "alpha", hub: true }] } });
  const spy = { queued: 0 };
  const fw = await import("../../src/move/followwire.mjs");
  W.featureOpts = {
    followWire: true,
    hubIds: async () => new Set([id]),
    handOverTo: async () => { spy.queued++; },
    followDeps: {
      prepare: async () => ({ to: { label: "gamma", id: "g", url: "https://gamma.example.test" }, epoch: 1, grants: {} }),
      abort: async () => {},
      become: fw.become,
    },
  };
  W.rebuild();
  // The gate of the new computer, as the server runs it before the route: the stored token decides what it reaches.
  W.alter = (o, r) => {
    W.N.use();
    const entry = T.storedTokens().find((t) => t.id === id);
    W.A.use();
    if (entry && !tokenMayReach(o.path.split("?")[0], entry, W.clock.t)) throw classifyRefusal("gamma", 403, { code: "token-forbidden" });
    return r;
  };
  await fullMove(W);
  W.N.use();
  assert.ok(T.storedTokens().find((t) => t.id === id && t.back), "alpha s token on gamma is a back right now");
  W.A.use();
  assert.ok(movedMode(), "alpha handed over");
  assert.ok(readOutgoing(), "alpha still waits for gamma to be the hub");
  for (const step of [10_000, 2_000, 60_000]) {
    W.clock.t += step;
    await W.tickOf(W.A);
  }
  W.A.use();
  assert.equal(spy.queued, 1, "the notices are queued once");
  assert.equal(readOutgoing(), null, "the move is done");
  assert.ok(movedMode(), "alpha stays moved: never a second hub");
  W.alter = null;
});
