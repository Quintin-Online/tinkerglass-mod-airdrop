// The manifest and the mod's own contract: what the platform reads to build, list and start AirDrop.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { validateManifest } from "../../../host/core/src/mod/manifest.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const network = JSON.parse(readFileSync(resolve(HERE, "../../../mods/network/contract.json"), "utf8"));
const read = (name: string) => JSON.parse(readFileSync(resolve(HERE, "..", name), "utf8"));

test("the manifest is a valid schema 3 mod with the documented ID form", () => {
  const m = validateManifest(read("mod.json"));
  assert.equal(m.id, "quintin_airdrop");          // docs/mods.md, mod.json: non-official mods are <owner>_<name>
  assert.equal(m.name, "AirDrop");
  assert.equal(m.maturity, "beta");
  assert.deepEqual(m.platforms, { zv902: "1.0.1600" });
  assert.equal(m.default, false);
});

test("the changelog begins with the manifest's version, and the README states its maturity", () => {
  const m = read("mod.json");
  const text = (name: string) => readFileSync(resolve(HERE, "..", name), "utf8");
  assert.equal(m.version, "0.2.0");
  assert.equal(text("CHANGELOG.md").split("\n")[0], "# " + m.version);
  assert.ok(text("README.md").includes("**Status: " + m.maturity + "."));
});

test("it is one program behind a switch, with nothing inside the stock UI", () => {
  const m = read("mod.json");
  assert.equal(m.build.preload, undefined);
  assert.deepEqual(Object.keys(m.build.bins), ["airdrop"]);
  assert.equal(m.menu.length, 1);
  assert.equal(m.menu[0].kind, "toggle");
  assert.equal(m.menu[0].run, "airdrop");
  assert.deepEqual(m.menu[0].args, ["toggle"]);
});

test("the switch's state file and the Network interface values come from the contract", () => {
  const m = read("mod.json");
  const c = read("contract.json");
  assert.equal(m.menu[0].state, `${m.id}/${c.airdrop.state_file}`);
  assert.ok(m.requires.network, "AirDrop serves on the Network mod's link");
  assert.equal(c.airdrop.network_state_file, "network.state");
  assert.equal(c.airdrop.network_hotspot_address, network.wifi.ap_address, "the address the instructions name");
  assert.ok(Number.isInteger(c.airdrop.port) && c.airdrop.port > 1024 && c.airdrop.port < 65536);
});

test("the status card is on Home and on the mod's page, where the address and code are read", () => {
  const m = read("mod.json");
  assert.equal(m.home.card, true);
  assert.equal(m.page.status, true);
  assert.deepEqual(m.home.logs, [{ label: "AirDrop", file: read("contract.json").airdrop.log_file }]);
});

test("the numbers the README and the manifest tell the user are the contract's", () => {
  const c = read("contract.json").airdrop;
  const readme = readFileSync(resolve(HERE, "../README.md"), "utf8");
  for (const fact of [`:${c.port}`, `port (${c.port})`, `${c.max_clients} browsers`, `${c.idle_ms / 1000} s`, `${c.levels} folders`,
                      `${c.code_len} letters`, `${c.log_max / 2048} KiB`, c.card, c.folder, c.state_file, c.lock_file, c.log_file, c.log_kept_file])
    assert.ok(readme.includes(String(fact)), `README: ${fact}`);
  assert.ok(read("mod.json").capabilities.some((line: string) => line.includes(`port ${c.port}`)), "the capabilities name the port");
  assert.ok(read("mod.json").capabilities.some((line: string) => line.includes("/proc")), "and that it looks at other processes' open files");
});
