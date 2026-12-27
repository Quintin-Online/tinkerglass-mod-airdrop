// list.c: the page of recordings a browser gets.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { linuxC } from "../../../../host/testing.ts";
import { tmpDir } from "../../../../host/leftovers.ts";
import { buildDriver } from "../support/unit.ts";

const { after, before, test } = linuxC;
const TMP = tmpDir("airdrop-list-");
let bin = "";
before(() => { bin = buildDriver(TMP); });
after(() => rmSync(TMP, { recursive: true, force: true }));

let seq = 0;
const folder = () => { const d = join(TMP, `d${seq++}`); mkdirSync(d); return d; };
/** a file of `size` bytes (sparse), changed at `when` (UTC) */
function file(dir: string, rel: string, size = 5, when = "2026-12-18T14:03:00Z") {
  const p = join(dir, rel);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, "");
  truncateSync(p, size);
  utimesSync(p, new Date(when), new Date(when));
}
const CODE = "ABCDEFGH";
function page(dir: string, busy = false, max = 2000, faults: Record<string, string> = {}): string {
  const out = execFileSync(bin, { input: ["list", dir, busy ? "1" : "0", String(max), CODE].join("\t") + "\n", env: { ...process.env, TZ: "UTC", ...faults } }).toString();
  return out.endsWith("\n--END--\n") ? out.slice(0, -"\n--END--\n".length) : out.trim();
}
/** [href, shown name, size, date] of each row, in page order */
const rows = (html: string) =>
  [...html.matchAll(/<tr><td><a href="([^"]*)" download>([^<]*)<\/a><\/td><td>([^<]*)<\/td><td>([^<]*)<\/td><\/tr>/g)].map((m) => m.slice(1, 5));

test("files in the folder and in folders below it are listed with size and date, newest first", () => {
  const d = folder();
  file(d, "100MEDIA/DJI_0001.MP4", 1500, "2026-12-17T09:00:00Z");
  file(d, "100MEDIA/DJI_0002.MP4", 2_500_000, "2026-12-18T14:03:00Z");
  file(d, "notes.txt", 5, "2026-12-16T08:30:00Z");
  assert.deepEqual(rows(page(d)), [
    ["/f/100MEDIA/DJI_0002.MP4?k=ABCDEFGH", "100MEDIA/DJI_0002.MP4", "2.5 MB", "2026-12-18 14:03"],
    ["/f/100MEDIA/DJI_0001.MP4?k=ABCDEFGH", "100MEDIA/DJI_0001.MP4", "1.5 kB", "2026-12-17 09:00"],
    ["/f/notes.txt?k=ABCDEFGH", "notes.txt", "5 B", "2026-12-16 08:30"],
  ]);
});

test("files changed in the same second are in name order, and large sizes are in GB", () => {
  const d = folder();
  file(d, "b.MP4", 3_000_000_000);
  file(d, "a.MP4", 999);
  assert.deepEqual(rows(page(d)).map((r) => [r[1], r[2]]), [["a.MP4", "999 B"], ["b.MP4", "3.00 GB"]]);
});

test("names are escaped in the text and percent-encoded in the link", () => {
  const d = folder();
  file(d, `a <b> & "c" 'd'.MP4`);
  file(d, "50% #1?.MP4");
  const html = page(d);
  assert.ok(!html.includes("<b>"), "the name's markup is not markup on the page");
  assert.deepEqual(rows(html).map((r) => r.slice(0, 2)), [
    ["/f/50%25%20%231%3F.MP4?k=ABCDEFGH", "50% #1?.MP4"],
    ["/f/a%20%3Cb%3E%20%26%20%22c%22%20%27d%27.MP4?k=ABCDEFGH", "a &lt;b&gt; &amp; &quot;c&quot; &#39;d&#39;.MP4"],
  ]);
});

test("hidden names, links, other kinds of file and folders more than three levels down are left out", () => {
  const d = folder();
  const outside = folder();
  file(outside, "secret.MP4");
  file(d, "ok.MP4");
  file(d, ".hidden.MP4");
  file(d, ".trash/x.MP4");
  file(d, "1/2/3/deep-ok.MP4");
  file(d, "1/2/3/4/too-deep.MP4");
  symlinkSync(join(outside, "secret.MP4"), join(d, "link.MP4"));
  symlinkSync(outside, join(d, "linkdir"));
  execFileSync("mkfifo", [join(d, "pipe.MP4")]);
  file(d, "back\\slash.MP4");                  // names the server refuses to open are not offered
  file(d, "new\nline.MP4");
  assert.deepEqual(rows(page(d)).map((r) => r[1]).sort(), ["1/2/3/deep-ok.MP4", "ok.MP4"]);
});

test("an empty card says so", () => {
  const html = page(folder());
  assert.equal(rows(html).length, 0);
  assert.match(html, /No recordings on the card\./);
});

test("while the card is being written the page says downloads are paused", () => {
  const d = folder();
  file(d, "a.MP4");
  assert.match(page(d, true), /Recording in progress: downloads are paused\./);
  assert.doesNotMatch(page(d, false), /downloads are paused/);
});

test("past the limit the page lists the newest files and says that it is cut", () => {
  const d = folder();
  file(d, "old.MP4", 5, "2026-12-01T00:00:00Z");
  file(d, "mid.MP4", 5, "2026-12-02T00:00:00Z");
  file(d, "new.MP4", 5, "2026-12-03T00:00:00Z");
  const html = page(d, false, 2);
  assert.deepEqual(rows(html).map((r) => r[1]), ["new.MP4", "mid.MP4"]);
  assert.match(html, /Only the newest 2 files are shown\./);
  assert.doesNotMatch(page(d, false, 3), /Only the newest/);
});

test("the page is a complete document that loads nothing from elsewhere", () => {
  const html = page(folder());
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /<\/html>\s*$/);
  assert.doesNotMatch(html, /https?:\/\/|<script/i);
});

test("a folder that cannot be read gives no page", () => {
  assert.equal(page(join(TMP, "missing")), "failed");
  const d = folder();
  file(d, "100MEDIA/a.MP4");
  for (const broken of [d, join(d, "100MEDIA")])
    assert.equal(page(d, false, 2000, { FAULT_READDIR: broken }), "failed", "a list that breaks off is not an empty card");
});

test("the page's colours are those of tinkerglass's web app, light and dark", () => {
  const css = readFileSync(new URL("../../../../host/web/src/app.css", import.meta.url), "utf8");
  const tokens = (text: string) => [...text.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})/g)].map((m) => m[1] + m[2]);
  const [light, dark] = css.split("@media (prefers-color-scheme: dark)");
  const [ours, oursDark] = page(folder()).split("@media(prefers-color-scheme:dark)");
  assert.ok(oursDark, "the page has a dark scheme");
  for (const [mine, theirs] of [[ours, light], [oursDark, dark]]) {
    assert.ok(tokens(mine).length >= 8);
    for (const t of tokens(mine)) assert.ok(tokens(theirs).includes(t), t);
  }
});
