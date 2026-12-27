// The program itself: `airdrop toggle|run` against a fake goggles tree (run folders, the
// Network mod's state file, a proc filesystem, a card folder), talked to over real sockets.
import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { connect, createServer, type Socket } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { linuxC } from "../../../../host/testing.ts";
import { tmpDir } from "../../../../host/leftovers.ts";
import contract from "../../contract.json" with { type: "json" };
import manifest from "../../mod.json" with { type: "json" };
import { buildProgram, fakeHolder, linkState } from "../support/unit.ts";

const { after, afterEach, before, test } = linuxC;
const TMP = tmpDir("airdrop-serve-");
const BIN = join(TMP, "airdrop");
before(() => buildProgram(BIN));
after(() => rmSync(TMP, { recursive: true, force: true }));

const C = contract.airdrop;
const NETWORK = Object.keys(manifest.requires)[0];       // the Network mod's id names its run folder
const freePort = () => new Promise<number>((done) => {
  const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => done(port)); });
});
async function until<T>(what: string, f: () => T | undefined | false | null, ms = 4000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(15)) { const v = f(); if (v) return v; }
  throw new Error(`timed out waiting for ${what}`);
}

interface Rig {
  root: string; run: string; card: string; dcim: string; proc: string; port: number; env: NodeJS.ProcessEnv;
  child?: ChildProcess; exit?: Promise<number | null>; code: string;
  status(): Record<string, string>; log(): string; linkUp(address?: string): void; linkDown(): void;
  writer(on: boolean): void;
}
const rigs: Rig[] = [];
let seq = 0;

/** A fake goggles tree. The Network link is up on 127.0.0.1 unless link is false. */
async function rig(opts: { link?: boolean; card?: boolean; files?: Record<string, Buffer | number>; env?: Record<string, string> } = {}): Promise<Rig> {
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

/** Start `airdrop run` and wait until it serves; the code is read from the status file. */
async function start(r: Rig, command = "run"): Promise<Rig> {
  r.child = spawn(BIN, [command], { env: r.env, stdio: "ignore" });
  r.exit = new Promise((done) => r.child!.on("exit", (code) => done(code)));
  const detail = await until("the status with the code", () => r.status().value?.match(/^([A-Z2-9]{4}-[A-Z2-9]{4})$/));
  r.code = detail[1];
  return r;
}
afterEach(async () => {
  for (const r of rigs.splice(0)) {
    if (r.child && r.child.exitCode === null && r.child.signalCode === null) { r.child.kill("SIGKILL"); await r.exit; }
  }
});

interface Answer { status: number; headers: Record<string, string>; body: Buffer }
/** One request over a raw socket (nothing is normalised on the way), the whole answer. */
function http(r: Rig, target: string, opts: { method?: string; headers?: Record<string, string>; raw?: string } = {}): Promise<Answer> {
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
const withCode = (r: Rig, target: string) => `${target}${target.includes("?") ? "&" : "?"}k=${r.code}`;
/** The status is written, and a download dropped, just before the log line that tells of it. */
const logged = (r: Rig, line: RegExp) => until("the log line " + line, () => line.test(r.log()));
/** A download over a raw socket that takes nothing beyond its first bytes until it is drained. */
function stream(r: Rig, target: string) {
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
const BIG = 48 * 1024 * 1024;                      // more than the sockets hold: the transfer cannot finish unread
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

test("switched on, the status shows the address and a code, and the state file names the program", async () => {
  const r = await start(await rig());
  const s = r.status();
  assert.equal(s.tone, "green");
  // the code in large type and the address below it: the other way round Home's narrow card cuts the port off
  assert.match(s.value, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(s.tag, "CODE");
  assert.equal(s.detail, `http://127.0.0.1:${r.port}`);
  assert.equal(s.pid, String(r.child!.pid));
  const state = readFileSync(join(r.run, C.state_file), "utf8");
  assert.match(state, new RegExp(`^pid=${r.child!.pid}\\nstart=\\d+\\n$`));
  assert.match(r.log(), /serving 127\.0\.0\.1:\d+/);
  assert.ok(!r.log().includes(r.code.replace("-", "")) && !r.log().includes(r.code), "the code is not written to the log");
});

/** The tree with settings, as tinkerglass writes them. */
async function configured(text: string): Promise<Rig> {
  const r = await rig({ files: { "100MEDIA/DJI_0001.MP4": Buffer.from("hello") } });
  r.env.TG_CONFIG_FILE = join(r.root, "airdrop.conf");
  writeFileSync(r.env.TG_CONFIG_FILE, text);
  return r;
}

test("an own passphrase is what opens the page; neither the status nor the log tells it", async () => {
  const r = await configured("passphrase=Tiny whoop-2026\n");
  r.child = spawn(BIN, ["run"], { env: r.env, stdio: "ignore" });
  r.exit = new Promise((done) => r.child!.on("exit", (code) => done(code)));
  await until("serving", () => r.status().tone === "green");
  assert.equal(r.status().value, "Your passphrase");
  assert.equal(r.status().tag, "");
  assert.equal(r.status().detail, `http://127.0.0.1:${r.port}`);
  const page = await http(r, "/?k=tiny+Whoop+2026");
  assert.equal(page.status, 200);
  const href = page.body.toString().match(/<a href="([^"]*)" download>/)![1];
  assert.equal(href, "/f/100MEDIA/DJI_0001.MP4?k=TINYWHOOP2026");
  assert.equal((await http(r, href)).status, 200);
  assert.equal((await http(r, "/?k=tinywhoop2025")).status, 403);
  assert.doesNotMatch(readFileSync(join(r.run, "status"), "utf8") + r.log(), /whoop/i);
});

test("with an empty passphrase, or settings that cannot be read, there is a new code as without one", async () => {
  await start(await configured("passphrase=\n"));
  const r = await configured("");
  rmSync(r.env.TG_CONFIG_FILE!);
  mkdirSync(r.env.TG_CONFIG_FILE!);
  await start(r);
  assert.match(r.log(), /cannot read the settings/);
});

test("a passphrase that cannot be used is said so, and nothing is served with a weaker one", async () => {
  for (const bad of ["short", "tiny whoop!", "a".repeat(C.passphrase_max + 1)]) {
    const r = await configured(`passphrase=${bad}\n`);
    assert.equal(spawnSync(BIN, ["toggle"], { env: r.env, timeout: 3000 }).status, 1, bad);
    assert.equal(r.status().tone, "red");
    assert.equal(r.status().value, "Passphrase not usable");
    assert.match(r.status().detail, new RegExp(`${C.passphrase_min} to ${C.passphrase_max} letters and digits`));
    assert.ok(!r.log().includes(bad), "the log does not tell it");
  }
});

test("without the code, or with a wrong one, there is a form to enter it and nothing else", async () => {
  const r = await start(await rig({ files: { "100MEDIA/secret-name.MP4": Buffer.from("x") } }));
  for (const target of ["/", "/?k=AAAA-AAAA", "/f/100MEDIA/secret-name.MP4", "/f/100MEDIA/secret-name.MP4?k=WRONGONE", "/anything"]) {
    const a = await http(r, target);
    assert.equal(a.status, 403, target);
    assert.match(a.body.toString(), /<form method="get" action="\/">/);
    assert.ok(!a.body.toString().includes("secret-name"), "no file name without the code");
    assert.equal(a.headers["set-cookie"], undefined);
  }
});

test("with the code the page lists the recordings, each link carrying the code; no cookie is set", async () => {
  const r = await start(await rig({ files: { "100MEDIA/DJI_0001.MP4": Buffer.from("hello") } }));
  const plain = r.code.replace("-", "");
  const page = await http(r, withCode(r, "/"));
  assert.equal(page.status, 200);
  assert.match(page.headers["content-type"], /^text\/html; charset=utf-8$/);
  const href = page.body.toString().match(/<a href="([^"]*)" download>/)![1];
  assert.equal(href, `/f/100MEDIA/DJI_0001.MP4?k=${plain}`);
  assert.equal(page.headers["set-cookie"], undefined, "a cookie would go to every server on the goggles' address");
  assert.equal(page.headers["cache-control"], "no-store");
  const file = await http(r, href);
  assert.equal(file.status, 200);
  assert.equal(file.body.toString(), "hello");
  assert.equal((await http(r, "/f/100MEDIA/DJI_0001.MP4", { headers: { Cookie: `k=${plain}; airdrop=${plain}` } })).status, 403);
  // typed in lower case with the hyphen, or with a space (a form sends it as +), as read off the goggles
  assert.equal((await http(r, `/?k=${r.code.toLowerCase()}`)).status, 200);
  assert.equal((await http(r, `/?k=${r.code.replace("-", "+")}`)).status, 200);
});

test("a download is the file's bytes, with its length, as an attachment", async () => {
  const data = randomBytes(3 * 1024 * 1024 + 17);
  const r = await start(await rig({ files: { "100MEDIA/DJI_0002.MP4": data } }));
  const a = await http(r, withCode(r, "/f/100MEDIA/DJI_0002.MP4"));
  assert.equal(a.status, 200);
  assert.equal(a.headers["content-length"], String(data.length));
  assert.equal(a.headers["accept-ranges"], "bytes");
  assert.equal(a.headers["content-type"], "application/octet-stream");
  assert.equal(a.headers["content-disposition"], `attachment; filename="DJI_0002.MP4"`);
  assert.equal(a.headers["x-content-type-options"], "nosniff");
  assert.equal(sha(a.body), sha(data));
  assert.match(r.log(), /GET 100MEDIA\/DJI_0002\.MP4/);
});

test("a byte range resumes a download; one outside the file is refused", async () => {
  const data = Buffer.from("0123456789");
  const r = await start(await rig({ files: { "a.MP4": data } }));
  const get = (range: string) => http(r, withCode(r, "/f/a.MP4"), { headers: { Range: range } });
  const part = await get("bytes=4-");
  assert.equal(part.status, 206);
  assert.equal(part.headers["content-range"], "bytes 4-9/10");
  assert.equal(part.headers["content-length"], "6");
  assert.equal(part.body.toString(), "456789");
  assert.equal((await get("bytes=2-3")).body.toString(), "23");
  assert.equal((await get("bytes=-2")).body.toString(), "89");
  const outside = await get("bytes=10-");
  assert.equal(outside.status, 416);
  assert.equal(outside.headers["content-range"], "bytes */10");
  const ignored = await get("bytes=0-1,4-5");
  assert.equal(ignored.status, 200);
  assert.equal(ignored.body.toString(), "0123456789");
});

test("HEAD answers like GET without the body", async () => {
  const r = await start(await rig({ files: { "a.MP4": Buffer.from("0123456789") } }));
  const a = await http(r, withCode(r, "/f/a.MP4"), { method: "HEAD" });
  assert.equal(a.status, 200);
  assert.equal(a.headers["content-length"], "10");
  assert.equal(a.body.length, 0);
  const page = await http(r, withCode(r, "/"), { method: "HEAD" });
  assert.equal(page.status, 200);
  assert.equal(page.body.length, 0);
});

test("HEAD gets the refusals without a body too", async () => {
  const r = await start(await rig({ files: { "a.MP4": Buffer.from("x") } }));
  for (const [target, status] of [["/", 403], [withCode(r, "/f/none.MP4"), 404], [withCode(r, "/nowhere"), 404]] as const) {
    const a = await http(r, target, { method: "HEAD" });
    assert.equal(a.status, status, target);
    assert.equal(a.body.length, 0);
    assert.notEqual(a.headers["content-length"], "0", "the length the GET's body would have");
  }
  r.writer(true);
  const paused = await http(r, withCode(r, "/f/a.MP4"), { method: "HEAD" });
  assert.equal(paused.status, 503);
  assert.equal(paused.body.length, 0);
});

test("a request that arrives in pieces is answered once it is whole", async () => {
  const r = await start(await rig());
  const answer = await new Promise<string>((done) => {
    const s = connect(r.port, "127.0.0.1");
    let got = "";
    s.on("connect", async () => { s.write("GET /?k="); await sleep(60); s.write(`${r.code} HTTP/1.1\r\nHost: g`); await sleep(60); s.write("oggles\r\n\r\n"); });
    s.on("data", (c) => (got += c));
    s.on("close", () => done(got));
  });
  assert.match(answer, /^HTTP\/1\.1 200 OK\r\n/);
});

test("nothing outside the card's folder can be asked for", async () => {
  const r = await start(await rig({ files: { "a.MP4": Buffer.from("x") } }));
  writeFileSync(join(r.card, "outside.txt"), "outside the served folder");
  writeFileSync(join(r.root, "secret"), "s");
  symlinkSync(join(r.root, "secret"), join(r.dcim, "link.MP4"));
  for (const rel of [".hidden.MP4", ".trash/x.MP4", "1/2/3/4/deep.MP4"]) {     // on the card, but not offered
    mkdirSync(join(r.dcim, rel, ".."), { recursive: true });
    writeFileSync(join(r.dcim, rel), "not served");
  }
  for (const target of ["/f/../outside.txt", "/f/%2e%2e/outside.txt", "/f/..%2foutside.txt", "/f/a.MP4/../../outside.txt", "/f//etc/passwd",
                        "/f/link.MP4", "/f/", "/f", "/f/missing.MP4", "/other", "/f/a.MP4%00.txt",
                        "/f/.hidden.MP4", "/f/.trash/x.MP4", "/f/1/2/3/4/deep.MP4"]) {
    const a = await http(r, withCode(r, target));
    assert.equal(a.status, 404, target);
    assert.ok(!a.body.toString().includes("outside the served folder"));
  }
});

test("what is not a GET or HEAD request is turned away", async () => {
  const r = await start(await rig());
  assert.equal((await http(r, withCode(r, "/"), { method: "POST" })).status, 405);
  assert.equal((await http(r, withCode(r, "/"), { method: "DELETE" })).status, 405);
  assert.equal((await http(r, "", { raw: "hello there\r\n\r\n" })).status, 400);
  assert.equal((await http(r, "", { raw: `GET / HTTP/1.1\r\nX: ${"a".repeat(C.request_max)}\r\n\r\n` })).status, 431);
});

test("a client that sends nothing is dropped, and the server keeps answering", async () => {
  const r = await start(await rig());
  const s = connect(r.port, "127.0.0.1");
  const closed = new Promise<number>((done) => { const t0 = Date.now(); s.on("close", () => done(Date.now() - t0)); s.on("error", () => {}); });
  const ms = await closed;
  assert.ok(ms >= 400 && ms < 3000, `dropped after ${ms} ms (idle limit 600 ms)`);
  assert.equal((await http(r, withCode(r, "/"))).status, 200);
});

test("a client that sends its request a byte at a time is dropped at the same limit", async () => {
  const r = await start(await rig());
  const s = connect(r.port, "127.0.0.1");
  s.on("error", () => {});
  const t0 = Date.now();
  const closed = new Promise<number>((done) => s.on("close", () => done(Date.now() - t0)));
  const drip = setInterval(() => { if (!s.destroyed) s.write("G"); }, 100);     // never idle for 600 ms
  const ms = await closed;
  clearInterval(drip);
  assert.ok(ms >= 400 && ms < 3000, `dropped after ${ms} ms although bytes kept coming`);
});

test("at most the contract's number of clients are served at once; one more waits for a free place", async () => {
  const r = await start(await rig());
  const held: Socket[] = [];
  for (let i = 0; i < C.max_clients; i++) {
    const s = connect(r.port, "127.0.0.1");
    s.on("error", () => {});
    await new Promise((done) => s.on("connect", done));
    held.push(s);
  }
  await sleep(100);
  let answered: Answer | undefined;
  const extra = http(r, withCode(r, "/")).then((a) => (answered = a));
  await sleep(200);
  assert.equal(answered, undefined, "no answer and no refusal while every place is taken");
  held[0].destroy();
  assert.equal((await extra).status, 200, "answered once a place is free");
  for (const s of held) s.destroy();
});

test("while something writes to the card, downloads are refused and the page and status say so", async () => {
  const r = await start(await rig({ files: { "a.MP4": Buffer.from("0123456789") } }));
  r.writer(true);
  await until("the amber status", () => r.status().tone === "amber");
  assert.equal(r.status().value, r.code);
  assert.equal(r.status().detail, "Recording: downloads paused");
  const refused = await http(r, withCode(r, "/f/a.MP4"));
  assert.equal(refused.status, 503);
  assert.equal(refused.headers["retry-after"], "5");
  assert.match(refused.body.toString(), /Recording in progress: downloads are paused\./);
  const page = await http(r, withCode(r, "/"));
  assert.equal(page.status, 200);
  assert.match(page.body.toString(), /Recording in progress: downloads are paused\./);
  r.writer(false);
  await until("the green status", () => r.status().tone === "green");
  assert.equal((await http(r, withCode(r, "/f/a.MP4"))).body.toString(), "0123456789");
});

test("a download that is running when a recording starts is stopped, and can be resumed after it", async () => {
  const data = randomBytes(BIG);
  // the goggles' idle limit: on a busy machine this test's reading can halt for longer than the rig's short one
  const r = await start(await rig({ files: { "big.MP4": data }, env: { AIRDROP_IDLE_MS: String(C.idle_ms) } }));
  const d = stream(r, "/f/big.MP4");
  await d.flowing;
  r.writer(true);
  await until("the amber status", () => r.status().tone === "amber");
  const body = await d.drain();
  assert.ok(body.length > 0 && body.length < data.length, "cut after " + body.length + " of " + data.length + " bytes");
  assert.equal(sha(body), sha(data.subarray(0, body.length)), "what arrived is the file's beginning");
  await logged(r, /the card is being written: stopped 1 download\n/);
  r.writer(false);
  await until("the green status", () => r.status().tone === "green");
  const rest = await http(r, withCode(r, "/f/big.MP4"), { headers: { Range: "bytes=" + body.length + "-" } });
  assert.equal(rest.status, 206);
  assert.equal(sha(Buffer.concat([body, rest.body])), sha(data));
});

test("a client that takes faster than the card reads does not hold up the look for writers", async () => {
  const r = await start(await rig({ files: { "big.MP4": BIG }, env: { FAULT_SENDFILE_MS: "20" } }));
  const d = stream(r, "/f/big.MP4");
  await d.flowing;
  const body = d.drain();
  await sleep(100);
  r.writer(true);
  assert.ok((await body).length < BIG, "the download was cut");
  await logged(r, /stopped 1 download/);
});

test("nor does it hold up switching off", async () => {
  const r = await start(await rig({ files: { "big.MP4": BIG }, env: { FAULT_SENDFILE_MS: "20" } }));
  const d = stream(r, "/f/big.MP4");
  await d.flowing;
  const body = d.drain();
  await sleep(100);
  r.child!.kill("SIGTERM");
  assert.equal(await r.exit, 0);
  assert.ok((await body).length < BIG, "the download was cut");
});

test("a download is resumed only from the file it began with", async () => {
  const r = await start(await rig({ files: { "a.MP4": Buffer.from("0123456789") } }));
  utimesSync(join(r.dcim, "a.MP4"), new Date("2026-12-06T08:49:37Z"), new Date("2026-12-06T08:49:37Z"));
  const get = (headers: Record<string, string>) => http(r, withCode(r, "/f/a.MP4"), { headers });
  const changed = "Sun, 06 Dec 2026 08:49:37 GMT";
  assert.equal((await get({})).headers["last-modified"], changed);
  assert.equal((await get({ Range: "bytes=4-", "If-Range": changed })).body.toString(), "456789");
  for (const other of ["Sun, 06 Dec 2026 08:49:38 GMT", '"an-etag"', '"' + "x".repeat(200) + '"']) {
    const whole = await get({ Range: "bytes=4-", "If-Range": other });
    assert.equal(whole.status, 200, other);
    assert.equal(whole.body.toString(), "0123456789");
  }
});

test("every link on the page can be downloaded, also with long names outside ASCII", async () => {
  const long = `${"é".repeat(60)}/${"é".repeat(120)}.MP4`;          // its link would be longer than a request may be
  const r = await start(await rig({ files: { "100MEDIA/a b&c.MP4": Buffer.from("1"), [long]: Buffer.from("2"), "ü/é.MP4": Buffer.from("3") } }));
  const hrefs = [...(await http(r, withCode(r, "/"))).body.toString().matchAll(/<a href="([^"]*)" download>/g)].map((m) => m[1]);
  assert.equal(hrefs.length, 2, "the name that cannot be asked for is not offered");
  for (const href of hrefs) assert.equal((await http(r, href)).status, 200, href);
});

test("a download that has finished is not counted as stopped when a recording starts", async () => {
  const r = await start(await rig({ files: { "a.MP4": Buffer.from("0123456789") } }));
  const s = connect({ port: r.port, host: "127.0.0.1", allowHalfOpen: true });     // does not close when the server has sent all
  s.on("error", () => {});
  let got = "";
  s.on("data", (c) => (got += c));
  s.on("connect", () => s.write(`GET ${withCode(r, "/f/a.MP4")} HTTP/1.1\r\n\r\n`));
  await until("the whole file", () => got.endsWith("0123456789"));     // received, the connection still open
  r.writer(true);
  await until("the amber status", () => r.status().tone === "amber");
  await logged(r, /stopped 0 downloads/);
  s.destroy();
});

test("a recording first seen by another request, not by the periodic look, stops the downloads all the same", async () => {
  // the periodic look is far away: only requests can notice the writer in time
  const r = await start(await rig({ files: { "big.MP4": BIG }, env: { AIRDROP_POLL_MS: "60000", AIRDROP_IDLE_MS: "60000" } }));
  const d = stream(r, "/f/big.MP4");
  await d.flowing;
  r.writer(true);
  const page = await http(r, withCode(r, "/"));
  assert.match(page.body.toString(), /downloads are paused/);
  assert.ok((await d.drain()).length < BIG, "the download was cut");
  await logged(r, /stopped 1 download/);
  assert.equal(r.status().tone, "amber");
});

test("a file that gets shorter while it is downloaded ends the download short of its announced length", async () => {
  const data = randomBytes(BIG);
  const r = await start(await rig({ files: { "big.MP4": data } }));
  const d = stream(r, "/f/big.MP4");
  await d.flowing;
  truncateSync(join(r.dcim, "big.MP4"), 1024);
  const body = await d.drain();
  assert.ok(body.length < data.length);
  // sendfile(2) queues the file's cached pages, not copies: bytes cut off while queued arrive as zeros on ext4
  assert.equal(body.findIndex((b, i) => b !== data[i] && b !== 0), -1, "nothing but the file's bytes or zeros");
  assert.equal((await http(r, withCode(r, "/"))).status, 200, "the server goes on");
});

test("clients that take nothing of their answer are dropped, and others get their places", async () => {
  const r = await start(await rig({ files: { "big.MP4": BIG } }));
  const held = Array.from({ length: C.max_clients }, () => stream(r, "/f/big.MP4"));
  await Promise.all(held.map((d) => d.flowing));
  assert.equal((await http(r, withCode(r, "/"))).status, 200);
  for (const d of held) d.destroy();
});

test("a card or a proc filesystem that goes away between two looks is noticed by the request", async () => {
  const far = { AIRDROP_POLL_MS: "60000" };
  const card = await start(await rig({ files: { "a.MP4": 5 }, env: far }));
  assert.equal((await http(card, withCode(card, "/"))).status, 200);     // served: its first look is over
  renameSync(card.card, card.card + "-out");
  for (const target of ["/", "/f/a.MP4"]) assert.equal((await http(card, withCode(card, target))).status, 500, target);
  const proc = await start(await rig({ files: { "a.MP4": 5 }, env: far }));
  assert.equal((await http(proc, withCode(proc, "/"))).status, 200);
  renameSync(proc.proc, proc.proc + "-out");
  assert.equal((await http(proc, withCode(proc, "/f/a.MP4"))).status, 503, "whether something writes cannot be told");
});

test("downloads that are cancelled give their places back at once", async () => {
  const r = await start(await rig({ files: { "big.MP4": BIG }, env: { AIRDROP_IDLE_MS: "60000" } }));
  for (let i = 0; i < C.max_clients + 2; i++) {
    const d = stream(r, "/f/big.MP4");
    await d.flowing;
    d.destroy();
  }
  assert.equal((await http(r, withCode(r, "/"))).status, 200);
});

test("a card that fails while the page is made is said so, and the server goes on", async () => {
  const r = await rig({ files: { "a.MP4": 5 } });
  r.env.FAULT_READDIR = r.dcim;
  await start(r);
  const page = await http(r, withCode(r, "/"));
  assert.equal(page.status, 500);
  assert.match(page.body.toString(), /card cannot be read/);
  assert.equal((await http(r, withCode(r, "/f/a.MP4"))).status, 200);
});

test("when the Network link goes down or changes address, AirDrop switches itself off", async () => {
  const down = await start(await rig());
  down.linkDown();
  assert.equal(await down.exit, 0);
  assert.ok(!existsSync(join(down.run, C.state_file)) && !existsSync(join(down.run, "status")), "Home shows Off again");
  assert.match(down.log(), /the Network link is down/);

  const moved = await start(await rig());
  moved.linkUp("127.0.0.2");
  assert.equal(await moved.exit, 0);
  assert.match(moved.log(), /the Network link changed/);
});

test("when the card goes away, AirDrop switches itself off", async () => {
  const r = await start(await rig());
  renameSync(r.card, r.card + "-out");
  assert.equal(await r.exit, 0);
  assert.match(r.log(), /the card is gone/);
});

test("the switch starts it, and a second press switches it off", async () => {
  const r = await start(await rig(), "toggle");
  assert.equal((await http(r, withCode(r, "/"))).status, 200);
  assert.equal(spawnSync(BIN, ["toggle"], { env: r.env }).status, 0);
  assert.equal(await r.exit, 0);
  assert.ok(!existsSync(join(r.run, C.state_file)));
  assert.ok(!existsSync(join(r.run, "status")));
  assert.match(r.log(), /stopped: switched off/);
});

test("a second start while one runs is refused and leaves the first alone", async () => {
  const r = await start(await rig());
  const second = spawnSync(BIN, ["run"], { env: r.env });
  assert.equal(second.status, 1);
  assert.match(second.stderr.toString(), /already running/);
  assert.equal((await http(r, withCode(r, "/"))).status, 200);
});

test("a press that cannot start says why on the page, in red, and leaves no switch on", async () => {
  const cases: [Parameters<typeof rig>[0], string, RegExp][] = [
    [{ link: false }, "Network is off", /Turn Network on and wait until it is up/],
    [{ card: false }, "No recordings", /Insert a card that holds recordings/],
  ];
  // a card is in, but nothing was ever recorded on it
  const blank = await rig({ card: false });
  mkdirSync(blank.card);
  assert.equal(spawnSync(BIN, ["toggle"], { env: blank.env }).status, 1);
  assert.equal(blank.status().value, "No recordings");
  // the card's folder is a link to somewhere else: not followed
  const linked = await rig({ card: false });
  mkdirSync(join(linked.root, "elsewhere"));
  mkdirSync(linked.card);
  symlinkSync(join(linked.root, "elsewhere"), linked.dcim);
  assert.equal(spawnSync(BIN, ["toggle"], { env: linked.env }).status, 1);
  assert.equal(linked.status().value, "No recordings");
  for (const [opts, value, detail] of cases) {
    const r = await rig(opts);
    const p = spawnSync(BIN, ["toggle"], { env: r.env });
    assert.equal(p.status, 1, value);
    const s = r.status();
    assert.equal(s.tone, "red");
    assert.equal(s.value, value);
    assert.match(s.detail, detail);
    assert.equal(s.pid, undefined, "the reading stays until the next press");
    assert.ok(!existsSync(join(r.run, C.state_file)));
  }
  // the port is taken
  const r = await rig();
  const taken = createServer().listen(r.port, "127.0.0.1");
  await new Promise((done) => taken.on("listening", done));
  const p = spawnSync(BIN, ["toggle"], { env: r.env });
  taken.close();
  assert.equal(p.status, 1);
  assert.equal(r.status().value, "Could not start");
  assert.match(r.status().detail, /port/);
});

test("a switch whose state cannot be recorded does not start: it could not be switched off again", async () => {
  const r = await rig();
  mkdirSync(join(r.run, C.state_file));               // the state file's name is taken by a folder
  const p = spawnSync(BIN, ["toggle"], { env: r.env });
  assert.equal(p.status, 1);
  assert.equal(r.status().value, "Could not start");
  assert.match(r.status().detail, /state/);
  await sleep(100);
  await assert.rejects(http(r, "/"), /ECONNREFUSED/, "nothing is listening");
});

test("without random numbers for the code it does not start", async () => {
  const r = await rig({ env: { FAULT_OPEN: C.random } });
  assert.equal(spawnSync(BIN, ["toggle"], { env: r.env }).status, 1);
  assert.equal(r.status().value, "Could not start");
  assert.match(r.status().detail, /random/);
});

test("a server that fails says so in red and leaves the switch off", async () => {
  const r = await rig({ env: { FAULT_POLL: "1" } });
  assert.equal(spawnSync(BIN, ["toggle"], { env: r.env }).status, 1);
  assert.equal(r.status().tone, "red");
  assert.equal(r.status().value, "Stopped");
  assert.match(r.log(), /stopped: the server failed/);
  assert.ok(!existsSync(join(r.run, C.state_file)));
});

test("a status that cannot be written is logged, and it serves all the same", async () => {
  const r = await rig();
  mkdirSync(join(r.run, "status"));                  // the status file's name is taken by a folder
  r.child = spawn(BIN, ["run"], { env: r.env, stdio: "ignore" });
  r.exit = new Promise((done) => r.child!.on("exit", (code) => done(code)));
  await until("the serving line", () => /serving 127/.test(r.log()));
  assert.match(r.log(), /cannot write .*status/);
  assert.equal((await http(r, "/")).status, 403);
});

test("switched off while it is still starting, it leaves no state file", async () => {
  const r = await rig({ env: { FAULT_SIGACTION_MS: "150" } });
  r.child = spawn(BIN, ["run"], { env: r.env, stdio: "ignore" });
  r.exit = new Promise((done) => r.child!.on("exit", (code) => done(code)));
  await until("the state file", () => existsSync(join(r.run, C.state_file)));
  r.child.kill("SIGTERM");
  assert.equal(await r.exit, 0);
  assert.ok(!existsSync(join(r.run, C.state_file)));
});

test("a run folder that cannot be used is said so, not taken for a running program", async () => {
  const r = await rig();
  chmodSync(r.run, 0o555);
  try {
    const p = spawnSync(BIN, ["toggle"], { env: r.env });
    assert.equal(p.status, 1);
    assert.match(p.stderr.toString(), /cannot use the run folder/);
    assert.doesNotMatch(p.stderr.toString(), /already running/);
  } finally { chmodSync(r.run, 0o755); }
  const none = spawnSync(BIN, ["toggle"], { env: { ...r.env, TG_RUN_DIR: "" } });
  assert.equal(none.status, 2);
  assert.match(none.stderr.toString(), /TG_RUN_DIR/);
});

test("the log is rotated when it reaches half the contract's limit, at start and while running", async () => {
  const half = C.log_max / 2;
  const atStart = await rig();
  writeFileSync(join(atStart.run, C.log_file), "x".repeat(half - 1) + "\n");
  await start(atStart);
  assert.equal(statSync(join(atStart.run, C.log_kept_file)).size, half, "the full log was kept aside");
  assert.ok(atStart.log().length < 1000, "and a new one begun");

  const running = await rig({ files: { "a.MP4": Buffer.from("x") } });
  writeFileSync(join(running.run, C.log_file), "x".repeat(half - 60) + "\n");      // room for the start line only
  await start(running);
  assert.ok(!existsSync(join(running.run, C.log_kept_file)));
  for (let i = 0; i < 3; i++) await http(running, withCode(running, "/f/a.MP4"));   // each download is a line
  assert.ok(existsSync(join(running.run, C.log_kept_file)), "rotated while running");
  assert.ok(running.log().length < half && statSync(join(running.run, C.log_kept_file)).size < half + 600);
});

test("an unknown command prints the usage", () => {
  const p = spawnSync(BIN, ["frobnicate"]);
  assert.equal(p.status, 2);
  assert.match(p.stderr.toString(), /usage: airdrop \[toggle\|run\]/);
});