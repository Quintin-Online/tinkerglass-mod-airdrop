/*
 * config.h — the mod's settings, as tinkerglass keeps them for a program: a file of key=value lines
 * (docs/mods.md, mod.json: config; TG_CONFIG_FILE).
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
#ifndef AIRDROP_CONFIG_H
#define AIRDROP_CONFIG_H

#include <stddef.h>

/* The setting's value in out: 1; 0 when nobody has set it; -1 when the file cannot be read. out is
 * empty unless 1. */
int air_config_value(const char *path, const char *key, char *out, size_t n);

#endif
