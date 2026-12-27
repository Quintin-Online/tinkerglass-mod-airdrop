/*
 * lines.h — a line "key=value", as tinkerglass's settings and the mods' state files have them.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
#ifndef AIRDROP_LINES_H
#define AIRDROP_LINES_H

#include <string.h>

/* What follows "key=" at the beginning of line, up to the end of the text; NULL when it is not that key's line. */
static inline const char *air_line_value(const char *line, const char *key) {
    const size_t n = strlen(key);
    return !strncmp(line, key, n) && line[n] == '=' ? line + n + 1 : NULL;
}

#endif
