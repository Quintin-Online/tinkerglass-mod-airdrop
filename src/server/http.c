// SPDX-License-Identifier: AGPL-3.0-or-later
#include <string.h>
#include <strings.h>

#include "server/http.h"
#include "setup/code.h"

/* where the header block ends (the index after its blank line), 0 if it has not ended. A bare
 * LF ends a line too, as RFC 9112, 2.2 lets a recipient accept. */
static size_t block_end(const char *b, size_t len) {
    for (size_t i = 0; i + 1 < len; i++) {
        if (b[i] != '\n') continue;
        if (b[i + 1] == '\n') return i + 2;
        if (i + 2 < len && b[i + 1] == '\r' && b[i + 2] == '\n') return i + 3;
    }
    return 0;
}

/* copies n bytes as a string if they fit, else leaves dst empty: a cut value would be another value */
static void keep(char *dst, size_t cap, const char *src, size_t n) {
    dst[0] = 0;
    if (n >= cap) return;
    memcpy(dst, src, n);
    dst[n] = 0;
}

/* the value of the parameter `name` in a query like "a=1&b=2" */
static void query_value(const char *s, size_t n, const char *name, char *out, size_t cap) {
    const size_t nl = strlen(name);
    for (size_t i = 0; i < n;) {
        size_t e = i;
        while (e < n && s[e] != '&') e++;
        if (e - i > nl && !memcmp(s + i, name, nl) && s[i + nl] == '=') {
            keep(out, cap, s + i + nl + 1, e - i - nl - 1);
            return;
        }
        i = e + 1;
    }
}

static int request_line(const char *l, size_t n, air_request *r, int *known) {
    size_t m = 0;
    while (m < n && l[m] >= 'A' && l[m] <= 'Z') m++;
    if (!m || m >= n || l[m] != ' ') return -1;
    const char *t = l + m + 1;
    size_t tn = 0;
    while (m + 1 + tn < n && t[tn] != ' ') tn++;
    const char *v = t + tn + 1;
    const size_t vn = m + 1 + tn < n ? n - (m + 1 + tn + 1) : 0;
    if (!tn || t[0] != '/' || vn != 8 || memcmp(v, "HTTP/1.", 7) || v[7] < '0' || v[7] > '9') return -1;
    const char *q = memchr(t, '?', tn);
    const size_t pn = q ? (size_t)(q - t) : tn;
    if (pn >= sizeof r->path) return -1;
    memcpy(r->path, t, pn);
    r->path[pn] = 0;
    if (q) query_value(q + 1, tn - pn - 1, AIR_CODE_KEY, r->code, sizeof r->code);
    r->head = m == 4 && !memcmp(l, "HEAD", 4);
    *known = r->head || (m == 3 && !memcmp(l, "GET", 3));
    return 0;
}

/* A header line; those this server does not use are passed over. */
static void header_line(const char *l, size_t n, air_request *r) {
    const char *colon = memchr(l, ':', n);
    if (!colon) return;
    const size_t name = (size_t)(colon - l);
    const char *v = colon + 1;
    size_t vn = n - name - 1;
    while (vn && (*v == ' ' || *v == '\t')) { v++; vn--; }
    while (vn && (v[vn - 1] == ' ' || v[vn - 1] == '\t')) vn--;
    if (name == 5 && !strncasecmp(l, "Range", 5)) keep(r->range, sizeof r->range, v, vn);
    if (name == 8 && !strncasecmp(l, "If-Range", 8)) {
        keep(r->if_range, sizeof r->if_range, v, vn);
        if (!r->if_range[0]) strcpy(r->if_range, "?");      /* too long: still a condition, one nothing meets */
    }
}

int air_http_parse(const char *buf, size_t len, size_t max, air_request *r) {
    const size_t end = block_end(buf, len);
    if (!end) return len >= max ? AIR_HTTP_LARGE : AIR_HTTP_MORE;
    memset(r, 0, sizeof *r);
    int known = 0, first = 1;
    for (size_t i = 0; i < end;) {
        size_t e = i;
        while (e < end && buf[e] != '\n') e++;
        size_t n = e - i;
        if (n && buf[i + n - 1] == '\r') n--;
        const char *l = buf + i;
        i = e + 1;
        if (first) {
            first = 0;
            if (request_line(l, n, r, &known) < 0) return AIR_HTTP_BAD;
            continue;
        }
        header_line(l, n, r);
    }
    if (first) return AIR_HTTP_BAD;
    return known ? AIR_HTTP_OK : AIR_HTTP_METHOD;
}

/* digits at *p into *v; 0 when there are none, -1 when the number does not fit */
static int number(const char **p, uint64_t *v) {
    const char *s = *p;
    uint64_t x = 0;
    while (*s >= '0' && *s <= '9') {
        const uint64_t d = (uint64_t)(*s - '0');
        if (x > (UINT64_MAX - d) / 10) return -1;
        x = x * 10 + d;
        s++;
    }
    const int any = s != *p;
    *p = s;
    *v = x;
    return any;
}

int air_http_range(const char *value, uint64_t size, uint64_t *from, uint64_t *to) {
    if (strncmp(value, "bytes=", 6)) return 0;
    const char *p = value + 6;
    uint64_t a = 0, b = 0;
    if (*p == '-') {                         /* the last b bytes */
        p++;
        if (number(&p, &b) != 1 || *p) return 0;
        if (!b || !size) return -1;
        *from = b < size ? size - b : 0;
        *to = size - 1;
        return 1;
    }
    if (number(&p, &a) != 1 || *p++ != '-') return 0;
    const int has_end = number(&p, &b);
    if (has_end < 0 || *p || (has_end && b < a)) return 0;
    if (a >= size) return -1;
    *from = a;
    *to = has_end && b < size ? b : size - 1;
    return 1;
}