// log.c: a line per event, in two files that do not grow.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { linuxC } from "../../../host/testing.ts";
import { tmpDir } from "../../../host/leftovers.ts";
import contract from "../contract.json" with { type: "json" };
import { ask, buildDriver } from "./support/unit.ts";

const { after, before, test } = linuxC;
const TMP = tmpDir("airdrop-log-"), C = contract.airdrop, HALF = C.log_max / 2;
let bin = "";
before(() => { bin = buildDriver(TMP); });
after(() => rmSync(TMP, { recursive: true, force: true }));
let seq = 0;
/** The log after so many lines, on top of what there was. */
function logged(lines: number, text: string, before = "") {
  const dir = join(TMP, `d${seq++}`), log = join(dir, C.log_file), kept = join(dir, C.log_kept_file);
  mkdirSync(dir);
  if (before) writeFileSync(log, before);
  ask(bin, ["log", dir, String(lines), text]);
  return { log: readFileSync(log, "utf8"), kept: existsSync(kept) ? statSync(kept).size : null };
}

test("each event is a line with the time in front", () => assert.match(logged(2, "hello").log, /^\d\d:\d\d:\d\d hello\n\d\d:\d\d:\d\d hello\n$/));

test("a line that is too long is cut, and still a line", () => {
  const { log } = logged(1, "x".repeat(2000));
  assert.ok(log.length > 400 && log.length < 600 && log.endsWith("x\n"), String(log.length));
});

test("a log that is full at the start is kept aside; one with room goes on", () => {
  assert.deepEqual(logged(1, "a", "x".repeat(HALF)).kept, HALF);
  const goes = logged(1, "a", "x".repeat(HALF - 1));
  assert.equal(goes.kept, null);
  assert.equal(goes.log.length, HALF - 1 + "00:00:00 a\n".length);
});

test("both files together stay within the limit, however much is logged", () => {
  const { log, kept } = logged(3000, "y".repeat(90));
  assert.ok(kept! >= HALF && kept! < HALF + 200 && log.length < HALF + 200, `${log.length} and ${kept}`);
});
