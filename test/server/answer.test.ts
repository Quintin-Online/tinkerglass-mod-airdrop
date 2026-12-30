// answer.c: what a request gets, made without a connection.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { linuxC } from "../../../../host/testing.ts";
import { tmpDir } from "../../../../host/leftovers.ts";
import contract from "../../contract.json" with { type: "json" };
import { buildDriver } from "../support/unit.ts";

const { after, before, test } = linuxC;
const TMP = tmpDir("airdrop-answer-"), C = contract.airdrop, CARD = join(TMP, "card"), CHANGED = "Sun, 06 Dec 2026 08:49:37 GMT", TEN = "0123456789";
let bin = "";
function put(rel: string, text: string) {
  const path = join(CARD, rel);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
  utimesSync(path, new Date(CHANGED), new Date(CHANGED));
}
before(() => {
  bin = buildDriver(TMP);
  put("a.MP4", TEN);
  put("empty.MP4", "");
  put(`~${"n".repeat(196)}.MP4`, "x");
  put('100MEDIA/é "x".MP4', "x");
  for (const rel of ["../outside.txt", ".hidden.MP4", ".trash/x.MP4", "1/2/3/4/deep.MP4"]) put(rel, "not served");
  symlinkSync(join(TMP, "outside.txt"), join(CARD, "link.MP4"));
});
after(() => rmSync(TMP, { recursive: true, force: true }));

interface Asked { method?: string; headers?: Record<string, string>; busy?: boolean; card?: string; code?: string; raw?: string; faults?: Record<string, string> }
function ask(target: string, { method = "GET", headers = {}, busy = false, card = CARD, code = "ABCDEFGH", raw, faults = {} }: Asked = {}) {
  const request = raw ?? [`${method} ${target}?k=${code} HTTP/1.1`, ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`), "", ""].join("\\r\\n");
  const said = execFileSync(bin, { input: ["answer", card, busy ? "1" : "0", request].join("\t") + "\n", env: { ...process.env, ...faults }, stdio: ["pipe", "pipe", "ignore"] }).toString();
  const [head, ...rest] = said.slice(0, said.lastIndexOf("\n--END--\n")).split("\r\n\r\n"), [first, ...lines] = head.split("\r\n");
  return { status: Number(first.split(" ")[1]), first, body: rest.join("\r\n\r\n"), headers: Object.fromEntries(lines.map((l) => [l.slice(0, l.indexOf(":")).toLowerCase(), l.slice(l.indexOf(":") + 2)])) as Record<string, string> };
}

test("a file is sent as an attachment, with its length and when it was changed", () => {
  const { status, body, headers } = ask("/f/a.MP4");
  assert.deepEqual([status, body], [200, TEN]);
  assert.deepEqual(headers, { connection: "close", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "accept-ranges": "bytes",
    "content-disposition": 'attachment; filename="a.MP4"', "last-modified": CHANGED, "content-type": "application/octet-stream", "content-length": "10" });
});

test("a file's name in the header has only characters that are safe there", () => {
  assert.equal(ask("/f/100MEDIA/%C3%A9%20%22x%22.MP4").headers["content-disposition"], 'attachment; filename="__ _x_.MP4"');
  assert.equal(ask(`/f/~${"n".repeat(196)}.MP4`).headers["content-disposition"], `attachment; filename="~${"n".repeat(126)}"`, "and is cut to its room");
});

test("an empty file is sent as one", () => {
  const { status, body, headers } = ask("/f/empty.MP4");
  assert.deepEqual([status, body, headers["content-length"]], [200, "", "0"]);
  assert.equal(ask("/f/empty.MP4", { headers: { Range: "bytes=0-" } }).status, 416);
});

test("a byte range gets that part, one outside the file is refused, one that is not understood is passed over", () => {
  const range = (value: string) => { const a = ask("/f/a.MP4", { headers: { Range: value } }); return [a.status, a.body, a.headers["content-range"], a.headers["content-length"]]; };
  assert.deepEqual(range("bytes=4-"), [206, "456789", "bytes 4-9/10", "6"]);
  assert.deepEqual(range("bytes=2-3"), [206, "23", "bytes 2-3/10", "2"]);
  assert.deepEqual(range("bytes=-2"), [206, "89", "bytes 8-9/10", "2"]);
  assert.deepEqual(range("bytes=0-1,4-5"), [200, TEN, undefined, "10"]);
  assert.deepEqual(range("bytes=10-").slice(0, 3), [416, "The range is outside the file\n", "bytes */10"]);
});

test("a download is resumed only from the file it began with", () => {
  const from4 = (since: string) => { const a = ask("/f/a.MP4", { headers: { Range: "bytes=4-", "If-Range": since } }); return [a.status, a.body]; };
  assert.deepEqual(from4(CHANGED), [206, "456789"]);
  for (const other of ["Sun, 06 Dec 2026 08:49:38 GMT", '"an-etag"', `"${"x".repeat(200)}"`]) assert.deepEqual(from4(other), [200, TEN], other);
});

test("HEAD gets the same header without the body, for a file, the page and every refusal", () => {
  const cases: [string, Asked, number][] = [["/f/a.MP4", {}, 200], ["/", {}, 200], ["/", { code: "" }, 403], ["/f/none.MP4", {}, 404], ["/nowhere", {}, 404], ["/f/a.MP4", { busy: true }, 503],
    ["/f/a.MP4", { headers: { Range: "bytes=10-" } }, 416], ["/", { card: join(TMP, "none") }, 500]];
  for (const [target, asked, status] of cases) {
    const get = ask(target, asked), head = ask(target, { ...asked, method: "HEAD" });
    assert.deepEqual([head.status, head.headers, head.body], [status, get.headers, ""], target);
    assert.notEqual(head.headers["content-length"], "0", "the length the GET's body has");
  }
});

test("without the right code there is the form and nothing else, whatever is asked for", () => {
  for (const code of ["", "WRONGONE", "ABCDEFG"]) for (const target of ["/", "/f/a.MP4", "/f/none.MP4", "/nowhere"]) {
    const a = ask(target, { code });
    assert.equal(a.status, 403, target);
    assert.match(a.body, /<form method="get" action="\/">/);
    assert.doesNotMatch(a.body, /MP4/);
  }
});

test("the page lists the recordings with their links, and may load nothing", () => {
  const { status, body, headers } = ask("/");
  assert.equal(status, 200);
  assert.match(body, /<a href="\/f\/a\.MP4\?k=ABCDEFGH" download>/);
  assert.equal(headers["content-type"], "text/html; charset=utf-8");
  assert.equal(headers["content-security-policy"], "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'");
  assert.equal(headers["content-length"], String(Buffer.byteLength(body)));
});

test("while the card is being written downloads are refused, and the page says so", () => {
  const { status, body, headers } = ask("/f/a.MP4", { busy: true });
  assert.deepEqual([status, headers["retry-after"], body], [503, String(C.retry_after_s), "Recording in progress: downloads are paused.\n"]);
  assert.match(ask("/", { busy: true }).body, /downloads are paused/);
  assert.equal(ask("/f/../a.MP4", { busy: true }).status, 404, "what is never served is not refused for now only");
});

test("nothing outside the served folder can be asked for, nor what is not listed", () => {
  for (const target of ["/f/../outside.txt", "/f/%2e%2e/outside.txt", "/f/..%2foutside.txt", "/f/a.MP4/../../outside.txt", "/f//etc/passwd", "/f/link.MP4", "/f/", "/f", "/f/missing.MP4",
                        "/other", "/f/a.MP4%00.txt", "/f/.hidden.MP4", "/f/.trash/x.MP4", "/f/1/2/3/4/deep.MP4"]) {
    const a = ask(target);
    assert.deepEqual([a.status, a.body], [404, "Not found\n"], target);
  }
});

test("a card that cannot be read is said so", () => {
  for (const a of [ask("/", { card: join(TMP, "none") }), ask("/f/a.MP4", { card: join(TMP, "none") }), ask("/", { faults: { FAULT_READDIR: CARD } }), ask("/", { faults: { FAULT_REALLOC_OVER: "1000" } })])
    assert.deepEqual([a.status, a.body], [500, "The card cannot be read\n"]);
});

test("what is no GET or HEAD request is turned away", () => {
  const post = ask("/", { method: "POST" });
  assert.deepEqual([post.status, post.headers.allow], [405, "GET, HEAD"]);
  assert.equal(ask("", { raw: "hello there\\r\\n\\r\\n" }).status, 400);
  assert.equal(ask("", { raw: `GET / HTTP/1.1\\r\\nX: ${"a".repeat(C.request_max)}` }).status, 431);
});
