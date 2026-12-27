/*
 * page.h — the two pages a browser gets: the form for the code, and the list of recordings.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
#ifndef AIRDROP_PAGE_H
#define AIRDROP_PAGE_H

#include <stddef.h>

#include "card/files.h"

#define AIR_PAUSED "Recording in progress: downloads are paused."

extern const char air_page_form[];

/* The files, each a download link that carries code; past max the page says that there are more. paused: a
 * writer is on the card, the page says AIR_PAUSED. A malloc'd page with its length in *len, or NULL: no memory. */
char *air_page_list(const air_files *files, const char *code, int paused, size_t max, size_t *len);

#endif
