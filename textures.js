import * as THREE from 'three';
import { mulberry32 } from './util.js';

// All textures are generated procedurally (colour + height -> normal maps + roughness maps).
const cache = {};
function canvas(w, h = w) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function tex(c, srgb = true, repeat = true) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
// grayscale height canvas -> tangent-space normal map
export function heightToNormal(hc, strength = 2.5) {
  const w = hc.width, h = hc.height, src = hc.getContext('2d').getImageData(0, 0, w, h).data;
  const out = canvas(w, h), og = out.getContext('2d'), id = og.createImageData(w, h), d = id.data;
  const H = (x, y) => src[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = (H(x + 1, y) - H(x - 1, y)) * strength, dy = (H(x, y + 1) - H(x, y - 1)) * strength;
    const nx = -dx, ny = dy, nz = 1, l = Math.hypot(nx, ny, nz), i = (y * w + x) * 4;
    d[i] = (nx / l * 0.5 + 0.5) * 255; d[i + 1] = (ny / l * 0.5 + 0.5) * 255; d[i + 2] = (nz / l * 0.5 + 0.5) * 255; d[i + 3] = 255;
  }
  og.putImageData(id, 0, 0);
  return tex(out, false);
}
function grime(g, w, h, r, amt, color = '0,0,0', maxR = 40) {
  for (let i = 0; i < amt; i++) {
    const x = r() * w, y = r() * h, rad = 4 + r() * maxR;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, `rgba(${color},${0.08 + r() * 0.14})`); gr.addColorStop(1, `rgba(${color},0)`);
    g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
}
function scratches(g, w, h, r, n, alpha = .25, col = '200,205,210') {
  for (let i = 0; i < n; i++) {
    const x = r() * w, y = r() * h, len = 3 + r() * 34, a = r() * Math.PI;
    g.strokeStyle = `rgba(${col},${alpha * r()})`; g.lineWidth = r() < .85 ? 1 : 2;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len); g.stroke();
  }
}
function noiseFill(g, w, h, r, amt, lo, hi) { for (let i = 0; i < amt; i++) { const v = lo + r() * (hi - lo); g.fillStyle = `rgba(${v},${v},${v},${0.15 + r() * 0.2})`; g.fillRect(r() * w, r() * h, 1 + r() * 3, 1 + r() * 3); } }

export function hullPanel() {
  if (cache.hull) return cache.hull;
  const S = 1024, c = canvas(S), g = c.getContext('2d'), r = mulberry32(7);
  const hc = canvas(S), gh = hc.getContext('2d'), rc = canvas(S), gr = rc.getContext('2d');
  g.fillStyle = '#272c2d'; g.fillRect(0, 0, S, S); gh.fillStyle = '#808080'; gh.fillRect(0, 0, S, S); gr.fillStyle = '#a0a0a0'; gr.fillRect(0, 0, S, S);
  const cells = [[0, 0, 512, 512], [512, 0, 512, 256], [512, 256, 256, 256], [768, 256, 256, 256], [0, 512, 256, 512], [256, 512, 768, 384], [256, 896, 768, 128]];
  cells.forEach(([x, y, w, h], i) => {
    const l = 30 + r() * 12;
    g.fillStyle = `rgb(${l},${l + 4},${l + 6})`; g.fillRect(x + 6, y + 6, w - 12, h - 12);
    // brushed metal streaks
    for (let k = 0; k < w * 0.6; k++) { g.fillStyle = `rgba(${r() < .5 ? '255,255,255' : '0,0,0'},${r() * .035})`; g.fillRect(x + 6, y + 6 + r() * (h - 12), w - 12, 1); }
    gh.fillStyle = '#b4b4b4'; gh.fillRect(x + 8, y + 8, w - 16, h - 16);
    gh.fillStyle = '#9a9a9a'; gh.fillRect(x + 18, y + 18, w - 36, h - 36);
    g.strokeStyle = '#090b0c'; g.lineWidth = 6; g.strokeRect(x + 3, y + 3, w - 6, h - 6);
    gh.strokeStyle = '#151515'; gh.lineWidth = 9; gh.strokeRect(x + 3, y + 3, w - 6, h - 6);
    g.strokeStyle = 'rgba(170,195,200,.14)'; g.lineWidth = 1.5; g.strokeRect(x + 10, y + 10, w - 20, h - 20);
    // rivets / bolts
    [[x + 18, y + 18], [x + w - 18, y + 18], [x + 18, y + h - 18], [x + w - 18, y + h - 18]].forEach(([px, py]) => {
      g.fillStyle = '#5a6366'; g.beginPath(); g.arc(px, py, 6, 0, 7); g.fill(); g.fillStyle = '#2a2f31'; g.fillRect(px - 4, py - 1, 8, 2);
      const hg = gh.createRadialGradient(px, py, 0, px, py, 7); hg.addColorStop(0, '#fff'); hg.addColorStop(1, '#9a9a9a'); gh.fillStyle = hg; gh.beginPath(); gh.arc(px, py, 7, 0, 7); gh.fill();
    });
    if (i === 1 || i === 6) {
      g.save(); g.beginPath(); g.rect(x + 16, y + h * .33, w - 32, h * .34); g.clip();
      for (let s = -h; s < w + h; s += 44) { g.fillStyle = '#a65b1c'; g.beginPath(); g.moveTo(x + s, y + h); g.lineTo(x + s + 22, y + h); g.lineTo(x + s + 22 + h, y); g.lineTo(x + s + h, y); g.fill(); }
      scratches(g, S, S, r, 120, .35, '30,20,10');
      g.restore();
    }
    if (i === 2 || i === 4) {
      for (let s = 0; s < 8; s++) { const yy = y + 36 + s * (h - 72) / 8; g.fillStyle = '#060707'; g.fillRect(x + 32, yy, w - 64, 10); gh.fillStyle = '#202020'; gh.fillRect(x + 32, yy, w - 64, 10); }
    }
    if (i === 5) { g.fillStyle = 'rgba(190,215,215,.32)'; g.font = 'bold 44px monospace'; g.fillText('SECTOR 7-' + String.fromCharCode(65 + Math.floor(r() * 6)), x + 48, y + 92); g.font = '24px monospace'; g.fillText('PRESSURE HULL // DO NOT BREACH', x + 48, y + 134); }
  });
  // wear: rust and grime, edge chipping, wet streaks
  grime(g, S, S, r, 260, '0,0,0', 60); grime(g, S, S, r, 80, '70,35,12', 50);
  scratches(g, S, S, r, 900, .2);
  for (let i = 0; i < 60; i++) { const x = r() * S, top = r() * S; const gg = g.createLinearGradient(0, top, 0, top + 300); gg.addColorStop(0, 'rgba(25,14,5,.25)'); gg.addColorStop(1, 'rgba(25,14,5,0)'); g.fillStyle = gg; g.fillRect(x, top, 2 + r() * 5, 300); gr.fillStyle = 'rgba(40,40,40,.4)'; gr.fillRect(x, top, 3, 300); }
  noiseFill(gh, S, S, r, 6000, 100, 160);
  scratches(gr, S, S, r, 700, .5, '60,60,60');
  cache.hull = { map: tex(c), normal: heightToNormal(hc, 3), rough: tex(rc, false) };
  return cache.hull;
}

export function floorGrate() {
  if (cache.floor) return cache.floor;
  const S = 1024, c = canvas(S), g = c.getContext('2d'), r = mulberry32(11);
  const hc = canvas(S), gh = hc.getContext('2d'), rc = canvas(S), gr = rc.getContext('2d');
  g.fillStyle = '#1b1f21'; g.fillRect(0, 0, S, S); gh.fillStyle = '#909090'; gh.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 32) for (let x = 0; x < S; x += 32) {
    g.fillStyle = (x / 32 + y / 32) % 2 ? '#2b3134' : '#252b2d'; g.fillRect(x + 2, y + 2, 28, 28);
    g.fillStyle = '#070809'; g.fillRect(x + 8, y + 8, 16, 16);
    gh.fillStyle = '#d0d0d0'; gh.fillRect(x + 2, y + 2, 28, 28); gh.fillStyle = '#181818'; gh.fillRect(x + 8, y + 8, 16, 16);
  }
  g.strokeStyle = '#0a0c0d'; g.lineWidth = 10; g.strokeRect(0, 0, S, S); g.strokeRect(S / 2, 0, 1, S);
  grime(g, S, S, r, 220, '0,0,0', 70); scratches(g, S, S, r, 700, .22);
  // wet patches: dark + glossy (low roughness)
  gr.fillStyle = '#b0b0b0'; gr.fillRect(0, 0, S, S);
  for (let i = 0; i < 14; i++) {
    const x = r() * S, y = r() * S, rad = 60 + r() * 160;
    const wg = gr.createRadialGradient(x, y, 0, x, y, rad); wg.addColorStop(0, 'rgba(15,15,15,.95)'); wg.addColorStop(.7, 'rgba(15,15,15,.6)'); wg.addColorStop(1, 'rgba(15,15,15,0)');
    gr.fillStyle = wg; gr.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    const cg = g.createRadialGradient(x, y, 0, x, y, rad); cg.addColorStop(0, 'rgba(5,10,12,.45)'); cg.addColorStop(1, 'rgba(5,10,12,0)'); g.fillStyle = cg; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  cache.floor = { map: tex(c), normal: heightToNormal(hc, 2.5), rough: tex(rc, false) };
  return cache.floor;
}

export function scuffedBlack() {
  if (cache.black) return cache.black;
  const S = 1024, c = canvas(S), g = c.getContext('2d'), r = mulberry32(23);
  const rc = canvas(S), gr = rc.getContext('2d'), hc = canvas(S), gh = hc.getContext('2d');
  g.fillStyle = '#0c0d0f'; g.fillRect(0, 0, S, S); gr.fillStyle = '#909090'; gr.fillRect(0, 0, S, S); gh.fillStyle = '#808080'; gh.fillRect(0, 0, S, S);
  for (let i = 0; i < 120; i++) { const x = r() * S, y = r() * S, w = 40 + r() * 240; g.fillStyle = `rgba(42,42,46,${.2 + r() * .3})`; g.fillRect(x, y, w, 3 + r() * 10); }
  scratches(g, S, S, r, 2400, .38); scratches(gr, S, S, r, 1500, .6, '20,20,20'); scratches(gh, S, S, r, 1200, .5, '40,40,40');
  for (let i = 0; i < 160; i++) { const x = r() * S, y = r() * S, rad = 3 + r() * 14; g.fillStyle = `rgba(125,122,115,${.25 + r() * .4})`; g.beginPath(); g.ellipse(x, y, rad, rad * (.3 + r()), r() * 3, 0, 7); g.fill(); gr.fillStyle = 'rgba(30,30,30,.7)'; gr.beginPath(); gr.ellipse(x, y, rad, rad * .6, 0, 0, 7); gr.fill(); }
  grime(g, S, S, r, 140, '30,20,10');
  cache.black = { map: tex(c), rough: tex(rc, false), normal: heightToNormal(hc, 1.5) };
  return cache.black;
}

export function robotMetal() {
  if (cache.robot) return cache.robot;
  const S = 1024, c = canvas(S), g = c.getContext('2d'), r = mulberry32(31), hc = canvas(S), gh = hc.getContext('2d');
  g.fillStyle = '#7b8087'; g.fillRect(0, 0, S, S); gh.fillStyle = '#909090'; gh.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y++) { g.fillStyle = `rgba(${r() < .5 ? '255,255,255' : '0,0,0'},${r() * .07})`; g.fillRect(0, y, S, 1); }
  g.strokeStyle = '#1b1d20'; g.lineWidth = 5; gh.strokeStyle = '#202020'; gh.lineWidth = 7;
  for (let i = 0; i < 10; i++) { const x = r() * S * .7, y = r() * S * .7, w = 120 + r() * 300, h = 80 + r() * 240; g.strokeRect(x, y, w, h); gh.strokeRect(x, y, w, h); }
  g.fillStyle = '#d0641a'; g.fillRect(0, S * .78, S, S * .06);
  for (let s = 0; s < S; s += 60) { g.fillStyle = '#1b1b1b'; g.beginPath(); g.moveTo(s, S * .78); g.lineTo(s + 28, S * .78); g.lineTo(s + 8, S * .84); g.lineTo(s - 20, S * .84); g.fill(); }
  g.fillStyle = 'rgba(20,20,22,.85)'; g.font = 'bold 52px monospace'; g.fillText('HX-7 CYBERNETIC', 48, 120); g.font = '32px monospace'; g.fillText('S/N 0451-ECHO  // LOAD 380KG', 48, 172);
  g.fillStyle = '#2a2d31'; g.fillRect(0, S * .3, S, S * .08);
  for (let x = 0; x < S; x += 48) { g.fillStyle = '#4a4f55'; g.fillRect(x + 8, S * .3 + 12, 28, S * .08 - 24); gh.fillStyle = '#e0e0e0'; gh.fillRect(x + 8, S * .3 + 12, 28, S * .08 - 24); }
  grime(g, S, S, r, 120); scratches(g, S, S, r, 1200, .3);
  cache.robot = { map: tex(c), normal: heightToNormal(hc, 2) };
  return cache.robot;
}

export function boneTex() {
  if (cache.bone) return cache.bone;
  const S = 1024, c = canvas(S), g = c.getContext('2d'), r = mulberry32(41), hc = canvas(S), gh = hc.getContext('2d');
  // aged ivory with porous grain, hairline cracks, dried grime in crevices
  const base = g.createLinearGradient(0, 0, S, S); base.addColorStop(0, '#cdbf9c'); base.addColorStop(.5, '#bba985'); base.addColorStop(1, '#a8946d');
  g.fillStyle = base; g.fillRect(0, 0, S, S); gh.fillStyle = '#9a9a9a'; gh.fillRect(0, 0, S, S);
  for (let i = 0; i < 9000; i++) { const x = r() * S, y = r() * S, rr = .5 + r() * 2.2; g.fillStyle = `rgba(${70 + r() * 50},${55 + r() * 35},${30},${r() * .25})`; g.beginPath(); g.arc(x, y, rr, 0, 7); g.fill(); gh.fillStyle = `rgba(40,40,40,${r() * .5})`; gh.beginPath(); gh.arc(x, y, rr, 0, 7); gh.fill(); }
  for (let i = 0; i < 700; i++) { g.fillStyle = `rgba(${235},${225},${200},${r() * .12})`; g.fillRect(r() * S, r() * S, 1 + r() * 3, 4 + r() * 30); }
  grime(g, S, S, r, 160, '45,32,16', 70);
  for (let i = 0; i < 90; i++) {
    let x = r() * S, y = r() * S; const w = .6 + r() * 1.6;
    g.strokeStyle = `rgba(40,25,10,${.35 + r() * .4})`; g.lineWidth = w; gh.strokeStyle = 'rgba(0,0,0,.9)'; gh.lineWidth = w + 1;
    g.beginPath(); g.moveTo(x, y); gh.beginPath(); gh.moveTo(x, y);
    for (let k = 0; k < 8; k++) { x += (r() - .5) * 40; y += (r() - .5) * 40; g.lineTo(x, y); gh.lineTo(x, y); }
    g.stroke(); gh.stroke();
  }
  // old dried gore stains
  grime(g, S, S, r, 40, '60,20,10', 50);
  cache.bone = { map: tex(c), normal: heightToNormal(hc, 3.5) };
  return cache.bone;
}

export function alienSkin() {
  if (cache.alien) return cache.alien;
  const S = 1024, c = canvas(S), g = c.getContext('2d'), r = mulberry32(53), hc = canvas(S), gh = hc.getContext('2d');
  g.fillStyle = '#141611'; g.fillRect(0, 0, S, S); gh.fillStyle = '#404040'; gh.fillRect(0, 0, S, S);
  // overlapping chitin plates with glossy ridges
  for (let i = 0; i < 360; i++) {
    const x = r() * S, y = r() * S, rad = 14 + r() * 60, rot = r() * 3, sq = .45 + r() * .5;
    const gr = g.createRadialGradient(x - rad * .35, y - rad * .35, 0, x, y, rad);
    const k = 50 + r() * 40;
    gr.addColorStop(0, `rgba(${k + 20},${k + 26},${k},.95)`); gr.addColorStop(.75, `rgba(${k * .4},${k * .45},${k * .3},.9)`); gr.addColorStop(1, 'rgba(8,9,7,0)');
    g.fillStyle = gr; g.beginPath(); g.ellipse(x, y, rad, rad * sq, rot, 0, 7); g.fill();
    const hg = gh.createRadialGradient(x, y, 0, x, y, rad); hg.addColorStop(0, '#f0f0f0'); hg.addColorStop(.8, '#909090'); hg.addColorStop(1, 'rgba(40,40,40,0)');
    gh.fillStyle = hg; gh.beginPath(); gh.ellipse(x, y, rad, rad * sq, rot, 0, 7); gh.fill();
  }
  // wet sheen streaks, pores
  for (let i = 0; i < 5000; i++) { const x = r() * S, y = r() * S; gh.fillStyle = 'rgba(0,0,0,.5)'; gh.fillRect(x, y, 2, 2); g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(x, y, 2, 2); }
  // bio-luminescent veins (also emissive)
  const e = canvas(S), ge = e.getContext('2d'); ge.fillStyle = '#000'; ge.fillRect(0, 0, S, S);
  for (let i = 0; i < 110; i++) {
    const w = .8 + r() * 3.2; let x = r() * S, y = r() * S;
    const pts = [[x, y]]; for (let k = 0; k < 10; k++) { x += (r() - .5) * 90; y += (r() - .5) * 90; pts.push([x, y]); }
    for (const [ctx, col, lw] of [[g, `rgba(${70 + r() * 50},${150 + r() * 70},${30},.55)`, w], [ge, `rgba(110,255,60,${.5 + r() * .5})`, w * .7], [gh, 'rgba(255,255,255,.6)', w + 1]]) {
      ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); pts.forEach(p => ctx.lineTo(p[0], p[1])); ctx.stroke();
    }
  }
  // mechanical implants (biomech)
  for (let i = 0; i < 45; i++) { const x = r() * S, y = r() * S, w = 18 + r() * 60, h = 8 + r() * 22; g.fillStyle = '#3e4247'; g.fillRect(x, y, w, h); g.fillStyle = '#6d737a'; g.fillRect(x, y, w, 2); gh.fillStyle = '#fff'; gh.fillRect(x, y, w, h); ge.fillStyle = '#9cff5a'; ge.fillRect(x + 3, y + 3, 3, 3); g.fillStyle = '#9cff5a'; g.fillRect(x + 3, y + 3, 3, 3); }
  cache.alien = { map: tex(c), emissive: tex(e), normal: heightToNormal(hc, 4) };
  return cache.alien;
}

// battle-worn steel: scratches, rust bleeding from grooves, polished worn edges
export function rustySteel() {
  if (cache.rusty) return cache.rusty;
  const S = 1024, c = canvas(S), g = c.getContext('2d'), r = mulberry32(131), rc = canvas(S), gr = rc.getContext('2d'), hc = canvas(S), gh = hc.getContext('2d');
  g.fillStyle = '#6d7276'; g.fillRect(0, 0, S, S); gr.fillStyle = '#5a5a5a'; gr.fillRect(0, 0, S, S); gh.fillStyle = '#808080'; gh.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y++) { g.fillStyle = `rgba(${r() < .5 ? '255,255,255' : '0,0,0'},${r() * .06})`; g.fillRect(0, y, S, 1); }
  for (let i = 0; i < 14; i++) { const y = r() * S; g.fillStyle = '#2a2420'; g.fillRect(0, y, S, 6); gh.fillStyle = '#202020'; gh.fillRect(0, y, S, 6);
    for (let k = 0; k < 40; k++) { const x = r() * S, rad = 6 + r() * 30; const rg = g.createRadialGradient(x, y + 3, 0, x, y + 3, rad); rg.addColorStop(0, 'rgba(120,52,18,.75)'); rg.addColorStop(1, 'rgba(90,40,15,0)'); g.fillStyle = rg; g.fillRect(x - rad, y + 3 - rad, rad * 2, rad * 2); gr.fillStyle = 'rgba(230,230,230,.5)'; gr.beginPath(); gr.arc(x, y + 3, rad * .6, 0, 7); gr.fill(); } }
  scratches(g, S, S, r, 2200, .45); scratches(gr, S, S, r, 1500, .6, '20,20,20'); scratches(gh, S, S, r, 900, .4, '40,40,40');
  grime(g, S, S, r, 120, '40,20,8');
  cache.rusty = { map: tex(c), rough: tex(rc, false), normal: heightToNormal(hc, 1.8) };
  return cache.rusty;
}
// SMG surface set: matte tactical polymer, brushed gunmetal with silver edge wear, rubber stippling,
// heat-blued + carbon-sooted shroud, chipped warning stencils
export function smgTextures() {
  if (cache.smg) return cache.smg;
  const r = mulberry32(211), S = 512;
  const mk = () => { const c = canvas(S); return [c, c.getContext('2d')]; };
  const [pc, p] = mk(); p.fillStyle = '#1c1f22'; p.fillRect(0, 0, S, S); noiseFill(p, S, S, r, 9000, 20, 60); grime(p, S, S, r, 60, '0,0,0', 30); scratches(p, S, S, r, 120, .18);
  p.fillStyle = 'rgba(255,190,40,.9)'; p.font = 'bold 26px monospace'; p.fillText('HIGH VOLTAGE', 20, 60); p.fillStyle = 'rgba(230,230,230,.75)'; p.font = '18px monospace'; p.fillText('VENT HOT GAS', 20, 100); p.fillText('S/N DXF-0451-RG', 20, 130);
  p.globalCompositeOperation = 'destination-out'; for (let i = 0; i < 120; i++) { p.fillStyle = 'rgba(0,0,0,.8)'; p.fillRect(10 + r() * 280, 30 + r() * 110, 2 + r() * 4, 2 + r() * 3); } p.globalCompositeOperation = 'source-over';
  grime(p, S, S, r, 30, '50,40,20', 40);
  const [gc, g] = mk(); g.fillStyle = '#4c5257'; g.fillRect(0, 0, S, S); for (let y = 0; y < S; y++) { g.fillStyle = `rgba(${r() < .5 ? '255,255,255' : '0,0,0'},${r() * .08})`; g.fillRect(0, y, S, 1); }
  g.strokeStyle = 'rgba(220,225,230,.8)'; g.lineWidth = 3; for (let i = 0; i < 6; i++) { g.beginPath(); g.moveTo(0, i * 90 + 4); g.lineTo(S, i * 90 + 4); g.stroke(); } scratches(g, S, S, r, 700, .45);
  for (let i = 0; i < 40; i++) { g.fillStyle = 'rgba(20,16,12,.25)'; g.beginPath(); g.ellipse(r() * S, r() * S, 10 + r() * 30, 3 + r() * 6, r() * 3, 0, 7); g.fill(); }
  const [sc, s] = mk(); s.fillStyle = '#121314'; s.fillRect(0, 0, S, S); for (let i = 0; i < 14000; i++) { s.fillStyle = r() < .5 ? '#26282b' : '#08090a'; s.fillRect(r() * S, r() * S, 2, 2); }
  const [hc, hgx] = mk(); for (let x = 0; x < S; x++) { const f = x / S; const col = f < .3 ? `rgb(${60 + 40 * f},${62},${70})` : f < .55 ? `rgb(${120 - (f - .3) * 200},${80},${140 + (f - .3) * 300})` : f < .75 ? `rgb(${40},${90 + (f - .55) * 300},${200})` : `rgb(${150 + (f - .75) * 200},${130},${60})`; hgx.fillStyle = col; hgx.fillRect(x, 0, 1, S); }
  for (let i = 0; i < 70; i++) { const x = S * (.55 + r() * .45), y = r() * S, rad = 10 + r() * 40; const rg = hgx.createRadialGradient(x, y, 0, x, y, rad); rg.addColorStop(0, 'rgba(10,8,6,.85)'); rg.addColorStop(1, 'rgba(10,8,6,0)'); hgx.fillStyle = rg; hgx.fillRect(x - rad, y - rad, rad * 2, rad * 2); }
  for (let y = 20; y < S; y += 46) for (let x = 20; x < S; x += 46) { hgx.fillStyle = '#050505'; hgx.beginPath(); hgx.arc(x, y, 9, 0, 7); hgx.fill(); }
  scratches(hgx, S, S, r, 300, .3);
  const [rc, rx] = mk(); rx.clearRect(0, 0, S, S); rx.strokeStyle = '#fff'; rx.lineWidth = 10; rx.beginPath(); rx.arc(256, 256, 200, 0, 7); rx.stroke(); rx.lineWidth = 8; [[256, 40, 256, 150], [256, 362, 256, 472], [40, 256, 150, 256], [362, 256, 472, 256]].forEach(([a, b, c2, d]) => { rx.beginPath(); rx.moveTo(a, b); rx.lineTo(c2, d); rx.stroke(); }); rx.fillStyle = '#fff'; rx.beginPath(); rx.arc(256, 256, 14, 0, 7); rx.fill();
  cache.smg = { polymer: tex(pc), gunmetal: tex(gc), stipple: tex(sc), shroud: tex(hc), reticle: tex(rc, false, false), stippleN: heightToNormal(sc, 3) };
  return cache.smg;
}
export function knifeTextures() {
  if (cache.knife) return cache.knife;
  const r = mulberry32(71);
  // knurled grip
  const S = 256, gc = canvas(S), g = gc.getContext('2d'), gh = canvas(S), ghc = gh.getContext('2d');
  g.fillStyle = '#16181b'; g.fillRect(0, 0, S, S); ghc.fillStyle = '#808080'; ghc.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 8) for (let x = 0; x < S; x += 8) { const o = (y / 8) % 2 ? 4 : 0; g.fillStyle = '#26292d'; g.beginPath(); g.moveTo(x + o, y); g.lineTo(x + o + 4, y + 4); g.lineTo(x + o, y + 8); g.lineTo(x + o - 4, y + 4); g.fill(); ghc.fillStyle = '#e0e0e0'; ghc.beginPath(); ghc.moveTo(x + o, y); ghc.lineTo(x + o + 4, y + 4); ghc.lineTo(x + o, y + 8); ghc.lineTo(x + o - 4, y + 4); ghc.fill(); }
  g.fillStyle = '#ff7a1a'; g.fillRect(0, S - 18, S, 8);
  // gunmetal guard
  const uc = canvas(S), u = uc.getContext('2d'); u.fillStyle = '#4b5056'; u.fillRect(0, 0, S, S); scratches(u, S, S, r, 300, .4); grime(u, S, S, r, 30);
  // blade: dark green alloy with a glowing energy edge and etched circuitry
  const bc = canvas(512), b = bc.getContext('2d'), ec = canvas(512), e = ec.getContext('2d');
  b.fillStyle = '#3f5a48'; b.fillRect(0, 0, 512, 512); for (let x = 0; x < 512; x++) { b.fillStyle = `rgba(255,255,255,${r() * .08})`; b.fillRect(x, 0, 1, 512); }
  e.fillStyle = '#062a10'; e.fillRect(0, 0, 512, 512);
  const eg = e.createLinearGradient(0, 0, 512, 0); eg.addColorStop(0, '#b0ffc8'); eg.addColorStop(.18, '#2cff6a'); eg.addColorStop(.5, '#0a6a26'); eg.addColorStop(.82, '#2cff6a'); eg.addColorStop(1, '#b0ffc8');
  e.fillStyle = eg; e.globalAlpha = .9; e.fillRect(0, 0, 512, 512); e.globalAlpha = 1;
  e.strokeStyle = '#d8ffe4'; e.lineWidth = 2;
  for (let i = 0; i < 26; i++) { let x = 120 + r() * 270, y = r() * 512; e.beginPath(); e.moveTo(x, y); for (let k = 0; k < 4; k++) { if (r() < .5) x += (r() - .5) * 60; else y += (r() - .5) * 80; e.lineTo(x, y); } e.stroke(); e.fillStyle = '#fff'; e.fillRect(x - 2, y - 2, 4, 4); }
  scratches(b, 512, 512, r, 200, .3);
  cache.knife = { grip: tex(gc), gripN: heightToNormal(gh, 2), guard: tex(uc), blade: tex(bc), bladeE: tex(ec) };
  return cache.knife;
}

export function splatTex() {
  if (cache.splat) return cache.splat;
  const S = 512, c = canvas(S), g = c.getContext('2d'), r = mulberry32(83);
  g.translate(S / 2, S / 2);
  for (let i = 0; i < 40; i++) {
    const a = r() * Math.PI * 2, d = r() * S * .3, rad = 20 + r() * 70;
    const x = Math.cos(a) * d, y = Math.sin(a) * d;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.75, 'rgba(255,255,255,.95)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, rad, 0, 7); g.fill();
  }
  for (let i = 0; i < 26; i++) { const a = r() * 7, len = S * (.25 + r() * .2); g.strokeStyle = '#fff'; g.lineWidth = 2 + r() * 6; g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(a) * len, Math.sin(a) * len); g.stroke(); g.beginPath(); g.arc(Math.cos(a) * len, Math.sin(a) * len, 3 + r() * 6, 0, 7); g.fillStyle = '#fff'; g.fill(); }
  for (let i = 0; i < 80; i++) { const a = r() * 7, d = S * (.3 + r() * .18); g.fillStyle = '#fff'; g.beginPath(); g.arc(Math.cos(a) * d, Math.sin(a) * d, 1 + r() * 7, 0, 7); g.fill(); }
  cache.splat = tex(c, false, false); return cache.splat;
}
export function footprintTex() {
  if (cache.foot) return cache.foot;
  const c = canvas(128), g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.beginPath(); g.ellipse(64, 40, 22, 30, 0, 0, 7); g.fill(); g.beginPath(); g.ellipse(64, 98, 18, 22, 0, 0, 7); g.fill();
  g.globalCompositeOperation = 'destination-out'; for (let y = 14; y < 120; y += 9) g.fillRect(30, y, 70, 3);
  cache.foot = tex(c, false, false); return cache.foot;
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
  gr.addColorStop(0, 'rgba(255,255,255,.95)'); gr.addColorStop(.5, 'rgba(255,255,255,.7)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 24; i++) { g.strokeStyle = 'rgba(255,255,255,.5)'; g.beginPath(); g.moveTo(64, 64); const a = r() * 7; g.lineTo(64 + Math.cos(a) * 62, 64 + Math.sin(a) * 62); g.stroke(); }
  cache.scorch = tex(c, false, false); return cache.scorch;
}
export function moltenTex() {
  if (cache.molten) return cache.molten;
  const c = canvas(64), g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.3, 'rgba(255,255,255,.8)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  cache.molten = tex(c, false, false); return cache.molten;
}
export function scratchTex() {
  if (cache.scratch) return cache.scratch;
  const c = canvas(128, 32), g = c.getContext('2d'), r = mulberry32(5);
  for (let i = 0; i < 6; i++) { g.strokeStyle = `rgba(255,255,255,${.4 + r() * .5})`; g.lineWidth = 1 + r(); const y = 10 + r() * 12; g.beginPath(); g.moveTo(0, y); g.lineTo(128, y + (r() - .5) * 6); g.stroke(); }
  cache.scratch = tex(c, false, false); return cache.scratch;
}
export function beamTex() {
  if (cache.beam) return cache.beam;
  const c = canvas(64, 256), g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, 'rgba(255,255,255,.55)'); gr.addColorStop(.6, 'rgba(255,255,255,.12)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 256);
  const sg = g.createLinearGradient(0, 0, 64, 0); sg.addColorStop(0, 'rgba(0,0,0,1)'); sg.addColorStop(.5, 'rgba(0,0,0,0)'); sg.addColorStop(1, 'rgba(0,0,0,1)');
  g.globalCompositeOperation = 'destination-out'; g.fillStyle = sg; g.fillRect(0, 0, 64, 256);
  cache.beam = tex(c, false, false); return cache.beam;
}
export function makePanel(w, h) {
  const c = canvas(w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return { canvas: c, ctx: c.getContext('2d'), tex: t };
}
