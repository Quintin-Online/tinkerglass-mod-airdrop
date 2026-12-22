// Shared by the tests: builds the mod's sources for this machine and fakes what they read on the goggles.
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ccSanitized } from "../../../host/testing.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
export const SRC = resolve(HERE, "../src");
const SDK = resolve(HERE, "../../../device/sdk");
const GEN = resolve(HERE, "../gen");
const CFLAGS = ["-O1", "-Wall", "-Wextra", "-Werror", "-std=gnu11", "-DTG_HOST", "-I", SDK, "-I", GEN, "-I", SRC];
const FAULTS = [join(HERE, "faults.c"), ...["sendfile", "readdir", "open", "poll", "sigaction"].map((f) => "-Wl,--wrap=" + f)];
const units = () => readdirSync(SRC).filter((f) => f.endsWith(".c")).map((f) => join(SRC, f));

/** The program itself, as the goggles run it but built for this machine (TG_ASAN=1: under ASan and UBSan). */
export function buildProgram(bin: string): void {
  const [first, ...rest] = units();
  ccSanitized(bin, first, [...CFLAGS, ...rest, ...FAULTS]);
}

/** test/driver.c with the mod's sources (all but main.c); returns its path in dir. */
export function buildDriver(dir: string): string {
  const bin = join(dir, "driver");
  ccSanitized(bin, join(HERE, "driver.c"), [...CFLAGS, ...units().filter((f) => !f.endsWith("/main.c")), ...FAULTS]);
  return bin;
}

/** One answer line per command; a command is its tab-separated fields. */
export const ask = (bin: string, ...cmds: string[][]) => askWith(bin, {}, ...cmds);

/** The same with a failure of test/faults.c switched on. */
export function askWith(bin: string, faults: Record<string, string>, ...cmds: string[][]): string[] {
  const out = execFileSync(bin, { input: cmds.map((c) => c.join("\t")).join("\n") + "\n", env: { ...process.env, ...faults } }).toString();
  return out.split("\n").slice(0, -1);
}

/** The Network mod's holder in a fake proc filesystem: start is field 22 of its stat. */
export interface Holder { pid?: number; comm?: string; start?: number; state?: string }
export function fakeHolder(proc: string, h: Holder = {}): void {
  const pid = String(h.pid ?? 1234), comm = h.comm ?? "network";
  mkdirSync(join(proc, pid), { recursive: true });
  writeFileSync(join(proc, pid, "comm"), comm + "\n");
  const rest = Array.from({ length: 18 }, (_, i) => (i === 17 ? String(h.start ?? 8812345) : "0")).join(" ");
  writeFileSync(join(proc, pid, "stat"), `${pid} (${comm}) ${h.state ?? "S"} 1 ${rest}\n`);
}

/** Network's state file text for a link that is up, held by fakeHolder's defaults. */
export const linkState = (over: Record<string, string> = {}) =>
  Object.entries({ state: "up", link: "wifi", mode: "hotspot", pid: "1234", start: "8812345", interface: "wlan0",
                   address: "192.168.4.1", ssid: "tinkerglass", ...over }).map(([k, v]) => `${k}=${v}\n`).join("");