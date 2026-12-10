// The feedback sounds (the twin of the Godot host's FeedbackSounds): PCM rendered by the .NET side with the same
// synthesis, played through WebAudio at -14 dB, at most once per cue every 60 ms, six voices.

const MIX_RATE = 22050;
const VOLUME = 10 ** (-14 / 20);
const VOICES = 6;

export class Sounds {
  constructor(rendered) {
    this.rendered = rendered;
    this.buffers = null;
    this.context = null;
    this.last = new Map();
    this.playing = [];
    this.history = [];
  }

  // Browsers start audio only after a user gesture; the page calls this on the first key or click.
  unlock() {
    if (this.context) {
      if (this.context.state === 'suspended') this.context.resume();
      return;
    }
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    this.context = new AudioContext();
    this.gain = this.context.createGain();
    this.gain.gain.value = VOLUME;
    this.gain.connect(this.context.destination);
    this.buffers = {};
    for (const [cue, base64] of Object.entries(this.rendered)) {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const pcm = new Int16Array(bytes.buffer);
      const buffer = this.context.createBuffer(1, pcm.length, MIX_RATE);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < pcm.length; i++) data[i] = pcm[i] / 32767;
      this.buffers[cue] = buffer;
    }
  }

  play(cue) {
    const now = performance.now();
    if (now - (this.last.get(cue) ?? -1e9) < 60) return;
    this.last.set(cue, now);
    this.history.push(cue);
    if (this.history.length > 256) this.history.shift();
    if (!this.context || !this.buffers?.[cue]) return;
    this.playing = this.playing.filter((s) => s.ending > now);
    if (this.playing.length >= VOICES) {
      const oldest = this.playing.shift();
      try { oldest.source.stop(); } catch { /* already stopped */ }
    }
    const source = this.context.createBufferSource();
    source.buffer = this.buffers[cue];
    source.connect(this.gain);
    source.start();
    this.playing.push({ source, ending: now + this.buffers[cue].duration * 1000 });
  }
}
