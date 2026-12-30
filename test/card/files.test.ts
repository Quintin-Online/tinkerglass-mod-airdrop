// files.c: which recordings are on the card, newest first.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { linuxC } from "../../../../host/testing.ts";
import { tmpDir } from "../../../../host/leftovers.ts";
import { askWith, buildDriver } from "../support/unit.ts";

const { after, before, test } = linuxC;
const TMP = tmpDir("airdrop-files-");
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
/** What is found: [path, size, time], or "failed". */
function found(dir: string, faults: Record<string, string> = {}): (string | number)[][] | string {
  const [said] = askWith(bin, faults, ["files", dir]);
  return said === "failed" ? said : said.split(";").slice(0, -1).map((f) => f.split("|")).map(([rel, size, when]) => [rel, Number(size), Number(when)]);
}
const names = (dir: string) => (found(dir) as string[][]).map((f) => f[0]);

test("files in the folder and in folders below it are found with size and time, newest first", () => {
  const d = folder(), at = (day: string) => Date.parse(day) / 1000;
  file(d, "100MEDIA/DJI_0001.MP4", 1500, "2026-12-17T09:00:00Z");
  file(d, "100MEDIA/DJI_0002.MP4", 5_000_000_000, "2026-12-18T14:03:00Z");
  file(d, "notes.txt", 5, "2026-12-16T08:30:00Z");
  assert.deepEqual(found(d), [["100MEDIA/DJI_0002.MP4", 5_000_000_000, at("2026-12-18T14:03:00Z")], ["100MEDIA/DJI_0001.MP4", 1500, at("2026-12-17T09:00:00Z")],
                              ["notes.txt", 5, at("2026-12-16T08:30:00Z")]]);
});

test("files changed in the same second are in name order", () => {
  const d = folder();
  const all = Array.from({ length: 40 }, (_, i) => `${String.fromCharCode(97 + (i * 7) % 26)}${i}.MP4`);
  for (const name of all) file(d, name);
  assert.deepEqual(names(d), all.sort());
});

test("more files than there is room for at first are all found", () => {
  const d = folder();
  for (let i = 0; i < 600; i++) file(d, `${i}.MP4`, i, new Date(1.7e12 + i * 1000).toISOString());
  assert.deepEqual(names(d), Array.from({ length: 600 }, (_, i) => `${599 - i}.MP4`));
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
  assert.deepEqual(names(d).sort(), ["1/2/3/deep-ok.MP4", "ok.MP4"]);
});

test("a name too long to be asked for is left out", () => {
  const d = folder(), rel = (letter: string) => `${letter.repeat(100)}/${letter.repeat(100)}.MP4`;
  file(d, rel("é"));                                    // a letter of two bytes, six characters in a link
  file(d, rel("e"));
  assert.deepEqual(names(d), [rel("e")]);
});

test("an empty folder has no files; one that cannot be read, or breaks off, is no empty one", () => {
  const d = folder();
  assert.deepEqual(found(d), []);
  assert.equal(found(join(TMP, "missing")), "failed");
  file(d, "100MEDIA/a.MP4");
  for (const broken of [d, join(d, "100MEDIA")]) assert.equal(found(d, { FAULT_READDIR: broken }), "failed", broken);
});
