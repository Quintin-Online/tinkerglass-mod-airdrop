// The program itself on a fake goggles tree (run folders, the Network mod's state file, a proc filesystem, a card
// folder), talked to over real sockets. Importing it builds the program, and takes everything away at the end.
import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { linuxC } from "../../../../host/testing.ts";
import { tmpDir } from "../../../../host/leftovers.ts";
import contract from "../../contract.json" with { type: "json" };
import manifest from "../../mod.json" with { type: "json" };
import { buildProgram, fakeHolder, linkState } from "./unit.ts";

const { after, afterEach, before } = linuxC;
const TMP = tmpDir("airdrop-rig-");
export const BIN = join(TMP, "airdrop");
before(() => buildProgram(BIN));
after(() => rmSync(TMP, { recursive: true, force: true }));

export const C = contract.airdrop;
const NETWORK = Object.keys(manifest.requires)[0];       // the Network mod's id names its run folder
const freePort = () => new Promise<number>((done) => {
  const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => done(port)); });
});
export async function until<T>(what: string, f: () => T | undefined | false | null, ms = 4000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(15)) { const v = f(); if (v) return v; }
  throw new Error(`timed out waiting for ${what}`);
}

export interface Rig {
  root: string; run: string; card: string; dcim: string; proc: string; port: number; env: NodeJS.ProcessEnv;
  child?: ChildProcess; exit?: Promise<number | null>; code: string;
  status(): Record<string, string>; log(): string; linkUp(address?: string): void; linkDown(): void;
  writer(on: boolean): void;
}
const rigs: Rig[] = [];
let seq = 0;

/** A fake goggles tree. The Network link is up on 127.0.0.1 unless link is false. */
export async function rig(opts: { link?: boolean; card?: boolean; files?: Record<string, Buffer | number>; env?: Record<string, string> } = {}): Promise<Rig> {
  const root = join(TMP, `g${seq++}`);
  const run = join(root, "run", manifest.id), card = join(root, "card"), dcim = join(card, C.folder), proc = join(root, "proc");
  const state = join(root, "run", NETWORK, C.network_state_file);
  mkdirSync(run, { recursive: true });
  mkdirSync(join(root, "run", NETWORK));
  mkdirSync(proc);
  fakeHolder(proc);
  if (opts.card !== false) mkdirSync(dcim, { recursive: true });
  for (const [rel, content] of Object.entries(opts.files ?? {})) {
    const p = join(dcim, rel);
    mkdirSync(join(p, ".."), { recursive: true });
    if (typeof content === "number") { writeFileSync(p, ""); truncateSync(p, content); } else writeFileSync(p, content);
  }
  const port = await freePort();
  const r: Rig = {
    root, run, card, dcim, proc, port, code: "",
    env: { ...process.env, TG_RUN_DIR: run, TG_RUN_ROOT: join(root, "run"), AIRDROP_CARD: card, AIRDROP_PROC: proc,
           AIRDROP_PORT: String(port), AIRDROP_POLL_MS: "40", AIRDROP_IDLE_MS: "600", ...opts.env },
    status: () => existsSync(join(run, "status"))
      ? Object.fromEntries(readFileSync(join(run, "status"), "utf8").split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]))
      : {},
    log: () => (existsSync(join(run, C.log_file)) ? readFileSync(join(run, C.log_file), "utf8") : ""),
    linkUp: (address = "127.0.0.1") => {
      writeFileSync(state + ".tmp", linkState({ address }));
      renameSync(state + ".tmp", state);
    },
    linkDown: () => rmSync(state, { force: true }),
    writer: (on) => {
      // a process with a file on the card open for writing
      rmSync(join(proc, "4321"), { recursive: true, force: true });
      if (!on) return;
      mkdirSync(join(proc, "4321/fd"), { recursive: true });
      mkdirSync(join(proc, "4321/fdinfo"));
      writeFileSync(join(dcim, "recording.MP4"), "");
      symlinkSync(join(dcim, "recording.MP4"), join(proc, "4321/fd/7"));
      writeFileSync(join(proc, "4321/fdinfo/7"), "pos:\t0\nflags:\t0100001\nmnt_id:\t1\n");
    },
  };
  if (opts.link !== false) r.linkUp();
  rigs.push(r);
  return r;
}

/** Starts `airdrop run`, or another command. */
export function launch(r: Rig, command = "run"): Rig {
  r.child = spawn(BIN, [command], { env: r.env, stdio: "ignore" });
  r.exit = new Promise((done) => r.child!.on("exit", (code) => done(code)));
  return r;
}

/** The same, and waits until it serves; the code is read from the status file. */
export async function start(r: Rig, command = "run"): Promise<Rig> {
  launch(r, command);
  const detail = await until("the status with the code", () => r.status().value?.match(/^([A-Z2-9]{4}-[A-Z2-9]{4})$/));
  r.code = detail[1];
  return r;
}
afterEach(async () => {
  for (const r of rigs.splice(0)) {
    if (r.child && r.child.exitCode === null && r.child.signalCode === null) { r.child.kill("SIGKILL"); await r.exit; }
  }
});

export interface Answer { status: number; headers: Record<string, string>; body: Buffer }
/** One request over a raw socket (nothing is normalised on the way), the whole answer. */
export function http(r: Rig, target: string, opts: { method?: string; headers?: Record<string, string>; raw?: string } = {}): Promise<Answer> {
  return new Promise((done, fail) => {
    const s = connect(r.port, "127.0.0.1");
    const chunks: Buffer[] = [];
    s.on("connect", () => s.write(opts.raw ?? `${opts.method ?? "GET"} ${target} HTTP/1.1\r\nHost: goggles\r\n${Object.entries(opts.headers ?? {}).map(([k, v]) => `${k}: ${v}\r\n`).join("")}\r\n`));
    s.on("data", (c) => chunks.push(c));
    s.on("error", fail);
    s.on("close", () => {
      const all = Buffer.concat(chunks), cut = all.indexOf("\r\n\r\n");
      if (cut < 0) return done({ status: 0, headers: {}, body: all });
      const [first, ...lines] = all.subarray(0, cut).toString().split("\r\n");
      done({ status: Number(first.split(" ")[1]), headers: Object.fromEntries(lines.map((l) => [l.slice(0, l.indexOf(":")).toLowerCase(), l.slice(l.indexOf(":") + 1).trim()])),
             body: all.subarray(cut + 4) });
    });
  });
}
export const withCode = (r: Rig, target: string) => `${target}${target.includes("?") ? "&" : "?"}k=${r.code}`;
/** The status is written, and a download dropped, just before the log line that tells of it. */
export const logged = (r: Rig, line: RegExp) => until("the log line " + line, () => line.test(r.log()));
/** A download over a raw socket that takes nothing beyond its first bytes until it is drained. */
export function stream(r: Rig, target: string) {
  const s = connect(r.port, "127.0.0.1");
  const chunks: Buffer[] = [];
  const closed = new Promise<void>((done) => s.on("close", () => done()));
  s.on("error", () => {});
  s.on("connect", () => s.write("GET " + withCode(r, target) + " HTTP/1.1\r\n\r\n"));
  s.pause();
  return {
    flowing: new Promise<void>((done) => s.once("readable", () => done())),
    /** takes the rest; the body that arrived until the server closed */
    async drain(): Promise<Buffer> {
      s.on("data", (c) => chunks.push(c));
      s.resume();
      await closed;
      const all = Buffer.concat(chunks);
      return all.subarray(all.indexOf("\r\n\r\n") + 4);
    },
    destroy: () => s.destroy(),
  };
}
export const BIG = 48 * 1024 * 1024;                      // more than the sockets hold: the transfer cannot finish unread
export const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
