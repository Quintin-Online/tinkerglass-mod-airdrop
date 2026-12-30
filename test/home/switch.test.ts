// switch.c: the switch's state file, and one program at a time.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { linuxC } from "../../../../host/testing.ts";
import { tmpDir } from "../../../../host/leftovers.ts";
import contract from "../../contract.json" with { type: "json" };
import { ask, buildDriver } from "../support/unit.ts";

const { after, before, test } = linuxC;
const TMP = tmpDir("airdrop-switch-");
let bin = "";
before(() => { bin = buildDriver(TMP); });
after(() => rmSync(TMP, { recursive: true, force: true }));
let seq = 0;
const folder = () => { const d = join(TMP, `d${seq++}`); mkdirSync(d); return d; };
const state = (run: string) => join(run, contract.airdrop.state_file);
/** This test's own pid and start time (proc(5): the 22nd field). */
const me = () => ({ pid: process.pid, start: Number(readFileSync("/proc/self/stat", "utf8").split(") ").at(-1)!.split(" ")[19]) });
const other = (text?: string) => { const run = folder(); if (text !== undefined) writeFileSync(state(run), text); return ask(bin, ["switch_other", run])[0]; };

test("switched on, the state file names the program; switched off, it is gone", () => {
  const run = folder();
  assert.equal(ask(bin, ["switch_on", run])[0], "0");
  assert.match(readFileSync(state(run), "utf8"), /^pid=\d+\nstart=\d+\n$/);
  ask(bin, ["switch_off", run]);
  assert.ok(!existsSync(state(run)));
});

test("another program that runs is found by its pid and start time, itself and one that is gone are not", () => {
  const { pid, start } = me();
  assert.equal(other(`pid=${pid}\nstart=${start}\n`), String(pid));
  assert.equal(other(`pid=${pid}\nstart=${start + 1}\n`), "0", "the pid was given to another program");
  assert.equal(other("pid=1\nstart=1\n"), "0");
  assert.equal(other(`pid=1\nstart=${readFileSync("/proc/1/stat", "utf8").split(") ").at(-1)!.split(" ")[19]}\n`), "0", "never the system's own first one");
  assert.equal(other(""), "0");
  assert.equal(other(), "0");
  const run = folder();
  assert.deepEqual(ask(bin, ["switch_on", run], ["switch_other", run]), ["0", "0"], "itself");
});

test("only one program gets the lock, and it is free again after it", () => {
  const run = folder();
  assert.deepEqual(ask(bin, ["switch_lock", run], ["switch_lock", run]), ["0", "-1"]);
  assert.deepEqual(ask(bin, ["switch_lock", run]), ["0"]);
  assert.deepEqual(ask(bin, ["switch_lock", join(run, "none")]), ["-1"]);
});

test("a state that cannot be written is told", () => {
  const run = folder();
  mkdirSync(state(run));
  assert.equal(ask(bin, ["switch_on", run])[0], "-1");
});
