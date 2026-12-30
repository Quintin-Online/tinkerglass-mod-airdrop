/*
 * files.h — the recordings on the card: which there are, newest first.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
#ifndef AIRDROP_FILES_H
#define AIRDROP_FILES_H

#include <stddef.h>
#include <stdint.h>
#include <time.h>

/* rel: its path below the served folder */
typedef struct {
    uint64_t size;
    time_t when;
    char rel[];
} air_file;

typedef struct {
    air_file **v;
    size_t n, cap;
} air_files;

/* The regular files in the open folder and in the contract's levels of folders below it. What the server
 * would not open (path.h), links, and names too long to ask for are left out. 0, or -1: a folder cannot be
 * read, or no memory. air_files_free is to be called either way. */
int air_files_find(int folder, air_files *out);

void air_files_free(air_files *f);

#endif
