// status.c: what Home and the mod's page show.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { linuxC } from "../../../../host/testing.ts";
import { tmpDir } from "../../../../host/leftovers.ts";
import { ask, askWith, buildDriver } from "../support/unit.ts";

const { after, before, test } = linuxC;
const TMP = tmpDir("airdrop-status-");
let bin = "";
before(() => { bin = buildDriver(TMP); });
after(() => rmSync(TMP, { recursive: true, force: true }));
let seq = 0;
const folder = () => { const d = join(TMP, `d${seq++}`); mkdirSync(d); return d; };
const shown = (run: string) => readFileSync(join(run, "status"), "utf8");

test("while it serves the code is large and the address below it, and the reading ends with the program", () => {
  const run = folder();
  ask(bin, ["status_on", run, "ABCD-EFGH", "CODE", "http://192.168.4.1:47820", "0"]);
  assert.match(shown(run), /^pid=\d+\nstart=\d+\ntone=green\nvalue=ABCD-EFGH\ndetail=http:\/\/192\.168\.4\.1:47820\nshort=On\ntag=CODE\n$/);
});

test("during a recording it says that downloads are paused, with the code still there", () => {
  const run = folder();
  ask(bin, ["status_on", run, "ABCD-EFGH", "CODE", "http://192.168.4.1:47820", "1"]);
  assert.match(shown(run), /\ntone=amber\nvalue=ABCD-EFGH\ndetail=Recording: downloads paused\nshort=Paused\ntag=CODE\n$/);
});

test("why it does not serve stays until it is told anew, also once the program has ended", () => {
  const run = folder();
  ask(bin, ["status_failed", run, "Network is off", "Turn Network on"]);
  assert.equal(shown(run), "tone=red\nvalue=Network is off\ndetail=Turn Network on\nshort=Off\ntag=\n");
  ask(bin, ["status_clear", run]);
  assert.ok(!existsSync(join(run, "status")));
});

test("a status that cannot be written is told in the log", () => {
  const run = folder();
  mkdirSync(join(run, "status"));
  askWith(bin, {}, ["log", run, "0", ""], ["status_failed", run, "a", "b"]);
  assert.match(readFileSync(join(run, "airdrop.log"), "utf8"), /cannot write .*status/);
});

test("a status that is written is not told as one that was not", () => {
  const run = folder();
  askWith(bin, {}, ["log", run, "0", ""], ["status_failed", run, "a", "b"]);
  assert.doesNotMatch(readFileSync(join(run, "airdrop.log"), "utf8"), /cannot write/);
});
