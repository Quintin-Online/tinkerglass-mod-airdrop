// busy.c: whether a process has a file on the card open for writing. The proc filesystem is a
// fake tree; the "card" is a folder on another filesystem than the test's other files, since a
// file counts as on the card by its filesystem.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { linuxC } from "../../../../host/testing.ts";
import { tmpDir } from "../../../../host/leftovers.ts";
import { askWith, buildDriver } from "../support/unit.ts";

const { after, before, test } = linuxC;
const TMP = tmpDir("airdrop-busy-");
// /dev/shm is its own tmpfs: never the filesystem TMP is on
const CARD = mkdtempSync("/dev/shm/airdrop-card-");
let bin = "";
before(() => { bin = buildDriver(TMP); });
after(() => { rmSync(TMP, { recursive: true, force: true }); rmSync(CARD, { recursive: true, force: true }); });

const RDONLY = "0100000", WRONLY = "0100001", RDWR = "0100002";
let seq = 0;
/** A fake proc tree: pid -> open files as [target path, flags or null for no fdinfo]. */
function proc(pids: Record<string, [string, string | null][]>): string {
  const root = join(TMP, `proc${seq++}`);
  mkdirSync(root);
  for (const [pid, fds] of Object.entries(pids)) {
    mkdirSync(join(root, pid, "fd"), { recursive: true });
    mkdirSync(join(root, pid, "fdinfo"));
    fds.forEach(([target, flags], i) => {
      symlinkSync(target, join(root, pid, "fd", String(i + 3)));
      if (flags !== null) writeFileSync(join(root, pid, "fdinfo", String(i + 3)), `pos:\t0\nflags:\t${flags}\nmnt_id:\t29\n`);
    });
  }
  return root;
}
const busy = (root: string, faults: Record<string, string> = {}) => askWith(bin, faults, ["busy", root, CARD])[0];
const onCard = (name: string) => { const p = join(CARD, name); writeFileSync(p, "x"); return p; };
const elsewhere = (name: string) => { const p = join(TMP, name); writeFileSync(p, "x"); return p; };

test("the test's card is on another filesystem than its other files", () => {
  assert.notEqual(statSync(CARD).dev, statSync(TMP).dev);
});

test("no processes, or none with a file on the card: not busy", () => {
  assert.equal(busy(proc({})), "0");
  assert.equal(busy(proc({ "100": [[elsewhere("a"), WRONLY]] })), "0");
});

test("a file on the card open for writing, or for reading and writing: busy", () => {
  assert.equal(busy(proc({ "100": [[onCard("rec.MP4"), WRONLY]] })), "1");
  assert.equal(busy(proc({ "100": [[elsewhere("b"), RDONLY]], "200": [[elsewhere("c"), WRONLY], [onCard("rw.MOV"), RDWR]] })), "1");
});

test("files on the card open only for reading, and the card's folder itself: not busy", () => {
  assert.equal(busy(proc({ "100": [[onCard("play.MP4"), RDONLY], [CARD, "0200000"]] })), "0");
});

test("an open file on the card whose access mode cannot be read counts as a writer", () => {
  assert.equal(busy(proc({ "100": [[onCard("unknown.MP4"), null]] })), "1");
  const garbled = proc({ "100": [[onCard("garbled.MP4"), RDONLY]] });
  writeFileSync(join(garbled, "100/fdinfo/3"), "pos:\t0\n");
  assert.equal(busy(garbled), "1");
});

test("a process whose open files cannot be read counts as a writer", () => {
  const root = proc({ "100": [[onCard("unreadable.MP4"), WRONLY]] });
  chmodSync(join(root, "100/fd"), 0o000);
  try { assert.equal(busy(root), "1"); } finally { chmodSync(join(root, "100/fd"), 0o755); }
});

test("entries that are not processes, a process that went away and an fd that closed meanwhile are passed over", () => {
  const root = proc({ "100": [[join(CARD, "deleted.MP4"), WRONLY]], "self": [[onCard("s.MP4"), WRONLY]] });
  writeFileSync(join(root, "uptime"), "1 1\n");
  mkdirSync(join(root, "300"));                    // a process that went away: no fd folder
  assert.equal(busy(root), "0");
});

test("a file closed between finding it and reading its access mode is not a writer", () => {
  const root = proc({ "100": [[onCard("closing.MP4"), null]] });
  assert.equal(busy(root, { FAULT_FDINFO_CLOSES: join(root, "100/fd/3") }), "0");
});

test("a process whose list of open files breaks off counts as a writer", () => {
  const root = proc({ "100": [[elsewhere("d"), RDONLY]] });
  assert.equal(busy(root, { FAULT_READDIR: join(root, "100/fd") }), "1");
});

test("a proc filesystem that cannot be read is reported, not taken as idle", () => {
  assert.equal(busy(join(TMP, "no-proc")), "-1");
  const root = proc({ "100": [[onCard("missed.MP4"), WRONLY]] });
  assert.equal(busy(root, { FAULT_READDIR: root }), "-1", "nor when its list breaks off");
});

test("a process and a file with a nine in its number are looked at too", () => {
  assert.equal(busy(proc({ "199": [[onCard("nine.MP4"), WRONLY]] })), "1");
});

test("a proc filesystem that is on the card itself is no writer", () => {
  const root = mkdtempSync(join(CARD, "proc-"));
  mkdirSync(join(root, "100/fd"), { recursive: true });
  mkdirSync(join(root, "100/fdinfo"));
  symlinkSync(onCard("own.MP4"), join(root, "100/fd/3"));
  writeFileSync(join(root, "100/fdinfo/3"), `flags:\t${RDONLY}\n`);          // the first line can be the one, too
  assert.equal(busy(root), "0");
});

test("only the line that begins with flags: tells the access mode", () => {
  const root = proc({ "100": [[onCard("other-line.MP4"), RDONLY]] });
  writeFileSync(join(root, "100/fdinfo/3"), `pos:\t0\nxflags:\t${RDONLY}\n`);
  assert.equal(busy(root), "1");
  writeFileSync(join(root, "100/fdinfo/3"), "");
  assert.equal(busy(root), "1", "nor does an empty file");
});

/** A folder whose path is so long. */
function long(length: number): string {
  let at = join(TMP, `long${seq++}`);
  while (length - at.length > 200) at = join(at, "d".repeat(150));
  at = join(at, "e".repeat(length - at.length - 1));
  mkdirSync(at, { recursive: true });
  return at;
}

test("a path that does not fit counts as a writer, it is not cut to another one", () => {
  const root = long(512 - "/100/fd".length);
  mkdirSync(join(root, "100/fd"), { recursive: true });
  assert.equal(busy(root), "1");
  const near = long(512 - "/100/fdinfo/13".length);
  mkdirSync(join(near, "100/fd"), { recursive: true });
  mkdirSync(join(near, "100/fdinfo"));
  symlinkSync(onCard("cut.MP4"), join(near, "100/fd/13"));
  writeFileSync(join(near, "100/fdinfo/1"), `flags:\t${RDONLY}\n`);
  assert.equal(busy(near), "1");
});
