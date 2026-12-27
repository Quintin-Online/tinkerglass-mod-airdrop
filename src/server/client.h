/*
 * client.h — one browser's connection: its request comes in, the answer goes out, and it is seen off.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
#ifndef AIRDROP_CLIENT_H
#define AIRDROP_CLIENT_H

#include <netinet/in.h>
#include <stddef.h>
#include <stdint.h>

#include "server/answer.h"
#include "tg_airdrop_contract.h"

typedef struct {
    int fd;                          /* -1: nobody */
    int64_t last;                    /* when it connected, or last took part of an answer */
    char peer[INET_ADDRSTRLEN];
    char req[TG_AIRDROP_REQUEST_MAX + 1];
    size_t req_n;
    int answering;
    int leaving;                     /* the answer is out: waiting for the client to close */
    air_answer out;
} air_client;

/* Nobody: as air_client_drop leaves it. */
void air_client_none(air_client *c);

/* Takes the next one from the listener; nobody when there is none. */
void air_client_greet(air_client *c, int listener);

/* What poll is to wait for: POLLIN or POLLOUT. */
short air_client_awaits(const air_client *c);

/* Its socket is ready: takes or sends what it can, one chunk of a file at most. 0, or -1: it is gone, to be dropped. */
int air_client_serve(air_client *c, const air_site *site);

int air_client_downloads(const air_client *c);

/* Nobody is left alone. */
void air_client_drop(air_client *c);

#endif
