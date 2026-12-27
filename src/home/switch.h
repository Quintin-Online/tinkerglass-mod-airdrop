/*
 * switch.h — the switch on the mod's page: on while the program named in its state file lives (docs/mods.md,
 * mod.json: kind). run: the mod's run folder.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
#ifndef AIRDROP_SWITCH_H
#define AIRDROP_SWITCH_H

/* Another AirDrop that runs: its pid, or 0. */
long air_switch_other(const char *run);

/* One at a time. 0, with the lock held for as long as this program lives, or -1: told on stderr. */
int air_switch_lock(const char *run);

/* The switch shows on, and its next press ends this program. 0, or -1: that cannot be written. */
int air_switch_on(const char *run);

void air_switch_off(const char *run);

#endif
