import * as THREE from 'three';
import { mulberry32 } from './util.js';

// All textures are generated procedurally on canvases (no image files needed)
const cache = {};
function canvas(w, h = w) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function tex(c, srgb = true, repeat = true) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}
function grime(g, w, h, r, amt, color = '0,0,0') {
  for (let i = 0; i < amt; i++) {
    const x = r() * w, y = r() * h, rad = 4 + r() * 40;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, `rgba(${color},${0.08 + r() * 0.12})`); gr.addColorStop(1, `rgba(${color},0)`);
    g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
}
function scratches(g, w, h, r, n, alpha = .25, light = true) {
  for (let i = 0; i < n; i++) {
    const x = r() * w, y = r() * h, len = 3 + r() * 30, a = r() * Math.PI;
    g.strokeStyle = light ? `rgba(200,205,210,${alpha * r()})` : `rgba(0,0,0,${alpha * r()})`;
    g.lineWidth = r() < .8 ? 1 : 2;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len); g.stroke();
  }
}

export function hullPanel() {
  if (cache.hull) return cache.hull;
  const S = 512, c = canvas(S), g = c.getContext('2d'), r = mulberry32(7);
  const b = canvas(S), gb = b.getContext('2d');
  g.fillStyle = '#2a3133'; g.fillRect(0, 0, S, S);
  gb.fillStyle = '#808080'; gb.fillRect(0, 0, S, S);
  const cells = [[0, 0, 256, 256], [256, 0, 256, 128], [256, 128, 128, 128], [384, 128, 128, 128], [0, 256, 128, 256], [128, 256, 384, 192], [128, 448, 384, 64]];
  cells.forEach(([x, y, w, h], i) => {
    const l = 30 + r() * 14;
    g.fillStyle = `rgb(${l},${l + 6},${l + 9})`; g.fillRect(x + 3, y + 3, w - 6, h - 6);
    g.strokeStyle = '#0b0e0f'; g.lineWidth = 4; g.strokeRect(x + 2, y + 2, w - 4, h - 4);
    g.strokeStyle = 'rgba(160,190,195,.12)'; g.lineWidth = 1; g.strokeRect(x + 6, y + 6, w - 12, h - 12);
    gb.fillStyle = '#9a9a9a'; gb.fillRect(x + 4, y + 4, w - 8, h - 8);
    gb.strokeStyle = '#202020'; gb.lineWidth = 5; gb.strokeRect(x + 2, y + 2, w - 4, h - 4);
    // rivets
    g.fillStyle = '#5d676a'; gb.fillStyle = '#e0e0e0';
    [[x + 10, y + 10], [x + w - 10, y + 10], [x + 10, y + h - 10], [x + w - 10, y + h - 10]].forEach(([px, py]) => {
      g.beginPath(); g.arc(px, py, 3, 0, 7); g.fill(); gb.beginPath(); gb.arc(px, py, 3, 0, 7); gb.fill();
    });
    if (i === 1 || i === 6) { // hazard stripes
      g.save(); g.beginPath(); g.rect(x + 8, y + h * .35, w - 16, h * .3); g.clip();
      for (let s = -h; s < w + h; s += 22) { g.fillStyle = '#b8641c'; g.beginPath(); g.moveTo(x + s, y + h); g.lineTo(x + s + 11, y + h); g.lineTo(x + s + 11 + h, y); g.lineTo(x + s + h, y); g.fill(); }
      g.restore();
    }
    if (i === 2 || i === 4) { // vent slots
      for (let s = 0; s < 7; s++) { g.fillStyle = '#07090a'; g.fillRect(x + 18, y + 20 + s * (h - 40) / 7, w - 36, 5); gb.fillStyle = '#101010'; gb.fillRect(x + 18, y + 20 + s * (h - 40) / 7, w - 36, 5); }
    }
    if (i === 5) { g.fillStyle = 'rgba(190,220,220,.35)'; g.font = 'bold 22px monospace'; g.fillText('SECTOR 7-' + String.fromCharCode(65 + Math.floor(r() * 6)), x + 24, y + 48); g.font = '12px monospace'; g.fillText('PRESSURE HULL // DO NOT BREACH', x + 24, y + 70); }
  });
  grime(g, S, S, r, 160); scratches(g, S, S, r, 260, .18);
  // streaks downward
  for (let i = 0; i < 40; i++) { const x = r() * S; const gr = g.createLinearGradient(0, 0, 0, S); gr.addColorStop(0, 'rgba(20,12,4,0)'); gr.addColorStop(r(), 'rgba(40,24,10,.2)'); gr.addColorStop(1, 'rgba(20,12,4,0)'); g.fillStyle = gr; g.fillRect(x, 0, 2 + r() * 4, S); }
  cache.hull = { map: tex(c), bump: tex(b, false) };
  return cache.hull;
}

export function floorGrate() {
  if (cache.floor) return cache.floor;
  const S = 512, c = canvas(S), g = c.getContext('2d'), r = mulberry32(11);
  g.fillStyle = '#1d2224'; g.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 16) for (let x = 0; x < S; x += 16) {
    g.fillStyle = (x / 16 + y / 16) % 2 ? '#2b3134' : '#262c2e'; g.fillRect(x + 1, y + 1, 14, 14);
    g.fillStyle = '#0a0c0d'; g.fillRect(x + 4, y + 4, 8, 8);
  }
  g.strokeStyle = '#0b0d0e'; g.lineWidth = 6; g.strokeRect(0, 0, S, S); g.strokeRect(S / 2, 0, 1, S);
  grime(g, S, S, r, 120); scratches(g, S, S, r, 300, .2);
  cache.floor = { map: tex(c) };
  return cache.floor;
}

export function scuffedBlack() {
  if (cache.black) return cache.black;
  const S = 512, c = canvas(S), g = c.getContext('2d'), r = mulberry32(23);
  const rc = canvas(S), gr = rc.getContext('2d');
  g.fillStyle = '#0d0e10'; g.fillRect(0, 0, S, S);
  gr.fillStyle = '#7f7f7f'; gr.fillRect(0, 0, S, S); // roughness (green channel used)
  for (let i = 0; i < 60; i++) { const x = r() * S, y = r() * S, w = 20 + r() * 120; g.fillStyle = `rgba(40,40,44,${.2 + r() * .3})`; g.fillRect(x, y, w, 2 + r() * 6); }
  scratches(g, S, S, r, 900, .35);
  scratches(gr, S, S, r, 600, .6, false);
  // edge wear patches (bare metal)
  for (let i = 0; i < 70; i++) { const x = r() * S, y = r() * S, rad = 2 + r() * 9; g.fillStyle = `rgba(120,118,112,${.25 + r() * .4})`; g.beginPath(); g.ellipse(x, y, rad, rad * (.3 + r()), r() * 3, 0, 7); g.fill(); }
  grime(g, S, S, r, 80, '30,20,10');
  cache.black = { map: tex(c), rough: tex(rc, false) };
  return cache.black;
}

export function robotMetal() {
  if (cache.robot) return cache.robot;
  const S = 512, c = canvas(S), g = c.getContext('2d'), r = mulberry32(31);
  // brushed steel
  g.fillStyle = '#7b8087'; g.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y++) { g.fillStyle = `rgba(${r() < .5 ? '255,255,255' : '0,0,0'},${r() * .06})`; g.fillRect(0, y, S, 1); }
  // panel seams
  g.strokeStyle = '#1b1d20'; g.lineWidth = 3;
  for (let i = 0; i < 6; i++) { g.strokeRect(r() * S * .7, r() * S * .7, 60 + r() * 160, 40 + r() * 120); }
  // hazard orange accents & serial
  g.fillStyle = '#d0641a'; g.fillRect(0, S * .78, S, S * .06);
  for (let s = 0; s < S; s += 30) { g.fillStyle = '#1b1b1b'; g.beginPath(); g.moveTo(s, S * .78); g.lineTo(s + 14, S * .78); g.lineTo(s + 4, S * .84); g.lineTo(s - 10, S * .84); g.fill(); }
  g.fillStyle = 'rgba(20,20,22,.85)'; g.font = 'bold 26px monospace'; g.fillText('HX-7 CYBERNETIC', 24, 60); g.font = '16px monospace'; g.fillText('S/N 0451-ECHO  // LOAD 380KG', 24, 86);
  // dark joints band
  g.fillStyle = '#2a2d31'; g.fillRect(0, S * .3, S, S * .08);
  for (let x = 0; x < S; x += 24) { g.fillStyle = '#4a4f55'; g.fillRect(x + 4, S * .3 + 6, 14, S * .08 - 12); }
  grime(g, S, S, r, 70); scratches(g, S, S, r, 500, .3);
  cache.robot = { map: tex(c) };
  return cache.robot;
}

export function boneTex() {
  if (cache.bone) return cache.bone;
  const S = 256, c = canvas(S), g = c.getContext('2d'), r = mulberry32(41);
  g.fillStyle = '#cbbd9c'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(${90 + r() * 60},${70 + r() * 40},${40},${r() * .12})`; g.fillRect(r() * S, r() * S, 1 + r() * 4, 1 + r() * 12); }
  grime(g, S, S, r, 60, '40,30,15');
  for (let i = 0; i < 30; i++) { g.strokeStyle = `rgba(60,40,20,${.2 + r() * .3})`; g.beginPath(); let x = r() * S, y = r() * S; g.moveTo(x, y); for (let k = 0; k < 5; k++) { x += (r() - .5) * 20; y += (r() - .5) * 20; g.lineTo(x, y); } g.stroke(); }
  cache.bone = { map: tex(c) };
  return cache.bone;
}

export function alienSkin() {
  if (cache.alien) return cache.alien;
  const S = 512, c = canvas(S), g = c.getContext('2d'), r = mulberry32(53);
  g.fillStyle = '#1a1c16'; g.fillRect(0, 0, S, S);
  // chitin plates
  for (let i = 0; i < 140; i++) {
    const x = r() * S, y = r() * S, rad = 10 + r() * 40;
    const gr = g.createRadialGradient(x - rad * .3, y - rad * .3, 0, x, y, rad);
    gr.addColorStop(0, `rgba(${70 + r() * 30},${70 + r() * 30},${60},.9)`); gr.addColorStop(.8, 'rgba(25,26,20,.8)'); gr.addColorStop(1, 'rgba(10,10,8,0)');
    g.fillStyle = gr; g.beginPath(); g.ellipse(x, y, rad, rad * (.5 + r() * .5), r() * 3, 0, 7); g.fill();
  }
  // sickly green veins
  for (let i = 0; i < 60; i++) {
    g.strokeStyle = `rgba(${80 + r() * 60},${180 + r() * 60},${40 + r() * 40},${.25 + r() * .4})`; g.lineWidth = .5 + r() * 2;
    g.beginPath(); let x = r() * S, y = r() * S; g.moveTo(x, y);
    for (let k = 0; k < 8; k++) { x += (r() - .5) * 50; y += (r() - .5) * 50; g.lineTo(x, y); } g.stroke();
  }
  // mechanical implants
  for (let i = 0; i < 20; i++) { const x = r() * S, y = r() * S; g.fillStyle = '#4b4f55'; g.fillRect(x, y, 10 + r() * 30, 4 + r() * 10); g.fillStyle = '#9cff5a'; g.fillRect(x + 2, y + 1, 2, 2); }
  const e = canvas(S), ge = e.getContext('2d');
  ge.drawImage(c, 0, 0); ge.globalCompositeOperation = 'source-over';
  const id = ge.getImageData(0, 0, S, S); const d = id.data;
  for (let i = 0; i < d.length; i += 4) { const gr = d[i + 1] - Math.max(d[i], d[i + 2]); const v = gr > 60 ? 255 : 0; d[i] = v * .4; d[i + 1] = v; d[i + 2] = v * .2; }
  ge.putImageData(id, 0, 0);
  cache.alien = { map: tex(c), emissive: tex(e) };
  return cache.alien;
}

export function gloveFabric() {
  if (cache.glove) return cache.glove;
  const S = 256, c = canvas(S), g = c.getContext('2d'), r = mulberry32(61);
  g.fillStyle = '#dcdcd4'; g.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 2) for (let x = 0; x < S; x += 2) { if (r() < .5) { g.fillStyle = `rgba(0,0,0,${r() * .05})`; g.fillRect(x, y, 2, 2); } }
  g.strokeStyle = 'rgba(80,80,70,.45)'; g.lineWidth = 2; g.setLineDash([4, 3]);
  for (let i = 0; i < 4; i++) { g.beginPath(); g.moveTo(0, i * 64 + 32); g.lineTo(S, i * 64 + 32); g.stroke(); }
  g.setLineDash([]);
  grime(g, S, S, r, 50, '60,50,30');
  cache.glove = { map: tex(c) };
  return cache.glove;
}

export function knifeTex() {
  if (cache.knife) return cache.knife;
  const S = 256, c = canvas(S), g = c.getContext('2d'), r = mulberry32(71);
  g.fillStyle = '#9aa1a8'; g.fillRect(0, 0, S, S);
  for (let x = 0; x < S; x++) { g.fillStyle = `rgba(255,255,255,${r() * .08})`; g.fillRect(x, 0, 1, S); }
  scratches(g, S, S, r, 200, .3, false);
  cache.knife = { map: tex(c) };
  return cache.knife;
}

export function splatTex() {
  if (cache.splat) return cache.splat;
  const S = 256, c = canvas(S), g = c.getContext('2d'), r = mulberry32(83);
  g.translate(S / 2, S / 2);
  for (let i = 0; i < 26; i++) {
    const a = r() * Math.PI * 2, d = r() * S * .32, rad = 10 + r() * 34;
    const x = Math.cos(a) * d, y = Math.sin(a) * d;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.7, 'rgba(255,255,255,.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, rad, 0, 7); g.fill();
  }
  for (let i = 0; i < 40; i++) { const a = r() * 7, d = S * (.3 + r() * .17); g.fillStyle = '#fff'; g.beginPath(); g.arc(Math.cos(a) * d, Math.sin(a) * d, 1 + r() * 5, 0, 7); g.fill(); }
  const t = tex(c, false, false);
  cache.splat = t; return t;
}

export function softDot() {
  if (cache.dot) return cache.dot;
  const S = 64, c = canvas(S), g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.35, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, S, S);
  cache.dot = tex(c, false, false); return cache.dot;
}

export function scorchTex() {
  if (cache.scorch) return cache.scorch;
  const S = 128, c = canvas(S), g = c.getContext('2d'), r = mulberry32(97);
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(0,0,0,.95)'); gr.addColorStop(.5, 'rgba(10,6,3,.7)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 20; i++) { g.strokeStyle = 'rgba(0,0,0,.5)'; g.beginPath(); g.moveTo(64, 64); const a = r() * 7; g.lineTo(64 + Math.cos(a) * 60, 64 + Math.sin(a) * 60); g.stroke(); }
  cache.scorch = tex(c, false, false); return cache.scorch;
}

// Text panel canvas helper
export function makePanel(w, h) {
  const c = canvas(w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return { canvas: c, ctx: c.getContext('2d'), tex: t };
}
