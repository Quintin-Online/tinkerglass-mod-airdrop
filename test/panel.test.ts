// The web panel tells how to use AirDrop: rendered as the app shows it, with the values of the contract.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { compile } from "svelte/compiler";
import { render } from "svelte/server";

const HERE = dirname(fileURLToPath(import.meta.url));
const read = (name: string) => JSON.parse(readFileSync(resolve(HERE, "..", name), "utf8"));
const C = read("contract.json").airdrop;

/** The panel's text, without its markup. */
async function panelText(): Promise<string> {
  const { outputFiles } = await build({
    entryPoints: [resolve(HERE, "..", read("mod.json").web.panel)], bundle: true, write: false, format: "esm", platform: "node",
    plugins: [{ name: "svelte", setup: (b) => {
      b.onLoad({ filter: /\.svelte$/ }, ({ path }) =>
        ({ contents: compile(readFileSync(path, "utf8"), { generate: "server", filename: path }).js.code, loader: "js" }));
    } }],
  });
  const { default: Panel } = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));
  return render(Panel).body.replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

test("the panel says every step, in the order they are done", async () => {
  const text = await panelText();
  const at = ["own password", "Network on", "AirDrop on", "join the goggles' Wi-Fi", `http://${C.network_hotspot_address}:${C.port}`, "enter the code", "to download it", "off again"]
    .map((step) => { assert.ok(text.includes(step), step); return text.indexOf(step); });
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
});

test("the panel says what stops a download and what the link does not protect", async () => {
  const text = await panelText();
  assert.match(text, /Only finished recordings can be downloaded/);
  assert.match(text, /not encrypted/);
});
