// SPDX-License-Identifier: AGPL-3.0-or-later
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#include "card/files.h"
#include "card/path.h"
#include "log.h"
#include "page/page.h"
#include "server/answer.h"
#include "setup/code.h"
#include "tg_airdrop_contract.h"

/* The answer's header block. status: "200 OK". extra: more header lines, each ending in CRLF.
 * Every answer closes the connection and is not to be kept by the browser. */
static void begin(air_answer *a, const char *status, const char *extra, const char *type, uint64_t length) {
    const int n = snprintf(a->head, sizeof a->head,
        "HTTP/1.1 %s\r\nConnection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n"
        "Referrer-Policy: no-referrer\r\n%sContent-Type: %s\r\nContent-Length: %llu\r\n\r\n",
        status, extra, type, (unsigned long long)length);
    a->head_n = n < (int)sizeof a->head ? (size_t)n : sizeof a->head - 1;
}

/* an answer whose body is in memory; head_only: the header block alone (HEAD) */
static void answer(air_answer *a, int head_only, const char *status, const char *extra, const char *type,
                   const char *body, size_t body_n) {
    begin(a, status, extra, type, body_n);
    if (head_only) return;
    a->body = body;
    a->body_n = body_n;
}

static void text(air_answer *a, int head_only, const char *status, const char *extra, const char *body) {
    answer(a, head_only, status, extra, "text/plain; charset=utf-8", body, strlen(body));
}

static void page(air_answer *a, int head_only, const char *status, const char *body, size_t body_n) {
    answer(a, head_only, status, "Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; form-action 'self'\r\n",
           "text/html; charset=utf-8", body, body_n);
}

static void not_found(air_answer *a, int head_only) { text(a, head_only, "404 Not Found", "", "Not found\n"); }

static void unreadable(air_answer *a, int head_only) { text(a, head_only, "500 Internal Server Error", "", "The card cannot be read\n"); }

/* the last part of rel as a header-safe file name (RFC 6266, 4.1: a quoted string) */
static void attachment_name(const char *rel, char *out, size_t n) {
    const char *base = strrchr(rel, '/');
    base = base ? base + 1 : rel;
    size_t o = 0;
    for (; *base && o + 1 < n; base++) {
        const unsigned char ch = (unsigned char)*base;
        out[o++] = ch < 0x20 || ch > 0x7e || ch == '"' || ch == '\\' ? '_' : (char)ch;
    }
    out[o] = 0;
}

/* When the file was changed, as HTTP writes it (RFC 9110, 5.6.7); empty when that cannot be told. */
static void write_changed(time_t when, char *out, size_t n) {
    struct tm tm;
    if (!gmtime_r(&when, &tm) || !strftime(out, n, "%a, %d %b %Y %H:%M:%S GMT", &tm)) out[0] = 0;
}

/* The bytes of a file that are asked for. ranged, size: as air_http_range's answer and argument; to: the last one, inclusive */
typedef struct { int ranged; uint64_t from, to, size; } part;

/* A browser resumes only a file it can tell is still the same (RFC 9110, 8.8.2 and 13.1.5). */
static part asked_for(const air_request *r, uint64_t size, const char *changed) {
    part p = { .to = size ? size - 1 : 0, .size = size };
    if (!r->if_range[0] || !strcmp(r->if_range, changed)) p.ranged = air_http_range(r->range, size, &p.from, &p.to);
    return p;
}

/* The header lines of a download. */
static void describe(char *out, size_t cap, const char *rel, const char *changed, const part *p) {
    char name[128];
    attachment_name(rel, name, sizeof name);
    int n = snprintf(out, cap, "Accept-Ranges: bytes\r\nContent-Disposition: attachment; filename=\"%s\"\r\n", name);
    if (changed[0]) n += snprintf(out + n, cap - (size_t)n, "Last-Modified: %s\r\n", changed);
    if (p->ranged) snprintf(out + n, cap - (size_t)n, "Content-Range: bytes %llu-%llu/%llu\r\n",
                            (unsigned long long)p->from, (unsigned long long)p->to, (unsigned long long)p->size);
}

/* An open file, which is the answer's from now on. */
static void send_file(air_answer *a, const air_request *r, const char *rel, int fd, const struct stat *st, const char *peer) {
    char changed[32], extra[384];
    write_changed(st->st_mtime, changed, sizeof changed);
    const part p = asked_for(r, (uint64_t)st->st_size, changed);
    if (p.ranged < 0) {                         /* RFC 9110, 15.5.17: with the file's length */
        close(fd);
        snprintf(extra, sizeof extra, "Content-Range: bytes */%llu\r\n", (unsigned long long)p.size);
        text(a, r->head, "416 Range Not Satisfiable", extra, "The range is outside the file\n");
        return;
    }
    const uint64_t length = p.size ? p.to - p.from + 1 : 0;
    describe(extra, sizeof extra, rel, changed, &p);
    begin(a, p.ranged ? "206 Partial Content" : "200 OK", extra, "application/octet-stream", length);
    if (r->head) { close(fd); return; }
    a->file = fd;
    a->file_off = (off_t)p.from;
    a->file_left = length;
    air_log("GET %s %llu-%llu/%llu %s", rel, (unsigned long long)p.from, (unsigned long long)p.to, (unsigned long long)p.size, peer);
}

/* folder: the card's folder, open */
static void download(air_answer *a, const air_request *r, const air_site *site, int folder, const char *peer) {
    char rel[sizeof r->path], extra[32];
    struct stat st;
    if (air_path_decode(r->path + sizeof AIR_FILES - 1, rel, sizeof rel) < 0) { not_found(a, r->head); return; }
    if (site->busy(site->ctx, folder)) {
        /* RFC 9110, 15.6.4 and 10.2.3: unavailable for now, and when to ask again */
        snprintf(extra, sizeof extra, "Retry-After: %d\r\n", TG_AIRDROP_RETRY_AFTER_S);
        text(a, r->head, "503 Service Unavailable", extra, AIR_PAUSED "\n");
        return;
    }
    const int fd = air_path_open(folder, rel, &st);
    if (fd < 0) not_found(a, r->head);
    else send_file(a, r, rel, fd, &st, peer);
}

static void recordings(air_answer *a, const air_request *r, const air_site *site, int folder) {
    const int paused = site->busy(site->ctx, folder);
    air_files files;
    size_t len = 0;
    char *list = air_files_find(folder, &files) == 0 ? air_page_list(&files, site->code, paused, TG_AIRDROP_LIST_MAX, &len) : NULL;
    air_files_free(&files);
    if (!list) { unreadable(a, r->head); return; }
    page(a, r->head, "200 OK", list, len);
    a->owned = list;
}

/* A whole request with the right code. */
static void answer_known(air_answer *a, const air_request *r, const air_site *site, const char *peer) {
    const int file = !strncmp(r->path, AIR_FILES, sizeof AIR_FILES - 1);
    if (!file && strcmp(r->path, "/")) { not_found(a, r->head); return; }
    const int folder = air_path_folder(site->folder);
    if (folder < 0) { unreadable(a, r->head); return; }
    if (file) download(a, r, site, folder, peer);
    else recordings(a, r, site, folder);
    close(folder);
}

void air_answer_make(air_answer *a, int parsed, const air_request *r, const air_site *site, const char *peer) {
    switch (parsed) {
    case AIR_HTTP_OK:
        if (air_code_matches(site->code, r->code)) answer_known(a, r, site, peer);
        else page(a, r->head, "403 Forbidden", air_page_form, strlen(air_page_form));
        break;
    case AIR_HTTP_METHOD: text(a, 0, "405 Method Not Allowed", "Allow: GET, HEAD\r\n", "Only GET and HEAD\n"); break;
    case AIR_HTTP_LARGE: text(a, 0, "431 Request Header Fields Too Large", "", "Request too large\n"); break;
    default: text(a, 0, "400 Bad Request", "", "Bad request\n");
    }
}

void air_answer_drop(air_answer *a) {
    if (a->file >= 0) close(a->file);
    free(a->owned);
    memset(a, 0, sizeof *a);
    a->file = -1;
}
