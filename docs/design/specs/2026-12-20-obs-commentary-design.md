# Commentary into OBS and into viewers' games - design

Date: 2026-12-20. Status: built on `feature/obs-commentary`, tests pass on Linux, not yet run in OBS or the real game.
Source: the owner's tournament spec (Claude Doc "Conventus tournament mode: community servers, spectating and
commentary", sections "Commentary voice", "Conventus OBS plugin", "Commentary in viewers' games", build phases 6 and 7).
Left out on purpose: the stream chat element, the prize pool panel, several Streams per tournament, TURN, the installer
option.

## What it does

1. A **Commentator** opens the tournament's new **Commentary** tab: microphone, level meter, Mute, open mic or push to
   talk (a key or a pad button), **Go on air**.
2. A **Stream Tech** presses **Receive commentary here** in the same tab, on the PC that runs OBS. Each commentator's
   voice comes to that launcher peer to peer (WebRTC; the lobby server only passes the signalling).
3. The **Conventus OBS plugin** (`obs-plugin/`) pairs once with a 6-digit code from that tab and gives OBS one audio
   source per commentator ("Conventus commentator", slot 1-8): own fader, filters, Sync Offset. Without the plugin, a
   Browser Source per commentator (`obs-voice.html`, "Control audio via OBS") does the same.
4. **Viewers** watching the set on stream in their game hear the commentators' mix beside the game sound, in step with
   their replay: on at 70 % by default, with a mute and a volume slider in the watch column. Players never get it.

## Parts and messages

| Part | Where | What |
|---|---|---|
| Receiving launcher | `tn.voice {id, on}` (rust-server `hub/tn_voice.rs`) | one Stream Tech per tournament: `voiceHost` (public), a voice key sent to them alone (`tn.voiceKey`); the newest to turn it on takes over; losing the Stream Tech role ends it |
| Signalling | `tn.rtc {id, to, kind, body}` | offer / answer / ice / bye, only Commentator <-> receiving Stream Tech; 16 KB a message, 60 per player per 10 s |
| Voice | WebRTC, Opus mono, up to 32 kbit/s, FEC | commentator's launcher -> Stream Tech's launcher, STUN (Google, Cloudflare), no TURN |
| Frame reports | WebRTC data channel `f` | `{m: matchId, f: frame}` from the commentator's bridge (`spec-frame`, every 250 ms) |
| Voices to OBS | launcher -> bridge: binary `'C','V',1,slot,u32 seq,int16[960]`; bridge -> plugin: TCP 127.0.0.1:7463 | `bridge/src/commentary.js` "The OBS link" |
| Mix to viewers | launcher: WebCodecs Opus 20 kbit/s, 20 ms frames, 5 per packet; bridge -> server: UDP `sp.au {matchId, playerId, key, f, a}` | server passes it on only for the set on stream, only to watchers whose `sp.sub` says `au:true`, never to a player of that game; 20 packets/s per game |
| Viewer timing | bridge `AuQueue` | each packet waits until the replay's frame (the mod's playhead, carried forward at most 20 frames) reaches its stamp; more than 45 frames late: dropped |
| Viewer playback | launcher (`ui/commentary.js`) | WebCodecs decode, Web Audio, gain = volume |

## Decisions where the spec was open

- **One receiving Stream Tech per tournament** (`voiceHost`), not "the Stream Tech of their Stream": today there is
  one `streamSet` per tournament, so one mix. Several Streams (`streamSets`, `commentatorOf`) stay a later phase.
- **The mix is stamped with the commentators' own replay frame**, reported over a data channel, not with the Stream
  Tech's game (a Stream Tech need not watch in game). The stamp is taken when an encoded frame comes out, from the
  freshest report (at most 2 s old). No report = no commentator watches the set: the mix then goes to OBS only.
- **Who listens by default**: plain viewers yes (70 %). Streams, Stream Techs and Commentators no: a Stream's or
  Stream Tech's game sound goes into OBS, which already has the voices, and a Commentator would hear themselves 2 s late.
  They can turn it on in the watch column for that watch.
- **Bandwidth**: Opus 20 kbit/s plus JSON and base64 is about 4.5 kB/s per listening viewer (the spec said ~4 kB/s).
  Muted viewers and launchers from before this change (no `au` in `sp.sub`) get nothing.
- **Plugin link**: plain TCP on 127.0.0.1:7463 (`SC6_OBS_PORT` moves it, on both sides), length-prefixed frames, PCM
  (no codec in the plugin). Pairing: a 6-digit code, 5 minutes, once, 5 wrong tries end it. Every later connection
  proves both ways with HMAC-SHA256 of the pairing secret, so the plugin only plays audio from the real launcher and the
  launcher only feeds a paired plugin. "Forget OBS pairings" in the tab unpairs every OBS.
- **Browser Source fallback** first-class too: `obs-voice.html?k=<page key>&slot=N` on the launcher's own port; the
  page key is in the same pairing file (`%LOCALAPPDATA%\SC6Netplay\stream\obs-pairing.json`). The page's socket
  (`/obs/voice`) never takes over the launcher window's connection.
- **Push to talk** works while the launcher window has focus (a browser page sees no keys or pads otherwise).
- **Fullscreen watch**: no mute on the game's chat widget yet (that is the game mod's drawing); the volume and mute are
  in the side-by-side watch column.

## Not built, or not checked

- Not run: OBS on Windows, the real game, two PCs, a real microphone, WebRTC across real routers, the launcher pages in
  a browser (no browser on the build machine).
- The plugin is compiled and run on Linux only (libobs 30.0.2, headless, under Xvfb): it paired with the real bridge
  and a commentator's voice came out of its source. The Windows build steps in `obs-plugin/README.md` are untested.
- No TURN relay: a commentator who can't reach the Stream Tech directly sees "Could not reach the Stream Tech's PC".
- No installer option for the plugin; Stream Techs copy it in by hand for now.
