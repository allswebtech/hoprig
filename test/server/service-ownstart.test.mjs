// A dashboard started by hand from another copy of the product (a checkout, a test) never points the owner's installed
// service at itself: only the copy the service itself starts writes the service files again at its start. Once a test
// started `serve` from a checkout with the real home; the real unit then named that checkout, which was removed later,
// and the dashboard did not start after the next restart. Linux, real `serve`, a home of its own, traps on PATH.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { sandbox } from "./helpers.mjs";
import { traps } from "../machines/traps.mjs";

const skip = process.platform !== "linux" && "systemd units";
const box = sandbox("service-ownstart");
test.after(() => box.cleanup());
const BIN = path.resolve(import.meta.dirname, "../../bin/hoprig.mjs");
const unitDir = path.join(box.home, ".config", "systemd", "user");
const unitFile = path.join(unitDir, "hoprig.service");

const freePort = () => new Promise((r) => { const s = http.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });

/** `serve` in the box with `first` on PATH before the traps; resolves once its start is over (the address is printed). */
async function serve(name, first = []) {
  const trap = traps(path.join(box.root, name));
  const cbin = path.join(box.root, name, "cbin");
  fs.mkdirSync(cbin, { recursive: true });
  fs.writeFileSync(path.join(cbin, "claude"), "#!/bin/sh\ncase \"$1\" in --version) echo \"1.0.0 (Claude Code)\";; auth) exit 1;; *) exit 0;; esac\n", { mode: 0o755 });
  const port = await freePort();
  const env = { ...process.env, HOME: box.home, USERPROFILE: box.home, APPDATA: path.join(box.home, "AppData", "Roaming"), LOCALAPPDATA: path.join(box.home, "AppData", "Local"), XDG_CONFIG_HOME: path.join(box.home, ".config"), PORT: String(port), HOPRIG_PASSWORD_FILE: path.join(box.root, "pw.txt"), HOPRIG_HUB: "1", PATH: trap.path(...first, cbin) };
  delete env.XDG_RUNTIME_DIR;
  delete env.DBUS_SESSION_BUS_ADDRESS;
  const child = spawn(process.execPath, [BIN, "serve"], { env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (c) => (out += c));
  child.stderr.on("data", (c) => (out += c));
  const exited = new Promise((r) => child.once("exit", r));
  const up = await Promise.race([
    (async () => { while (!/dashboard: http/.test(out)) await new Promise((r) => setTimeout(r, 100)); return true; })(),
    exited.then(() => false),
  ]);
  child.kill("SIGTERM");
  await exited;
  return { up, out, trap };
}

test("a dashboard started from another copy leaves the installed unit as it is and starts no systemctl", { skip, timeout: 60_000 }, async () => {
  fs.mkdirSync(unitDir, { recursive: true });
  const theirs = "# Written by `hoprig service install`.\n[Service]\nExecStart=\"/opt/n/bin/node\" \"/opt/app/bin/hoprig.mjs\" serve\n"; // seal: a value no program is started with
  fs.writeFileSync(unitFile, theirs);
  const r = await serve("other");
  assert.ok(r.up, r.out);
  assert.equal(fs.readFileSync(unitFile, "utf8"), theirs, "the unit still names the installed copy");
  assert.deepEqual(r.trap.calls(), [], "no systemctl daemon-reload on the service manager");
  assert.equal(fs.existsSync(path.join(unitDir, "hoprig-keep.service")), false, "no keeper unit made beside it");
});

test("the copy the unit names still writes its older unit again at its start, and systemd reads it", { skip, timeout: 60_000 }, async () => {
  const sd = await import("../../src/server/service/systemd.mjs");
  const older = sd.unitText({ env: { PATH: "/install/bin" }, locales: null }).replace(/^OOM.*\n/gm, ""); // seal: a value no program is started with
  fs.writeFileSync(unitFile, older);
  const stand = path.join(box.root, "stand");
  fs.mkdirSync(stand, { recursive: true });
  const log = path.join(box.root, "systemctl.log");
  fs.writeFileSync(path.join(stand, "systemctl"), `#!/bin/sh\necho "$*" >> "${log}"\nexit 0\n`, { mode: 0o755 });
  const r = await serve("own", [stand]);
  assert.ok(r.up, r.out);
  assert.match(fs.readFileSync(unitFile, "utf8"), /^OOMPolicy=continue$/m, "the newer rules are written");
  assert.match(fs.readFileSync(unitFile, "utf8"), /^Environment="PATH=\/install\/bin"$/m, "the PATH of the install stays");
  assert.equal(fs.readFileSync(log, "utf8").trim(), "--user daemon-reload");
  assert.deepEqual(r.trap.calls(), []);
});
