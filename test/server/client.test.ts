// client.c: one browser's connection, from its request to its end.
import assert from "node:assert/strict";
import { mkdirSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { linuxC } from "../../../../host/testing.ts";
import { tmpDir } from "../../../../host/leftovers.ts";
import { ask, buildDriver } from "../support/unit.ts";

const { after, before, test } = linuxC;
const TMP = tmpDir("airdrop-client-"), CARD = join(TMP, "card");
let bin = "";
before(() => { bin = buildDriver(TMP); mkdirSync(CARD); writeFileSync(join(CARD, "a.MP4"), "0123456789"); writeFileSync(join(CARD, "big.MP4"), ""); truncateSync(join(CARD, "big.MP4"), 4e6); });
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

const BIG = GET.replace("a.MP4", "big.MP4");
test("a download that does not fit into the socket goes on, and one whose browser is gone is over", () => {
  const [first, ...later] = talk(BIG, ".", ".");
  assert.equal(first, `0 out+file ${OK}`);
  assert.equal(later.length, 2);
  for (const more of later) assert.match(more, /^0 out\+file /);
  assert.match(talk(BIG, "!.")[1], /^-1 out\+file /, "in the file");
  assert.match(talk("!" + BIG)[0], /^-1 out\+file /, "before the answer began");
});

/** To a browser that takes it a little at a time: the length it was told, how many bytes came, and the last ones. */
const fetch = (card: string, request: string) => ask(bin, ["fetch", card, request])[0].split(" ");
test("an answer larger than the socket holds comes whole to a slow browser: a file, a part of it, and the page", () => {
  assert.deepEqual(fetch(CARD, BIG).slice(0, 2), ["4000000", "4000000"]);
  assert.deepEqual(fetch(CARD, GET.replace("\\r\\n\\r\\n", "\\r\\nRange: bytes=2-4\\r\\n\\r\\n")), ["3", "3", "234"]);
  const many = join(TMP, "many");
  mkdirSync(many);
  for (let i = 0; i < 1500; i++) writeFileSync(join(many, `${i}-${"n".repeat(200)}.MP4`), "");
  const [told, came, last] = fetch(many, "GET /?k=ABCDEFGH HTTP/1.1\\r\\n\\r\\n");
  assert.ok(Number(told) > 500_000, told);
  assert.deepEqual([came, last], [told, "</html>|"]);
});
