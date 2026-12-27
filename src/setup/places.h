/*
 * places.h — where the program finds what it needs on the goggles.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
#ifndef AIRDROP_PLACES_H
#define AIRDROP_PLACES_H

/* run: the run folder tinkerglass gives the mod; settings: the mod's settings, NULL: none are told; link_state: the
 * Network mod's state file; folder: the card's folder of recordings; proc: the proc filesystem */
typedef struct {
    const char *run, *settings, *proc;
    char link_state[512], folder[512];
    int port, poll_ms, idle_ms;
} air_places;

/* 0, or -1: tinkerglass has given no run folder. */
int air_places_find(air_places *out);

#endif
