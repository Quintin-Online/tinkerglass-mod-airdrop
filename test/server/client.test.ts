// client.c: one browser's connection, from its request to its end.
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { linuxC } from "../../../../host/testing.ts";
import { tmpDir } from "../../../../host/leftovers.ts";
import { ask, buildDriver } from "../support/unit.ts";

const { after, before, test } = linuxC;
const TMP = tmpDir("airdrop-client-"), CARD = join(TMP, "card");
let bin = "";
before(() => { bin = buildDriver(TMP); mkdirSync(CARD); writeFileSync(join(CARD, "a.MP4"), "0123456789"); });
after(() => rmSync(TMP, { recursive: true, force: true }));
/** After each piece: 0 or -1 for gone, what the server waits for, and the first line that came back ("-": nothing); at the end nobody is there. */
function talk(...pieces: string[]) {
  const said = ask(bin, ["client", CARD, pieces.join("|")])[0].split(";");
  assert.equal(said.pop(), "-1");
  return said;
}
const GET = "GET /f/a.MP4?k=ABCDEFGH HTTP/1.1\\r\\n\\r\\n", OK = "HTTP/1.1 200 OK";

test("a request that comes in pieces is answered once it is whole", () => {
  assert.deepEqual(talk("GET /?k=ABC", "DEFGH HTTP/1.1\\r\\nHost: g", "oggles\\r\\n\\r\\n"), ["0 in -", "0 in -", `0 in ${OK}`]);
});

test("with nothing to read it waits, and one that closes before it has asked is gone", () => {
  assert.deepEqual(talk(".", "GET", "."), ["0 in -", "0 in -", "0 in -"]);
  assert.deepEqual(talk("GET", "end"), ["0 in -", "-1 in -"]);
});

test("after the answer what still comes is passed over, until the client closes", () => {
  assert.deepEqual(talk(GET, "more", ".", "end"), [`0 in ${OK}`, "0 in closed", "0 in closed", "-1 in closed"]);
});

test("a request that is refused is answered too", () => {
  assert.deepEqual(talk("nonsense\\r\\n\\r\\n"), ["0 in HTTP/1.1 400 Bad Request"]);
  assert.deepEqual(talk("G".repeat(1500), "G".repeat(600)), ["0 in -", "0 in HTTP/1.1 431 Request Header Fields Too Large"]);
});
