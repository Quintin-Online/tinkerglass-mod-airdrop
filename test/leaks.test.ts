// What a browser or a look around makes the program open or take, it gives back: it serves for hours.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { linuxC } from "../../../host/testing.ts";
import { tmpDir } from "../../../host/leftovers.ts";
import { askWith, buildDriver } from "./support/unit.ts";

const { after, before, test } = linuxC;
const TMP = tmpDir("airdrop-leaks-"), CARD = join(TMP, "card"), PROC = join(TMP, "proc"), GET = (path: string, more = "", method = "GET") => `${method} ${path}?k=ABCDEFGH HTTP/1.1\\r\\n${more}\\r\\n`;
const OTHER = mkdtempSync("/dev/shm/airdrop-leaks-");          // the card of the look for writers: a filesystem of its own
let bin = "";
before(() => {
  bin = buildDriver(TMP);
  mkdirSync(join(CARD, "100MEDIA"), { recursive: true });
  for (const name of ["a.MP4", "b.MP4", "c.MP4"]) writeFileSync(join(CARD, "100MEDIA", name), "0123456789");
  mkdirSync(join(TMP, "many"));
  for (let i = 0; i < 100; i++) writeFileSync(join(TMP, "many", `${i}.MP4`), "");
  writeFileSync(join(CARD, "big.MP4"), "");
  truncateSync(join(CARD, "big.MP4"), 4e6);
  mkdirSync(join(PROC, "100/fd"), { recursive: true });
  mkdirSync(join(PROC, "100/fdinfo"));
  writeFileSync(join(OTHER, "a"), "");
  symlinkSync(join(OTHER, "a"), join(PROC, "100/fd/3"));
  writeFileSync(join(PROC, "100/fdinfo/3"), "pos:\t0\nflags:\t0100000\n");
  writeFileSync(join(TMP, "a.conf"), "passphrase=x\n");
});
after(() => { rmSync(TMP, { recursive: true, force: true }); rmSync(OTHER, { recursive: true, force: true }); });

/** Asked three times and then ten times more: as many files open and bytes in use as before. */
function keeps(what: string, command: string[], faults: Record<string, string> = {}) {
  const some = (n: number) => Array.from({ length: n }, () => command), held = askWith(bin, faults, ...some(3), ["held"], ...some(10), ["held"]).filter((line) => /^\d+ \d+$/.test(line));
  assert.equal(held.length, 2, what);
  assert.equal(held[1], held[0], what);
}

test("looking for writers and for recordings gives everything back", () => {
  keeps("writers", ["busy", PROC, join(OTHER, "a")]);
  keeps("recordings", ["files", CARD]);
});

test("so does opening a file, also one that is refused", () => {
  for (const path of ["100MEDIA/a.MP4", "100MEDIA", "../x", "none", "100MEDIA/none"]) keeps(path, ["open", CARD, path]);
});

test("so does every answer", () => {
  for (const [what, request] of Object.entries({ file: GET("/f/100MEDIA/a.MP4"), head: GET("/f/100MEDIA/a.MP4", "", "HEAD"), page: GET("/"), outside: GET("/f/100MEDIA/a.MP4", "Range: bytes=10-\\r\\n"), missing: GET("/f/none"), other: GET("/x") }))
    keeps(what, ["answer", CARD, "0", request]);
  keeps("a page there is no memory for", ["answer", join(TMP, "many"), "0", GET("/")], { FAULT_REALLOC_OVER: "4096" });
});

test("so does a browser that leaves in the middle of a download", () => {
  keeps("left", ["client", CARD, GET("/f/big.MP4")]);
});

test("so do the settings, the log and a second press while it runs", () => {
  keeps("settings", ["config", join(TMP, "a.conf"), "passphrase"]);
  keeps("log", ["log", TMP, "1", "x"]);
  keeps("second press", ["switch_lock", TMP]);
});

test("so does a port that is taken", async () => {
  const taken = createServer().listen(0, "127.0.0.1");
  await new Promise((done) => taken.on("listening", done));
  try { keeps("port", ["listen", "127.0.0.1", String((taken.address() as { port: number }).port)]); } finally { taken.close(); }
});
