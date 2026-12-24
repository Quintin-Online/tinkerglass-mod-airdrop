// SPDX-License-Identifier: AGPL-3.0-or-later
#include <errno.h>
#include <stdio.h>
#include <string.h>

#include "config.h"

int air_config_value(const char *path, const char *key, char *out, size_t n) {
    char line[256];                          /* a setting's value has at most 95 bytes (docs/mods.md) */
    const size_t kl = strlen(key);
    int found = 0;
    out[0] = 0;
    FILE *f = fopen(path, "re");
    if (!f) return errno == ENOENT ? 0 : -1;
    while (!found && fgets(line, sizeof line, f)) {
        if (strncmp(line, key, kl) || line[kl] != '=') continue;
        line[strcspn(line, "\r\n")] = 0;
        snprintf(out, n, "%s", line + kl + 1);
        found = 1;
    }
    const int failed = ferror(f);
    fclose(f);
    return failed ? -1 : found;
}
