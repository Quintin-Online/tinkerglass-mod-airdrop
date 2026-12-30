// SPDX-License-Identifier: AGPL-3.0-or-later
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "card/path.h"
#include "page/text.h"

static void put(air_text *t, const char *s, size_t n) {
    if (t->failed) return;
    if (t->n + n + 1 > t->cap) {
        size_t cap = t->cap ? t->cap * 2 : 4096;
        while (cap < t->n + n + 1) cap *= 2;
        char *grown = realloc(t->s, cap);
        if (!grown) { t->failed = 1; return; }
        t->s = grown;
        t->cap = cap;
    }
    memcpy(t->s + t->n, s, n);
    t->n += n;
    t->s[t->n] = 0;
}

void air_text_add(air_text *t, const char *s) { put(t, s, strlen(s)); }

void air_text_addf(air_text *t, const char *fmt, ...) {
    char b[256];
    va_list ap;
    va_start(ap, fmt);
    const int n = vsnprintf(b, sizeof b, fmt, ap);
    va_end(ap);
    put(t, b, n < (int)sizeof b ? (size_t)n : sizeof b - 1);
}

void air_text_html(air_text *t, const char *s) {
    for (; *s; s++) {
        switch (*s) {
        case '&': air_text_add(t, "&amp;"); break;
        case '<': air_text_add(t, "&lt;"); break;
        case '>': air_text_add(t, "&gt;"); break;
        case '"': air_text_add(t, "&quot;"); break;
        case '\'': air_text_add(t, "&#39;"); break;
        default: put(t, s, 1);
        }
    }
}

void air_text_url(air_text *t, const char *s) {
    for (; *s; s++) {
        if (air_path_plain(*s)) put(t, s, 1);
        else air_text_addf(t, "%%%02X", (unsigned char)*s);
    }
}
