// Host driver for the unit tests: one command per line on stdin, fields separated by tabs, one
// answer line per command. SPDX-License-Identifier: AGPL-3.0-or-later
#define _GNU_SOURCE
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include "../src/busy.h"
#include "../src/code.h"
#include "../src/config.h"
#include "../src/http.h"
#include "../src/link.h"
#include "../src/list.h"
#include "../src/path.h"

static int split(char *line, char **f, int max) {
    int n = 0;
    while (n < max) {
        char *t = strsep(&line, "\t");
        if (!t) break;
        f[n++] = t;
    }
    return n;
}

int main(void) {
    char line[8192];
    while (fgets(line, sizeof line, stdin)) {
        line[strcspn(line, "\n")] = 0;
        char *f[8];
        int n = split(line, f, 8);
        if (n == 2 && !strcmp(f[0], "decode")) {
            char out[64];                       /* small on purpose: the "too long" case */
            if (air_path_decode(f[1], out, sizeof out) < 0) puts("refused");
            else printf("ok %s\n", out);
        } else if (n == 3 && !strcmp(f[0], "open")) {
            int root = open(f[1], O_RDONLY | O_DIRECTORY | O_CLOEXEC);
            struct stat st;
            int fd = air_path_open(root, f[2], &st);
            if (fd < 0) puts("refused");
            else { printf("ok %lld\n", (long long)st.st_size); close(fd); }
            if (root >= 0) close(root);
        } else if (n == 3 && !strcmp(f[0], "parse")) {
            /* f[1]: the request with "\\r" and "\\n" spelled out; f[2]: the limit */
            char raw[4096];
            size_t k = 0;
            for (const char *p = f[1]; *p && k + 1 < sizeof raw; p++) {
                if (p[0] == '\\' && p[1] == 'r') { raw[k++] = '\r'; p++; }
                else if (p[0] == '\\' && p[1] == 'n') { raw[k++] = '\n'; p++; }
                else raw[k++] = *p;
            }
            air_request r;
            int rc = air_http_parse(raw, k, (size_t)atoi(f[2]), &r);
            if (rc == AIR_HTTP_OK) printf("ok %s|%s|%s|%s\n", r.head ? "HEAD" : "GET", r.path, r.code, r.range);
            else printf("%d\n", rc);
        } else if (n == 3 && !strcmp(f[0], "range")) {
            uint64_t a = 0, b = 0;
            int rc = air_http_range(f[1], strtoull(f[2], NULL, 10), &a, &b);
            if (rc == 1) printf("1 %llu %llu\n", (unsigned long long)a, (unsigned long long)b);
            else printf("%d\n", rc);
        } else if (n == 4 && !strcmp(f[0], "code_new")) {
            /* f[1]: the file to read random bytes from; f[2]: the buffer size; f[3]: the length */
            char out[64];
            int fd = open(f[1], O_RDONLY | O_CLOEXEC);
            size_t cap = (size_t)atoi(f[2]);
            int rc = air_code_new(fd, out, cap < sizeof out ? cap : sizeof out, (size_t)atoi(f[3]));
            if (fd >= 0) close(fd);
            if (rc < 0) puts("failed");
            else printf("ok %s\n", out);
        } else if (n == 4 && !strcmp(f[0], "code_own")) {
            /* f[1]: the passphrase; f[2]: the buffer size; f[3]: the least length */
            char out[64];
            size_t cap = (size_t)atoi(f[2]);
            if (air_code_own(f[1], out, cap < sizeof out ? cap : sizeof out, (size_t)atoi(f[3])) < 0) puts("refused");
            else printf("ok %s\n", out);
        } else if (n == 3 && !strcmp(f[0], "config")) {
            char out[32];
            int rc = air_config_value(f[1], f[2], out, sizeof out);
            printf("%d %s\n", rc, out);
        } else if (n == 3 && !strcmp(f[0], "code_matches")) {
            printf("%d\n", air_code_matches(f[1], f[2]));
        } else if (n == 3 && !strcmp(f[0], "code_show")) {
            char out[32];
            size_t cap = (size_t)atoi(f[2]);
            air_code_show(f[1], out, cap < sizeof out ? cap : sizeof out);
            printf("%s\n", out);
        } else if (n == 3 && !strcmp(f[0], "busy")) {
            struct stat st;
            if (stat(f[2], &st) < 0) puts("no card");
            else printf("%d\n", air_busy(f[1], st.st_dev));
        } else if (n == 3 && !strcmp(f[0], "link")) {
            char addr[32];
            if (air_link(f[1], f[2], addr, sizeof addr)) printf("1 %s\n", addr);
            else puts("0");
        } else if (n == 5 && !strcmp(f[0], "list")) {
            /* the page, then a line "--END--"; "failed" when there is none */
            int dir = open(f[1], O_RDONLY | O_DIRECTORY | O_CLOEXEC);
            size_t len = 0;
            char *page = air_list_page(dir, f[4], atoi(f[2]), (size_t)atoi(f[3]), &len);
            if (dir >= 0) close(dir);
            if (!page) puts("failed");
            else { fwrite(page, 1, len, stdout); puts("\n--END--"); free(page); }
        } else puts("?");
        fflush(stdout);
    }
    return 0;
}
