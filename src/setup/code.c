// SPDX-License-Identifier: AGPL-3.0-or-later
#include <errno.h>
#include <string.h>
#include <unistd.h>

#include "setup/code.h"

/* 32 letters: a random byte's low five bits pick one, each equally often */
static const char LETTERS[] = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

int air_code_new(int fd, char *out, size_t n, size_t len) {
    if (fd < 0 || len + 1 > n) return -1;
    for (size_t got = 0; got < len;) {
        const ssize_t k = read(fd, out + got, len - got);
        if (k < 0 && errno == EINTR) continue;
        if (k <= 0) return -1;
        got += (size_t)k;
    }
    for (size_t i = 0; i < len; i++) out[i] = LETTERS[(unsigned char)out[i] & 31];
    out[len] = 0;
    return 0;
}

/* a typed letter as it counts: a capital, or 0 for a hyphen or a space */
static int plain(char typed) {
    const unsigned char c = (unsigned char)typed;
    if (c == '-' || c == ' ') return 0;
    return c >= 'a' && c <= 'z' ? c - ('a' - 'A') : c;
}

int air_code_own(const char *text, char *out, size_t n, size_t min) {
    size_t len = 0;
    for (; *text; text++) {
        const int c = plain(*text);
        if (!c) continue;
        if (!((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) || len + 1 >= n) return -1;
        out[len++] = (char)c;
    }
    if (len < min) return -1;
    out[len] = 0;
    return 0;
}

int air_code_matches(const char *code, const char *typed) {
    const size_t len = strlen(code);
    size_t i = 0;
    unsigned diff = len == 0;
    for (const char *p = typed; *p; p++) {       /* every typed letter is looked at, right or wrong */
        const int c = *p == '+' ? 0 : plain(*p);
        if (!c) continue;
        diff |= i < len ? (unsigned)c ^ (unsigned char)code[i] : 1;
        i++;
    }
    return !diff && i == len;
}

void air_code_show(const char *code, char *out, size_t n) {
    size_t o = 0;
    for (size_t i = 0; code[i] && o + 1 < n; i++) {
        if (i && i % 4 == 0) out[o++] = '-';
        if (o + 1 < n) out[o++] = code[i];
    }
    if (n) out[o] = 0;
}
