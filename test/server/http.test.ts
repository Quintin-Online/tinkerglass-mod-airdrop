// http.c: reading one request, and working out which bytes a Range header asks for.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { linuxC } from "../../../../host/testing.ts";
import { tmpDir } from "../../../../host/leftovers.ts";
import { ask, buildDriver } from "../support/unit.ts";

const { after, before, test } = linuxC;
const TMP = tmpDir("airdrop-http-");
let bin = "";
before(() => { bin = buildDriver(TMP); });
after(() => rmSync(TMP, { recursive: true, force: true }));

/** lines joined with CRLF and a blank line, as a browser sends them */
const req = (...lines: string[]) => lines.join("\\r\\n") + "\\r\\n\\r\\n";
const parse = (text: string, max = 2048) => ask(bin, ["parse", text, String(max)])[0];
const range = (value: string, size: number | string) => ask(bin, ["range", value, String(size)])[0];

test("a GET and a HEAD give the method and the path", () => {
  assert.equal(parse(req("GET / HTTP/1.1", "Host: 192.168.4.1:47820")), "ok GET|/||");
  assert.equal(parse(req("HEAD /f/100MEDIA/a.MP4 HTTP/1.1", "Host: x")), "ok HEAD|/f/100MEDIA/a.MP4||");
  assert.equal(parse(req("GET /f/a.MP4 HTTP/1.0")), "ok GET|/f/a.MP4||");
  assert.equal(parse(req("GET /f/a.MP4 HTTP/1.9")), "ok GET|/f/a.MP4||");
});

test("the code comes from the query, which is not part of the path", () => {
  assert.equal(parse(req("GET /?k=ABCD-EFGH HTTP/1.1")), "ok GET|/|ABCD-EFGH|");
  assert.equal(parse(req("GET /f/a.MP4?x=1&k=ABCDEFGH&y=2 HTTP/1.1")), "ok GET|/f/a.MP4|ABCDEFGH|");
  // "k" must be a whole parameter name; a cookie is not a way to send the code
  assert.equal(parse(req("GET /?ok=NOPE HTTP/1.1", "Cookie: k=NOPE; airdrop=NOPE")), "ok GET|/||");
});

test("a passphrase as long as a setting can be is taken as it was typed", () => {
  const typed = "tiny+whoop+".repeat(9).slice(0, 95);
  assert.equal(parse(req(`GET /?k=${typed} HTTP/1.1`)), `ok GET|/|${typed}|`);
});

test("header names match in any letter case, and the Range value is kept", () => {
  assert.equal(parse(req("GET /f/a HTTP/1.1", "RANGE:  bytes=5-9 ")), "ok GET|/f/a||bytes=5-9");
  assert.equal(parse(req("GET /f/a HTTP/1.1", "range:bytes=5-")), "ok GET|/f/a||bytes=5-");
  assert.equal(parse(req("GET /f/a HTTP/1.1", "Range: \\tbytes=5-9 \\t")), "ok GET|/f/a||bytes=5-9");
  assert.equal(parse(req("GET /f/a HTTP/1.1", "X-Foo: bytes=5-9", "X-Header: no")), "ok GET|/f/a||", "names as long as these are others");
});

test("If-Range is kept, and one that is too long stays a condition that nothing meets", () => {
  assert.equal(parse(req("GET /f/a HTTP/1.1", "Range: bytes=5-", "if-range: Sun, 06 Dec 2026 08:49:37 GMT")), "ok GET|/f/a||bytes=5-|Sun, 06 Dec 2026 08:49:37 GMT");
  assert.equal(parse(req("GET /f/a HTTP/1.1", `If-Range: "${"x".repeat(80)}"`)), "ok GET|/f/a|||?");
});

test("bare newlines end the header block too", () => {
  assert.equal(parse("GET / HTTP/1.1\\nHost: x\\n\\n"), "ok GET|/||");
  assert.equal(parse("GET / HTTP/1.1\\nRange: bytes=5-9\\n\\n"), "ok GET|/||bytes=5-9", "the last line is whole");
  assert.equal(parse("\\n\\n"), "-400", "also one that is empty");
});

test("an unfinished header block asks for more, until the limit", () => {
  assert.equal(parse("GET / HTTP/1.1\\r\\nHost: x\\r\\n"), "0");
  assert.equal(parse("GET / HT"), "0");
  assert.equal(parse("GET / HTTP/1.1\\r\\nX: " + "a".repeat(40), 32), "-431");
});

test("other methods are refused as such; anything else is a bad request", () => {
  for (const m of ["AZ", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"]) assert.equal(parse(req(`${m} / HTTP/1.1`)), "-405", m);
  for (const bad of ["GET / HTTPS/11", "GET", "GET /", "GET / FTP/1.1", "GET x HTTP/1.1", "GET  / HTTP/1.1", " GET / HTTP/1.1", "get / HTTP/1.1"])
    assert.equal(parse(req(bad)), "-400", JSON.stringify(bad));
  const target = (length: number) => parse(req(`GET /${"a".repeat(length - 1)} HTTP/1.1`), 4096);
  assert.deepEqual([target(1023), target(1024), target(1101)], [`ok GET|/${"a".repeat(1022)}||`, "-400", "-400"], "a target longer than the path buffer");
});

test("an over-long code or range value is dropped, not cut into something else", () => {
  assert.equal(parse(req(`GET /?k=${"A".repeat(96)} HTTP/1.1`)), "ok GET|/||");
  assert.equal(parse(req("GET / HTTP/1.1", `Range: bytes=${"1".repeat(80)}-`)), "ok GET|/||");
});

test("a range inside the file is honoured", () => {
  assert.equal(range("bytes=0-0", 10), "1 0 0");
  assert.equal(range("bytes=2-5", 10), "1 2 5");
  assert.equal(range("bytes=5-", 10), "1 5 9");
  assert.equal(range("bytes=5-99", 10), "1 5 9");          // the end is cut to the file
  assert.equal(range("bytes=0-10", 10), "1 0 9");
  assert.equal(range("bytes=0-18446744073709551615", 10), "1 0 9", "the largest number there is");
  assert.equal(range("bytes=-3", 10), "1 7 9");            // the last three bytes
  assert.equal(range("bytes=-99", 10), "1 0 9");
  assert.equal(range("bytes=4294967296-", "8589934592"), "1 4294967296 8589934591");   // past 4 GiB
});

test("a range outside the file cannot be satisfied", () => {
  assert.equal(range("bytes=10-", 10), "-1");
  assert.equal(range("bytes=99-100", 10), "-1");
  assert.equal(range("bytes=-0", 10), "-1");
  assert.equal(range("bytes=0-", 0), "-1");
  assert.equal(range("bytes=-5", 0), "-1");
});

test("what is not one plain byte range is ignored: the whole file is sent", () => {
  for (const v of ["", "bytes=", "bytes=-", "bytes=a-b", "bytes=5-2", "bytes=0-1,4-5", "items=0-1", "bytes=1-2x", "bytes= 1-2",
                   "bytes=99999999999999999999999-"])
    assert.equal(range(v, 10), "0", JSON.stringify(v));
});
