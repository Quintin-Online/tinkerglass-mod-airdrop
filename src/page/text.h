/*
 * text.h — a text that grows, for a page: as it is, as page text, or as a link's target.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
#ifndef AIRDROP_TEXT_H
#define AIRDROP_TEXT_H

#include <stddef.h>

/* s: malloc'd, NULL while it is empty. failed: there was no memory, what is added since is lost. All zero: empty */
typedef struct {
    char *s;
    size_t n, cap;
    int failed;
} air_text;

void air_text_add(air_text *t, const char *s);

/* at most 255 bytes */
void air_text_addf(air_text *t, const char *fmt, ...) __attribute__((format(printf, 2, 3)));

/* a name, to be shown: what would be markup is not */
void air_text_html(air_text *t, const char *s);

/* a path, as a link's target: every byte that does not stand for itself is escaped */
void air_text_url(air_text *t, const char *s);

#endif
