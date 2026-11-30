// Fully synthesized positional audio (WebAudio) — no sound files required
import * as THREE from 'three';

let ctx = null, master, sfxBus, ambBus, reverb, reverbSend, noiseBuf, listenerReady = false;
const _p = new THREE.Vector3(), _f = new THREE.Vector3(), _u = new THREE.Vector3();

export const Audio = {
  get ctx() { return ctx; },
  init() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain(); master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
    const lim = ctx.createDynamicsCompressor(); lim.threshold.value = -2; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.001; lim.release.value = 0.05;
    master.connect(comp); comp.connect(lim); lim.connect(ctx.destination);
    this.voices = 0; this.lastPlay = {};
    sfxBus = ctx.createGain(); sfxBus.connect(master);
    ambBus = ctx.createGain(); ambBus.gain.value = 0.55; ambBus.connect(master);
    // noise
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // metallic hull reverb impulse
    const len = ctx.sampleRate * 2.6, ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const b = ir.getChannelData(ch); for (let i = 0; i < len; i++) { const t = i / ctx.sampleRate; b[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2) * (1 + 0.4 * Math.sin(t * 900 + ch)); } }
    reverb = ctx.createConvolver(); reverb.buffer = ir;
    reverbSend = ctx.createGain(); reverbSend.gain.value = 0.32; reverbSend.connect(reverb); reverb.connect(master);
    // corridor slap-back echo
    this.echo = ctx.createDelay(1); this.echo.delayTime.value = 0.11; this.echoFb = ctx.createGain(); this.echoFb.gain.value = 0.25; this.echoOut = ctx.createGain(); this.echoOut.gain.value = 0;
    sfxBus.connect(this.echo); this.echo.connect(this.echoFb); this.echoFb.connect(this.echo); this.echo.connect(this.echoOut); this.echoOut.connect(master);
    listenerReady = true;
  },
  updateListener(cam) {
    if (!ctx) return;
    cam.getWorldPosition(_p); cam.getWorldDirection(_f); _u.set(0, 1, 0).applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion()));
    const L = ctx.listener, t = ctx.currentTime;
    if (L.positionX) {
      L.positionX.setTargetAtTime(_p.x, t, 0.02); L.positionY.setTargetAtTime(_p.y, t, 0.02); L.positionZ.setTargetAtTime(_p.z, t, 0.02);
      L.forwardX.setTargetAtTime(_f.x, t, 0.02); L.forwardY.setTargetAtTime(_f.y, t, 0.02); L.forwardZ.setTargetAtTime(_f.z, t, 0.02);
      L.upX.setTargetAtTime(_u.x, t, 0.02); L.upY.setTargetAtTime(_u.y, t, 0.02); L.upZ.setTargetAtTime(_u.z, t, 0.02);
    } else { L.setPosition(_p.x, _p.y, _p.z); L.setOrientation(_f.x, _f.y, _f.z, _u.x, _u.y, _u.z); }
  },
  // room acoustics: 'room' (big reverb) or 'corridor' (tight, slap-back echo)
  setSpace(kind) {
    if (!ctx || this.space === kind) return; this.space = kind; const t = ctx.currentTime;
    reverbSend.gain.setTargetAtTime(kind === 'corridor' ? 0.42 : 0.3, t, 0.4);
    this.echoOut.gain.setTargetAtTime(kind === 'corridor' ? 0.22 : 0.0, t, 0.4);
  },
  // output node: positional HRTF panner, muffled + extra reverb when a wall blocks the line of sight
  out(pos, vol = 1, rev = 1) {
    const g = ctx.createGain(); g.gain.value = vol;
    if (pos) {
      const p = ctx.createPanner(); p.distanceModel = 'inverse'; p.refDistance = 1.2; p.rolloffFactor = 1.3; p.maxDistance = 60;
      // full HRTF for nearby sounds; cheaper equal-power panning for distant ones (keeps the audio thread light)
      const lp0 = ctx.listener.positionX ? ctx.listener.positionX.value : 0, lz0 = ctx.listener.positionZ ? ctx.listener.positionZ.value : 0;
      p.panningModel = Math.hypot(pos.x - lp0, pos.z - lz0) < 14 ? 'HRTF' : 'equalpower';
      if (p.positionX) { p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z; } else p.setPosition(pos.x, pos.y, pos.z);
      const occ = this.occlude ? this.occlude(pos) : 0;
      if (occ > 0) { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 650 - occ * 250; lp.Q.value = 0.7; g.connect(lp); lp.connect(p); g.gain.value = vol * (1 - occ * 0.35); rev = (rev || 0.5) * 1.8; }
      else g.connect(p);
      p.connect(sfxBus);
      if (rev) { const s = ctx.createGain(); s.gain.value = rev; p.connect(s); s.connect(reverbSend); }
      g._panner = p;
    } else { g.connect(sfxBus); if (rev) { const s = ctx.createGain(); s.gain.value = rev * 0.5; g.connect(s); s.connect(reverbSend); } }
    return g;
  },
  noise(dest, t, dur, { type = 'bandpass', f = 1000, f2 = null, q = 1, vol = 1, attack = 0.005 } = {}) {
    f *= this.pitch || 1; if (f2) f2 *= this.pitch || 1; this._end = Math.max(this._end || 0, t + dur);
    const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
    const flt = ctx.createBiquadFilter(); flt.type = type; flt.frequency.setValueAtTime(f, t); flt.Q.value = q;
    if (f2) flt.frequency.exponentialRampToValueAtTime(Math.max(20, f2), t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    src.connect(flt); flt.connect(g); g.connect(dest);
    src.start(t, Math.random()); src.stop(t + dur + 0.05);
    return { src, flt, g };
  },
  tone(dest, t, dur, { type = 'sine', f = 440, f2 = null, vol = 0.5, attack = 0.004, curve = 'exp' } = {}) {
    f *= this.pitch || 1; if (f2) f2 *= this.pitch || 1; this._end = Math.max(this._end || 0, t + dur);
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(Math.max(10, f2), t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + attack);
    if (curve === 'exp') g.gain.exponentialRampToValueAtTime(0.0008, t + dur); else g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.05);
    return { o, g };
  },
  play(name, pos = null, opts = {}) {
    if (!ctx || !SFX[name]) return;
    const now = ctx.currentTime;
    // rate-limit identical sounds (swarms) and cap simultaneous voices
    const minGap = RATE[name] ?? 0.03;
    if (now - (this.lastPlay[name] || -1) < minGap) return;
    if (this.voices > 48 && !IMPORTANT.has(name)) return;
    this.lastPlay[name] = now;
    const out = this.out(pos, opts.vol ?? 1, opts.rev ?? 1);
    this.pitch = opts.pitch ?? (1 + (Math.random() - 0.5) * (opts.vary ?? 0.12)); this._end = now;
    try { SFX[name](now + (opts.delay || 0), out, opts); } catch (e) { console.warn(e); }
    this.pitch = 1;
    // release the whole node chain once the sound has finished (fixes node leak -> crackles / dropouts)
    const life = Math.max(0.2, this._end - now) + 1.0;
    this.voices++;
    setTimeout(() => { this.voices--; try { out.disconnect(); if (out._panner) out._panner.disconnect(); } catch (e) { } }, life * 1000);
  },
  loop(name, pos = null, vol = 1) {
    if (!ctx || !LOOPS[name]) return null;
    const out = this.out(pos, vol, 0.6);
    const h = LOOPS[name](out);
    h.out = out;
    h.setPos = (p) => { const pn = out._panner; if (pn && pn.positionX) { const t = ctx.currentTime; pn.positionX.setTargetAtTime(p.x, t, .05); pn.positionY.setTargetAtTime(p.y, t, .05); pn.positionZ.setTargetAtTime(p.z, t, .05); } };
    h.setVol = (v) => out.gain.setTargetAtTime(v, ctx.currentTime, 0.08);
    h.stop = () => { try { out.gain.setTargetAtTime(0, ctx.currentTime, 0.1); setTimeout(() => { h.nodes?.forEach(n => { try { n.stop(); } catch (e) { } }); out.disconnect(); if (out._panner) out._panner.disconnect(); }, 600); } catch (e) { } };
    return h;
  },
  startAmbience() {
    if (!ctx || this._amb) return;
    const t = ctx.currentTime;
    // deep hull drone
    const nodes = [];
    [38, 57, 76.3].forEach((f, i) => { const o = ctx.createOscillator(); o.type = i ? 'sine' : 'sawtooth'; o.frequency.value = f; const g = ctx.createGain(); g.gain.value = i ? 0.05 : 0.025; const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 160; o.connect(lp); lp.connect(g); g.connect(ambBus); o.start(t); nodes.push(o); });
    const air = ctx.createBufferSource(); air.buffer = noiseBuf; air.loop = true; const af = ctx.createBiquadFilter(); af.type = 'bandpass'; af.frequency.value = 420; af.Q.value = .6; const ag = ctx.createGain(); ag.gain.value = 0.05; air.connect(af); af.connect(ag); ag.connect(ambBus); air.start(); nodes.push(air);
    this._amb = { nodes };
    const creak = () => {
      if (!this._amb) return;
      const tt = ctx.currentTime, out = ctx.createGain(); out.gain.value = 0.35; out.connect(ambBus); const s = ctx.createGain(); s.gain.value = .8; out.connect(s); s.connect(reverbSend);
      const k = Math.random();
      if (k < .4) this.tone(out, tt, 2.2, { type: 'sawtooth', f: 60 + Math.random() * 40, f2: 35 + Math.random() * 30, vol: .12, attack: .4 });
      else if (k < .7) { for (let i = 0; i < 3; i++) this.noise(out, tt + i * .5, .6, { f: 2200 + Math.random() * 2000, q: 8, vol: .08 }); }
      else this.noise(out, tt, 1.4, { type: 'lowpass', f: 300, f2: 80, vol: .3, attack: .1 });
      setTimeout(() => { try { out.disconnect(); s.disconnect(); } catch (e) { } }, 3500);
      setTimeout(creak, 3500 + Math.random() * 9000);
    };
    setTimeout(creak, 2500);
  },
  stopAmbience() { if (this._amb) { this._amb.nodes.forEach(n => { try { n.stop(); } catch (e) { } }); this._amb = null; } },
};

const A = Audio;
const RATE = { skitter: 0.06, step: 0.05, stepGrate: 0.05, stepHollow: 0.05, stepWet: 0.05, stepCrate: 0.05, boneRattle: 0.12, growl: 0.4, screech: 0.15, squelch: 0.05, gibLand: 0.08, scrape: 0.05, tick: 0.08, snap: 0.03, coolTick: 0.05, ricochet: 0.08, thud: 0.06, plasmaHit: 0.04, sizzle: 0.25, skid: 0.15, spark: 0.06, hiss: 0.1, alarm: 1.5 };
const IMPORTANT = new Set(['plasma', 'hurt', 'clang', 'win', 'lose', 'ui', 'ready', 'overheat', 'ventReady', 'crack']);
const SFX = {
  ui(t, out) { A.tone(out, t, .09, { type: 'square', f: 1250, vol: .12 }); A.tone(out, t + .05, .08, { type: 'square', f: 1650, vol: .08 }); },
  uiDeny(t, out) { A.tone(out, t, .2, { type: 'square', f: 220, f2: 160, vol: .14 }); },
  ready(t, out) { [523, 659, 784, 1046].forEach((f, i) => A.tone(out, t + i * .09, .35, { type: 'triangle', f, vol: .16 })); },
  alarm(t, out) { for (let i = 0; i < 3; i++) A.tone(out, t + i * .6, .5, { type: 'sawtooth', f: 520, f2: 380, vol: .14, curve: 'lin' }); },
  airlock(t, out) { A.noise(out, t, 2.4, { type: 'lowpass', f: 2200, f2: 200, vol: .45, attack: .05 }); A.tone(out, t + .2, 1.2, { type: 'sine', f: 70, f2: 45, vol: .4 }); A.tone(out, t + 2.2, .3, { type: 'square', f: 180, vol: .2 }); },
  plasma(t, out) {
    A.tone(out, t, .28, { type: 'sawtooth', f: 1800, f2: 140, vol: .32 });
    A.tone(out, t, .2, { type: 'square', f: 900, f2: 90, vol: .18 });
    A.tone(out, t, .35, { type: 'sine', f: 120, f2: 38, vol: .6 });
    A.noise(out, t, .25, { type: 'highpass', f: 3000, vol: .25 });
  },
  smgZip(t, out) { A.tone(out, t, .07, { type: 'sawtooth', f: 3400, f2: 700, vol: .2 }); A.noise(out, t, .05, { type: 'highpass', f: 4500, vol: .35, attack: .001 }); A.tone(out, t, .09, { type: 'sine', f: 180, f2: 60, vol: .4 }); A.noise(out, t, .03, { type: 'bandpass', f: 1600, q: 2, vol: .3, attack: .001 }); },
  snap(t, out) { A.noise(out, t, .025, { type: 'highpass', f: 3000, vol: .55, attack: .0008 }); A.tone(out, t, .02, { type: 'square', f: 1800, f2: 900, vol: .08 }); },
  ricochet(t, out) { A.tone(out, t, .45, { type: 'sine', f: 3200 + Math.random() * 900, f2: 1100, vol: .16 }); A.noise(out, t, .06, { type: 'highpass', f: 4000, vol: .4 }); },
  coolTick(t, out) { A.tone(out, t, .02, { type: 'triangle', f: 3600 + Math.random() * 1500, vol: .06 }); },
  plasmaHit(t, out) { A.noise(out, t, .4, { type: 'lowpass', f: 2500, f2: 300, vol: .55 }); A.tone(out, t, .25, { type: 'sine', f: 300, f2: 60, vol: .3 }); },
  overheat(t, out) { A.tone(out, t, 1.1, { type: 'sawtooth', f: 300, f2: 1400, vol: .12 }); A.noise(out, t + .1, 2.5, { type: 'highpass', f: 2500, vol: .25, attack: .2 }); A.tone(out, t, .4, { type: 'square', f: 200, vol: .12 }); },
  ventReady(t, out) { A.tone(out, t, .12, { type: 'triangle', f: 880, vol: .2 }); A.tone(out, t + .12, .25, { type: 'triangle', f: 1320, vol: .2 }); A.tone(out, t, .8, { type: 'sine', f: 200, f2: 600, vol: .12, attack: .3 }); },
  dryFire(t, out) { A.noise(out, t, .05, { type: 'highpass', f: 5000, vol: .3 }); A.tone(out, t, .06, { type: 'square', f: 300, vol: .1 }); },
  skitter(t, out, o) { const n = o.n || 6; for (let i = 0; i < n; i++) A.noise(out, t + i * (0.035 + Math.random() * .03), .03, { type: 'bandpass', f: 3000 + Math.random() * 3000, q: 6, vol: .35 }); },
  screech(t, out) {
    const o = ctx.createOscillator(); o.type = 'sawtooth'; const m = ctx.createOscillator(); m.frequency.value = 55 + Math.random() * 30; const mg = ctx.createGain(); mg.gain.value = 600; m.connect(mg); mg.connect(o.frequency);
    o.frequency.setValueAtTime(1500 + Math.random() * 600, t); o.frequency.exponentialRampToValueAtTime(700, t + .6);
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.18, t + .03); g.gain.exponentialRampToValueAtTime(.001, t + .7);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2400; bp.Q.value = 1.5;
    o.connect(bp); bp.connect(g); g.connect(out); o.start(t); m.start(t); o.stop(t + .75); m.stop(t + .75);
    A.noise(out, t, .5, { type: 'highpass', f: 4000, vol: .12 });
  },
  hiss(t, out) { A.noise(out, t, .5, { type: 'highpass', f: 3500, vol: .35, attack: .05 }); },
  squelch(t, out, o) { const v = o.vol2 ?? 1; A.noise(out, t, .35, { type: 'lowpass', f: 900, f2: 120, vol: .7 * v }); A.tone(out, t, .2, { type: 'sine', f: 140, f2: 40, vol: .4 * v }); A.noise(out, t + .05, .25, { type: 'bandpass', f: 600, q: 4, vol: .3 * v }); },
  goo(t, out) { for (let i = 0; i < 4; i++) A.tone(out, t + i * .07, .12, { type: 'sine', f: 300 + Math.random() * 400, f2: 80, vol: .12 }); A.noise(out, t, .5, { type: 'lowpass', f: 600, vol: .2, attack: .05 }); },
  rip(t, out) { A.noise(out, t, .45, { type: 'bandpass', f: 1800, f2: 400, q: 2, vol: .8 }); A.noise(out, t + .02, .3, { type: 'lowpass', f: 700, vol: .6 }); A.tone(out, t, .3, { type: 'sawtooth', f: 160, f2: 60, vol: .15 }); SFX.goo(t + .1, out); },
  stretch(t, out) { A.noise(out, t, .5, { type: 'bandpass', f: 500, f2: 1400, q: 6, vol: .25, attack: .1 }); },
  slash(t, out) { A.noise(out, t, .22, { type: 'bandpass', f: 1200, f2: 4500, q: 1.5, vol: .35, attack: .03 }); },
  stab(t, out) { SFX.squelch(t, out, {}); A.noise(out, t, .08, { type: 'highpass', f: 4000, vol: .3 }); },
  clang(t, out) {
    [1, 2.76, 5.4, 8.93, 11.2].forEach((r, i) => A.tone(out, t, 1.4 / (i * .5 + 1), { type: 'sine', f: 420 * r, vol: .22 / (i + 1) }));
    A.noise(out, t, .15, { type: 'highpass', f: 3000, vol: .6 });
    for (let i = 0; i < 10; i++) A.noise(out, t + .05 + Math.random() * .4, .02, { type: 'highpass', f: 6000, vol: .25 });
  },
  boneRattle(t, out) { for (let i = 0; i < 7; i++) A.noise(out, t + i * (.05 + Math.random() * .06), .04, { type: 'bandpass', f: 900 + Math.random() * 1200, q: 8, vol: .3 }); },
  boneShatter(t, out) { for (let i = 0; i < 30; i++) A.noise(out, t + Math.random() * .7, .05, { type: 'bandpass', f: 700 + Math.random() * 2500, q: 6, vol: .35 }); A.noise(out, t, .6, { type: 'lowpass', f: 900, f2: 100, vol: .5 }); A.tone(out, t, .4, { type: 'sine', f: 90, f2: 30, vol: .5 }); },
  growl(t, out) {
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(70 + Math.random() * 20, t); o.frequency.linearRampToValueAtTime(48, t + 1.1);
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 500; f.Q.value = 3;
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.35, t + .15); g.gain.linearRampToValueAtTime(0, t + 1.2);
    o.connect(f); f.connect(g); g.connect(out); o.start(t); o.stop(t + 1.3);
    A.noise(out, t, 1.1, { type: 'bandpass', f: 700, q: 2, vol: .2, attack: .1 });
  },
  roar(t, out) { SFX.growl(t, out); A.tone(out, t, .9, { type: 'square', f: 110, f2: 60, vol: .12 }); },
  whoosh(t, out) { A.noise(out, t, .35, { type: 'bandpass', f: 400, f2: 1800, q: 1, vol: .45, attack: .08 }); },
  hit(t, out) { A.tone(out, t, .3, { type: 'sine', f: 120, f2: 50, vol: .7 }); A.noise(out, t, .2, { type: 'lowpass', f: 1500, vol: .5 }); },
  hurt(t, out) { A.tone(out, t, .4, { type: 'sawtooth', f: 180, f2: 90, vol: .2 }); A.noise(out, t, .25, { type: 'lowpass', f: 900, vol: .4 }); },
  grab(t, out) { A.noise(out, t, .08, { type: 'lowpass', f: 1200, vol: .35 }); A.tone(out, t, .06, { type: 'sine', f: 180, vol: .2 }); },
  holster(t, out) { A.noise(out, t, .06, { type: 'highpass', f: 2500, vol: .3 }); A.tone(out, t + .04, .08, { type: 'square', f: 420, vol: .08 }); },
  flip(t, out) { A.noise(out, t, .18, { type: 'bandpass', f: 2500, f2: 800, q: 2, vol: .25 }); A.tone(out, t + .16, .05, { type: 'square', f: 900, vol: .08 }); },
  step(t, out) { A.noise(out, t, .09, { type: 'lowpass', f: 600 + Math.random() * 300, vol: .35 }); A.tone(out, t, .12, { type: 'sine', f: 70 + Math.random() * 20, vol: .2 }); A.tone(out, t + .01, .05, { type: 'square', f: 1600 + Math.random() * 400, vol: .02 }); },
  crack(t, out) { for (let i = 0; i < 5; i++) A.noise(out, t + i * 0.008, .03, { type: 'highpass', f: 3500 + Math.random() * 2500, vol: .5 }); A.tone(out, t, .06, { type: 'square', f: 900, f2: 300, vol: .1 }); },
  crunch(t, out) { SFX.crack(t, out); A.noise(out, t + .02, .25, { type: 'lowpass', f: 1200, f2: 250, vol: .7 }); A.tone(out, t + .02, .18, { type: 'sine', f: 160, f2: 50, vol: .4 }); for (let i = 0; i < 4; i++) A.tone(out, t + .05 + i * .03, .07, { type: 'sine', f: 400 + Math.random() * 400, f2: 120, vol: .07 }); },
  sizzle(t, out) { A.noise(out, t, 1.6, { type: 'highpass', f: 4500, vol: .07, attack: .05 }); for (let i = 0; i < 6; i++) A.noise(out, t + Math.random() * 1.4, .02, { type: 'highpass', f: 6000, vol: .06 }); },
  sporePop(t, out) { A.noise(out, t, .5, { type: 'bandpass', f: 900, f2: 300, q: 1, vol: .7 }); A.tone(out, t, .12, { type: 'sine', f: 220, f2: 60, vol: .5 }); A.noise(out, t + .05, 1.0, { type: 'highpass', f: 3000, vol: .18, attack: .05 }); },
  emThump(t, out) { A.tone(out, t, .14, { type: 'sine', f: 95, f2: 40, vol: .7 }); A.tone(out, t, .05, { type: 'square', f: 2400, f2: 600, vol: .08 }); A.noise(out, t, .06, { type: 'bandpass', f: 1800, q: 3, vol: .3 }); },
  crackle(t, out) { for (let i = 0; i < 9; i++) A.noise(out, t + Math.random() * .25, .015, { type: 'highpass', f: 4000 + Math.random() * 4000, vol: .35 }); },
  steamHiss(t, out) { A.noise(out, t, 1.4, { type: 'highpass', f: 2500, f2: 5000, vol: .35, attack: .03 }); },
  pneumatic(t, out) { A.noise(out, t, .08, { type: 'lowpass', f: 600, vol: .7 }); A.tone(out, t, .08, { type: 'sine', f: 140, f2: 60, vol: .5 }); A.noise(out, t + .05, 1.2, { type: 'highpass', f: 2000, f2: 4500, vol: .45, attack: .02 }); },
  cauterize(t, out) { A.noise(out, t, .5, { type: 'highpass', f: 3000, vol: .3, attack: .01 }); A.noise(out, t, .2, { type: 'lowpass', f: 600, vol: .3 }); },
  tick(t, out) { A.tone(out, t, .03, { type: 'square', f: 2400, vol: .08 }); A.noise(out, t, .02, { type: 'highpass', f: 6000, vol: .15 }); },
  gripThud(t, out) { A.noise(out, t, .1, { type: 'lowpass', f: 700, vol: .45 }); A.tone(out, t, .12, { type: 'sine', f: 110, f2: 70, vol: .35 }); },
  clink(t, out) { [1, 2.7, 5.1].forEach((r, i) => A.tone(out, t, .35 / (i + 1), { type: 'sine', f: 1800 * r, vol: .12 / (i + 1) })); A.noise(out, t, .03, { type: 'highpass', f: 5000, vol: .3 }); },
  clank(t, out) { [1, 2.3, 4.2].forEach((r, i) => A.tone(out, t, .5 / (i + 1), { type: 'sine', f: 520 * r, vol: .16 / (i + 1) })); A.noise(out, t, .08, { type: 'lowpass', f: 1800, vol: .4 }); },
  scrape(t, out) { A.noise(out, t, .09, { type: 'bandpass', f: 2600 + Math.random() * 1500, q: 3, vol: .25 }); },
  stepGrate(t, out) { A.noise(out, t, .07, { type: 'lowpass', f: 900, vol: .35 }); for (let i = 0; i < 3; i++) A.tone(out, t + i * .012, .09, { type: 'square', f: 900 + Math.random() * 700, vol: .025 }); A.tone(out, t, .1, { type: 'sine', f: 85, vol: .2 }); },
  stepHollow(t, out) { A.noise(out, t, .09, { type: 'lowpass', f: 500, vol: .4 }); A.tone(out, t, .22, { type: 'sine', f: 62, f2: 48, vol: .35 }); [1, 2.4].forEach((r, i) => A.tone(out, t, .3, { type: 'sine', f: 240 * r, vol: .04 })); },
  stepWet(t, out) { A.noise(out, t, .14, { type: 'lowpass', f: 1400, f2: 300, vol: .45 }); for (let i = 0; i < 3; i++) A.tone(out, t + .03 + i * .04, .06, { type: 'sine', f: 500 + Math.random() * 500, f2: 150, vol: .06 }); },
  stepCrate(t, out) { A.noise(out, t, .1, { type: 'bandpass', f: 400, q: 1.5, vol: .5 }); A.tone(out, t, .18, { type: 'triangle', f: 140, f2: 90, vol: .25 }); },
  skid(t, out) { A.noise(out, t, .35, { type: 'bandpass', f: 3200, f2: 1500, q: 2, vol: .35 }); for (let i = 0; i < 6; i++) A.noise(out, t + Math.random() * .3, .02, { type: 'highpass', f: 5000, vol: .25 }); },
  gibLand(t, out) { A.noise(out, t, .12, { type: 'lowpass', f: 900, f2: 200, vol: .3 }); A.tone(out, t, .06, { type: 'sine', f: 300, f2: 90, vol: .08 }); },
  thud(t, out) { A.noise(out, t, .18, { type: 'lowpass', f: 400, vol: .5 }); A.tone(out, t, .15, { type: 'sine', f: 90, f2: 50, vol: .3 }); },
  spark(t, out) { for (let i = 0; i < 8; i++) A.noise(out, t + Math.random() * .25, .02, { type: 'highpass', f: 5000, vol: .3 }); },
  vent(t, out) { A.noise(out, t, .6, { type: 'lowpass', f: 1800, f2: 300, vol: .5 }); for (let i = 0; i < 4; i++) A.noise(out, t + i * .12, .05, { type: 'bandpass', f: 1200, q: 4, vol: .4 }); },
  heartbeat(t, out) { A.tone(out, t, .12, { type: 'sine', f: 55, vol: .8 }); A.tone(out, t + .22, .14, { type: 'sine', f: 48, vol: .6 }); },
  muffled(t, out) { A.noise(out, t, 1.2, { type: 'lowpass', f: 380, vol: .5, attack: .2 }); A.tone(out, t, 1.0, { type: 'sawtooth', f: 160, f2: 120, vol: .06, attack: .3 }); },
  win(t, out) { [392, 523, 659, 784].forEach((f, i) => A.tone(out, t + i * .22, 1.4, { type: 'triangle', f, vol: .16 })); },
  lose(t, out) { [392, 311, 233, 175].forEach((f, i) => A.tone(out, t + i * .3, 1.2, { type: 'sawtooth', f, vol: .1 })); },
  pickup(t, out) { A.tone(out, t, .15, { type: 'triangle', f: 660, f2: 990, vol: .15 }); },
};

const LOOPS = {
  skitterLoop(out) {
    let alive = true; const h = { nodes: [], rate: 1 };
    const tick = () => { if (!alive) return; const t = ctx.currentTime; A.noise(out, t, .025, { type: 'bandpass', f: 2500 + Math.random() * 3500, q: 7, vol: .3 }); setTimeout(tick, (25 + Math.random() * 55) / h.rate); };
    tick(); const st = h.stop; h.kill = () => { alive = false; }; return Object.assign(h, { nodes: [{ stop: () => { alive = false; } }] });
  },
  coilHum(out) {
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 110; const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 400;
    const g = ctx.createGain(); g.gain.value = .04; o.connect(f); f.connect(g); g.connect(out); o.start();
    return { nodes: [o], osc: o, flt: f };
  },
  plasmaHum(out) {
    const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(); o1.type = 'sawtooth'; o2.type = 'sine'; o1.frequency.value = 62; o2.frequency.value = 124;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 420; f.Q.value = 4;
    const g = ctx.createGain(); g.gain.value = 0.05; o1.connect(f); o2.connect(f); f.connect(g); g.connect(out); o1.start(); o2.start();
    return { nodes: [o1, o2], o1, o2, flt: f, g };
  },
  turbine(out) {
    const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(); o1.type = 'sawtooth'; o2.type = 'triangle'; o1.frequency.value = 90; o2.frequency.value = 181;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 600; f.Q.value = 2;
    const g = ctx.createGain(); g.gain.value = 0; o1.connect(f); o2.connect(f); f.connect(g); g.connect(out); o1.start(); o2.start();
    return { nodes: [o1, o2], o1, o2, flt: f, g };
  },
  heavyBreath(out) {
    let alive = true;
    const tick = () => { if (!alive) return; const t = ctx.currentTime; A.noise(out, t, .55, { type: 'bandpass', f: 900, q: .8, vol: .22, attack: .12 }); A.noise(out, t + .6, .5, { type: 'bandpass', f: 600, q: .8, vol: .16, attack: .1 }); A.tone(out, t, .4, { type: 'sawtooth', f: 140, f2: 110, vol: .015, attack: .1 }); setTimeout(tick, 1100); };
    tick(); return { nodes: [{ stop: () => { alive = false; } }] };
  },
  breathing(out) {
    let alive = true;
    const tick = () => { if (!alive) return; const t = ctx.currentTime; A.noise(out, t, 1.2, { type: 'bandpass', f: 600, q: 1, vol: .07, attack: .5 }); A.noise(out, t + 1.6, 1.4, { type: 'bandpass', f: 400, q: 1, vol: .05, attack: .5 }); setTimeout(tick, 4200); };
    tick(); return { nodes: [{ stop: () => { alive = false; } }] };
  },
};
