// config.c: a setting out of the file tinkerglass keeps for the mod.
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { linuxC } from "../../../../host/testing.ts";
import { tmpDir } from "../../../../host/leftovers.ts";
import { ask, buildDriver } from "../support/unit.ts";

const { after, before, test } = linuxC;
const TMP = tmpDir("airdrop-config-");
const FILE = join(TMP, "airdrop.conf");
let bin = "";
before(() => { bin = buildDriver(TMP); });
after(() => rmSync(TMP, { recursive: true, force: true }));
const value = (text: string, key = "passphrase") => { writeFileSync(FILE, text); return ask(bin, ["config", FILE, key])[0]; };

test("a setting is the rest of its line; another key that begins alike is another setting", () => {
  assert.equal(value("a=1\npassphrase_old=no\npassphrase=tiny whoop=1\nb=2\n"), "1 tiny whoop=1");
  assert.equal(value("passphrasf=no\npassphrase=yes\n"), "1 yes", "one as long as it");
  assert.equal(value("passphrase=last line"), "1 last line");
  assert.equal(value("passphrase=\n"), "1 ");
});

test("without the setting, or without the file, nobody has set it", () => {
  assert.equal(value("other=1\n"), "0 ");
  assert.equal(ask(bin, ["config", join(TMP, "none.conf"), "passphrase"])[0], "0 ");
});

test("a file that cannot be read is told from one without the setting", () => {
  mkdirSync(join(TMP, "folder.conf"));
  assert.equal(ask(bin, ["config", join(TMP, "folder.conf"), "passphrase"])[0], "-1 ");
});
