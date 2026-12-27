/*
 * http.h — the little of HTTP/1.1 the file server speaks: one GET or HEAD per connection, and a
 * single byte range so that an interrupted download can be resumed (RFC 9110, sections 14.1.2
 * and 14.2: a server may ignore a Range header it does not want to honour).
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
#ifndef AIRDROP_HTTP_H
#define AIRDROP_HTTP_H

#include <stddef.h>
#include <stdint.h>

#include "tg_airdrop_contract.h"

#define AIR_CODE_KEY "k"     /* the query parameter that carries the access code */

typedef struct {
    int head;                /* HEAD: answer without a body */
    char path[TG_AIRDROP_PATH_MAX]; /* the target up to "?", still percent-encoded; begins with "/" */
    char code[96];           /* the access code sent: AIR_CODE_KEY in the query, as it was typed: a passphrase is a setting, of at most 95 bytes (docs/mods.md) */
    char range[64];          /* the Range header's value; empty without one */
    char if_range[64];       /* the If-Range header's value; empty without one */
} air_request;

enum {
    AIR_HTTP_MORE = 0,       /* the header block is not complete yet */
    AIR_HTTP_OK = 1,
    AIR_HTTP_BAD = -400,     /* not a request this server understands */
    AIR_HTTP_METHOD = -405,  /* a method other than GET or HEAD */
    AIR_HTTP_LARGE = -431,   /* max bytes without the end of the header block */
};

/* buf: what the client has sent so far (len bytes, need not be terminated). */
int air_http_parse(const char *buf, size_t len, size_t max, air_request *r);

/* value: a Range header's value, for a file of size bytes. 1: send *from..*to (inclusive);
 * 0: send the whole file (no usable range); -1: the range lies outside the file (416). */
int air_http_range(const char *value, uint64_t size, uint64_t *from, uint64_t *to);

#endif