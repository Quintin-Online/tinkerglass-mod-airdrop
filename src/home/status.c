// SPDX-License-Identifier: AGPL-3.0-or-later
#include <errno.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

#include "home/status.h"
#include "log.h"
#include "tg_contract.h"
#include "tg_status.h"

static void file(const char *run, char *out, size_t n) { snprintf(out, n, "%s/%s", run, TG_HOME_STATUS); }

/* self: begin with this program's pid and start time (tg_status.h: the reading then ends with the
 * program); else it stays until it is replaced */
static void tell(const char *run, int self, const char *tone, const char *value, const char *detail, const char *brief, const char *tag) {
    char p[512], b[512];
    const int n = self ? tg_status_self(b, sizeof b) : 0;
    snprintf(b + n, sizeof b - (size_t)n, "tone=%s\nvalue=%s\ndetail=%s\nshort=%s\ntag=%s\n", tone, value, detail, brief, tag);
    file(run, p, sizeof p);
    if (tg_status_store(p, b) < 0) air_log("cannot write %s: %s", p, strerror(errno));
}

void air_status_on(const char *run, const char *code, const char *tag, const char *address, int paused) {
    if (paused) tell(run, 1, "amber", code, "Recording: downloads paused", "Paused", tag);
    else tell(run, 1, "green", code, address, "On", tag);
}

void air_status_failed(const char *run, const char *value, const char *detail) { tell(run, 0, "red", value, detail, "Off", ""); }

void air_status_clear(const char *run) {
    char p[512];
    file(run, p, sizeof p);
    unlink(p);
}
