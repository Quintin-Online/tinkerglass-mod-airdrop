# AirDrop (`airdrop`)

A [tinkerglass](https://github.com/tinkerglass-org/tinkerglass) mod for DJI Goggles 3: download the
SD card's recordings over Wi-Fi, without taking the card out.

![AirDrop's page in the goggles' menu: it is switched on, and shows the code and the address to open in a browser](docs/screenshots/menu.png)

**Status: stable.** Listing, downloading and resuming work on goggles; stopping for a recording is host-tested only (see
[What is and is not validated](#what-is-and-is-not-validated)).

## Using it

The steps are on the mod's page in the tinkerglass web app ([web/Panel.svelte](web/Panel.svelte)).

Works with Network 0.3.0 and later (before 1.0.0), including 0.4.0. Version 0.2.1 accepted only Network 0.3.x.

AirDrop also switches itself off, and stays off, when the Network link goes down or changes address,
or the card is taken out.

A download that was cut can be resumed: tools such as `curl -C -` ask for the missing part, and a
browser that resumes downloads can tell from `Last-Modified` that the file is still the same. The
links on the page carry the code, so a link copied from it works in other tools too:
`curl -OJ "http://192.168.4.1:47820/f/100MEDIA/DJI_0001.MP4?k=K7QM2XDP"`.

## What it does on the goggles

- One program, `airdrop`, started by the switch. It adds **no code to the stock UI**, hooks nothing
  of DJI's and uses no firmware offsets.
- It **only reads** the card: the `DCIM` folder of `/mnt/media_rw/sdcard0`, regular files only, in
  that folder and up to 3 folders below it. Hidden names (beginning with a dot) and symbolic links
  are neither listed nor served, and nothing outside that folder can be asked for.
- It **writes** only in the run folder tinkerglass gives every mod (`TG_RUN_DIR`; for this mod
  `/data/tinkerglass/run/airdrop/`), where the console looks for a mod's switch state, status and logs:

  | File | |
  |---|---|
  | `airdrop.state`, `airdrop.state.lock` | the switch's state and the one-at-a-time lock |
  | `status` | what Home and the mod's page show |
  | `airdrop.log`, `airdrop.log.1` | start, stop, each pause and one line per download; a log that has reached 32 KiB is kept aside as the second file and a new one begun |

- It listens on **one TCP port (47820) on the Network link's address only**, serves 4 browsers at
  once (more wait their turn), and drops a connection that sends no complete request, or takes
  nothing of its answer, within 15 s.
- It never brings the Network link up or down. It reads Network's state file the way that mod's
  README tells a reader to.

### Only finished recordings

A recording can be downloaded once it is finished, never while it is being made: nothing is
downloaded while the card is written.

While any process on the goggles has a file on the card open for writing (DJI's recorder, for
example), a new download is refused (`503`, "Recording in progress: downloads are paused") and
running downloads are stopped. The page and the status say so; downloads work again, and can be
resumed, once the writer is gone. AirDrop looks every second, and again at each request, at the
open files of every process (`/proc/<pid>/fd` and `fdinfo`), and counts a file as on the card when
it is on the card's filesystem. A process whose open files cannot be read, or an open file on the
card whose access mode cannot be read, counts as writing.

### The code or passphrase, and what it does not protect against

The code is made new at every start (8 letters, about 10^12 possibilities) and shown only on the
goggles; it is not written to the log.

You can set your own passphrase instead, on the mod's page in the web app: 8 to 40 letters and digits;
capitals, spaces and hyphens do not count. AirDrop uses it from the next time it is switched on. The
goggles then show "Your passphrase" and not the passphrase itself. The page does not save one that cannot be
used; if AirDrop finds one all the same, the goggles say so and it does not start. Empty the field to get a new
code each time again.

Without the code or passphrase a browser gets a form and nothing else, not even file names. No cookie is
set: the page's links carry it.

- The link is **plain HTTP, not encrypted**. The code or passphrase keeps other devices on the network
  from listing or downloading; it does not stop someone who can read the network's traffic from seeing
  it and the recordings.
- Wrong tries are not limited: a passphrase that is easy to guess can be found by trying.
- tinkerglass keeps the passphrase as plain text in the mod's settings file, which every program on the
  goggles can read.
- A device on the network needs no code to occupy the places for browsers, and so to keep others
  from being served for as long as it keeps connecting.

Use a network you trust (the Network mod's hotspot with your own password, not its default).

## What is and is not validated

| | |
|---|---|
| Names a browser may ask for, links refused, byte ranges, the code and passphrase, the page, the writer check, reading Network's state, the whole program over real sockets | host-tested (`test/`), also under ASan and UBSan |
| Builds for the goggles with the platform's NDK toolchain | yes (`pnpm tg dev build --only=airdrop`) |
| On goggles (firmware 01.00.1600, 2.4 GHz hotspot), with 0.1.0: switching on, the code, the list, downloads to Chrome on a Mac | yes, 2026-12-22: 5 recordings, 3.0 GB in 7.5 minutes (6.7 MB/s together), sizes as listed |
| On goggles (firmware 01.00.1600, Network's hotspot), with 0.3.0: setting your own passphrase on the mod's page, opening the page of recordings with it, a new code again once the field is empty, the light look, a download to Chrome on a Mac | yes, 2026-12-24: 1 recording, 683.8 MB in 1 min 54 s (6.0 MB/s), identical to an earlier download of it |
| With 0.3.0: the goggles' message about a passphrase that cannot be used, the dark look | host-tested; **not yet validated on hardware** |
| That DJI's recorder shows up as a writer. If it writes through a view of the card that is a filesystem of its own (Android's sdcardfs or FUSE), the check would not see it | **not yet validated on hardware** |
| Whether DJI's 30-second background recording keeps a file on the card open all the time (downloads would then stay paused while it is on) | **not known** |
| That a download faster than the card can be read still lets the every-second look happen on time | host-tested with a slowed card; **not yet validated on hardware** |
| Resuming a cut download in a browser, on goggles | yes, in Chrome on a Mac |

## Developing

Place the checkout under the platform's `mods-external/` (docs/dev.md, Local mod checkouts); the
tests import the platform's test helpers from there:

```sh
git clone https://github.com/tinkerglass-org/tinkerglass
git clone https://github.com/Quintin-Online/tinkerglass-mod-airdrop tinkerglass/mods-external/airdrop
cd tinkerglass && pnpm install
pnpm tg dev build --only=airdrop     # compile for the goggles; regenerates gen/ from contract.json
export NODE_OPTIONS="--import $PWD/node_modules/tsx/dist/loader.mjs"   # only where node cannot run TypeScript itself
node --test "mods-external/airdrop/test/**/*.test.ts"            # host tests (Linux, a C compiler)
TG_ASAN=1 node --test "mods-external/airdrop/test/**/*.test.ts"  # the same under ASan and UBSan
```

| Source | |
|---|---|
| `src/main.c` | starts and stops: checks the link and the card, chooses the code, serves |
| `src/log.c`, `src/lines.h` | the log and its rotation; a line `key=value` |
| `src/setup/` | `places`: where things are on the goggles; `config`: the mod's settings; `code`: the access code or passphrase |
| `src/home/` | `status`: what Home and the mod's page show; `switch`: the state file, and one program at a time |
| `src/server/` | `serve`: the clients, and the periodic look at link, card and writers; `client`: one browser's connection; `http`: one request, one byte range; `answer`: what a request gets; `link`: whether Network's link is up, and its address |
| `src/card/` | `files`: the recordings there are; `path`: which names are served, and from a requested name to an open file; `busy`: whether anything writes to the card |
| `src/page/` | `page`: the code form and the list of recordings; `text`: names as text and as links; `style.h`: how the pages look |
| `web/Panel.svelte` | the mod's page in the web app: the passphrase and the instructions |
| `web/passphrase.ts` | checks, saves and reads the passphrase for that page |
| `test/` | the tests, in the same folders; `support/rig.ts` runs the whole program on a fake goggles tree |
| `contract.json` | the mod's own values (port, paths, limits); `gen/` is generated from it |

## License

AGPL-3.0-or-later. See [LICENSE](LICENSE), [NOTICE](NOTICE) and
[THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES).
