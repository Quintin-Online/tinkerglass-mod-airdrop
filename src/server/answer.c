// SPDX-License-Identifier: AGPL-3.0-or-later
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#include "server/answer.h"
#include "setup/code.h"
#include "page/list.h"
#include "page/page.h"
#include "card/path.h"
#include "tg_airdrop_contract.h"

static const char FORM[] =
    AIR_PAGE_HEAD "<p>Enter the code shown on the goggles (Mods, AirDrop), or your own passphrase if you set one.</p>"
    "<form method=\"get\" action=\"/\"><input name=\"" AIR_CODE_KEY "\" autocomplete=\"off\" autocapitalize=\"characters\" "
    "required autofocus aria-label=\"Code\"> <button>Open</button></form>" AIR_PAGE_END;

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

/* folder: the card's folder, open */
static void download(air_answer *a, const air_request *r, const air_site *site, int folder) {
    char rel[sizeof r->path], name[128], changed[32], extra[384];
    struct stat st;
    if (air_path_decode(r->path + sizeof AIR_FILES - 1, rel, sizeof rel) < 0) { not_found(a, r->head); return; }
    if (site->busy(site->ctx, folder)) {
        /* RFC 9110, 15.6.4 and 10.2.3: unavailable for now, and when to ask again */
        snprintf(extra, sizeof extra, "Retry-After: %d\r\n", TG_AIRDROP_RETRY_AFTER_S);
        text(a, r->head, "503 Service Unavailable", extra, AIR_PAUSED "\n");
        return;
    }
    const int fd = air_path_open(folder, rel, &st);
    if (fd < 0) { not_found(a, r->head); return; }

    const uint64_t size = (uint64_t)st.st_size;
    uint64_t from = 0, to = size ? size - 1 : 0;
    /* RFC 9110, 8.8.2 and 13.1.5: a browser resumes only a file it can tell is still the same */
    struct tm tm;
    if (!gmtime_r(&st.st_mtime, &tm) || !strftime(changed, sizeof changed, "%a, %d %b %Y %H:%M:%S GMT", &tm)) changed[0] = 0;
    const int same = !r->if_range[0] || !strcmp(r->if_range, changed);
    const int ranged = same ? air_http_range(r->range, size, &from, &to) : 0;
    if (ranged < 0) {                           /* RFC 9110, 15.5.17: with the file's length */
        close(fd);
        snprintf(extra, sizeof extra, "Content-Range: bytes */%llu\r\n", (unsigned long long)size);
        text(a, r->head, "416 Range Not Satisfiable", extra, "The range is outside the file\n");
        return;
    }
    attachment_name(rel, name, sizeof name);
    int n = snprintf(extra, sizeof extra, "Accept-Ranges: bytes\r\nContent-Disposition: attachment; filename=\"%s\"\r\n", name);
    if (changed[0]) n += snprintf(extra + n, sizeof extra - (size_t)n, "Last-Modified: %s\r\n", changed);
    if (ranged) snprintf(extra + n, sizeof extra - (size_t)n, "Content-Range: bytes %llu-%llu/%llu\r\n",
                         (unsigned long long)from, (unsigned long long)to, (unsigned long long)size);
    const uint64_t length = size ? to - from + 1 : 0;
    begin(a, ranged ? "206 Partial Content" : "200 OK", extra, "application/octet-stream", length);
    if (r->head) { close(fd); return; }
    a->file = fd;
    a->file_off = (off_t)from;
    a->file_left = length;
    site->log("GET %s %llu-%llu/%llu %s", rel, (unsigned long long)from, (unsigned long long)to, (unsigned long long)size, site->peer);
}

void air_answer_make(air_answer *a, int parsed, const air_request *r, const air_site *site) {
    if (parsed == AIR_HTTP_METHOD) { text(a, 0, "405 Method Not Allowed", "Allow: GET, HEAD\r\n", "Only GET and HEAD\n"); return; }
    if (parsed == AIR_HTTP_LARGE) { text(a, 0, "431 Request Header Fields Too Large", "", "Request too large\n"); return; }
    if (parsed != AIR_HTTP_OK) { text(a, 0, "400 Bad Request", "", "Bad request\n"); return; }
    if (!air_code_matches(site->code, r->code)) { page(a, r->head, "403 Forbidden", FORM, sizeof FORM - 1); return; }

    const int files = !strncmp(r->path, AIR_FILES, sizeof AIR_FILES - 1);
    if (!files && strcmp(r->path, "/")) { not_found(a, r->head); return; }
    const int folder = air_path_folder(site->folder);
    if (folder < 0) { unreadable(a, r->head); return; }
    if (files) download(a, r, site, folder);
    else {
        size_t len = 0;
        char *list = air_list_page(folder, site->code, site->busy(site->ctx, folder), TG_AIRDROP_LIST_MAX, &len);
        if (!list) unreadable(a, r->head);
        else {
            page(a, r->head, "200 OK", list, len);
            a->owned = list;
        }
    }
    close(folder);
}

void air_answer_drop(air_answer *a) {
    if (a->file >= 0) close(a->file);
    free(a->owned);
    memset(a, 0, sizeof *a);
    a->file = -1;
}
