// =========================================================================
// ПРОЦЕДУРНЫЙ ЗВУКОВОЙ ДВИЖОК (Web Audio API)
// =========================================================================
class SoundFX {
  constructor() {
    this.ctx = null;
    this.enabled = true;
  }
  init() {
    if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }
  playTone(freq, type, duration, vol = 0.14, slideFreq = null) {
    if (!this.enabled) return;
    this.init();
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
    if (slideFreq) osc.frequency.exponentialRampToValueAtTime(slideFreq, this.ctx.currentTime + duration);
    gain.gain.setValueAtTime(vol, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(this.ctx.currentTime + duration);
  }
  playNoise(duration, vol = 0.15, filterFreq = 1000) {
    if (!this.enabled) return;
    this.init();
    const bufferSize = this.ctx.sampleRate * duration;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = filterFreq;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + duration);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    noise.start();
  }
  bowShoot() {
    this.playTone(330, 'triangle', 0.14, 0.16, 110);
    this.playNoise(0.11, 0.12, 2400);
  }
  ballistaFire() {
    this.playTone(120, 'sawtooth', 0.28, 0.25, 45);
    this.playNoise(0.24, 0.24, 650);
  }
  swordSwing() {
    this.playNoise(0.18, 0.2, 850);
    this.playTone(175, 'sine', 0.12, 0.1, 75);
  }
  swordHit() {
    this.playTone(480, 'sawtooth', 0.12, 0.15, 130);
    this.playNoise(0.1, 0.2, 1700);
  }
  shieldBlock() {
    this.playTone(155, 'square', 0.13, 0.2, 65);
    this.playTone(410, 'triangle', 0.08, 0.14, 210);
  }
  headshot() {
    this.playTone(880, 'sine', 0.09, 0.24, 1320);
    setTimeout(() => this.playTone(1320, 'triangle', 0.18, 0.24, 980), 60);
  }
  warCry() {
    this.playTone(146.8, 'sawtooth', 0.75, 0.25, 220);
    this.playTone(220, 'triangle', 0.75, 0.2, 293.6);
  }
  horn() {
    this.playTone(110, 'sawtooth', 1.15, 0.22, 146.8);
    this.playTone(165, 'sawtooth', 1.15, 0.14, 220);
  }
  build() {
    this.playTone(260, 'triangle', 0.1, 0.16, 390);
    setTimeout(() => this.playTone(390, 'triangle', 0.15, 0.16, 520), 90);
  }
  order() {
    this.playTone(420, 'triangle', 0.08, 0.12, 540);
  }
  rankUp() {
    this.playTone(440, 'triangle', 0.12, 0.18);
    setTimeout(() => this.playTone(554, 'triangle', 0.12, 0.18), 95);
    setTimeout(() => this.playTone(659, 'triangle', 0.24, 0.22), 190);
  }
  warDrum(accent = false) {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    this.playTone(accent ? 92 : 74, 'sine', accent ? 0.26 : 0.18, accent ? 0.11 : 0.065, 36);
    if (accent) this.playNoise(0.08, 0.045, 320);
  }
  explosion() {
    this.playTone(95, 'sawtooth', 0.45, 0.28, 28);
    this.playNoise(0.42, 0.28, 420);
  }
}

export const sfx = new SoundFX();

