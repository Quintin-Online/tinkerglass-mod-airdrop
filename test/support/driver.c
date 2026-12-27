// Host driver for the unit tests: one command per line on stdin, fields separated by tabs, one
// answer line per command. SPDX-License-Identifier: AGPL-3.0-or-later
#define _GNU_SOURCE
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include "card/busy.h"
#include "card/files.h"
#include "card/path.h"
#include "page/page.h"
#include "page/text.h"
#include "server/http.h"
#include "server/link.h"
#include "setup/code.h"
#include "setup/config.h"

static int folder(const char *path) { return open(path, O_RDONLY | O_DIRECTORY | O_CLOEXEC); }
static size_t less(const char *n, size_t most) { const size_t v = (size_t)atoi(n); return v < most ? v : most; }

static void on_decode(char **f) {
    char out[64];                       /* small on purpose: the "too long" case */
    if (air_path_decode(f[0], out, sizeof out) < 0) puts("refused");
    else printf("ok %s\n", out);
}

static void on_fits(char **f) { printf("%d\n", air_path_fits(f[0])); }

/* a folder, a path below it */
static void on_open(char **f) {
    const int root = folder(f[0]);
    struct stat st;
    const int fd = air_path_open(root, f[1], &st);
    if (fd < 0) puts("refused");
    else { printf("ok %lld\n", (long long)st.st_size); close(fd); }
    if (root >= 0) close(root);
}

/* a folder: its files as path|size|time;... */
static void on_files(char **f) {
    const int dir = folder(f[0]);
    air_files files;
    if (air_files_find(dir, &files) < 0) puts("failed");
    else {
        for (size_t i = 0; i < files.n; i++) printf("%s|%llu|%lld;", files.v[i]->rel, (unsigned long long)files.v[i]->size, (long long)files.v[i]->when);
        puts("");
    }
    air_files_free(&files);
    if (dir >= 0) close(dir);
}

static void say_text(air_text *t) { printf("%s\n", t->s ? t->s : ""); free(t->s); }
static void on_html(char **f) { air_text t = { 0 }; air_text_html(&t, f[0]); say_text(&t); }
static void on_url(char **f) { air_text t = { 0 }; air_text_url(&t, f[0]); say_text(&t); }

/* paused, how many at most, the code, the files as path|size|time;... : the page, then a line "--END--" */
static void on_page(char **f) {
    air_files files = { calloc(64, sizeof *files.v), 0, 64 };
    for (char *one; (one = strsep(&f[3], ";")) && *one;) {
        const char *rel = strsep(&one, "|"), *size = strsep(&one, "|");
        air_file *e = malloc(sizeof *e + strlen(rel) + 1);
        e->size = strtoull(size, NULL, 10);
        e->when = (time_t)atoll(one);
        strcpy(e->rel, rel);
        files.v[files.n++] = e;
    }
    size_t len = 0;
    char *page = air_page_list(&files, f[2], atoi(f[0]), (size_t)atoi(f[1]), &len);
    fwrite(page, 1, len, stdout);
    puts("\n--END--");
    free(page);
    air_files_free(&files);
}

/* the request with "\\r" and "\\n" spelled out, the limit */
static void on_parse(char **f) {
    char raw[4096];
    size_t k = 0;
    for (const char *p = f[0]; *p && k + 1 < sizeof raw; p++) {
        if (p[0] == '\\' && p[1] == 'r') { raw[k++] = '\r'; p++; }
        else if (p[0] == '\\' && p[1] == 'n') { raw[k++] = '\n'; p++; }
        else raw[k++] = *p;
    }
    air_request r;
    const int rc = air_http_parse(raw, k, (size_t)atoi(f[1]), &r);
    if (rc == AIR_HTTP_OK) printf("ok %s|%s|%s|%s%s%s\n", r.head ? "HEAD" : "GET", r.path, r.code, r.range, r.if_range[0] ? "|" : "", r.if_range);
    else printf("%d\n", rc);
}

/* the header's value, the file's size */
static void on_range(char **f) {
    uint64_t a = 0, b = 0;
    const int rc = air_http_range(f[0], strtoull(f[1], NULL, 10), &a, &b);
    if (rc == 1) printf("1 %llu %llu\n", (unsigned long long)a, (unsigned long long)b);
    else printf("%d\n", rc);
}

/* the file to read random bytes from, the buffer's size, the length */
static void on_code_new(char **f) {
    char out[64];
    const int fd = open(f[0], O_RDONLY | O_CLOEXEC);
    const int rc = air_code_new(fd, out, less(f[1], sizeof out), (size_t)atoi(f[2]));
    if (fd >= 0) close(fd);
    if (rc < 0) puts("failed");
    else printf("ok %s\n", out);
}

/* the passphrase, the buffer's size, the least length */
static void on_code_own(char **f) {
    char out[64];
    if (air_code_own(f[0], out, less(f[1], sizeof out), (size_t)atoi(f[2])) < 0) puts("refused");
    else printf("ok %s\n", out);
}

static void on_code_matches(char **f) { printf("%d\n", air_code_matches(f[0], f[1])); }

/* the code, the buffer's size */
static void on_code_show(char **f) {
    char out[32];
    air_code_show(f[0], out, less(f[1], sizeof out));
    printf("%s\n", out);
}

/* the settings file, a key */
static void on_config(char **f) {
    char out[32];
    const int rc = air_config_value(f[0], f[1], out, sizeof out);
    printf("%d %s\n", rc, out);
}

/* the proc filesystem, a file on the card */
static void on_busy(char **f) {
    struct stat st;
    if (stat(f[1], &st) < 0) puts("no card");
    else printf("%d\n", air_busy(f[0], st.st_dev));
}

/* Network's state file, the proc filesystem */
static void on_link(char **f) {
    char addr[32];
    if (air_link(f[0], f[1], addr, sizeof addr)) printf("1 %s\n", addr);
    else puts("0");
}

#define MOST 4                  /* fields after the command's name */
static const struct { const char *name; int fields; void (*run)(char **f); } commands[] = {
    { "decode", 1, on_decode }, { "fits", 1, on_fits }, { "open", 2, on_open }, { "files", 1, on_files }, { "html", 1, on_html }, { "url", 1, on_url },
    { "page", 4, on_page }, { "parse", 2, on_parse }, { "range", 2, on_range }, { "code_new", 3, on_code_new }, { "code_own", 3, on_code_own },
    { "code_matches", 2, on_code_matches }, { "code_show", 2, on_code_show }, { "config", 2, on_config }, { "busy", 2, on_busy }, { "link", 2, on_link },
};

static void answer(char *line) {
    char *f[MOST] = { 0 };
    const char *name = strsep(&line, "\t");
    int n = 0;
    while (n < MOST && (f[n] = strsep(&line, "\t"))) n++;
    for (size_t i = 0; i < sizeof commands / sizeof *commands; i++)
        if (!strcmp(commands[i].name, name) && commands[i].fields == n) { commands[i].run(f); return; }
    puts("?");
}

int main(void) {
    char line[8192];
    while (fgets(line, sizeof line, stdin)) {
        line[strcspn(line, "\n")] = 0;
        answer(line);
        fflush(stdout);
    }
    return 0;
}
