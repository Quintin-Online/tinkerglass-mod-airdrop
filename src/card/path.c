// SPDX-License-Identifier: AGPL-3.0-or-later
#define _GNU_SOURCE
#include <fcntl.h>
#include <string.h>
#include <unistd.h>

#include "card/path.h"
#include "tg_airdrop_contract.h"

static int hex(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

int air_path_part_ok(const char *name, size_t n) {
    if (!n || name[0] == '.') return 0;
    for (size_t i = 0; i < n; i++) {
        const unsigned char c = (unsigned char)name[i];
        if (c < 0x20 || c == 0x7f || c == '/' || c == '\\') return 0;
    }
    return 1;
}

int air_path_plain(char c) {
    return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ||
           c == '-' || c == '.' || c == '_' || c == '~' || c == '/';
}

int air_path_fits(const char *rel) {
    size_t n = sizeof AIR_FILES - 1;
    for (; *rel; rel++) n += air_path_plain(*rel) ? 1 : 3;
    return n < TG_AIRDROP_PATH_MAX;
}

int air_path_decode(const char *enc, char *out, size_t n) {
    size_t o = 0, part = 0;                 /* part: where the current part starts in out */
    int folders = 0;
    for (const char *p = enc; *p; p++) {
        int c = (unsigned char)*p;
        const int escaped = c == '%';
        if (escaped) {
            const int hi = hex(p[1]), lo = hi < 0 ? -1 : hex(p[2]);
            if (lo < 0) return -1;
            c = hi * 16 + lo;
            p += 2;
        }
        if (c == '/') {
            /* an escaped slash would be a second spelling of a separator */
            if (escaped || !air_path_part_ok(out + part, o - part) || ++folders > TG_AIRDROP_LEVELS) return -1;
            part = o + 1;
        }
        if (o + 1 >= n) return -1;
        out[o++] = (char)c;
    }
    if (!air_path_part_ok(out + part, o - part)) return -1;
    out[o] = 0;
    return 0;
}

int air_path_folder(const char *folder) {
    return open(folder, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
}

int air_path_open(int rootfd, const char *rel, struct stat *st) {
    int dir = dup(rootfd);
    if (dir < 0) return -1;
    for (;;) {
        const char *slash = strchr(rel, '/');
        char name[256];
        const size_t len = slash ? (size_t)(slash - rel) : strlen(rel);
        if (!air_path_part_ok(rel, len) || len >= sizeof name) break;
        memcpy(name, rel, len);
        name[len] = 0;
        /* O_NOFOLLOW only looks at the last part of a path (open(2)), hence one part per step: a link
         * is refused wherever it stands and wherever it points. O_NONBLOCK: a pipe must not make the
         * open wait for a writer. */
        const int flags = O_RDONLY | O_NOFOLLOW | O_CLOEXEC | (slash ? O_DIRECTORY : O_NONBLOCK);
        const int fd = openat(dir, name, flags);
        close(dir);
        if (fd < 0) return -1;
        if (!slash) {
            if (fstat(fd, st) == 0 && S_ISREG(st->st_mode)) return fd;
            close(fd);
            return -1;
        }
        dir = fd;
        rel = slash + 1;
    }
    close(dir);
    return -1;
}