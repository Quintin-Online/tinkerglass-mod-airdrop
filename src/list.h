/*
 * list.h — the page a browser gets: the recordings on the card, newest first, each a download link.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
#ifndef AIRDROP_LIST_H
#define AIRDROP_LIST_H

#include <stddef.h>

/* The page for the regular files in the folder dirfd and in the contract's levels of folders
 * below it, each a link that carries code. Names the server would not open (path.h), links and
 * anything that is not a file are left out; past max_files the page says so. busy: a writer is on the card, downloads are paused. A malloc'd page with its length in
 * *len, or NULL (the folder cannot be read, or no memory). */
char *air_list_page(int dirfd, const char *code, int busy, size_t max_files, size_t *len);

#endif
