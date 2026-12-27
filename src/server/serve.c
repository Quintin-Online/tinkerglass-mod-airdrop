// SPDX-License-Identifier: AGPL-3.0-or-later
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <errno.h>
#include <netinet/in.h>
#include <poll.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <unistd.h>

#include "card/busy.h"
#include "card/path.h"
#include "log.h"
#include "server/client.h"
#include "server/clock.h"
#include "server/link.h"
#include "server/serve.h"
#include "tg_airdrop_contract.h"

#define CLIENTS TG_AIRDROP_MAX_CLIENTS

typedef struct {
    const air_serve_config *cfg;
    air_site site;
    air_client clients[CLIENTS];
    int paused;                      /* a writer is on the card */
    int64_t looked;                  /* when the last periodic look was */
} server;

int air_serve_listen(const char *addr, int port) {
    struct sockaddr_in a = { .sin_family = AF_INET, .sin_port = htons((uint16_t)port) };
    if (port < 1 || port > 65535 || inet_pton(AF_INET, addr, &a.sin_addr) != 1) { errno = EINVAL; return -1; }
    const int fd = socket(AF_INET, SOCK_STREAM | SOCK_CLOEXEC | SOCK_NONBLOCK, 0);
    if (fd < 0) return -1;
    const int one = 1;
    if (setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one) < 0 ||
        bind(fd, (struct sockaddr *)&a, sizeof a) < 0 || listen(fd, TG_AIRDROP_LISTEN_QUEUE) < 0) {
        const int e = errno;
        close(fd);
        errno = e;
        return -1;
    }
    return fd;
}

/* A writer came to the card or left it. When one came, the running downloads are stopped here,
 * whoever noticed it: the periodic look or a request. */
static void set_paused(server *s, int on) {
    if (on == s->paused) return;
    s->paused = on;
    s->cfg->paused(s->cfg->ctx, on);
    if (!on) return;
    int stopped = 0;
    for (int i = 0; i < CLIENTS; i++) {
        if (!air_client_downloads(&s->clients[i])) continue;
        air_client_drop(&s->clients[i]);
        stopped++;
    }
    air_log("the card is being written: stopped %d download%s", stopped, stopped == 1 ? "" : "s");
}

/* Whether a process writes to the card that folder is on, or that cannot be told: 1 or 0. */
static int card_busy(void *ctx, int folder) {
    server *s = ctx;
    struct stat st;
    const int busy = fstat(folder, &st) < 0 || air_busy(s->cfg->proc, st.st_dev) != 0;
    set_paused(s, busy);
    return busy;
}

/* a place for one more client, or NULL while all are taken */
static air_client *free_place(server *s) {
    for (int i = 0; i < CLIENTS; i++)
        if (s->clients[i].fd < 0) return &s->clients[i];
    return NULL;
}

/* the periodic look: what ends the serving, or -1 to go on */
static int look_around(server *s) {
    char addr[INET_ADDRSTRLEN];
    if (!air_link(s->cfg->link_state, s->cfg->proc, addr, sizeof addr)) return AIR_END_LINK_DOWN;
    if (strcmp(addr, s->cfg->addr)) return AIR_END_LINK_CHANGED;
    const int folder = air_path_folder(s->cfg->folder);
    if (folder < 0) return AIR_END_CARD;
    card_busy(s, folder);
    close(folder);
    return -1;
}

/* What to wait for: p[0] is the listener, the clients come after it. Those that took nothing for too long are dropped. */
static void expect(server *s, int listener, int64_t now, struct pollfd p[CLIENTS + 1]) {
    for (int i = 0; i < CLIENTS; i++) {
        air_client *c = &s->clients[i];
        if (now - c->last > s->cfg->idle_ms) air_client_drop(c);
        p[i + 1] = (struct pollfd){ .fd = c->fd, .events = air_client_awaits(c) };
    }
    /* with every place taken a new client waits in the listen queue, it is not turned away */
    p[0] = (struct pollfd){ .fd = free_place(s) ? listener : -1, .events = POLLIN };
}

/* Serves those that are ready, then greets a new one. */
static void attend(server *s, int listener, const struct pollfd p[CLIENTS + 1]) {
    for (int i = 0; i < CLIENTS; i++) {
        air_client *c = &s->clients[i];
        if (c->fd < 0 || !p[i + 1].revents) continue;        /* nobody, also when a writer has ended its download just now */
        if (air_client_serve(c, &s->site) < 0) air_client_drop(c);
    }
    air_client *place = p[0].revents & POLLIN ? free_place(s) : NULL;
    if (place) air_client_greet(place, listener);
}

/* One round of looking, waiting and serving: what ends the serving, or -1 to go on */
static int go_round(server *s, int listener) {
    const int64_t now = air_now_ms();
    if (now - s->looked >= s->cfg->poll_ms) {
        s->looked = now;
        const int end = look_around(s);
        if (end >= 0) return end;
    }
    struct pollfd p[CLIENTS + 1];
    expect(s, listener, now, p);
    const int64_t wait = s->cfg->poll_ms - (air_now_ms() - s->looked);
    if (poll(p, CLIENTS + 1, wait > 0 ? (int)wait : 0) < 0) return errno == EINTR ? -1 : AIR_END_ERROR;
    attend(s, listener, p);
    return -1;
}

int air_serve(int listener, const air_serve_config *cfg, const volatile sig_atomic_t *stop) {
    server *s = calloc(1, sizeof *s);
    if (!s) { close(listener); return AIR_END_ERROR; }
    s->cfg = cfg;
    s->site = (air_site){ .folder = cfg->folder, .code = cfg->code, .busy = card_busy, .ctx = s };
    s->looked = air_now_ms() - cfg->poll_ms;
    for (int i = 0; i < CLIENTS; i++) air_client_none(&s->clients[i]);
    int end = -1;
    while (end < 0 && !*stop) end = go_round(s, listener);
    for (int i = 0; i < CLIENTS; i++) air_client_drop(&s->clients[i]);
    free(s);
    close(listener);
    return end < 0 ? AIR_END_ASKED : end;
}
