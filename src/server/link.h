/*
 * link.h — whether the Network mod's link is up, and on which address. AirDrop never brings the
 * link up or down; it reads the state file as Network's README asks a reader to ("State file":
 * state=up, the holder alive with the name "network" and the recorded start time, then address).
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
#ifndef AIRDROP_LINK_H
#define AIRDROP_LINK_H

#include <stddef.h>

/* state_file: run/network/network.state; proc: the proc filesystem.
 * 1 with the link's IPv4 address in addr; 0 while there is no usable link. */
int air_link(const char *state_file, const char *proc, char *addr, size_t n);

#endif
