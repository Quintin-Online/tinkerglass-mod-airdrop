// Host driver for the unit tests: one command per line on stdin, fields separated by tabs, one
// answer line per command. SPDX-License-Identifier: AGPL-3.0-or-later
#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <malloc.h>
#include <poll.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

#include "card/busy.h"
#include "card/files.h"
#include "card/path.h"
#include "home/status.h"
#include "home/switch.h"
#include "log.h"
#include "page/page.h"
#include "page/text.h"
#include "server/answer.h"
#include "server/client.h"
#include "server/clock.h"
#include "server/http.h"
#include "server/link.h"
#include "server/serve.h"
#include "setup/code.h"
#include "setup/config.h"
#include "setup/places.h"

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

/* a request with "\\r", "\\n" and "\\t" spelled out, as it is sent; how long it is then */
static size_t unspell(char *s) {
    char *to = s;
    for (const char *p = s; *p; p++) {
        const int spelled = p[0] == '\\' && p[1] && strchr("rnt", p[1]);
        *to++ = !spelled ? *p : p[1] == 'r' ? '\r' : p[1] == 'n' ? '\n' : '\t';
        p += spelled;
    }
    return (size_t)(to - s);
}

/* the request, the limit */
static void on_parse(char **f) {
    const size_t k = unspell(f[0]);
    air_request r;
    const int rc = air_http_parse(f[0], k, (size_t)atoi(f[1]), &r);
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

static int busy_now;
static int say_busy(void *ctx, int folder) { (void)ctx; (void)folder; return busy_now; }
static air_site site_of(const char *folder, const char *busy) {
    busy_now = atoi(busy);
    return (air_site){ .folder = folder, .code = "ABCDEFGH", .busy = say_busy };
}

/* the card's folder, whether it is busy, the request: the whole answer, then a line "--END--" */
static void on_answer(char **f) {
    const air_site site = site_of(f[0], f[1]);
    const size_t n = unspell(f[2]);
    air_request r;
    air_answer a = { .file = -1 };
    air_answer_make(&a, air_http_parse(f[2], n, TG_AIRDROP_REQUEST_MAX, &r), &r, &site, "peer");
    fwrite(a.head, 1, a.head_n, stdout);
    fwrite(a.body, 1, a.body_n, stdout);
    char bytes[256];
    if (a.file >= 0) fwrite(bytes, 1, (size_t)pread(a.file, bytes, a.file_left < sizeof bytes ? a.file_left : sizeof bytes, a.file_off), stdout);
    air_answer_drop(&a);
    puts("\n--END--");
}

/* the card's folder, what is sent, in pieces parted by "|", "." is nothing and "end" closes: after each what the server makes of it,
 * what it waits for, "+file" while a download runs, and what came back, first line only. "!" before a piece: the client is gone right after it */
static void on_client(char **f) {
    const air_site site = site_of(f[0], "0");
    int two[2];
    air_client c;
    air_client_none(&c);
    if (socketpair(AF_UNIX, SOCK_STREAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0, two) < 0) { puts("no sockets"); return; }
    c.fd = two[0];
    c.last = -1;                        /* no time that is ever written */
    for (char *one; (one = strsep(&f[1], "|"));) {
        char got[2048] = "";
        if (!strcmp(one, "end")) shutdown(two[1], SHUT_WR);
        else {
            const int gone = *one == '!';
            one += gone;
            if (strcmp(one, ".") && write(two[1], one, unspell(one)) < 0) printf("lost ");
            if (gone) { close(two[1]); two[1] = -1; }
        }
        const int64_t before = c.last, from = air_now_ms();
        const int kept = air_client_serve(&c, &site);
        const int64_t to = air_now_ms();
        const ssize_t n = read(two[1], got, sizeof got - 1);
        got[strcspn(got, "\r\n")] = 0;
        if (c.last != before && (c.last < from || c.last > to)) printf("at another time ");
        printf("%d %s%s %s;", kept, air_client_awaits(&c) == POLLIN ? "in" : "out", air_client_downloads(&c) ? "+file" : "", n > 0 ? got : n ? "-" : "closed");
    }
    air_client_drop(&c);
    printf("%d%s\n", c.fd, air_client_downloads(&c) ? "+file" : "");
    if (two[1] >= 0) close(two[1]);
}

/* the card's folder, a request: the whole answer to a browser that takes it a little at a time: the length it was told, how many bytes came, and the last ones */
static void on_fetch(char **f) {
    const air_site site = site_of(f[0], "0");
    int two[2];
    air_client c;
    air_client_none(&c);
    if (socketpair(AF_UNIX, SOCK_STREAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0, two) < 0) { puts("no sockets"); return; }
    c.fd = two[0];
    char *all = NULL;
    size_t n = 0;
    ssize_t k = write(two[1], f[1], unspell(f[1]));
    for (int kept = 0; k; ) {
        if (!kept && !c.leaving) kept = air_client_serve(&c, &site);
        all = realloc(all, n + 5001);
        k = read(two[1], all + n, 5000);
        if (k > 0) n += (size_t)k;
        if (kept < 0 && k < 0) break;
    }
    all[n] = 0;
    const char *body = strstr(all, "\r\n\r\n"), *told = strstr(all, "Content-Length: ");
    const size_t came = body ? n - (size_t)(body + 4 - all) : 0;
    printf("%s %zu ", told ? strtok(strdupa(told + 16), "\r") : "none", came);
    for (const char *p = all + n - (came < 8 ? came : 8); p < all + n; p++) putchar(*p == '\n' ? '|' : *p);
    puts("");
    free(all);
    air_client_drop(&c);
    close(two[1]);
}

/* how many files are open and how many bytes are in use */
static void on_held(char **f) {
    (void)f;
    int open = -1;                      /* but for this look at them */
    DIR *d = opendir("/proc/self/fd");
    while (readdir(d)) open++;
    closedir(d);
    printf("%d %zu\n", open, mallinfo2().uordblks);
}

/* the next time that is another one than now: whether it is later */
static void on_clock(char **f) {
    (void)f;
    const int64_t from = air_now_ms();
    int64_t now;
    int back = 0;
    for (int64_t last = from; (now = air_now_ms()) == from || now - from < 20; last = now) if (now < last) { back = 1; break; }
    puts(back ? "back" : "on");
}

/* an address, a port: whether it is listened on, and may be again at once; or why not */
static void on_listen(char **f) {
    int again = 0;
    errno = 0;
    const int fd = air_serve_listen(f[0], atoi(f[1]));
    if (fd < 0) { printf("%s\n", strerrorname_np(errno)); return; }
    getsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &again, &(socklen_t){ sizeof again });
    printf("listens%s\n", again ? ", again at once" : "");
    close(fd);
}

/* the run folder, code, tag, address, paused */
static void on_status_on(char **f) { air_status_on(f[0], f[1], f[2], f[3], atoi(f[4])); puts(""); }
static void on_status_failed(char **f) { air_status_failed(f[0], f[1], f[2]); puts(""); }
static void on_status_clear(char **f) { air_status_clear(f[0]); puts(""); }

static void on_switch_other(char **f) { printf("%ld\n", air_switch_other(f[0])); }
static void on_switch_lock(char **f) { printf("%d\n", air_switch_lock(f[0])); }
static void on_switch_on(char **f) { printf("%d\n", air_switch_on(f[0])); }
static void on_switch_off(char **f) { air_switch_off(f[0]); puts(""); }

static void on_places(char **f) {
    (void)f;
    air_places p;
    const int rc = air_places_find(&p);
    printf("%d|%s|%s|%s|%s|%s|%d|%d|%d\n", rc, p.run ? p.run : "", p.settings ? p.settings : "", p.link_state, p.folder, p.proc, p.port, p.poll_ms, p.idle_ms);
}

/* a folder, how many lines, their text */
static void on_log(char **f) {
    air_log_open(f[0]);
    for (int i = 0; i < atoi(f[1]); i++) air_log("%s", f[2]);
    puts("");
}

#define MOST 5                  /* fields after the command's name */
static const struct { const char *name; int fields; void (*run)(char **f); } commands[] = {
    { "decode", 1, on_decode }, { "fits", 1, on_fits }, { "open", 2, on_open }, { "files", 1, on_files }, { "html", 1, on_html }, { "url", 1, on_url },
    { "page", 4, on_page }, { "parse", 2, on_parse }, { "range", 2, on_range }, { "code_new", 3, on_code_new }, { "code_own", 3, on_code_own },
    { "code_matches", 2, on_code_matches }, { "code_show", 2, on_code_show }, { "config", 2, on_config }, { "busy", 2, on_busy }, { "link", 2, on_link },
    { "answer", 3, on_answer }, { "client", 2, on_client }, { "fetch", 2, on_fetch }, { "held", 0, on_held }, { "clock", 0, on_clock }, { "listen", 2, on_listen }, { "status_on", 5, on_status_on }, { "status_failed", 3, on_status_failed },
    { "status_clear", 1, on_status_clear }, { "switch_other", 1, on_switch_other }, { "switch_lock", 1, on_switch_lock }, { "switch_on", 1, on_switch_on },
    { "switch_off", 1, on_switch_off }, { "places", 0, on_places }, { "log", 3, on_log },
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
    signal(SIGPIPE, SIG_IGN);           /* as the program does */
    char line[8192];
    while (fgets(line, sizeof line, stdin)) {
        line[strcspn(line, "\n")] = 0;
        answer(line);
        fflush(stdout);
    }
    return 0;
}
