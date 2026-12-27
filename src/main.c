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
#include <string.h>
#include <unistd.h>

#include "card/path.h"
#include "home/status.h"
#include "home/switch.h"
#include "log.h"
#include "server/link.h"
#include "server/serve.h"
#include "setup/code.h"
#include "setup/config.h"
#include "setup/places.h"
#include "tg_airdrop_contract.h"

static volatile sig_atomic_t g_stop;

/* own: code is the user's passphrase */
typedef struct {
    air_places at;
    char addr[32], code[TG_AIRDROP_PASSPHRASE_MAX + 1];
    int own;
} app;

/* An own passphrase is not told: the goggles' picture can be seen by others. */
static void show(void *ctx, int paused) {
    const app *a = ctx;
    char code[AIR_CODE_SHOWN(TG_AIRDROP_CODE_LEN)], address[64];
    air_code_show(a->code, code, sizeof code);
    snprintf(address, sizeof address, "http://%s:%d", a->addr, a->at.port);
    air_status_on(a->at.run, a->own ? "Your passphrase" : code, a->own ? "" : "CODE", address, paused);
}

/* a press that brings nothing up: the reason stays on the page until the next press */
static int refuse(const app *a, const char *value, const char *detail) {
    air_log("cannot start: %s (%s)", value, detail);
    air_status_failed(a->at.run, value, detail);
    fprintf(stderr, "airdrop: %s: %s\n", value, detail);
    return -1;
}

/* a new code. 0, or -1 with the reason on the page */
static int new_code(app *a) {
    const int rnd = open(TG_AIRDROP_RANDOM, O_RDONLY | O_CLOEXEC);
    const int coded = air_code_new(rnd, a->code, sizeof a->code, TG_AIRDROP_CODE_LEN);
    if (rnd >= 0) close(rnd);
    return coded < 0 ? refuse(a, "Could not start", "No random numbers for the code") : 0;
}

/* the user's own passphrase, or a new code when none is set. 0, or -1 with the reason on the page */
static int choose_code(app *a) {
    char own[128] = "", why[64];
    if (a->at.settings && air_config_value(a->at.settings, TG_AIRDROP_PASSPHRASE_KEY, own, sizeof own) < 0)
        air_log("cannot read the settings: a new code instead of an own passphrase");
    a->own = own[0] != 0;
    if (!a->own) return new_code(a);
    if (air_code_own(own, a->code, sizeof a->code, TG_AIRDROP_PASSPHRASE_MIN) == 0) return 0;
    snprintf(why, sizeof why, "It takes %d to %d letters and digits", TG_AIRDROP_PASSPHRASE_MIN, TG_AIRDROP_PASSPHRASE_MAX);
    return refuse(a, "Passphrase not usable", why);
}

/* checks the link and the card, makes the code and listens: the listener, or -1 with the reason on the page */
static int prepare(app *a) {
    char why[128];
    if (!air_link(a->at.link_state, a->at.proc, a->addr, sizeof a->addr))
        return refuse(a, "Network is off", "Turn Network on and wait until it is up, then switch AirDrop on");
    const int card = air_path_folder(a->at.folder);
    if (card < 0) return refuse(a, "No recordings", "Insert a card that holds recordings");
    close(card);
    if (choose_code(a) < 0) return -1;
    const int listener = air_serve_listen(a->addr, a->at.port);
    if (listener >= 0) return listener;
    snprintf(why, sizeof why, "Cannot listen on port %d: %s", a->at.port, strerror(errno));
    return refuse(a, "Could not start", why);
}

static void on_signal(int sig) { (void)sig; g_stop = 1; }

static void catch_signals(void) {
    struct sigaction sa = { .sa_handler = on_signal };
    sigaction(SIGTERM, &sa, NULL);
    sigaction(SIGINT, &sa, NULL);
    sigaction(SIGHUP, &sa, NULL);
    signal(SIGPIPE, SIG_IGN);
}

/* serves until the end; the program's exit code */
static int serve(app *a, int listener) {
    show(a, 0);
    air_log("serving %s:%d", a->addr, a->at.port);
    const air_serve_config cfg = {
        .addr = a->addr, .folder = a->at.folder, .proc = a->at.proc, .link_state = a->at.link_state, .code = a->code,
        .poll_ms = a->at.poll_ms, .idle_ms = a->at.idle_ms, .paused = show, .ctx = a,
    };
    static const char *const why[] = {
        [AIR_END_ASKED] = "switched off", [AIR_END_LINK_DOWN] = "the Network link is down",
        [AIR_END_LINK_CHANGED] = "the Network link changed", [AIR_END_CARD] = "the card is gone",
        [AIR_END_ERROR] = "the server failed",
    };
    const int end = air_serve(listener, &cfg, &g_stop);
    air_log("stopped: %s", why[end]);
    air_status_clear(a->at.run);
    air_switch_off(a->at.run);
    if (end != AIR_END_ERROR) return 0;
    air_status_failed(a->at.run, "Stopped", "The server failed; switch AirDrop on again");
    return 1;
}

static int run(app *a) {
    if (air_switch_lock(a->at.run) < 0) return 1;
    air_log_open(a->at.run);
    const int listener = prepare(a);
    if (listener < 0) return 1;
    catch_signals();                 /* before the state file: from then on a press sends SIGTERM */
    if (air_switch_on(a->at.run) < 0) {          /* the switch would show off and could not stop the server */
        close(listener);
        refuse(a, "Could not start", "Cannot write the switch's state file");
        return 1;
    }
    return serve(a, listener);
}

int main(int argc, char **argv) {
    static app a;
    const char *cmd = argc > 1 ? argv[1] : "";
    if (strcmp(cmd, "run") && strcmp(cmd, "toggle")) {
        fprintf(stderr, "usage: airdrop [toggle|run]\n");
        return 2;
    }
    if (air_places_find(&a.at) < 0) {
        fprintf(stderr, "airdrop: TG_RUN_DIR is not set (tinkerglass starts the program with it)\n");
        return 2;
    }
    const long other = air_switch_other(a.at.run);
    if (other && !strcmp(cmd, "toggle")) {
        kill((pid_t)other, SIGTERM);
        return 0;
    }
    return run(&a);
}
