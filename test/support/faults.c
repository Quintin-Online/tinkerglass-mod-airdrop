// Failures the host tests cannot cause from outside, linked in with ld's --wrap (unit.ts) and
// switched on by environment variables. SPDX-License-Identifier: AGPL-3.0-or-later
#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/sendfile.h>
#include <unistd.h>

ssize_t __real_sendfile(int out, int in, off_t *off, size_t n);
struct dirent *__real_readdir(DIR *d);
int __real_open(const char *path, int flags, ...);
int __real_poll(struct pollfd *p, nfds_t n, int ms);
void *__real_realloc(void *p, size_t n);
int __real_sigaction(int sig, const struct sigaction *act, struct sigaction *old);

static void wait_ms(const char *env) {
    const char *v = getenv(env);
    if (v) usleep((useconds_t)atoi(v) * 1000);
}

/* FAULT_SENDFILE_MS: a card this slow for each call */
ssize_t __wrap_sendfile(int out, int in, off_t *off, size_t n) {
    wait_ms("FAULT_SENDFILE_MS");
    return __real_sendfile(out, in, off, n);
}

/* FAULT_READDIR: the folder whose entries cannot be read */
struct dirent *__wrap_readdir(DIR *d) {
    const char *folder = getenv("FAULT_READDIR");
    char link[64], at[4096];
    if (folder) {
        snprintf(link, sizeof link, "/proc/self/fd/%d", dirfd(d));
        const ssize_t n = readlink(link, at, sizeof at - 1);
        if (n > 0 && (at[n] = 0, !strcmp(at, folder))) { errno = EIO; return NULL; }
    }
    return __real_readdir(d);
}

/* FAULT_OPEN: a path that cannot be opened. FAULT_FDINFO_CLOSES: a file removed when an fdinfo is
 * opened, as when the process closes that fd just then */
int __wrap_open(const char *path, int flags, ...) {
    const char *refused = getenv("FAULT_OPEN"), *closes = getenv("FAULT_FDINFO_CLOSES");
    va_list ap;
    va_start(ap, flags);
    const int mode = flags & O_CREAT ? va_arg(ap, int) : 0;
    va_end(ap);
    if (refused && !strcmp(path, refused)) { errno = EIO; return -1; }
    if (closes && strstr(path, "/fdinfo/")) unlink(closes);
    return __real_open(path, flags, mode);
}

/* FAULT_POLL: poll fails */
int __wrap_poll(struct pollfd *p, nfds_t n, int ms) {
    if (getenv("FAULT_POLL")) { errno = ENOMEM; return -1; }
    return __real_poll(p, n, ms);
}

/* FAULT_REALLOC_OVER: no memory for more bytes than that */
void *__wrap_realloc(void *p, size_t n) {
    const char *most = getenv("FAULT_REALLOC_OVER");
    if (most && n > strtoul(most, NULL, 10)) { errno = ENOMEM; return NULL; }
    return __real_realloc(p, n);
}

/* FAULT_SIGACTION_MS: time passes before a handler is installed */
int __wrap_sigaction(int sig, const struct sigaction *act, struct sigaction *old) {
    wait_ms("FAULT_SIGACTION_MS");
    return __real_sigaction(sig, act, old);
}
