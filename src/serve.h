/*
 * serve.h — the file server: the page of recordings and the downloads, for the browsers that
 * know the code, on one address, until asked to stop or until the link or the card goes away.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
#ifndef AIRDROP_SERVE_H
#define AIRDROP_SERVE_H

#include <signal.h>

typedef struct {
    const char *addr;            /* the Network link's address: the only one listened on */
    const char *folder;          /* the card's folder of recordings */
    const char *proc;            /* the proc filesystem */
    const char *link_state;      /* the Network mod's state file */
    const char *code;            /* the access code, plain letters */
    int poll_ms, idle_ms;
    void (*log)(const char *fmt, ...) __attribute__((format(printf, 1, 2)));
    void (*paused)(int on);      /* a writer came to the card or left it */
} air_serve_config;

enum { AIR_END_ASKED, AIR_END_LINK_DOWN, AIR_END_LINK_CHANGED, AIR_END_CARD, AIR_END_ERROR };

/* a listening TCP socket on addr:port, or -1 with errno */
int air_serve_listen(const char *addr, int port);

/* Serves on listener (closed on return) until *stop is set or the link or card is lost: AIR_END_*. */
int air_serve(int listener, const air_serve_config *c, const volatile sig_atomic_t *stop);

#endif