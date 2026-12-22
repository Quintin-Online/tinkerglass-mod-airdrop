// SPDX-License-Identifier: AGPL-3.0-or-later
#define _GNU_SOURCE
#include <fcntl.h>
#include <stdarg.h>
#include <stdio.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

#include "log.h"
#include "tg_quintin_airdrop_contract.h"

static const char *g_folder;
static int g_log = -1;

/* opens the log; one that is full is kept aside first */
static void reopen(void) {
    char p[512], kept[512];
    struct stat st;
    snprintf(p, sizeof p, "%s/%s", g_folder, TG_AIRDROP_LOG_FILE);
    if (g_log >= 0) close(g_log);
    if (stat(p, &st) == 0 && st.st_size >= TG_AIRDROP_LOG_MAX / 2) {
        snprintf(kept, sizeof kept, "%s/%s", g_folder, TG_AIRDROP_LOG_KEPT_FILE);
        rename(p, kept);
    }
    g_log = open(p, O_WRONLY | O_CREAT | O_APPEND | O_NOFOLLOW | O_CLOEXEC, 0644);
}

void air_log_open(const char *folder) {
    g_folder = folder;
    reopen();
}

void air_log(const char *fmt, ...) {
    char line[512], ts[16];
    struct stat st;
    const time_t t = time(NULL);
    struct tm tm;
    localtime_r(&t, &tm);
    strftime(ts, sizeof ts, "%H:%M:%S", &tm);
    int n = snprintf(line, sizeof line, "%s ", ts);
    va_list ap;
    va_start(ap, fmt);
    n += vsnprintf(line + n, sizeof line - (size_t)n - 1, fmt, ap);
    va_end(ap);
    if (n > (int)sizeof line - 2) n = (int)sizeof line - 2;
    line[n++] = '\n';
    if (g_log >= 0 && fstat(g_log, &st) == 0 && st.st_size >= TG_AIRDROP_LOG_MAX / 2) reopen();
    if (g_log < 0 || write(g_log, line, (size_t)n) != n) (void)!write(STDERR_FILENO, line, (size_t)n);
}
