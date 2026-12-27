// SPDX-License-Identifier: AGPL-3.0-or-later
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <sys/file.h>
#include <unistd.h>

#include "home/switch.h"
#include "tg_airdrop_contract.h"
#include "tg_status.h"

static void state_file(const char *run, char *out, size_t n) { snprintf(out, n, "%s/%s", run, TG_AIRDROP_STATE_FILE); }

long air_switch_other(const char *run) {
    char p[512], b[256];
    state_file(run, p, sizeof p);
    if (tg_status_read(p, b, sizeof b) < 0) return 0;
    tg_status s;
    tg_status_parse(b, &s);
    return s.pid > 1 && s.pid != getpid() && tg_status_writer_alive(&s) ? s.pid : 0;
}

int air_switch_lock(const char *run) {
    char lock[512];
    snprintf(lock, sizeof lock, "%s/%s", run, TG_AIRDROP_LOCK_FILE);
    const int held = open(lock, O_RDWR | O_CREAT | O_CLOEXEC, 0644);
    if (held < 0) {
        fprintf(stderr, "airdrop: cannot use the run folder %s: %s\n", run, strerror(errno));
        return -1;
    }
    if (flock(held, LOCK_EX | LOCK_NB) < 0) {
        fprintf(stderr, "airdrop: already running\n");
        close(held);
        return -1;
    }
    return 0;
}

int air_switch_on(const char *run) {
    char p[512], self[128];
    state_file(run, p, sizeof p);
    tg_status_self(self, sizeof self);
    return tg_status_store(p, self);
}

void air_switch_off(const char *run) {
    char p[512];
    state_file(run, p, sizeof p);
    unlink(p);
}
