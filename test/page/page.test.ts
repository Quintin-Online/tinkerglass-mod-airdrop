// page.c: the list of recordings as a page.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { linuxC } from "../../../../host/testing.ts";
import { tmpDir } from "../../../../host/leftovers.ts";
import { buildDriver } from "../support/unit.ts";

const { after, before, test } = linuxC;
const TMP = tmpDir("airdrop-page-");
let bin = "";
before(() => { bin = buildDriver(TMP); });
after(() => rmSync(TMP, { recursive: true, force: true }));

type File = [rel: string, size?: number, when?: string];
/** The page for these files, in this order. */
function page(files: File[] = [], { paused = false, max = 2000 } = {}): string {
  const list = files.map(([rel, size = 5, when = "2026-12-18T14:03:00Z"]) => `${rel}|${size}|${Date.parse(when) / 1000};`).join("");
  const out = execFileSync(bin, { input: ["page", paused ? "1" : "0", String(max), "ABCDEFGH", list].join("\t") + "\n", env: { ...process.env, TZ: "UTC" } }).toString();
  return out.slice(0, out.lastIndexOf("\n--END--\n"));
}
/** [href, shown name, size, date] of each row, in page order */
const rows = (html: string) =>
  [...html.matchAll(/<tr><td><a href="([^"]*)" download>([^<]*)<\/a><\/td><td>([^<]*)<\/td><td>([^<]*)<\/td><\/tr>/g)].map((m) => m.slice(1, 5));

test("each file is a row in the order given: its link with the code, its name, its size and date", () => {
  assert.deepEqual(rows(page([["100MEDIA/DJI_0002.MP4", 2_500_000, "2026-12-18T14:03:00Z"], ["a b.txt", 5, "2026-12-16T08:30:00Z"]])), [
    ["/f/100MEDIA/DJI_0002.MP4?k=ABCDEFGH", "100MEDIA/DJI_0002.MP4", "2.5 MB", "2026-12-18 14:03"],
    ["/f/a%20b.txt?k=ABCDEFGH", "a b.txt", "5 B", "2026-12-16 08:30"],
  ]);
});

test("a size is in the unit that suits it", () => {
  const sizes: [number, string][] = [[0, "0 B"], [999, "999 B"], [1000, "1.0 kB"], [999_900, "999.9 kB"], [1_000_000, "1.0 MB"], [999_900_000, "999.9 MB"], [1_000_000_000, "1.00 GB"], [128_000_000_000, "128.00 GB"]];
  assert.deepEqual(rows(page(sizes.map(([n]) => ["a", n]))).map((r) => r[2]), sizes.map((s) => s[1]));
});

test("a name is no markup, neither in the text nor in the link", () => {
  const html = page([[`a <b> & "c" 'd'.MP4`]]);
  assert.ok(!html.includes("<b>"));
  assert.deepEqual(rows(html)[0].slice(0, 2), ["/f/a%20%3Cb%3E%20%26%20%22c%22%20%27d%27.MP4?k=ABCDEFGH", "a &lt;b&gt; &amp; &quot;c&quot; &#39;d&#39;.MP4"]);
});

test("a card without files says so, and has no table", () => {
  assert.match(page(), /No recordings on the card\./);
  assert.doesNotMatch(page(), /<table>/);
  assert.match(page([["a"]]), /<table>\n<tr>.*<\/tr>\n<\/table>\n/);
  assert.doesNotMatch(page([["a"]]), /No recordings/);
});

test("while the card is being written the page says downloads are paused", () => {
  assert.match(page([["a"]], { paused: true }), /Recording in progress: downloads are paused\./);
  assert.doesNotMatch(page([["a"]]), /downloads are paused/);
});

test("past the limit the first files are listed, and the page says that it is cut", () => {
  const html = page([["new"], ["mid"], ["old"]], { max: 2 });
  assert.deepEqual(rows(html).map((r) => r[1]), ["new", "mid"]);
  assert.match(html, /Only the newest 2 files are shown\./);
  assert.doesNotMatch(page([["new"], ["mid"], ["old"]], { max: 3 }), /Only the newest/);
});

test("the page is a complete document that loads nothing from elsewhere", () => {
  const html = page();
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /<\/html>\s*$/);
  assert.doesNotMatch(html, /https?:\/\/|<script/i);
});

test("the page's colours are those of tinkerglass's web app, light and dark", () => {
  const css = readFileSync(new URL("../../../../host/web/src/app.css", import.meta.url), "utf8");
  const tokens = (text: string) => [...text.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})/g)].map((m) => m[1] + m[2]);
  const [light, dark] = css.split("@media (prefers-color-scheme: dark)");
  const [ours, oursDark] = page().split("@media(prefers-color-scheme:dark)");
  assert.ok(oursDark, "the page has a dark scheme");
  for (const [mine, theirs] of [[ours, light], [oursDark, dark]]) {
    assert.ok(tokens(mine).length >= 8);
    for (const t of tokens(mine)) assert.ok(tokens(theirs).includes(t), t);
  }
});
