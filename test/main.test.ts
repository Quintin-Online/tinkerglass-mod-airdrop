// main.c: the program from its start to its end, on a fake goggles tree.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { linuxC } from "../../../host/testing.ts";
import { BIN, C, http, launch, logged, rig, start, until, withCode, type Rig } from "./support/rig.ts";

const { test } = linuxC;

test("switched on, the status shows the address and a code, and the state file names the program", async () => {
  const r = await start(await rig());
  const s = r.status();
  assert.equal(s.tone, "green");
  // the code in large type and the address below it: the other way round Home's narrow card cuts the port off
  assert.match(s.value, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(s.tag, "CODE");
  assert.equal(s.detail, `http://127.0.0.1:${r.port}`);
  assert.equal(s.pid, String(r.child!.pid));
  const state = readFileSync(join(r.run, C.state_file), "utf8");
  assert.match(state, new RegExp(`^pid=${r.child!.pid}\\nstart=\\d+\\n$`));
  assert.match(r.log(), /serving 127\.0\.0\.1:\d+/);
  assert.ok(!r.log().includes(r.code.replace("-", "")) && !r.log().includes(r.code), "the code is not written to the log");
});

/** The tree with settings, as tinkerglass writes them. */
async function configured(text: string): Promise<Rig> {
  const r = await rig({ files: { "100MEDIA/DJI_0001.MP4": Buffer.from("hello") } });
  r.env.TG_CONFIG_FILE = join(r.root, "airdrop.conf");
  writeFileSync(r.env.TG_CONFIG_FILE, text);
  return r;
}

test("an own passphrase is what opens the page; neither the status nor the log tells it", async () => {
  const r = await configured("passphrase=Tiny whoop-2026\n");
  launch(r);
  await until("serving", () => r.status().tone === "green");
  assert.equal(r.status().value, "Your passphrase");
  assert.equal(r.status().tag, "");
  assert.equal(r.status().detail, `http://127.0.0.1:${r.port}`);
  const page = await http(r, "/?k=tiny+Whoop+2026");
  assert.equal(page.status, 200);
  const href = page.body.toString().match(/<a href="([^"]*)" download>/)![1];
  assert.equal(href, "/f/100MEDIA/DJI_0001.MP4?k=TINYWHOOP2026");
  assert.equal((await http(r, href)).status, 200);
  assert.equal((await http(r, "/?k=tinywhoop2025")).status, 403);
  assert.doesNotMatch(readFileSync(join(r.run, "status"), "utf8") + r.log(), /whoop/i);
});

test("with an empty passphrase, or settings that cannot be read, there is a new code as without one", async () => {
  for (const text of ["passphrase=\n", "other=1\n"]) assert.doesNotMatch((await start(await configured(text))).log(), /cannot read the settings/);
  const r = await configured("");
  rmSync(r.env.TG_CONFIG_FILE!);
  mkdirSync(r.env.TG_CONFIG_FILE!);
  await start(r);
  assert.match(r.log(), /cannot read the settings/);
});

test("a passphrase that cannot be used is said so, and nothing is served with a weaker one", async () => {
  for (const bad of ["short", "tiny whoop!", "a".repeat(C.passphrase_max + 1)]) {
    const r = await configured(`passphrase=${bad}\n`);
    assert.equal(spawnSync(BIN, ["toggle"], { env: r.env, timeout: 3000 }).status, 1, bad);
    assert.equal(r.status().tone, "red");
    assert.equal(r.status().value, "Passphrase not usable");
    assert.match(r.status().detail, new RegExp(`${C.passphrase_min} to ${C.passphrase_max} letters and digits`));
    assert.ok(!r.log().includes(bad), "the log does not tell it");
  }
});

test("when the Network link goes down or changes address, AirDrop switches itself off", async () => {
  const down = await start(await rig());
  down.linkDown();
  assert.equal(await down.exit, 0);
  assert.ok(!existsSync(join(down.run, C.state_file)) && !existsSync(join(down.run, "status")), "Home shows Off again");
  assert.match(down.log(), /the Network link is down/);

  const moved = await start(await rig());
  moved.linkUp("127.0.0.2");
  assert.equal(await moved.exit, 0);
  assert.match(moved.log(), /the Network link changed/);
});

test("when the card goes away, AirDrop switches itself off", async () => {
  const r = await start(await rig());
  renameSync(r.card, r.card + "-out");
  assert.equal(await r.exit, 0);
  assert.match(r.log(), /the card is gone/);
});

test("the switch starts it, and a second press switches it off", async () => {
  const r = await start(await rig(), "toggle");
  assert.equal((await http(r, withCode(r, "/"))).status, 200);
  assert.equal(spawnSync(BIN, ["toggle"], { env: r.env }).status, 0);
  assert.equal(await r.exit, 0);
  assert.ok(!existsSync(join(r.run, C.state_file)));
  assert.ok(!existsSync(join(r.run, "status")));
  assert.match(r.log(), /stopped: switched off/);
});

test("a second start while one runs is refused and leaves the first alone", async () => {
  const r = await start(await rig());
  const second = spawnSync(BIN, ["run"], { env: r.env });
  assert.equal(second.status, 1);
  assert.match(second.stderr.toString(), /already running/);
  assert.equal((await http(r, withCode(r, "/"))).status, 200);
});

test("a press that cannot start says why on the page, in red, and leaves no switch on", async () => {
  const cases: [Parameters<typeof rig>[0], string, RegExp][] = [
    [{ link: false }, "Network is off", /Turn Network on and wait until it is up/],
    [{ card: false }, "No recordings", /Insert a card that holds recordings/],
  ];
  // a card is in, but nothing was ever recorded on it
  const blank = await rig({ card: false });
  mkdirSync(blank.card);
  assert.equal(spawnSync(BIN, ["toggle"], { env: blank.env }).status, 1);
  assert.equal(blank.status().value, "No recordings");
  // the card's folder is a link to somewhere else: not followed
  const linked = await rig({ card: false });
  mkdirSync(join(linked.root, "elsewhere"));
  mkdirSync(linked.card);
  symlinkSync(join(linked.root, "elsewhere"), linked.dcim);
  assert.equal(spawnSync(BIN, ["toggle"], { env: linked.env }).status, 1);
  assert.equal(linked.status().value, "No recordings");
  for (const [opts, value, detail] of cases) {
    const r = await rig(opts);
    const p = spawnSync(BIN, ["toggle"], { env: r.env });
    assert.equal(p.status, 1, value);
    assert.ok(p.stderr.toString().includes(`airdrop: ${value}: `));
    assert.ok(r.log().includes(`cannot start: ${value} (`), r.log());
    const s = r.status();
    assert.equal(s.tone, "red");
    assert.equal(s.value, value);
    assert.match(s.detail, detail);
    assert.equal(s.pid, undefined, "the reading stays until the next press");
    assert.ok(!existsSync(join(r.run, C.state_file)));
  }
  // the port is taken
  const r = await rig();
  const taken = createServer().listen(r.port, "127.0.0.1");
  await new Promise((done) => taken.on("listening", done));
  const p = spawnSync(BIN, ["toggle"], { env: r.env });
  taken.close();
  assert.equal(p.status, 1);
  assert.equal(r.status().value, "Could not start");
  assert.match(r.status().detail, /port/);
});

test("a switch whose state cannot be recorded does not start: it could not be switched off again", async () => {
  const r = await rig();
  mkdirSync(join(r.run, C.state_file));               // the state file's name is taken by a folder
  const p = spawnSync(BIN, ["toggle"], { env: r.env });
  assert.equal(p.status, 1);
  assert.equal(r.status().value, "Could not start");
  assert.match(r.status().detail, /state/);
  await sleep(100);
  await assert.rejects(http(r, "/"), /ECONNREFUSED/, "nothing is listening");
});

test("without random numbers for the code it does not start", async () => {
  const r = await rig({ env: { FAULT_OPEN: C.random } });
  assert.equal(spawnSync(BIN, ["toggle"], { env: r.env }).status, 1);
  assert.equal(r.status().value, "Could not start");
  assert.match(r.status().detail, /random/);
});

test("a server that fails says so in red and leaves the switch off", async () => {
  const r = await rig({ env: { FAULT_POLL: "1" } });
  assert.equal(spawnSync(BIN, ["toggle"], { env: r.env }).status, 1);
  assert.equal(r.status().tone, "red");
  assert.equal(r.status().value, "Stopped");
  assert.match(r.log(), /stopped: the server failed/);
  assert.ok(!existsSync(join(r.run, C.state_file)));
});

test("a status that cannot be written is logged, and it serves all the same", async () => {
  const r = await rig();
  mkdirSync(join(r.run, "status"));                  // the status file's name is taken by a folder
  launch(r);
  await until("the serving line", () => /serving 127/.test(r.log()));
  assert.match(r.log(), /cannot write .*status/);
  assert.equal((await http(r, "/")).status, 403);
});

test("switched off while it is still starting, it leaves no state file", async () => {
  const r = await rig({ env: { FAULT_SIGACTION_MS: "150" } });
  launch(r);
  await until("the state file", () => existsSync(join(r.run, C.state_file)));
  r.child.kill("SIGTERM");
  assert.equal(await r.exit, 0);
  assert.ok(!existsSync(join(r.run, C.state_file)));
});

test("a run folder that cannot be used is said so, not taken for a running program", async () => {
  const r = await rig();
  chmodSync(r.run, 0o555);
  try {
    const p = spawnSync(BIN, ["toggle"], { env: r.env });
    assert.equal(p.status, 1);
    assert.match(p.stderr.toString(), /cannot use the run folder/);
    assert.doesNotMatch(p.stderr.toString(), /already running/);
  } finally { chmodSync(r.run, 0o755); }
  const none = spawnSync(BIN, ["toggle"], { env: { ...r.env, TG_RUN_DIR: "" } });
  assert.equal(none.status, 2);
  assert.match(none.stderr.toString(), /TG_RUN_DIR/);
});

test("an unknown command, or none, prints the usage", () => {
  for (const args of [["frobnicate"], []]) {
    const p = spawnSync(BIN, args);
    assert.equal(p.status, 2);
    assert.match(p.stderr.toString(), /usage: airdrop \[toggle\|run\]/);
  }
});

test("whatever asks it to end, it switches itself off properly", async () => {
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
    const r = await start(await rig());
    r.child!.kill(signal);
    assert.equal(await r.exit, 0, signal);
    assert.ok(!existsSync(join(r.run, C.state_file)) && !existsSync(join(r.run, "status")), signal);
  }
});
