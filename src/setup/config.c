// SPDX-License-Identifier: AGPL-3.0-or-later
#include <errno.h>
#include <stdio.h>
#include <string.h>

#include "setup/config.h"
#include "lines.h"

int air_config_value(const char *path, const char *key, char *out, size_t n) {
    char line[256];                          /* a setting's value has at most 95 bytes (docs/mods.md) */
    int found = 0;
    out[0] = 0;
    FILE *f = fopen(path, "re");
    if (!f) return errno == ENOENT ? 0 : -1;
    while (!found && fgets(line, sizeof line, f)) {
        const char *value = air_line_value(line, key);
        if (!value) continue;
        snprintf(out, n, "%.*s", (int)strcspn(value, "\r\n"), value);
        found = 1;
    }
    const int failed = ferror(f);
    fclose(f);
    return failed ? -1 : found;
}
