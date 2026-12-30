// serve.c: several browsers at once, recordings that come in between, and slow or broken clients, over real sockets.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { linuxC } from "../../../../host/testing.ts";
import { BIG, C, http, logged, rig, sha, start, stream, until, withCode, type Answer } from "../support/rig.ts";

const { test } = linuxC;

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

/** What the program has open; what it closes while it is looked at is left out. */
const files = (r: { child?: { pid?: number } }) => readdirSync(`/proc/${r.child!.pid}/fd`).flatMap((fd) => {
  try { return [readlinkSync(`/proc/${r.child!.pid}/fd/${fd}`).replace(/:\[\d+\]$/, "")]; } catch { return []; }
});

test("while nobody is there it has only its log, its lock and the port open", async () => {
  const r = await start(await rig());
  assert.equal((await http(r, withCode(r, "/"))).status, 200);
  const own = ["/dev/null", "/dev/null", "/dev/null", join(r.run, C.lock_file), join(r.run, C.log_file), "socket"].sort().join("\n");
  await until("only these to be open", () => files(r).sort().join("\n") === own);        // between two looks at the link and the card
});

test("a browser whose connection breaks off gives its place back at once", async () => {
  const r = await start(await rig({ env: { AIRDROP_IDLE_MS: "60000" } })), sockets = () => files(r).filter((f) => f === "socket").length;
  const s = connect(r.port, "127.0.0.1");
  s.on("error", () => {});
  await new Promise((done) => s.on("connect", done));
  s.write("GET /");
  await until("its place", () => sockets() === 2);
  s.resetAndDestroy();
  await until("its place to be free", () => sockets() === 1);
});

test("every place there is can be used", async () => {
  const r = await start(await rig({ env: { AIRDROP_IDLE_MS: "60000" } })), held: Socket[] = [];
  for (let i = 1; i < C.max_clients; i++) {
    const s = connect(r.port, "127.0.0.1");
    s.on("error", () => {});
    await new Promise((done) => s.on("connect", done));
    held.push(s);
  }
  assert.equal((await http(r, withCode(r, "/"))).status, 200);
  assert.deepEqual(held.map((s) => s.destroyed), held.map(() => false), "without one of the others having to go");
  for (const s of held) s.destroy();
});

test("a recording that is already running is noticed at the start, and told once", async () => {
  const r = await rig({ files: { "a.MP4": 5 }, env: { AIRDROP_POLL_MS: "60000" } });
  r.writer(true);
  await start(r);
  await until("the amber status", () => r.status().tone === "amber");
  for (let i = 0; i < 3; i++) assert.equal((await http(r, withCode(r, "/f/a.MP4"))).status, 503);
  assert.equal(r.log().match(/the card is being written/g)!.length, 1);
});

test("the log tells who took a file", async () => {
  const r = await start(await rig({ files: { "a.MP4": 5 } }));
  await http(r, withCode(r, "/f/a.MP4"));
  await logged(r, /GET a\.MP4 0-4\/5 127\.0\.0\.1\n/);
});

test("while nothing happens it rests", async () => {
  const r = await start(await rig({ env: { AIRDROP_POLL_MS: "1000" } }));
  /** The processor time it took, in hundredths of a second (proc(5), /proc/pid/stat). */
  const took = () => { const f = readFileSync(`/proc/${r.child!.pid}/stat`, "utf8").split(") ").at(-1)!.split(" "); return Number(f[11]) + Number(f[12]); };
  const from = took();
  await sleep(1500);
  assert.ok(took() - from < 50, `${took() - from} hundredths of a second in 1.5 s`);
});
