// SPDX-License-Identifier: AGPL-3.0-or-later
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <errno.h>
#include <netinet/in.h>
#include <poll.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/sendfile.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

#include "server/answer.h"
#include "card/busy.h"
#include "server/link.h"
#include "card/path.h"
#include "server/serve.h"
#include "tg_airdrop_contract.h"

typedef struct {
    int fd;                          /* -1: a free place */
    int64_t last;                    /* when it connected, or last took part of an answer */
    char peer[INET_ADDRSTRLEN];
    char req[TG_AIRDROP_REQUEST_MAX + 1];
    size_t req_n;
    int answering;
    int leaving;                     /* the answer is out: waiting for the client to close */
    air_answer out;
} client;

typedef struct {
    const air_serve_config *cfg;
    client clients[TG_AIRDROP_MAX_CLIENTS];
    int paused;                      /* a writer is on the card */
} server;

static int64_t now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (int64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
}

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

static void drop(client *c) {
    if (c->fd >= 0) close(c->fd);
    c->fd = -1;
    air_answer_drop(&c->out);
}

/* A writer came to the card or left it. When one came, the running downloads are stopped here,
 * whoever noticed it: the periodic look or a request. */
static void set_paused(server *s, int on) {
    if (on == s->paused) return;
    s->paused = on;
    s->cfg->paused(on);
    if (!on) return;
    int stopped = 0;
    for (int i = 0; i < TG_AIRDROP_MAX_CLIENTS; i++)
        if (s->clients[i].fd >= 0 && s->clients[i].out.file >= 0) { drop(&s->clients[i]); stopped++; }
    s->cfg->log("the card is being written: stopped %d download%s", stopped, stopped == 1 ? "" : "s");
}

/* Whether a process writes to the card that folder is on, or that cannot be told: 1 or 0. */
static int card_busy(void *ctx, int folder) {
    server *s = ctx;
    struct stat st;
    const int busy = fstat(folder, &st) < 0 || air_busy(s->cfg->proc, st.st_dev) != 0;
    set_paused(s, busy);
    return busy;
}

/* takes what the client sent; 0 to keep it, -1 to drop it. The client's time is not renewed: the
 * whole request has to arrive within the idle limit, however slowly its bytes come. */
static int take(server *s, client *c) {
    const ssize_t n = read(c->fd, c->req + c->req_n, sizeof c->req - 1 - c->req_n);
    if (n < 0) return errno == EAGAIN || errno == EINTR ? 0 : -1;
    if (n == 0) return -1;
    c->req_n += (size_t)n;
    air_request r;
    const int parsed = air_http_parse(c->req, c->req_n, sizeof c->req - 1, &r);
    if (parsed != AIR_HTTP_MORE) {
        const air_site site = {
            .folder = s->cfg->folder, .code = s->cfg->code, .peer = c->peer, .busy = card_busy, .ctx = s, .log = s->cfg->log,
        };
        air_answer_make(&c->out, parsed, &r, &site);
        c->answering = 1;
        c->last = now_ms();
    }
    return 0;
}

/* The answer is out. Closing at once, with bytes of the request still unread, would reset the
 * connection and could cost the client the answer (RFC 9112, 9.6): the sending side is closed
 * and what still arrives is read and dropped until the client closes or falls idle. */
static void leave(client *c) {
    air_answer_drop(&c->out);                   /* a finished download is no longer one */
    shutdown(c->fd, SHUT_WR);
    c->answering = 0;
    c->leaving = 1;
}

/* 0 while the client has not closed, -1 when it has */
static int see_off(client *c) {
    char waste[1024];
    const ssize_t n = read(c->fd, waste, sizeof waste);
    return n > 0 || (n < 0 && (errno == EAGAIN || errno == EINTR)) ? 0 : -1;
}

/* sends what it can; 0 to keep the client, -1 when it is gone */
static int give(client *c) {
    air_answer *a = &c->out;
    while (a->head_off < a->head_n || a->body_off < a->body_n) {
        const int head = a->head_off < a->head_n;
        const ssize_t n = head ? send(c->fd, a->head + a->head_off, a->head_n - a->head_off, MSG_NOSIGNAL)
                               : send(c->fd, a->body + a->body_off, a->body_n - a->body_off, MSG_NOSIGNAL);
        if (n < 0) return errno == EAGAIN || errno == EINTR ? 0 : -1;
        if (head) a->head_off += (size_t)n;
        else a->body_off += (size_t)n;
        c->last = now_ms();
    }
    if (a->file >= 0 && a->file_left) {         /* one chunk a turn: writers, the stop and other clients wait for this */
        const size_t want = a->file_left < TG_AIRDROP_CHUNK ? (size_t)a->file_left : TG_AIRDROP_CHUNK;
        const ssize_t n = sendfile(c->fd, a->file, &a->file_off, want);
        if (n < 0) return errno == EAGAIN || errno == EINTR ? 0 : -1;
        if (n == 0) return -1;                       /* the file is shorter than it was */
        a->file_left -= (uint64_t)n;
        c->last = now_ms();
        if (a->file_left) return 0;
    }
    leave(c);
    return 0;
}

/* a place for one more client, or NULL while all are taken */
static client *free_place(server *s) {
    for (int i = 0; i < TG_AIRDROP_MAX_CLIENTS; i++)
        if (s->clients[i].fd < 0) return &s->clients[i];
    return NULL;
}

static void greet(int listener, client *c) {
    struct sockaddr_in a;
    socklen_t al = sizeof a;
    const int fd = accept4(listener, (struct sockaddr *)&a, &al, SOCK_CLOEXEC | SOCK_NONBLOCK);
    if (fd < 0) return;
    memset(c, 0, sizeof *c);
    c->fd = fd;
    c->out.file = -1;
    c->last = now_ms();
    inet_ntop(AF_INET, &a.sin_addr, c->peer, sizeof c->peer);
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

int air_serve(int listener, const air_serve_config *cfg, const volatile sig_atomic_t *stop) {
    server *s = calloc(1, sizeof *s);
    if (!s) { close(listener); return AIR_END_ERROR; }
    s->cfg = cfg;
    for (int i = 0; i < TG_AIRDROP_MAX_CLIENTS; i++) s->clients[i].fd = s->clients[i].out.file = -1;
    int end = -1;
    int64_t looked = now_ms() - cfg->poll_ms;
    while (end < 0 && !*stop) {
        const int64_t now = now_ms();
        if (now - looked >= cfg->poll_ms) {
            looked = now;
            end = look_around(s);
            if (end >= 0) break;
        }
        struct pollfd p[TG_AIRDROP_MAX_CLIENTS + 1];
        /* with every place taken a new client waits in the listen queue, it is not turned away */
        p[0] = (struct pollfd){ .fd = free_place(s) ? listener : -1, .events = POLLIN };
        for (int i = 0; i < TG_AIRDROP_MAX_CLIENTS; i++) {
            client *k = &s->clients[i];
            if (k->fd >= 0 && now - k->last > cfg->idle_ms) drop(k);
            p[i + 1] = (struct pollfd){ .fd = k->fd, .events = k->fd >= 0 && k->answering ? POLLOUT : POLLIN };
        }
        const int64_t wait = cfg->poll_ms - (now_ms() - looked);
        if (poll(p, TG_AIRDROP_MAX_CLIENTS + 1, wait > 0 ? (int)wait : 0) < 0) {
            if (errno == EINTR) continue;
            end = AIR_END_ERROR;
            break;
        }
        for (int i = 0; i < TG_AIRDROP_MAX_CLIENTS; i++) {
            client *k = &s->clients[i];
            if (k->fd < 0 || k->fd != p[i + 1].fd || !p[i + 1].revents) continue;    /* (dropped by a writer meanwhile) */
            if (k->leaving) { if (see_off(k) < 0) drop(k); continue; }
            if (!k->answering && take(s, k) < 0) { drop(k); continue; }
            if (k->fd >= 0 && k->answering && give(k) < 0) drop(k);
        }
        client *place = p[0].revents & POLLIN ? free_place(s) : NULL;
        if (place) greet(listener, place);
    }
    for (int i = 0; i < TG_AIRDROP_MAX_CLIENTS; i++) drop(&s->clients[i]);
    free(s);
    close(listener);
    return end < 0 ? AIR_END_ASKED : end;
}
