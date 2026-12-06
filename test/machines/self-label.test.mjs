// The own entry of a computer on its Computers page: the name the owner gave (server.machineLabel), else its workspace
// label, and only then its host name (second real run: gamma showed its host name).
import assert from "node:assert/strict";
import test from "node:test";
import { dropWorld } from "../workspace/dropfix.mjs";

const w = await dropWorld("selflabel", { labels: ["gamma"] });
test.after(() => w.cleanup());
const [G] = w.computers;
const { defaultHubLabel } = await import("../../src/machines/hub.mjs");
const { saveConfig } = await import("../../src/config.mjs");

test("the own entry carries the workspace label when the owner gave no other name", () => {
  G.use();
  saveConfig({ server: { machineLabel: undefined } });
  assert.equal(defaultHubLabel(), "gamma");
  saveConfig({ server: { machineLabel: "Office box" } });
  assert.equal(defaultHubLabel(), "Office box", "his own name wins");
});
