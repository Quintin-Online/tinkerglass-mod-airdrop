// places.c: where the program looks on the goggles, and what a test can put in its place.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { linuxC } from "../../../../host/testing.ts";
import { tmpDir } from "../../../../host/leftovers.ts";
import device from "../../../../contract/device.json" with { type: "json" };
import contract from "../../contract.json" with { type: "json" };
import { askWith, buildDriver } from "../support/unit.ts";

const { after, before, test } = linuxC;
const TMP = tmpDir("airdrop-places-"), C = contract.airdrop;
let bin = "";
before(() => { bin = buildDriver(TMP); });
after(() => rmSync(TMP, { recursive: true, force: true }));
const none = { TG_RUN_DIR: "", TG_RUN_ROOT: "", TG_CONFIG_FILE: "", AIRDROP_CARD: "", AIRDROP_PROC: "", AIRDROP_PORT: "", AIRDROP_POLL_MS: "", AIRDROP_IDLE_MS: "" };
const places = (env: Record<string, string>) => askWith(bin, { ...none, ...env }, ["places"])[0].split("|");

test("on the goggles the contract says where", () => {
  assert.deepEqual(places({ TG_RUN_DIR: "/run/airdrop", TG_RUN_ROOT: "/run", TG_CONFIG_FILE: "/a.conf" }),
    ["0", "/run/airdrop", "/a.conf", `/run/network/${C.network_state_file}`, `${C.card}/${C.folder}`, C.proc, C.port, C.poll_ms, C.idle_ms].map(String));
});

test("without a run folder there is nowhere to write", () => assert.equal(places({})[0], "-1"));

test("without the folder of all mods the platform's own is taken, and without settings none are read", () => {
  const p = places({ TG_RUN_DIR: "/r" });
  assert.deepEqual([p[2], p[3]], ["", `${device.paths.run}/network/${C.network_state_file}`]);
});

test("a test puts its own in their place", () => {
  assert.deepEqual(places({ TG_RUN_DIR: "/r", AIRDROP_CARD: "/c", AIRDROP_PROC: "/p", AIRDROP_PORT: "81", AIRDROP_POLL_MS: "2", AIRDROP_IDLE_MS: "3" }).slice(4), [`/c/${C.folder}`, "/p", "81", "2", "3"]);
});
