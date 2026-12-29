// SPDX-License-Identifier: MIT
// AudioWorklet for tournament commentary (ui/commentary.js): taps a voice or the commentary mix and posts it to the
// page in 20 ms blocks (960 samples at 48 kHz, mono Float32Array), with the block's peak for the level meter.
// Its output is silence: it is wired to the destination through nothing but itself so the graph keeps pulling it.
class ConventusTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(960);
    this.n = 0;
  }
  process(inputs) {
    const ch = inputs[0]?.[0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.buf[this.n++] = ch[i];
      if (this.n === 960) {
        let peak = 0;
        for (let k = 0; k < 960; k++) { const a = Math.abs(this.buf[k]); if (a > peak) peak = a; }
        this.port.postMessage({ pcm: this.buf, peak }, [this.buf.buffer]);
        this.buf = new Float32Array(960);
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('conventus-tap', ConventusTap);
