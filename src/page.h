/*
 * page.h — what the two pages (the code form and the list of recordings) and the answers share.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
#ifndef AIRDROP_PAGE_H
#define AIRDROP_PAGE_H

#define AIR_FILES "/f/"                  /* the recordings are below this path */
#define AIR_PAUSED "Recording in progress: downloads are paused."

/* the beginning of a page, up to and including its heading */
#define AIR_PAGE_HEAD \
    "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\">" \
    "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>AirDrop</title><style>" \
    "body{font:16px/1.4 system-ui,sans-serif;margin:24px auto;max-width:760px;padding:0 16px;color:#16211f;background:#f4f7f6}" \
    "h1{font-size:22px}table{width:100%;border-collapse:collapse}" \
    "td{padding:8px 6px;border-top:1px solid #d5dedb;overflow-wrap:anywhere}td+td{white-space:nowrap;color:#5b6b67;text-align:right}" \
    "a{color:#0f6b5c}.note{padding:10px 12px;border-radius:8px;background:#fff3d6;color:#6b4a00}" \
    "input,button{font:inherit;padding:8px 10px;margin:4px 0}input{text-transform:uppercase;letter-spacing:.08em}" \
    "</style></head><body><h1>AirDrop</h1>\n"
#define AIR_PAGE_END "</body></html>\n"

#endif
