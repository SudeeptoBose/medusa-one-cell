// Every sound is synthesised. Nothing is downloaded.
const SCALE = [0, 3, 5, 7, 10, 12, 15, 17, 19, 22, 24]
const hz = (n) => 110 * Math.pow(2, n / 12)

export class Sound {
  constructor() { this.muted = false }

  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return }
    const C = window.AudioContext || window.webkitAudioContext
    if (!C) return
    const c = (this.ctx = new C())
    this.master = c.createGain(); this.master.gain.value = this.muted ? 0 : 0.8
    const comp = c.createDynamicsCompressor()
    this.master.connect(comp); comp.connect(c.destination)
    this.out = comp

    // a long, dark reverb made from decaying noise
    const len = c.sampleRate * 3.6, ir = c.createBuffer(2, len, c.sampleRate)
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch); let lp = 0
      for (let i = 0; i < len; i++) { lp += (Math.random() * 2 - 1 - lp) * (0.5 * Math.pow(1 - i / len, 1.4) + 0.03); d[i] = lp * Math.pow(1 - i / len, 2.6) }
    }
    this.verb = c.createConvolver(); this.verb.buffer = ir
    const wet = c.createGain(); wet.gain.value = 0.9
    this.verb.connect(wet); wet.connect(this.master)

    // bed
    this.bedF = c.createBiquadFilter(); this.bedF.type = 'lowpass'; this.bedF.frequency.value = 170; this.bedF.Q.value = 1.5
    this.bed = c.createGain(); this.bed.gain.value = 0
    this.bed.gain.linearRampToValueAtTime(0.16, c.currentTime + 3)
    this.voices = [0, 7, 12, 15, 19].map((n, i) => {
      const o = c.createOscillator(), g = c.createGain()
      o.type = i < 2 ? 'sawtooth' : 'triangle'; o.frequency.value = hz(n - 12); o.detune.value = (i % 2 ? 1 : -1) * 6
      g.gain.value = i < 2 ? 0.5 : 0
      o.connect(g); g.connect(this.bedF); o.start()
      return g
    })
    this.bedF.connect(this.bed); this.bed.connect(this.master); this.bed.connect(this.verb)

    // breath that rises while the visitor holds
    const nb = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), nd = nb.getChannelData(0)
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1
    const ns = c.createBufferSource(); ns.buffer = nb; ns.loop = true
    this.breathF = c.createBiquadFilter(); this.breathF.type = 'bandpass'; this.breathF.Q.value = 3
    this.breath = c.createGain(); this.breath.gain.value = 0
    ns.connect(this.breathF); this.breathF.connect(this.breath); this.breath.connect(this.master); this.breath.connect(this.verb); ns.start()
    this.beat = 0
  }

  mute(m) { this.muted = m; if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.08) }

  tone(freq, at, dur, vol, type = 'sine', bend = 1) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain()
    o.type = type; o.frequency.setValueAtTime(freq * bend, at); o.frequency.exponentialRampToValueAtTime(freq, at + 0.06)
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + 0.008); g.gain.exponentialRampToValueAtTime(1e-4, at + dur)
    o.connect(g); g.connect(this.master); g.connect(this.verb); o.start(at); o.stop(at + dur + 0.05)
  }

  update(dt, effort, frac, sea) {
    if (!this.ctx) return
    const now = this.ctx.currentTime
    this.breathF.frequency.setTargetAtTime(240 + frac * 1500, now, 0.05)
    this.breath.gain.setTargetAtTime(effort * 0.05 * (1 - sea), now, 0.08)
    this.bedF.frequency.setTargetAtTime(170 + effort * 260 + sea * 620, now, 0.3)
    this.voices.forEach((g, i) => i > 1 && g.gain.setTargetAtTime(sea * 0.42, now, 0.8))
    // heartbeat, quicker under effort, gone at sea
    this.beat -= dt
    if (this.beat <= 0) {
      this.beat = 1.15 - effort * 0.5
      const v = 0.5 * (1 - sea)
      if (v > 0.03) { this.tone(46, now + 0.01, 0.28, v, 'sine', 2); this.tone(40, now + 0.24, 0.3, v * 0.7, 'sine', 2) }
    }
  }

  divide(k) {
    if (!this.ctx) return
    const now = this.ctx.currentTime, n = Math.min(14, 1 << k)
    this.tone(hz(SCALE[k] - 12), now, 1.6, 0.3, 'triangle', 1.5)
    for (let i = 0; i < n; i++) this.tone(hz(SCALE[(k + i * 2) % SCALE.length] + 12 + (i % 3 ? 12 : 0)), now + i * (0.3 / n) + Math.random() * 0.03, 0.5 + Math.random() * 0.5, 0.16 / Math.sqrt(n), 'sine', 1.7)
  }

  chord() {
    if (!this.ctx) return
    const now = this.ctx.currentTime
    ;[-12, 0, 7, 12, 15, 19, 24].forEach((n, i) => this.tone(hz(n), now + i * 0.07, 5, 0.11, i < 2 ? 'triangle' : 'sine'))
  }

  shimmer() {
    if (!this.ctx) return
    const now = this.ctx.currentTime
    ;[24, 31, 27, 36, 34, 39].forEach((n, i) => this.tone(hz(n), now + i * 0.055, 1.4, 0.055))
  }
}
