/*
 * answer.h — what a request gets: the form for the code, the page of recordings, a download or a
 * refusal. It is only made here; serve.c sends it.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
#ifndef AIRDROP_ANSWER_H
#define AIRDROP_ANSWER_H

#include <stddef.h>
#include <stdint.h>
#include <sys/types.h>

#include "server/http.h"

typedef struct {
    char head[1024];
    size_t head_n, head_off;
    const char *body;            /* a page or a short text */
    char *owned;                 /* body, when it was made for this answer */
    size_t body_n, body_off;
    int file;                    /* a download: the open file, else -1 */
    off_t file_off;
    uint64_t file_left;
} air_answer;

/* what the answers are made from */
typedef struct {
    const char *folder;          /* the card's folder of recordings */
    const char *code;            /* the access code */
    const char *peer;            /* the client's address, for the log */
    int (*busy)(void *ctx, int folder);     /* whether something writes to the card that folder is on */
    void *ctx;
    void (*log)(const char *fmt, ...) __attribute__((format(printf, 1, 2)));
} air_site;

/* parsed: what air_http_parse made of the request. a: empty, as air_answer_drop leaves it. */
void air_answer_make(air_answer *a, int parsed, const air_request *r, const air_site *site);

/* Closes and frees what a holds and leaves it empty (file -1). */
void air_answer_drop(air_answer *a);

#endif
