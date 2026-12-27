// SPDX-License-Identifier: AGPL-3.0-or-later
#include <stdlib.h>
#include <time.h>

#include "card/path.h"
#include "page/page.h"
#include "page/style.h"
#include "page/text.h"
#include "setup/code.h"

/* up to and including the heading */
#define HEAD \
    "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\">" \
    "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>AirDrop</title><style>" \
    AIR_COLOURS AIR_STYLE \
    "</style></head><body><main><p class=\"eyebrow\">tinkerglass</p><h1>AirDrop</h1><div class=\"card\">\n"
#define END "</div></main></body></html>\n"

const char air_page_form[] =
    HEAD "<p>Enter the code shown on the goggles (Mods, AirDrop), or your own passphrase if you set one.</p>"
    "<form method=\"get\" action=\"/\"><input name=\"" AIR_CODE_KEY "\" autocomplete=\"off\" autocapitalize=\"characters\" "
    "required autofocus aria-label=\"Code\"> <button>Open</button></form>" END;

static void add_size(air_text *t, uint64_t n) {
    if (n < 1000) air_text_addf(t, "%llu B", (unsigned long long)n);
    else if (n < 1000000) air_text_addf(t, "%.1f kB", (double)n / 1e3);
    else if (n < 1000000000) air_text_addf(t, "%.1f MB", (double)n / 1e6);
    else air_text_addf(t, "%.2f GB", (double)n / 1e9);
}

static void add_date(air_text *t, time_t when) {
    char date[32];
    struct tm tm;
    if (localtime_r(&when, &tm) && strftime(date, sizeof date, "%Y-%m-%d %H:%M", &tm)) air_text_add(t, date);
}

static void add_row(air_text *t, const air_file *f, const char *code) {
    air_text_add(t, "<tr><td><a href=\"" AIR_FILES);
    air_text_url(t, f->rel);
    air_text_addf(t, "?" AIR_CODE_KEY "=%s\" download>", code);
    air_text_html(t, f->rel);
    air_text_add(t, "</a></td><td>");
    add_size(t, f->size);
    air_text_add(t, "</td><td>");
    add_date(t, f->when);
    air_text_add(t, "</td></tr>\n");
}

char *air_page_list(const air_files *files, const char *code, int paused, size_t max, size_t *len) {
    const size_t shown = files->n < max ? files->n : max;
    air_text t = { 0 };
    air_text_add(&t, HEAD);
    if (paused) air_text_add(&t, "<p class=\"note\">" AIR_PAUSED "</p>\n");
    if (!files->n) air_text_add(&t, "<p>No recordings on the card.</p>\n");
    if (shown < files->n) air_text_addf(&t, "<p class=\"note\">Only the newest %zu files are shown.</p>\n", shown);
    if (shown) air_text_add(&t, "<table>\n");
    for (size_t i = 0; i < shown; i++) add_row(&t, files->v[i], code);
    if (shown) air_text_add(&t, "</table>\n");
    air_text_add(&t, END);
    if (t.failed) { free(t.s); return NULL; }
    *len = t.n;
    return t.s;
}
