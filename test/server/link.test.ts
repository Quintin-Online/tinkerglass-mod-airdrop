// link.c: reading the Network mod's state file the way its README tells a reader to.
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { linuxC } from "../../../../host/testing.ts";
import { tmpDir } from "../../../../host/leftovers.ts";
import { ask, buildDriver, fakeHolder, type Holder, linkState } from "../support/unit.ts";

const { after, before, test } = linuxC;
const TMP = tmpDir("airdrop-link-");
let bin = "";
before(() => { bin = buildDriver(TMP); });
after(() => rmSync(TMP, { recursive: true, force: true }));

let seq = 0;
/** A fake proc with the holder (or none), and a state file; returns the answer. */
function link(state: string | null, holder: Holder | null = {}): string {
  const dir = join(TMP, `l${seq++}`);
  const proc = join(dir, "proc");
  mkdirSync(proc, { recursive: true });
  if (holder) fakeHolder(proc, holder);
  const file = join(dir, "network.state");
  if (state !== null) writeFileSync(file, state);
  return ask(bin, ["link", file, proc])[0];
}
const up = linkState;

test("a link that is up, with its holder alive, gives the address", () => {
  assert.equal(link(up()), "1 192.168.4.1");
  assert.equal(link(up({ mode: "join", address: "192.168.68.70" })), "1 192.168.68.70");
});

test("no state file, or a link that is starting or stopping: no link", () => {
  assert.equal(link(null), "0");
  assert.equal(link(up({ state: "starting", address: "" })), "0");
  assert.equal(link(up({ state: "stopping" })), "0");
  assert.equal(link(up({ state: "upside" })), "0");
});

test("a stale file does not count: holder gone, a zombie, a reused pid, or another program", () => {
  assert.equal(link(up(), null), "0");
  assert.equal(link(up(), { state: "Z" }), "0");
  assert.equal(link(up(), { start: 999 }), "0");
  assert.equal(link(up(), { comm: "sleep" }), "0");
  assert.equal(link(up(), { comm: "networkd" }), "0", "a longer name that begins the same");
  assert.equal(link(up().replace(/^start=.*\n/m, "")), "0", "no recorded start time");
  assert.equal(link(up({ pid: "" })), "0");
  assert.equal(link(up({ pid: "1" })), "0");
});

test("only a plain IPv4 address is accepted", () => {
  for (const address of ["", "0.0.0.0", "999.1.1.1", "192.168.4", "fe80::1", "192.168.4.1 ", "192.168.4.1;rm"])
    assert.equal(link(up({ address })), "0", JSON.stringify(address));
});

test("a file that is not key=value lines gives no link", () => {
  assert.equal(link("garbage"), "0");
  assert.equal(link("x".repeat(5000)), "0");
});
