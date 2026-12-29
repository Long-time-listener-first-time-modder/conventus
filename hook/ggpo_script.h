/* SPDX-License-Identifier: MIT */
/* ggpo_script.h - scripted test inputs for GGPO sessions (gtest=1), shared by sc6hook.dll and test_ggpo.exe so each
 * side can check that the inputs the game finally used equal what the other side sent.
 * Input for GGPO frame f of player side (1 or 2): a move from a fixed list, changing every 8 frames (pseudo-random per
 * 8-frame block), so the remote prediction ("same as last frame") is wrong about every 8 frames -> frequent rollbacks. */
#ifndef GGPO_SCRIPT_H
#define GGPO_SCRIPT_H
#include <stdint.h>
static uint16_t gg_script(int side, int f) {
    static const uint16_t moves[12] = { 0, 0x400, 0x800, 0x1, 0x2, 0x4, 0x8, 0x1004, 0x401, 0x802, 0x2000, 0x1000 };
    if (f < 0) return 0;
    uint32_t h = ((uint32_t)f / 8u) * 2654435761u ^ (uint32_t)side * 0x9E3779B9u;
    h ^= h >> 15; h *= 0x85EBCA6Bu; h ^= h >> 13;
    return moves[h % 12u];
}
#endif
