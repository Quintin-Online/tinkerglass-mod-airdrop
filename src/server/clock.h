/*
 * clock.h — the time that only goes on, for how long something takes.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
#ifndef AIRDROP_CLOCK_H
#define AIRDROP_CLOCK_H

#include <stdint.h>
#include <time.h>

static inline int64_t air_now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (int64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
}

#endif
