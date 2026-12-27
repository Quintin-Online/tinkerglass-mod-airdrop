/*
 * code.h — the access code: made new at every start and shown on the goggles, or the user's own
 * passphrase; typed into the browser. The letters of a new one leave out I, O, 0 and 1, which read
 * alike on the goggles' screen.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
#ifndef AIRDROP_CODE_H
#define AIRDROP_CODE_H

#include <stddef.h>

#define AIR_CODE_KEY "k"     /* the parameter of a request that carries the code */

/* len letters from random bytes read from fd (the kernel's random device). 0, or -1 when out is
 * too small or fd does not give len bytes. */
int air_code_new(int fd, char *out, size_t n, size_t len);

/* The user's own passphrase as a code: its letters, in capitals, and digits; hyphens and spaces do not
 * count, as when it is typed. 0, or -1 when it holds anything else, fewer than min or more than fit. */
int air_code_own(const char *text, char *out, size_t n, size_t min);

/* 1 when typed is the code: letter case, hyphens and spaces in typed do not count ("+" is how a
 * browser's form sends a space: HTML, application/x-www-form-urlencoded). The time taken
 * does not depend on where the first wrong letter is. */
int air_code_matches(const char *code, const char *typed);

/* room for a shown code of len letters: a hyphen after every four, and the terminator */
#define AIR_CODE_SHOWN(len) ((len) + ((len) - 1) / 4 + 1)

/* the code in groups of four with hyphens ("ABCD-EFGH"), as the goggles show it */
void air_code_show(const char *code, char *out, size_t n);

#endif
