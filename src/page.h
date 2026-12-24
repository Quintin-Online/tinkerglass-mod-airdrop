/*
 * page.h — what the two pages (the code form and the list of recordings) and the answers share.
 * The look is that of tinkerglass's web app: the colours are its tokens (host/web/src/app.css; a test
 * keeps them equal), light or dark as the browser asks. No scripts, no pictures, nothing loaded.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
#ifndef AIRDROP_PAGE_H
#define AIRDROP_PAGE_H

#define AIR_FILES "/f/"                  /* the recordings are below this path */
#define AIR_PAUSED "Recording in progress: downloads are paused."

#define AIR_COLOURS \
    ":root{color-scheme:light dark;--bg:#eef6f6;--surface:#ffffff;--ink:#0c1c1f;--muted:#476164;--line:#d3e5e5;" \
    "--line-strong:#b2cccd;--accent:#0a7266;--accent-2:#0b64a0;--accent-ink:#ffffff;--accent-soft:#d6f0ec;" \
    "--warn:#8a5300;--warn-soft:#fbf1de}" \
    "@media(prefers-color-scheme:dark){:root{--bg:#0c1416;--surface:#131e21;--ink:#e2ecec;--muted:#91a6a8;--line:#223539;" \
    "--line-strong:#35494d;--accent:#5fd4c4;--accent-2:#5ab4f0;--accent-ink:#062320;--accent-soft:#17353a;" \
    "--warn:#f2b74f;--warn-soft:#33270f}}"

/* A row is as wide as the card, its link covers it all; on a narrow screen size and date go below the name. */
#define AIR_STYLE \
    "*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);" \
    "font:15px/1.6 system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif}" \
    "main{max-width:860px;margin:0 auto;padding:36px 16px}" \
    ".eyebrow{margin:0;font-size:12px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:var(--accent)}" \
    "h1{margin:2px 0 20px;font-size:36px;line-height:1.15;font-weight:780;letter-spacing:-.03em}p{margin:0 0 14px}" \
    ".card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:22px}" \
    ".note{padding:12px 16px;border-radius:10px;background:var(--warn-soft);color:var(--warn)}" \
    "table,tbody{display:block}tr{display:flex;align-items:center;gap:4px 18px;position:relative;padding:12px 8px;border-top:1px solid var(--line)}" \
    "tr:first-child{border-top:0}tr:hover{background:var(--accent-soft)}td{padding:0;color:var(--muted);white-space:nowrap}" \
    "td:first-child{flex:1;min-width:0;white-space:normal;overflow-wrap:anywhere}" \
    "a{color:var(--ink);font-weight:620;text-decoration:none}a::before{content:'';position:absolute;inset:0}" \
    "tr::after{content:'Download';padding:5px 14px;border-radius:10px;font-weight:620;color:var(--accent-ink);" \
    "background:linear-gradient(120deg,var(--accent),var(--accent-2))}" \
    "form{display:flex;flex-wrap:wrap;gap:10px}input,button{font:inherit;min-height:46px;border-radius:10px;padding:8px 16px}" \
    "input{flex:1;min-width:0;color:var(--ink);background:var(--bg);border:1px solid var(--line-strong);text-transform:uppercase;letter-spacing:.08em}" \
    "button{border:0;font-weight:620;color:var(--accent-ink);background:linear-gradient(120deg,var(--accent),var(--accent-2));cursor:pointer}" \
    ":focus-visible{outline:2px solid var(--accent);outline-offset:2px}" \
    "@media(max-width:600px){tr{flex-wrap:wrap}td:first-child{flex:1 0 100%}td:last-child{flex:1}}"

/* the beginning of a page, up to and including its heading */
#define AIR_PAGE_HEAD \
    "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\">" \
    "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>AirDrop</title><style>" \
    AIR_COLOURS AIR_STYLE \
    "</style></head><body><main><p class=\"eyebrow\">tinkerglass</p><h1>AirDrop</h1><div class=\"card\">\n"
#define AIR_PAGE_END "</div></main></body></html>\n"

#endif
