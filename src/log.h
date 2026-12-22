/*
 * log.h — the program's log: one line per event, and, as run/ is on flash, two files of half the
 * contract's limit at most.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
#ifndef AIRDROP_LOG_H
#define AIRDROP_LOG_H

/* The log in folder is written from now on; without it lines go to stderr. */
void air_log_open(const char *folder);

/* one line, with the time in front */
void air_log(const char *fmt, ...) __attribute__((format(printf, 1, 2)));

#endif
