// SPDX-License-Identifier: AGPL-3.0-or-later
#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

#include "server/http.h"
#include "page/list.h"
#include "page/page.h"
#include "card/path.h"
#include "tg_airdrop_contract.h"

typedef struct {
    uint64_t size;
    time_t when;
    char rel[];                  /* path below the folder */
} entry;

typedef struct {
    entry **v;
    size_t n, cap;
    int failed;
} entries;

typedef struct {
    char *s;
    size_t n, cap;
    int failed;
} text;

static void put(text *t, const char *s, size_t n) {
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

static void puts_(text *t, const char *s) { put(t, s, strlen(s)); }

__attribute__((format(printf, 2, 3))) static void putf(text *t, const char *fmt, ...) {
    char b[256];
    va_list ap;
    va_start(ap, fmt);
    const int n = vsnprintf(b, sizeof b, fmt, ap);
    va_end(ap);
    put(t, b, n < (int)sizeof b ? (size_t)n : sizeof b - 1);
}

/* a name as page text */
static void put_html(text *t, const char *s) {
    for (; *s; s++) {
        switch (*s) {
        case '&': puts_(t, "&amp;"); break;
        case '<': puts_(t, "&lt;"); break;
        case '>': puts_(t, "&gt;"); break;
        case '"': puts_(t, "&quot;"); break;
        case '\'': puts_(t, "&#39;"); break;
        default: put(t, s, 1);
        }
    }
}

/* whether a byte of a path stands for itself in a link: unreserved characters and "/" (RFC 3986, 2.3) */
static int plain(unsigned char c) {
    return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ||
           c == '-' || c == '.' || c == '_' || c == '~' || c == '/';
}

/* a path as the link's target: every other byte is escaped */
static void put_url(text *t, const char *s) {
    for (; *s; s++) {
        if (plain((unsigned char)*s)) put(t, s, 1);
        else putf(t, "%%%02X", (unsigned char)*s);
    }
}

/* whether the link to rel is a path the server takes in a request */
static int link_fits(const char *rel) {
    size_t n = sizeof AIR_FILES - 1;
    for (; *rel; rel++) n += plain((unsigned char)*rel) ? 1 : 3;
    return n < TG_AIRDROP_PATH_MAX;
}

static void put_size(text *t, uint64_t n) {
    if (n < 1000) putf(t, "%llu B", (unsigned long long)n);
    else if (n < 1000000) putf(t, "%.1f kB", (double)n / 1e3);
    else if (n < 1000000000) putf(t, "%.1f MB", (double)n / 1e6);
    else putf(t, "%.2f GB", (double)n / 1e9);
}

static void add(entries *es, const char *rel, const struct stat *st) {
    if (es->n == es->cap) {
        const size_t cap = es->cap ? es->cap * 2 : 256;
        entry **grown = realloc(es->v, cap * sizeof *grown);
        if (!grown) { es->failed = 1; return; }
        es->v = grown;
        es->cap = cap;
    }
    entry *e = malloc(sizeof *e + strlen(rel) + 1);
    if (!e) { es->failed = 1; return; }
    e->size = (uint64_t)st->st_size;
    e->when = st->st_mtime;
    strcpy(e->rel, rel);
    es->v[es->n++] = e;
}

/* fd: an open folder, closed here. prefix: its path below the served folder ("" or "a/b/"). */
static void walk(entries *es, int fd, const char *prefix, int level) {
    DIR *d = fdopendir(fd);
    if (!d) { close(fd); es->failed = 1; return; }
    struct dirent *e;
    while (!es->failed) {
        errno = 0;                           /* tells the end from a failure (readdir(3)) */
        if (!(e = readdir(d))) {
            es->failed = errno && errno != ENOENT;       /* ENOENT: the folder was removed meanwhile */
            break;
        }
        char rel[TG_AIRDROP_PATH_MAX];
        struct stat st;
        if (!air_path_part_ok(e->d_name, strlen(e->d_name))) continue;    /* not served: not offered */
        if (snprintf(rel, sizeof rel, "%s%s", prefix, e->d_name) >= (int)sizeof rel - 1) continue;
        if (fstatat(dirfd(d), e->d_name, &st, AT_SYMLINK_NOFOLLOW) < 0) continue;
        if (S_ISREG(st.st_mode)) {
            if (link_fits(rel)) add(es, rel, &st);
        }
        else if (S_ISDIR(st.st_mode) && level < TG_AIRDROP_LEVELS) {
            const int sub = openat(dirfd(d), e->d_name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
            if (sub < 0) continue;
            strcat(rel, "/");
            walk(es, sub, rel, level + 1);
        }
    }
    closedir(d);
}

/* newest first; the same second in name order */
static int newest_first(const void *a, const void *b) {
    const entry *x = *(entry *const *)a, *y = *(entry *const *)b;
    if (x->when != y->when) return x->when > y->when ? -1 : 1;
    return strcmp(x->rel, y->rel);
}

char *air_list_page(int dirfd, const char *code, int busy, size_t max_files, size_t *len) {
    const int fd = openat(dirfd, ".", O_RDONLY | O_DIRECTORY | O_CLOEXEC);
    if (fd < 0) return NULL;
    entries es = { 0 };
    walk(&es, fd, "", 0);
    text t = { 0 };
    if (!es.failed) {
        if (es.n) qsort(es.v, es.n, sizeof *es.v, newest_first);     /* qsort must not be given NULL */
        const size_t shown = es.n < max_files ? es.n : max_files;
        puts_(&t, AIR_PAGE_HEAD);
        if (busy) puts_(&t, "<p class=\"note\">" AIR_PAUSED "</p>\n");
        if (!es.n) puts_(&t, "<p>No recordings on the card.</p>\n");
        if (shown < es.n) putf(&t, "<p class=\"note\">Only the newest %zu files are shown.</p>\n", shown);
        if (shown) puts_(&t, "<table>\n");
        for (size_t i = 0; i < shown; i++) {
            const entry *e = es.v[i];
            char date[32] = "";
            struct tm tm;
            if (localtime_r(&e->when, &tm)) strftime(date, sizeof date, "%Y-%m-%d %H:%M", &tm);
            puts_(&t, "<tr><td><a href=\"" AIR_FILES);
            put_url(&t, e->rel);
            putf(&t, "?" AIR_CODE_KEY "=%s\" download>", code);
            put_html(&t, e->rel);
            puts_(&t, "</a></td><td>");
            put_size(&t, e->size);
            putf(&t, "</td><td>%s</td></tr>\n", date);
        }
        if (shown) puts_(&t, "</table>\n");
        puts_(&t, AIR_PAGE_END);
    }
    for (size_t i = 0; i < es.n; i++) free(es.v[i]);
    free(es.v);
    if (es.failed || t.failed) { free(t.s); return NULL; }
    *len = t.n;
    return t.s;
}