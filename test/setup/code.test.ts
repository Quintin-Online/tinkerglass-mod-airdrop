// code.c: the access code shown on the goggles and typed into the browser.
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { linuxC } from "../../../../host/testing.ts";
import { tmpDir } from "../../../../host/leftovers.ts";
import { ask, buildDriver } from "../support/unit.ts";

const { after, before, test } = linuxC;
const TMP = tmpDir("airdrop-code-");
let bin = "";
before(() => { bin = buildDriver(TMP); });
after(() => rmSync(TMP, { recursive: true, force: true }));

const fresh = (source = "/dev/urandom", cap = 64, len = 8) => ask(bin, ["code_new", source, String(cap), String(len)])[0];
const matches = (code: string, typed: string) => ask(bin, ["code_matches", code, typed])[0] === "1";

test("a new code has the asked length and only letters that cannot be misread", () => {
  for (let i = 0; i < 20; i++) assert.match(fresh(), /^ok [A-HJ-NP-Z2-9]{8}$/);
  assert.match(fresh("/dev/urandom", 64, 12), /^ok [A-HJ-NP-Z2-9]{12}$/);
});

test("two codes differ", () => {
  assert.notEqual(fresh(), fresh());
});

test("the letters come from the random bytes, every letter equally often", () => {
  // bytes 0..31 map to the 32 letters in order, and 32 wraps around: no byte value is favoured
  const src = join(TMP, "bytes");
  writeFileSync(src, Buffer.from([0, 1, 7, 8, 23, 24, 31, 32]));
  assert.equal(fresh(src), "ok ABHJZ29A");
});

test("no code without enough random bytes or room for it", () => {
  const short = join(TMP, "short");
  writeFileSync(short, Buffer.from([1, 2, 3]));
  assert.equal(fresh(short), "failed");
  assert.equal(fresh(join(TMP, "missing")), "failed");
  assert.equal(fresh("/dev/urandom", 8, 8), "failed");      // no room for the terminator
  assert.match(fresh("/dev/urandom", 9, 8), /^ok /);
});

test("the typed code matches whatever its letter case, hyphens and spaces", () => {
  assert.ok(matches("ABCDEFGH", "ABCDEFGH"));
  assert.ok(matches("ABCDEFGH", "abcd-efgh"));
  assert.ok(matches("ABCDEFGH", " ABCD EFGH "));
  assert.ok(matches("AB23EFGH", "ab23-efgh"));
  assert.ok(matches("ZYXW9876", "zyxw9876"), "the last letter and digit too");
  assert.ok(matches("ABCDEFGH", "ABCD+EFGH"), "a browser's form sends a typed space as +");
});

test("anything else does not match", () => {
  for (const typed of ["", "ABCDEFG", "ABCDEFGHX", "ABCDEFGX", "XBCDEFGH", "--------", "ABCD_EFGH", "ABCDEFGH%20"])
    assert.ok(!matches("ABCDEFGH", typed), JSON.stringify(typed));
  assert.ok(!matches("", ""), "an empty code never matches");
});

test("the code is shown in groups of four", () => {
  const show = (code: string, cap = 32) => ask(bin, ["code_show", code, String(cap)])[0];
  assert.equal(show("ABCDEFGH"), "ABCD-EFGH");
  assert.equal(show("ABCDEFGHJKLM"), "ABCD-EFGH-JKLM");
  assert.equal(show("ABCDEF"), "ABCD-EF");
  assert.equal(show("ABCDEFGH", 5), "ABCD");
  assert.equal(show("ABCDEFGH", 6), "ABCD-");       // cut to the buffer, still terminated
});

test("an own passphrase is a code of its letters and digits, whatever its letter case, hyphens and spaces", () => {
  const own = (text: string, cap = 41, min = 8) => ask(bin, ["code_own", text, String(cap), String(min)])[0];
  assert.equal(own("Tiny whoop-2026"), "ok TINYWHOOP2026");
  assert.equal(own("ioIO0011"), "ok IOIO0011");
  assert.equal(own("zebraZ99"), "ok ZEBRAZ99");
  assert.ok(matches("TINYWHOOP2026", "tiny Whoop 2026"));
  assert.equal(own("a b-c d-e f g"), "refused", "seven letters");
  assert.equal(own("a".repeat(40)), "ok " + "A".repeat(40));
  assert.equal(own("a".repeat(41)), "refused", "more than fits");
  for (const bad of ["tinywhoop!", "tiny+whoop", "tiny_whoop", "tinywhööp", "tiny&whoop", ""]) assert.equal(own(bad), "refused", bad);
});
