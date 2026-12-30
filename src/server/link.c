// SPDX-License-Identifier: AGPL-3.0-or-later
#include <arpa/inet.h>
#include <stdio.h>
#include <string.h>

#include "lines.h"
#include "server/link.h"
#include "tg_airdrop_contract.h"
#include "tg_status.h"

/* the value of the line "key=..." in text; 0 if there is none or it does not fit */
static int line_value(const char *text, const char *key, char *out, size_t n) {
    for (const char *l = text; l && *l; l = strchr(l, '\n') ? strchr(l, '\n') + 1 : NULL) {
        const char *value = air_line_value(l, key);
        if (!value) continue;
        const size_t len = strcspn(value, "\n");
        if (len >= n) return 0;
        memcpy(out, value, len);
        out[len] = 0;
        return 1;
    }
    return 0;
}

static int read_proc(const char *proc, long pid, const char *file, char *out, size_t n) {
    char path[512];
    if (snprintf(path, sizeof path, "%s/%ld/%s", proc, pid, file) >= (int)sizeof path) return -1;
    return tg_status_read(path, out, n);
}

/* Whether the program that wrote the state still holds the link: it lives, is no zombie, began at the time it
 * wrote down, and has the holder's name. */
static int holder_lives(const char *proc, const char *state) {
    char stat[512], comm[32];
    tg_status s;
    tg_status_parse(state, &s);
    if (s.pid < 2 || !s.start) return 0;
    if (read_proc(proc, s.pid, "stat", stat, sizeof stat) < 0 || !tg_status_alive(&s, stat)) return 0;
    if (read_proc(proc, s.pid, "comm", comm, sizeof comm) < 0) return 0;
    comm[strcspn(comm, "\n")] = 0;
    return !strcmp(comm, strrchr(TG_NETWORK_BIN, '/') + 1);
}

int air_link(const char *state_file, const char *proc, char *addr, size_t n) {
    char text[TG_HOME_STATUS_MAX + 1], state[16], address[64];
    if (tg_status_read(state_file, text, sizeof text) < 0) return 0;
    if (!line_value(text, TG_AIRDROP_NETWORK_KEY_STATE, state, sizeof state) || strcmp(state, TG_AIRDROP_NETWORK_STATE_UP)) return 0;
    if (!holder_lives(proc, text)) return 0;
    struct in_addr a;
    if (!line_value(text, TG_AIRDROP_NETWORK_KEY_ADDRESS, address, sizeof address) || inet_pton(AF_INET, address, &a) != 1 || !a.s_addr) return 0;
    if (strlen(address) >= n) return 0;
    strcpy(addr, address);
    return 1;
}
