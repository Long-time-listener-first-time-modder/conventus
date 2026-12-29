// SPDX-License-Identifier: MIT
// CriWare .acb cue sheets: cue name -> the waveforms it plays (cue -> sequence -> track -> event "note on" -> synth ->
// waveform), and the memory AFS2 archive that holds them.
import { parseUtf } from './utf.js';
import { parseAfs2 } from './afs2.js';

const table = (head, name) => { const b = head[name]; return b && b.length ? parseUtf(b).rows : []; };
const u16s = b => Array.from({ length: Math.floor(b.length / 2) }, (_, i) => b.readUInt16BE(i * 2));

export function parseAcb(buf) {
  const head = parseUtf(buf).rows[0];
  const t = {
    names: table(head, 'CueNameTable'), cues: table(head, 'CueTable'), seqs: table(head, 'SequenceTable'),
    tracks: table(head, 'TrackTable'), events: table(head, head.TrackEventTable?.length ? 'TrackEventTable' : 'EventTable'),
    synths: table(head, 'SynthTable'), waves: table(head, 'WaveformTable'),
  };
  const awb = head.AwbFile?.length ? parseAfs2(head.AwbFile) : new Map();

  function waveformsOf(type, index, out, seen = new Set()) {
    const tag = type + ':' + index;
    if (seen.has(tag)) return out; seen.add(tag);
    if (type === 1) out.add(index);                                       // waveform
    else if (type === 2) {                                                // synth: (type, index) pairs
      const items = u16s(t.synths[index]?.ReferenceItems ?? Buffer.alloc(0));
      for (let i = 0; i + 1 < items.length; i += 2) waveformsOf(items[i], items[i + 1], out, seen);
    } else if (type === 3) {                                              // sequence: tracks -> event commands
      const s = t.seqs[index]; if (!s) return out;
      for (const ti of u16s(s.TrackIndex).slice(0, s.NumTracks ?? Infinity)) {
        const ev = t.tracks[ti]?.EventIndex; const cmd = ev == null || ev === 0xFFFF ? null : t.events[ev]?.Command;
        if (!cmd) continue;
        for (let p = 0; p + 3 <= cmd.length; ) {                         // TLV: u16 code, u8 size, data
          const code = cmd.readUInt16BE(p), size = cmd[p + 2];
          if ((code === 2000 || code === 2003) && size >= 4) waveformsOf(cmd.readUInt16BE(p + 3), cmd.readUInt16BE(p + 5), out, seen);
          p += 3 + size;
        }
      }
    }
    return out;
  }

  const cues = new Map();
  for (const n of t.names) {
    const cue = t.cues[n.CueIndex]; if (!cue) continue;
    const waves = [...waveformsOf(cue.ReferenceType, cue.ReferenceIndex, new Set())].map(i => {
      const w = t.waves[i] ?? {};
      return { index: i, awbId: w.MemoryAwbId ?? w.Id, encodeType: w.EncodeType, streaming: w.Streaming, data: awb.get(w.MemoryAwbId ?? w.Id) ?? null };
    });
    cues.set(n.CueName, waves);
  }
  return { cues, awb };
}
