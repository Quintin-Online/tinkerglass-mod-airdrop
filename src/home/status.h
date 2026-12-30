/*
 * status.h — what tinkerglass's Home and the mod's page show of AirDrop (docs/mods.md, Home: the status file).
 * run: the mod's run folder.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
#ifndef AIRDROP_STATUS_H
#define AIRDROP_STATUS_H

/* It serves: code in large type, called tag, and the address below it (the other way round Home's narrow card
 * cuts the port off). paused: a recording is running, which is told instead of the address. The reading ends
 * with this program. */
void air_status_on(const char *run, const char *code, const char *tag, const char *address, int paused);

/* It does not serve, and why: in red, until the next press. */
void air_status_failed(const char *run, const char *value, const char *detail);

/* Nothing is told any more: Home shows Off. */
void air_status_clear(const char *run);

#endif
