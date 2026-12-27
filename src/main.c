/*
 * airdrop — download the SD card's recordings over the Network mod's link.
 *
 *   airdrop toggle   the switch on the mod's page: starts it, or stops the running one
 *   airdrop run      starts it
 *
 * Both stay in the foreground while it serves. The switch works as docs/mods.md asks of a
 * `toggle` entry's program ("mod.json", kind): it reads the state file itself, stops the running
 * one when it is on, starts otherwise, and writes or removes the state file to match.
 *
 * It serves the card's folder of recordings read-only over HTTP on the link's address, to
 * browsers that know the code its status shows. It reads the card and writes only its run folder.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/file.h>
#include <unistd.h>

#include "setup/code.h"
#include "setup/config.h"
#include "server/link.h"
#include "log.h"
#include "card/path.h"
#include "server/serve.h"
#include "tg_contract.h"
#include "tg_airdrop_contract.h"
#include "tg_status.h"

static volatile sig_atomic_t g_stop;
static const char *g_run;                 /* the run folder tinkerglass gives the mod (TG_RUN_DIR) */
static char g_addr[32], g_code[TG_AIRDROP_PASSPHRASE_MAX + 1];
static int g_own;                         /* g_code is the user's own passphrase */
static int g_port;

/* Host tests point the program at a fake goggles tree; on the goggles the contract's values hold. */
static const char *place(const char *env, const char *dflt) {
#ifdef TG_HOST
    const char *v = getenv(env);
    if (v && *v) return v;
#else
    (void)env;
#endif
    return dflt;
}

static int number(const char *env, int dflt) {
    const char *v = place(env, NULL);
    return v ? atoi(v) : dflt;
}

static void in_run(char *out, size_t n, const char *file) { snprintf(out, n, "%s/%s", g_run, file); }

/* ---- the switch's state file and the status on Home and the mod's page ---------------------- */

static long running_pid(void) {
    char p[512], b[256];
    in_run(p, sizeof p, TG_AIRDROP_STATE_FILE);
    if (tg_status_read(p, b, sizeof b) < 0) return 0;
    tg_status s;
    tg_status_parse(b, &s);
    return s.pid > 1 && s.pid != getpid() && tg_status_writer_alive(&s) ? s.pid : 0;
}

/* self: begin with this program's pid and start time (tg_status.h: the reading then ends with the
 * program); else it stays until it is replaced */
static void status(int self, const char *tone, const char *value, const char *detail, const char *brief,
                   const char *tag) {
    char p[512], b[512];
    const int n = self ? tg_status_self(b, sizeof b) : 0;
    snprintf(b + n, sizeof b - (size_t)n, "tone=%s\nvalue=%s\ndetail=%s\nshort=%s\ntag=%s\n", tone, value, detail,
             brief, tag);
    in_run(p, sizeof p, TG_HOME_STATUS);
    if (tg_status_store(p, b) < 0) air_log("cannot write %s: %s", p, strerror(errno));
}

/* The code in large type and the address below it: the other way round Home's narrow card cuts the port
 * off. An own passphrase is not told: the goggles' picture can be seen by others. */
static void serving(int paused) {
    char code[AIR_CODE_SHOWN(TG_AIRDROP_CODE_LEN)], address[64];
    air_code_show(g_code, code, sizeof code);
    const char *shown = g_own ? "Your passphrase" : code;
    snprintf(address, sizeof address, "http://%s:%d", g_addr, g_port);
    status(1, paused ? "amber" : "green", shown, paused ? "Recording: downloads paused" : address, paused ? "Paused" : "On", g_own ? "" : "CODE");
}

static void remove_files(void) {
    char p[512];
    in_run(p, sizeof p, TG_HOME_STATUS);
    unlink(p);
    in_run(p, sizeof p, TG_AIRDROP_STATE_FILE);
    unlink(p);
}

/* a press that brings nothing up: the reason stays on the page, in red, until the next press */
static int refuse(const char *value, const char *detail) {
    air_log("cannot start: %s (%s)", value, detail);
    status(0, "red", value, detail, "Off", "");
    fprintf(stderr, "airdrop: %s: %s\n", value, detail);
    return -1;
}

static void on_signal(int sig) { (void)sig; g_stop = 1; }

/* where the program looks on the goggles */
typedef struct {
    char link_state[512], folder[512];
    const char *proc;
} places;

static void find_places(places *at) {
    const char *root = getenv("TG_RUN_ROOT");
    snprintf(at->link_state, sizeof at->link_state, "%s/%s/%s", root && *root ? root : TG_PATH_RUN, TG_NETWORK_MOD,
             TG_AIRDROP_NETWORK_STATE_FILE);
    snprintf(at->folder, sizeof at->folder, "%s/%s", place("AIRDROP_CARD", TG_AIRDROP_CARD), TG_AIRDROP_FOLDER);
    at->proc = place("AIRDROP_PROC", TG_AIRDROP_PROC);
}

/* one at a time: 0 with the lock held for as long as this program lives, else -1 */
static int lock_run(void) {
    char lock[512];
    in_run(lock, sizeof lock, TG_AIRDROP_LOCK_FILE);
    const int held = open(lock, O_RDWR | O_CREAT | O_CLOEXEC, 0644);
    if (held < 0) {
        fprintf(stderr, "airdrop: cannot use the run folder %s: %s\n", g_run, strerror(errno));
        return -1;
    }
    if (flock(held, LOCK_EX | LOCK_NB) < 0) {
        fprintf(stderr, "airdrop: already running\n");
        close(held);
        return -1;
    }
    return 0;
}

/* a new code. 0, or -1 with the reason on the page */
static int new_code(void) {
    const int rnd = open(TG_AIRDROP_RANDOM, O_RDONLY | O_CLOEXEC);
    const int coded = air_code_new(rnd, g_code, sizeof g_code, TG_AIRDROP_CODE_LEN);
    if (rnd >= 0) close(rnd);
    return coded < 0 ? refuse("Could not start", "No random numbers for the code") : 0;
}

/* the user's own passphrase, or a new code when none is set. 0, or -1 with the reason on the page */
static int choose_code(void) {
    char own[128] = "", why[64];
    const char *settings = getenv("TG_CONFIG_FILE");
    if (settings && air_config_value(settings, TG_AIRDROP_PASSPHRASE_KEY, own, sizeof own) < 0)
        air_log("cannot read the settings: a new code instead of an own passphrase");
    g_own = own[0] != 0;
    if (!g_own) return new_code();
    if (air_code_own(own, g_code, sizeof g_code, TG_AIRDROP_PASSPHRASE_MIN) == 0) return 0;
    snprintf(why, sizeof why, "It takes %d to %d letters and digits", TG_AIRDROP_PASSPHRASE_MIN, TG_AIRDROP_PASSPHRASE_MAX);
    return refuse("Passphrase not usable", why);
}

/* checks the link and the card, makes the code and listens: the listener, or -1 with the reason on the page */
static int prepare(const places *at) {
    char why[128];
    if (!air_link(at->link_state, at->proc, g_addr, sizeof g_addr))
        return refuse("Network is off", "Turn Network on and wait until it is up, then switch AirDrop on");
    const int card = air_path_folder(at->folder);
    if (card < 0) return refuse("No recordings", "Insert a card that holds recordings");
    close(card);
    if (choose_code() < 0) return -1;
    const int listener = air_serve_listen(g_addr, g_port);
    if (listener < 0) {
        snprintf(why, sizeof why, "Cannot listen on port %d: %s", g_port, strerror(errno));
        return refuse("Could not start", why);
    }
    return listener;
}

static void catch_signals(void) {
    struct sigaction sa = { .sa_handler = on_signal };
    sigaction(SIGTERM, &sa, NULL);
    sigaction(SIGINT, &sa, NULL);
    sigaction(SIGHUP, &sa, NULL);
    signal(SIGPIPE, SIG_IGN);
}

/* without the state file the switch would show off and could not stop the server */
static int record_state(void) {
    char p[512], self[128];
    in_run(p, sizeof p, TG_AIRDROP_STATE_FILE);
    tg_status_self(self, sizeof self);
    return tg_status_store(p, self);
}

/* serves until the end; the program's exit code */
static int serve(int listener, const places *at) {
    serving(0);
    air_log("serving %s:%d", g_addr, g_port);
    const air_serve_config cfg = {
        .addr = g_addr, .folder = at->folder, .proc = at->proc, .link_state = at->link_state, .code = g_code,
        .poll_ms = number("AIRDROP_POLL_MS", TG_AIRDROP_POLL_MS), .idle_ms = number("AIRDROP_IDLE_MS", TG_AIRDROP_IDLE_MS),
        .log = air_log, .paused = serving,
    };
    static const char *const why[] = {
        [AIR_END_ASKED] = "switched off", [AIR_END_LINK_DOWN] = "the Network link is down",
        [AIR_END_LINK_CHANGED] = "the Network link changed", [AIR_END_CARD] = "the card is gone",
        [AIR_END_ERROR] = "the server failed",
    };
    const int end = air_serve(listener, &cfg, &g_stop);
    air_log("stopped: %s", why[end]);
    remove_files();
    if (end != AIR_END_ERROR) return 0;
    status(0, "red", "Stopped", "The server failed; switch AirDrop on again", "Off", "");
    return 1;
}

static int run(void) {
    places at;
    g_port = number("AIRDROP_PORT", TG_AIRDROP_PORT);
    if (lock_run() < 0) return 1;
    air_log_open(g_run);
    find_places(&at);
    const int listener = prepare(&at);
    if (listener < 0) return 1;
    catch_signals();                 /* before the state file: from then on a press sends SIGTERM */
    if (record_state() < 0) {
        close(listener);
        refuse("Could not start", "Cannot write the switch's state file");
        return 1;
    }
    return serve(listener, &at);
}

int main(int argc, char **argv) {
    const char *cmd = argc > 1 ? argv[1] : "";
    if (strcmp(cmd, "run") && strcmp(cmd, "toggle")) {
        fprintf(stderr, "usage: airdrop [toggle|run]\n");
        return 2;
    }
    g_run = getenv("TG_RUN_DIR");
    if (!g_run || !*g_run) {
        fprintf(stderr, "airdrop: TG_RUN_DIR is not set (tinkerglass starts the program with it)\n");
        return 2;
    }
    const long other = running_pid();
    if (other && !strcmp(cmd, "toggle")) {
        kill((pid_t)other, SIGTERM);
        return 0;
    }
    return run();
}
