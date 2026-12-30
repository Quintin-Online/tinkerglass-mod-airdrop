// text.c: names on a page, as text and as a link's target.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { linuxC } from "../../../../host/testing.ts";
import { tmpDir } from "../../../../host/leftovers.ts";
import { ask, buildDriver } from "../support/unit.ts";

const { after, before, test } = linuxC;
const TMP = tmpDir("airdrop-text-");
let bin = "";
before(() => { bin = buildDriver(TMP); });
after(() => rmSync(TMP, { recursive: true, force: true }));
const html = (s: string) => ask(bin, ["html", s])[0], url = (s: string) => ask(bin, ["url", s])[0];

test("what would be markup is shown as it is written", () => {
  assert.equal(html(`a <b> & "c" 'd'.MP4`), "a &lt;b&gt; &amp; &quot;c&quot; &#39;d&#39;.MP4");
  assert.equal(html("100MEDIA/DJI_0001.MP4 é"), "100MEDIA/DJI_0001.MP4 é");
});

test("a link's target keeps letters, digits, - . _ ~ and slashes, and escapes every other byte", () => {
  const plain = "ABCXYZ/abcxyz/0189-._~";
  assert.equal(url(plain), plain);
  assert.equal(url(`50% #1?&"'<>.MP4`), "50%25%20%231%3F%26%22%27%3C%3E.MP4");
  assert.equal(url("é@[`{"), "%C3%A9%40%5B%60%7B");
});

test("the target of every name is the path its request is decoded to", () => {
  const all = Array.from({ length: 0x7e - 0x20 }, (_, i) => String.fromCharCode(0x21 + i)).filter((c) => !"/\\".includes(c));
  for (let i = 0; i < all.length; i += 20) { const name = "x" + all.slice(i, i + 20).join(""); assert.equal(ask(bin, ["decode", url(name)])[0], "ok " + name); }
});

test("a text of any length is whole", () => {
  for (const n of [4094, 4095, 4096, 8000]) assert.equal(html("a".repeat(n)).length, n);
});
