// A running chat feature on the computer that hands over, with a chat whose coding tool still runs (the stand-in, as in the
// real run: its process stays up after a turn until it is idle). After enterMoved sealed and removed chats.json, no save may
// write the handed-over chats back and no route may list them (real run 4c: alpha wrote both chats back 1.8 s after the
// hand-over, and gamma listed every chat twice). The same rule holds on any computer that hands over (the move back too).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { fullMove, moveWorld } from "./world.mjs";

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "chat", "fixtures", "fake-claude.mjs");
const W = await moveWorld("hmove-chats-running");
const { A } = W;
test.after(() => W.cleanup());
const { loadConfig, saveConfig } = await import("../../src/config.mjs");
const { chatFeature } = await import("../../src/chat/feature.mjs");
const file = () => path.join(A.home, ".state", "chats.json");
const onDisk = () => (fs.existsSync(file()) ? JSON.parse(fs.readFileSync(file(), "utf8")).map((r) => r.id) : null);
const until = async (what, fn, ms = 20_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const r = await fn();
    if (r) return r;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((res) => setTimeout(res, 50));
  }
};

test("after the hand-over a chat whose coding tool still runs is neither listed nor written back", { skip: process.platform === "win32" && "POSIX stand-in", timeout: 60_000 }, async () => {
  A.use();
  const proj = path.join(A.home, "Workspace", "projects", "shop");
  fs.mkdirSync(proj, { recursive: true });
  saveConfig({ server: { ...loadConfig().server, roots: [path.join(A.home, "Workspace")] } });
  fs.writeFileSync(file(), "[]\n", { mode: 0o600 });
  class HttpError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }
  const ctx = { HttpError, config: () => loadConfig(), readJson: async (req) => req.body || {}, backend: { list: async () => [] }, caller: () => "page" };
  const f = chatFeature(ctx, { command: { command: process.execPath, args: [FAKE] }, idleMs: 60_000, resolveEnv: async () => ({ ...process.env }) });
  test.after(() => f.close());
  const list = async () => {
    A.use();
    const r = f.routes.find(([m, re]) => m === "GET" && re.test("/api/chats"));
    return (await r[2]({ headers: {} }, r[1].exec("/api/chats"), new URLSearchParams(), null)).chats.map((c) => c.chatId).sort();
  };
  const open = await f.open({ dir: proj, profile: "shop-api", text: "look over the shop" });
  const c = f.held(open.id);
  await until("the first turn ends, the process stays", () => c.events.some((e) => e.kind === "turn-end") && !c.turn && c.session);
  assert.deepEqual(await list(), [open.id]);
  assert.deepEqual(onDisk(), [open.id]);
  await fullMove(W);
  A.use();
  assert.equal(onDisk(), null, "the move took the list");
  assert.deepEqual(await list(), [], "the moved computer lists nothing");
  A.use();
  assert.equal(onDisk(), null, "the look after the hand-over wrote nothing back");
  c.working = { turn: true, work: [], at: 1 };
  c.emit("status");
  A.use();
  assert.equal(onDisk(), null, "a later status save writes nothing");
  await until("the process of the handed-over chat ended", () => !c.session);
});
