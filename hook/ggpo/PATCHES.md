# GGPO (vendored)

Library sources of https://github.com/pond3r/ggpo, commit 7ddadef8546a7d99ff0b3530c6056bc8ee4b9c0a (2019-11-07),
MIT license (LICENSE). `src/lib/ggpo/*` plus `src/include/ggponet.h`; the Linux platform files and zlib headers are left out.

Changes for sc6-netplay (inside a game process an assertion must never end the process):
- `types.h`: `ASSERT` no longer calls `exit(0)`.
- `platform_windows.h`: `Platform::AssertFailed` calls `sc6_ggpo_assert(msg)` (defined by the host program) instead of a
  MessageBox; includes `<stdlib.h>` and `<mmsystem.h>` (timeGetTime; link winmm.lib).
- `ggponet.h`: the empty `local` struct in `GGPOPlayer` gets an `int unused` member so the header compiles as C (the
  union is sized by `remote`, so the layout is unchanged).
- `main.cpp`: `DllMain` only when built as a shared library (`GGPO_SHARED_LIB`); the static build seeds `rand` in
  `ggpo_start_session` instead (sc6hook.dll has its own DllMain).
- `log.cpp`: `Logv` no longer re-reads a consumed `va_list` (crashed the process when `ggpo.log=1`).
- `ggpo_get_last_frame` (ggponet.h, main.cpp, backend.h, p2p.*): newest frame whose input we have for a player
  (`_local_connect_status[queue].last_frame`), used to start both PCs on the same frame 0.
- `sync.cpp` `SetLastConfirmedFrame`: discards are clamped to the current frame count, so a host waiting at frame 0
  (start barrier) does not lose frame 0 inputs (assertion `requested_frame >= _inputs[_tail].frame`).
- `network/udp_proto.cpp` (pre-alpha review 2026-12): the opponent controls every datagram. `OnMsg` drops a datagram
  shorter than its header + payload; `OnInput` drops an Input message whose input size exceeds `GameInput`, whose start
  frame is above 2^24, or whose bit stream runs past `num_bits` or names a button past the input size (out-of-bounds
  read/write and a two-billion-frame queue pad before; `hook/test_ggpo_hostile.c`).
- `network/udp.cpp`, `udp.h`, `backends/p2p.*`, `main.cpp` (pre-alpha review 2026-12): the socket binds 127.0.0.1 only
  (its one peer is the bridge on this PC; a `ghost=` other than loopback no longer works) with SO_EXCLUSIVEADDRUSE
  instead of SO_REUSEADDR (which let it share a port another socket held). `Udp::Init` returns whether the port was
  bound, and `ggpo_start_session` fails with GGPO_ERRORCODE_GENERAL_FAILURE when it was not (the session used to start
  deaf and time out 30-150 s later; `hook/test_ggpo_bind.c`).
- Security review 2026-12-21 (opponent-triggered, reproduced under ASan with a Linux harness of the P2P backend):
  - `network/udp_proto.cpp` `SendInput`: a peer that sends inputs but never acknowledges ours grew `_pending_output`
    without end, and `SendPendingOutput` encoded all of it into one 4128-byte message (heap overflow after a few hundred
    frames). Past `MAX_PENDING_OUTPUT` (60) unacknowledged frames the peer is disconnected; `SendPendingOutput` also
    stops before the bit buffer would overflow (the rest goes next time), and its end check compares bits with bits.
  - `ring_buffer.h` `push`: a full ring drops the new item instead of counting past its size.
  - `backends/p2p.cpp` `DisconnectPlayerQueue` and `sync.cpp` `LoadFrame` / `AdjustSimulation`: a peer that left before
    its first input (one packet, or silence for the disconnect timeout during the intro) made GGPO load a saved state
    for frame -1 that does not exist, handing the hook a bad pointer (game crash). No rollback when nothing was received,
    and `LoadFrame` never calls `load_game_state` without a saved state.
  - `network/udp_proto.cpp` `OnInput` and `backends/p2p.cpp`: the first Input message must start within the first 16 frames
    (it starts at the peer's input delay, so never at 0 in a real match: `hook/test_ggpo_start.c`), and a peer
    more than `MAX_REMOTE_AHEAD` (64) frames ahead of us is disconnected. A far start frame or one message with
    thousands of frames ran the 128-frame input queue past its end (reads before the array).
- `ggpo_get_received_frame` (ggponet.h, main.cpp, backend.h, p2p.*, udp_proto.h): receives and reports the newest remote frame that
  is here, without acting on it (no rollback, no callback), so frame interpolation can draw instead of blocking in the fetch.
