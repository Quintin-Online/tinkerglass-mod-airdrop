/*
 * path.h — from the path a browser asks for to a file on the card. Nothing outside the served
 * folder is reachable: every part of the name is checked, and no symbolic link is followed.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
#ifndef AIRDROP_PATH_H
#define AIRDROP_PATH_H

#include <stddef.h>
#include <sys/stat.h>

#define AIR_FILES "/f/"     /* the recordings are asked for below this path */

/* Whether a name (n bytes, one part of a path) is listed and served: not empty, not hidden (which
 * also rules out "." and ".."), and without a slash, a backslash or a control character. */
int air_path_part_ok(const char *name, size_t n);

/* Whether a character of a path stands for itself in a link: unreserved ones and "/" (RFC 3986, 2.3); every
 * other byte is percent-encoded. */
int air_path_plain(char c);

/* Whether a link to the file rel is a path the server takes in a request. */
int air_path_fits(const char *rel);

/* enc: the percent-encoded name after "/f/". out: the decoded relative path ("100MEDIA/DJI_0001.MP4").
 * 0, or -1 for a name that is not served: a part air_path_part_ok refuses, more folders than the
 * contract's levels, a bad escape, an escaped slash, or too long for out. */
int air_path_decode(const char *enc, char *out, size_t n);

/* The card's folder of recordings, open: an fd, or -1 when there is none. A link in its place is
 * not followed. */
int air_path_folder(const char *folder);

/* Opens rel below rootfd for reading: the fd of a regular file with *st filled, or -1. A symbolic
 * link anywhere in rel is refused, also one that points back inside the folder. */
int air_path_open(int rootfd, const char *rel, struct stat *st);

#endif