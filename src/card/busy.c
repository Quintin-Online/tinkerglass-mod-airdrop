// SPDX-License-Identifier: AGPL-3.0-or-later
#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#include "card/busy.h"

static int all_digits(const char *s) {
    if (!*s) return 0;
    for (; *s; s++)
        if (*s < '0' || *s > '9') return 0;
    return 1;
}

/* The access mode of an open file, from the "flags:" line of its fdinfo (octal, as open(2) took
 * them: proc(5), /proc/pid/fdinfo). 1: open for writing; 0: read only; -1: cannot tell. */
static int writes(const char *proc, const char *pid, const char *fd) {
    char path[512], text[256];
    if (snprintf(path, sizeof path, "%s/%s/fdinfo/%s", proc, pid, fd) >= (int)sizeof path) return -1;
    const int f = open(path, O_RDONLY | O_CLOEXEC);
    if (f < 0) return -1;
    const ssize_t n = read(f, text, sizeof text - 1);
    close(f);
    if (n <= 0) return -1;
    text[n] = 0;
    const char *l = strstr(text, "flags:");
    if (!l || (l != text && l[-1] != '\n')) return -1;
    char *end;
    const unsigned long flags = strtoul(l + 6, &end, 8);
    if (end == l + 6) return -1;
    return (flags & O_ACCMODE) != O_RDONLY;
}

/* Whether one open file of a process is on the card and open for writing, or that cannot be told. */
static int fd_writes(const char *proc, const char *pid, int fds, const char *fd, dev_t card) {
    /* The process may close the file, or open another under the same number, between the two looks:
     * what cannot be read is looked at again before it counts. */
    for (int look = 0; look < 3; look++) {
        struct stat st;
        /* the entry is a link to the open file itself (proc(5), /proc/pid/fd): stat follows it */
        if (fstatat(fds, fd, &st, 0) < 0) return errno != ENOENT;       /* ENOENT: closed meanwhile */
        if (st.st_dev != card) return 0;
        const int w = writes(proc, pid, fd);
        if (w >= 0) return w;
    }
    return 1;
}

/* Whether a process has a file on the card open for writing, or that cannot be told. */
static int process_writes(const char *proc, const char *pid, dev_t card) {
    char path[512];
    if (snprintf(path, sizeof path, "%s/%s/fd", proc, pid) >= (int)sizeof path) return 1;
    DIR *fds = opendir(path);
    if (!fds) return errno != ENOENT;            /* gone meanwhile (ENOENT), else not ours to read */
    int busy = 0;
    while (!busy) {
        errno = 0;                               /* tells the end from a failure (readdir(3)) */
        const struct dirent *e = readdir(fds);
        if (!e) {
            busy = errno && errno != ENOENT;
            break;
        }
        if (all_digits(e->d_name)) busy = fd_writes(proc, pid, dirfd(fds), e->d_name, card);
    }
    closedir(fds);
    return busy;
}

int air_busy(const char *proc, dev_t card) {
    DIR *top = opendir(proc);
    if (!top) return -1;
    int busy = 0;
    while (!busy) {
        errno = 0;
        const struct dirent *p = readdir(top);
        if (!p) {
            if (errno) busy = -1;
            break;
        }
        if (all_digits(p->d_name)) busy = process_writes(proc, p->d_name, card);
    }
    closedir(top);
    return busy;
}
