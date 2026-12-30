// SPDX-License-Identifier: AGPL-3.0-or-later
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <errno.h>
#include <poll.h>
#include <string.h>
#include <sys/sendfile.h>
#include <sys/socket.h>
#include <unistd.h>

#include "server/client.h"
#include "server/clock.h"
#include "server/http.h"

void air_client_none(air_client *c) {
    memset(c, 0, sizeof *c);
    c->fd = c->out.file = -1;
}

void air_client_greet(air_client *c, int listener) {
    struct sockaddr_in a;
    socklen_t al = sizeof a;
    air_client_none(c);
    c->fd = accept4(listener, (struct sockaddr *)&a, &al, SOCK_CLOEXEC | SOCK_NONBLOCK);
    if (c->fd < 0) return;
    c->last = air_now_ms();
    inet_ntop(AF_INET, &a.sin_addr, c->peer, sizeof c->peer);
}

short air_client_awaits(const air_client *c) { return c->answering ? POLLOUT : POLLIN; }

int air_client_downloads(const air_client *c) { return c->out.file >= 0; }

void air_client_drop(air_client *c) {
    if (c->fd < 0) return;
    close(c->fd);
    air_answer_drop(&c->out);
    air_client_none(c);
}

/* After a call on the socket that failed. 0: it would have to wait, or -1: the client is gone */
static int later(void) { return errno == EAGAIN || errno == EINTR ? 0 : -1; }

/* Takes what the client sent. The client's time is not renewed: the whole request has to arrive within the
 * idle limit, however slowly its bytes come. */
static int take(air_client *c, const air_site *site) {
    const ssize_t n = read(c->fd, c->req + c->req_n, sizeof c->req - 1 - c->req_n);
    if (n < 0) return later();
    if (n == 0) return -1;
    c->req_n += (size_t)n;
    air_request r;
    const int parsed = air_http_parse(c->req, c->req_n, sizeof c->req - 1, &r);
    if (parsed == AIR_HTTP_MORE) return 0;
    air_answer_make(&c->out, parsed, &r, site, c->peer);
    c->answering = 1;
    c->last = air_now_ms();
    return 0;
}

/* Sends n bytes from *off on. 1: all are out; 0: the rest later; -1: the client is gone */
static int give_text(air_client *c, const char *text, size_t n, size_t *off) {
    while (*off < n) {
        const ssize_t sent = send(c->fd, text + *off, n - *off, MSG_NOSIGNAL);
        if (sent < 0) return later();
        *off += (size_t)sent;
        c->last = air_now_ms();
    }
    return 1;
}

/* The same with a chunk of the file: writers, the stop and other clients wait for this. */
static int give_chunk(air_client *c) {
    air_answer *a = &c->out;
    if (a->file < 0 || !a->file_left) return 1;
    const size_t want = a->file_left < TG_AIRDROP_CHUNK ? (size_t)a->file_left : TG_AIRDROP_CHUNK;
    const ssize_t sent = sendfile(c->fd, a->file, &a->file_off, want);
    if (sent < 0) return later();
    if (sent == 0) return -1;                    /* the file is shorter than it was */
    a->file_left -= (uint64_t)sent;
    c->last = air_now_ms();
    return !a->file_left;
}

/* The answer is out. Closing at once, with bytes of the request still unread, would reset the
 * connection and could cost the client the answer (RFC 9112, 9.6): the sending side is closed
 * and what still arrives is read and dropped until the client closes or falls idle. */
static void leave(air_client *c) {
    air_answer_drop(&c->out);                   /* a finished download is no longer one */
    shutdown(c->fd, SHUT_WR);
    c->answering = 0;
    c->leaving = 1;
}

static int give(air_client *c) {
    air_answer *a = &c->out;
    int out = give_text(c, a->head, a->head_n, &a->head_off);
    if (out > 0) out = give_text(c, a->body, a->body_n, &a->body_off);
    if (out > 0) out = give_chunk(c);
    if (out <= 0) return out;
    leave(c);
    return 0;
}

/* 0 while the client has not closed, -1 when it has */
static int see_off(air_client *c) {
    char waste[1024];
    const ssize_t n = read(c->fd, waste, sizeof waste);
    if (n < 0) return later();
    return n ? 0 : -1;
}

int air_client_serve(air_client *c, const air_site *site) {
    if (c->leaving) return see_off(c);
    if (!c->answering && take(c, site) < 0) return -1;
    return c->answering ? give(c) : 0;
}
