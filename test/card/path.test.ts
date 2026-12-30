// path.c: which names a browser may ask for, and that only regular files inside the served folder open.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { linuxC } from "../../../../host/testing.ts";
import { tmpDir } from "../../../../host/leftovers.ts";
import contract from "../../contract.json" with { type: "json" };
import { ask, buildDriver } from "../support/unit.ts";

const { after, before, test } = linuxC;
const TMP = tmpDir("airdrop-path-");
let bin = "";
before(() => { bin = buildDriver(TMP); });
after(() => rmSync(TMP, { recursive: true, force: true }));

const decode = (enc: string) => ask(bin, ["decode", enc])[0];

test("a plain name and a name in a subfolder decode to themselves", () => {
  assert.equal(decode("DJI_0001.MP4"), "ok DJI_0001.MP4");
  assert.equal(decode("100MEDIA/DJI_0001.MP4"), "ok 100MEDIA/DJI_0001.MP4");
});

test("a link fits when the server takes its path in a request, to the byte", () => {
  const fits = (rel: string) => ask(bin, ["fits", rel])[0], room = contract.airdrop.path_max - 1 - "/f/".length;
  assert.deepEqual([fits("a".repeat(room)), fits("a".repeat(room + 1))], ["1", "0"]);
  assert.deepEqual([fits(" " + "a".repeat(room - 3)), fits(" " + "a".repeat(room - 2))], ["1", "0"], "an escaped one takes three");
});

test("percent escapes decode, in either letter case", () => {
  assert.equal(decode("100MEDIA/my%20clip%2b1.MP4"), "ok 100MEDIA/my clip+1.MP4");
  assert.equal(decode("a%2Bb"), "ok a+b");
  assert.equal(decode("%6a%6A%6f%6F"), "ok jjoo", "the first and the last letter");
});

test("names that could leave the folder are refused", () => {
  for (const bad of ["..", "../x", "a/../b", "a/..", ".", "a/./b", "%2e%2e/x", "a/%2E%2E/b", "/etc/passwd", "a//b", "a/", ""])
    assert.equal(decode(bad), "refused", JSON.stringify(bad));
});

test("hidden names and folders more than the contract's levels down are refused, as they are not listed", () => {
  for (const bad of [".hidden.MP4", ".trash/x.MP4", "a/.b/c.MP4", "a/.c.MP4", "%2ehidden"]) assert.equal(decode(bad), "refused", bad);
  assert.equal(decode("1/2/3/ok.MP4"), "ok 1/2/3/ok.MP4");
  assert.equal(decode("1/2/3/4/deep.MP4"), "refused");
});

test("an encoded slash, a backslash, control characters and broken escapes are refused", () => {
  for (const bad of ["\\b", "%5cb", "%01b", "a%2fb", "a%5cb", "a\\b", "a%00b", "a%0ab", "a%7fb", "a%", "a%2", "a%zz"])
    assert.equal(decode(bad), "refused", JSON.stringify(bad));
});

test("a name longer than the caller's buffer is refused, not cut", () => {
  assert.equal(decode("a".repeat(63)), "ok " + "a".repeat(63));
  assert.equal(decode("a".repeat(64)), "refused");
});

test("only regular files below the folder open; links, folders and missing names do not", () => {
  const root = join(TMP, "card");
  const outside = join(TMP, "outside");
  mkdirSync(join(root, "100MEDIA"), { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(root, "100MEDIA/clip.MP4"), "12345");
  writeFileSync(join(outside, "secret"), "s");
  symlinkSync(join(outside, "secret"), join(root, "leak"));              // a link out of the folder
  symlinkSync(outside, join(root, "dirlink"));                           // a folder link out of it
  symlinkSync(join(root, "100MEDIA/clip.MP4"), join(root, "inside"));    // a link that stays inside
  const open = (rel: string) => ask(bin, ["open", root, rel])[0];
  assert.equal(open("100MEDIA/clip.MP4"), "ok 5");
  assert.equal(open("leak"), "refused");
  assert.equal(open("dirlink/secret"), "refused");
  assert.equal(open("inside"), "refused");
  assert.equal(open("100MEDIA"), "refused");
  assert.equal(open("100MEDIA/none.MP4"), "refused");
  execFileSync("mkfifo", [join(root, "pipe.MP4")]);
  assert.equal(open("pipe.MP4"), "refused", "a pipe is refused, and opening it does not wait for a writer");
  assert.equal(open("../outside/secret"), "refused", "the way out, however it got here");
  assert.equal(open("x".repeat(256)), "refused");
  assert.equal(open("x".repeat(300)), "refused", "a part longer than a file name can be");
});
