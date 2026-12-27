// SPDX-License-Identifier: AGPL-3.0-or-later
#include <stdio.h>
#include <stdlib.h>

#include "setup/places.h"
#include "tg_airdrop_contract.h"
#include "tg_contract.h"

/* What tinkerglass tells a program; NULL when it is not told or empty. */
static const char *told(const char *env) {
    const char *v = getenv(env);
    return v && *v ? v : NULL;
}

/* Host tests point the program at a fake goggles tree; on the goggles the contract's values hold. */
static const char *place(const char *env, const char *dflt) {
#ifdef TG_HOST
    const char *v = told(env);
    if (v) return v;
#else
    (void)env;
#endif
    return dflt;
}

static int number(const char *env, int dflt) {
    const char *v = place(env, NULL);
    return v ? atoi(v) : dflt;
}

int air_places_find(air_places *out) {
    const char *root = told("TG_RUN_ROOT");
    *out = (air_places){
        .run = told("TG_RUN_DIR"), .settings = told("TG_CONFIG_FILE"), .proc = place("AIRDROP_PROC", TG_AIRDROP_PROC),
        .port = number("AIRDROP_PORT", TG_AIRDROP_PORT), .poll_ms = number("AIRDROP_POLL_MS", TG_AIRDROP_POLL_MS),
        .idle_ms = number("AIRDROP_IDLE_MS", TG_AIRDROP_IDLE_MS),
    };
    snprintf(out->link_state, sizeof out->link_state, "%s/%s/%s", root ? root : TG_PATH_RUN, TG_NETWORK_MOD, TG_AIRDROP_NETWORK_STATE_FILE);
    snprintf(out->folder, sizeof out->folder, "%s/%s", place("AIRDROP_CARD", TG_AIRDROP_CARD), TG_AIRDROP_FOLDER);
    return out->run ? 0 : -1;
}
