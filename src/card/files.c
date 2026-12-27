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

#include "card/files.h"
#include "card/path.h"
#include "tg_airdrop_contract.h"

static int add(air_files *f, const char *rel, const struct stat *st) {
    if (f->n == f->cap) {
        const size_t cap = f->cap ? f->cap * 2 : 256;
        air_file **grown = realloc(f->v, cap * sizeof *grown);
        if (!grown) return -1;
        f->v = grown;
        f->cap = cap;
    }
    air_file *e = malloc(sizeof *e + strlen(rel) + 1);
    if (!e) return -1;
    e->size = (uint64_t)st->st_size;
    e->when = st->st_mtime;
    strcpy(e->rel, rel);
    f->v[f->n++] = e;
    return 0;
}

static int walk(air_files *f, int fd, const char *prefix, int level);

/* one name in the folder d. 0, or -1 as walk */
static int take(air_files *f, DIR *d, const char *name, const char *prefix, int level) {
    char rel[TG_AIRDROP_PATH_MAX];
    struct stat st;
    if (!air_path_part_ok(name, strlen(name))) return 0;            /* not served: not offered */
    if (snprintf(rel, sizeof rel, "%s%s", prefix, name) >= (int)sizeof rel - 1) return 0;
    if (fstatat(dirfd(d), name, &st, AT_SYMLINK_NOFOLLOW) < 0) return 0;
    if (S_ISREG(st.st_mode)) return air_path_fits(rel) ? add(f, rel, &st) : 0;
    if (!S_ISDIR(st.st_mode) || level >= TG_AIRDROP_LEVELS) return 0;
    const int sub = openat(dirfd(d), name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    if (sub < 0) return 0;
    strcat(rel, "/");
    return walk(f, sub, rel, level + 1);
}

/* fd: an open folder, closed here. prefix: its path below the served folder ("" or "a/b/"). 0, or -1: it
 * cannot be read, or no memory */
static int walk(air_files *f, int fd, const char *prefix, int level) {
    DIR *d = fdopendir(fd);
    if (!d) { close(fd); return -1; }
    int failed = 0;
    while (!failed) {
        errno = 0;                           /* tells the end from a failure (readdir(3)) */
        const struct dirent *e = readdir(d);
        if (!e) {
            failed = errno && errno != ENOENT;       /* ENOENT: the folder was removed meanwhile */
            break;
        }
        failed = take(f, d, e->d_name, prefix, level) < 0;
    }
    closedir(d);
    return failed ? -1 : 0;
}

/* newest first; the same second in name order */
static int newest_first(const void *a, const void *b) {
    const air_file *x = *(air_file *const *)a, *y = *(air_file *const *)b;
    if (x->when != y->when) return x->when > y->when ? -1 : 1;
    return strcmp(x->rel, y->rel);
}

int air_files_find(int folder, air_files *out) {
    *out = (air_files){ 0 };
    const int fd = openat(folder, ".", O_RDONLY | O_DIRECTORY | O_CLOEXEC);
    if (fd < 0 || walk(out, fd, "", 0) < 0) return -1;
    if (out->n) qsort(out->v, out->n, sizeof *out->v, newest_first);     /* qsort must not be given NULL */
    return 0;
}

void air_files_free(air_files *f) {
    for (size_t i = 0; i < f->n; i++) free(f->v[i]);
    free(f->v);
    *f = (air_files){ 0 };
}
