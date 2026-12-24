// made-up samples for the tests: nothing in here is anybody's audio. -> [{ name, wav (Buffer), type }]
const SR = 44100;
let s = 5;
const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
const noise = () => rnd() * 2 - 1;
function wav(x) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(x.length * 2, 40);
  x.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32000), 44 + i * 2));
  return b;
}
const make = (secs, fn) => wav(Float32Array.from({ length: Math.round(secs * SR) }, (_, i) => fn(i / SR)));
const kick = (t, f = 50) => (t < 0 ? 0 : Math.sin(2 * Math.PI * (f * t + 6 * (1 - Math.exp(-t * 30)))) * Math.exp(-t * 9));
const hat = (t) => (t < 0 ? 0 : noise() * Math.exp(-t * 60) * 0.5);
const NOTES = [['C', 261.63], ['D', 293.66], ['E', 329.63], ['F', 349.23], ['G', 392], ['A', 440], ['Bb', 466.16]];
const tone = (f, t) => [1, 2, 3, 4].reduce((a, k) => a + Math.sin(2 * Math.PI * f * k * t) / k ** 1.5, 0) * 0.35;
function sounds(n = 10) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const [key, f0] = NOTES[i % NOTES.length], f = f0 * (i < NOTES.length ? 1 : 2); // no two the same: the app shows equal files once
    out.push({ type: 'kick', name: `kick ${i + 1}.wav`, wav: make(0.5, (t) => kick(t, 42 + i * 3)) });
    out.push({ type: 'snare', name: `snare ${i + 1}.wav`, wav: make(0.4, (t) => (noise() * 0.6 + Math.sin(2 * Math.PI * (170 + i * 8) * t)) * Math.exp(-t * 18) * 0.7) });
    out.push({ type: 'hat', name: `hat ${i + 1}.wav`, wav: make(0.25, (t) => hat(t * (0.6 + i * 0.1))) });
    out.push({ type: 'bass', name: `bass ${key}${i + 1 > 7 ? ' b' : ''}.wav`, wav: make(0.9, (t) => tone(f / 4, t) * Math.exp(-t * 2)) });
    out.push({ type: 'keys', name: `keys ${key}${i + 1 > 7 ? ' b' : ''}.wav`, wav: make(0.9, (t) => tone(f, t) * Math.exp(-t * 3)) });
    const bpm = 90 + i * 5, beat = 60 / bpm;
    out.push({ type: 'keys', loop: true, bpm, name: `synth loop ${bpm}bpm ${key}m.wav`, wav: make(beat * 8, (t) => tone(f * [1, 1.189, 1.498, 1.189][Math.floor(t / beat) % 4], t) * Math.exp(-(t % beat) * 4) * 0.8) });
    out.push({ type: 'perc', loop: true, bpm, name: `drum loop ${bpm}bpm.wav`, wav: make(beat * 8, (t) => kick(t % beat) * 0.8 + hat(t % (beat / 2)) * 0.6) });
  }
  return out;
}
module.exports = { sounds, wav, SR };
