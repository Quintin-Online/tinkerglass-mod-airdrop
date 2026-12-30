/*
 * busy.h — whether anything is writing to the SD card. Downloads are refused, and running ones
 * stopped, while a process has a file on the card open for writing (DJI's recorder, the Analog
 * mod retiming a clip, a firmware dump).
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
#ifndef AIRDROP_BUSY_H
#define AIRDROP_BUSY_H

#include <sys/types.h>

/* proc: the proc filesystem; card: the device number of the card's filesystem (st_dev). A file
 * counts as on the card when it is on that filesystem; a view of the card that is a filesystem
 * of its own (Android's sdcardfs or FUSE) would not be seen: not validated on the goggles.
 * 1: a writer; 0: none; -1: proc cannot be read. A process whose open files cannot be read, and
 * an open file on the card whose access mode cannot be read, count as writers. */
int air_busy(const char *proc, dev_t card);

#endif
