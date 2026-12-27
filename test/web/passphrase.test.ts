// web/passphrase.ts: the passphrase typed on the mod's page in the web app.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { linuxC } from "../../../../host/testing.ts";
import { tmpDir } from "../../../../host/leftovers.ts";
import contract from "../../contract.json" with { type: "json" };
import { load, refusal, save } from "../../web/passphrase.ts";
import { ask, buildDriver } from "../support/unit.ts";

const { after, before, test } = linuxC;
const { passphrase_key: KEY, passphrase_min: MIN, passphrase_max: MAX } = contract.airdrop;
const TMP = tmpDir("airdrop-passphrase-");
let bin = "";
before(() => { bin = buildDriver(TMP); });
after(() => rmSync(TMP, { recursive: true, force: true }));

/** The goggles' settings, as the app passes them to a panel. */
const goggles = (config: Record<string, string> = {}) => ({
  config,
  getConfig: async () => config,
  setConfig: async (values: Record<string, string>) => { Object.assign(config, values); },
});
const broken = { getConfig: async () => { throw new Error("link lost"); }, setConfig: async () => { throw new Error("link lost"); } };

test("the page refuses exactly what AirDrop refuses on the goggles", () => {
  for (const text of ["Tiny whoop-2026", "ioIO0011", "a b-c d-e f g", "a".repeat(MIN - 1), "a".repeat(MIN), "a".repeat(MAX), "a".repeat(MAX + 1),
    "a-".repeat(MAX), "tinywhoop!", "tiny+whoop", "tiny_whoop", "tinywhööp", "--------", " "])
    assert.equal(refusal(text) === null, ask(bin, ["code_own", text, String(MAX + 1), String(MIN)])[0] !== "refused", JSON.stringify(text));
});

test("a refusal says what is wrong", () => {
  assert.match(refusal("tiny whoop!") ?? "", /only letters and digits/);
  assert.match(refusal("tiny-w") ?? "", new RegExp(`5 letters and digits, not ${MIN} to ${MAX}`));
});

test("a usable passphrase is saved as typed, and an empty one takes it away", async () => {
  const g = goggles();
  assert.equal(await save(g, "Tiny whoop-2026"), "Saved.");
  assert.deepEqual(g.config, { [KEY]: "Tiny whoop-2026" });
  assert.equal(await save(g, ""), "Saved.");
  assert.deepEqual(g.config, { [KEY]: "" });
});

test("a refused passphrase is not saved: the one before stays", async () => {
  const g = goggles({ [KEY]: "tinywhoop" });
  assert.match(await save(g, "short"), /^Not saved: /);
  assert.deepEqual(g.config, { [KEY]: "tinywhoop" });
});

test("a save that fails is said", async () => {
  assert.equal(await save(broken, "tinywhoop"), "Not saved: link lost.");
});

test("the saved passphrase is read, none is empty, and a failed read is said", async () => {
  assert.deepEqual(await load(goggles({ [KEY]: "tinywhoop" })), { saved: "tinywhoop", message: "" });
  assert.deepEqual(await load(goggles()), { saved: "", message: "" });
  assert.deepEqual(await load(broken), { saved: null, message: "The passphrase could not be read: link lost." });
});
