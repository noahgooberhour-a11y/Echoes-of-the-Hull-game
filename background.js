// Animated sci-fi pipes & machinery behind the ENTER THE HULL button (2D canvas, no deps)
const cv = document.getElementById('bg');
const ctx = cv.getContext('2d');
let W = 0, H = 0, layers = [], lights = [], vents = [], steam = [], t0 = performance.now();
let seed = 1337;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

function pipe(g, x1, y1, x2, y2, r, hue, light) {
  const horiz = Math.abs(y2 - y1) < Math.abs(x2 - x1);
  const grad = horiz ? g.createLinearGradient(0, y1 - r, 0, y1 + r) : g.createLinearGradient(x1 - r, 0, x1 + r, 0);
  const base = `hsl(${hue},14%,${10 + light}%)`;
  grad.addColorStop(0, `hsl(${hue},12%,${4 + light * .4}%)`);
  grad.addColorStop(.35, `hsl(${hue},16%,${22 + light}%)`);
  grad.addColorStop(.5, `hsl(${hue},18%,${30 + light}%)`);
  grad.addColorStop(.75, base);
  grad.addColorStop(1, `hsl(${hue},10%,3%)`);
  g.fillStyle = grad;
  if (horiz) g.fillRect(Math.min(x1, x2), y1 - r, Math.abs(x2 - x1), r * 2);
  else g.fillRect(x1 - r, Math.min(y1, y2), r * 2, Math.abs(y2 - y1));
  // flanges / clamps
  const len = horiz ? Math.abs(x2 - x1) : Math.abs(y2 - y1);
  const n = Math.floor(len / (r * 9 + 40));
  for (let i = 1; i <= n; i++) {
    const f = i / (n + 1);
    const fx = x1 + (x2 - x1) * f, fy = y1 + (y2 - y1) * f;
    const fg = horiz ? g.createLinearGradient(0, fy - r * 1.35, 0, fy + r * 1.35) : g.createLinearGradient(fx - r * 1.35, 0, fx + r * 1.35, 0);
    fg.addColorStop(0, '#050606'); fg.addColorStop(.45, `hsl(${hue},10%,${34 + light}%)`); fg.addColorStop(1, '#030303');
    g.fillStyle = fg;
    if (horiz) g.fillRect(fx - r * .5, fy - r * 1.35, r, r * 2.7); else g.fillRect(fx - r * 1.35, fy - r * .5, r * 2.7, r);
    g.fillStyle = 'rgba(0,0,0,.6)';
    for (let b = -1; b <= 1; b += 2) {
      if (horiz) g.fillRect(fx - 1, fy + b * r * 1.05 - 1, 2, 2); else g.fillRect(fx + b * r * 1.05 - 1, fy - 1, 2, 2);
    }
    if (rnd() < .18) {
      // warning band
      g.fillStyle = 'rgba(255,138,42,.55)';
      if (horiz) g.fillRect(fx + r * .8, fy - r, r * .6, r * 2); else g.fillRect(fx - r, fy + r * .8, r * 2, r * .6);
    }
  }
  return { horiz, x1, y1, x2, y2, r };
}

function panelWall(g, w, h, light) {
  g.fillStyle = `hsl(190,18%,${3 + light}%)`; g.fillRect(0, 0, w, h);
  const pw = 120 + rnd() * 80, ph = 90 + rnd() * 60;
  for (let y = 0; y < h; y += ph) for (let x = 0; x < w; x += pw) {
    const l = light + rnd() * 3;
    g.fillStyle = `hsl(195,12%,${4 + l}%)`; g.fillRect(x + 3, y + 3, pw - 6, ph - 6);
    g.strokeStyle = 'rgba(0,0,0,.7)'; g.lineWidth = 2; g.strokeRect(x + 3, y + 3, pw - 6, ph - 6);
    g.strokeStyle = 'rgba(120,170,170,.06)'; g.lineWidth = 1; g.strokeRect(x + 5, y + 5, pw - 10, ph - 10);
    if (rnd() < .25) { // vent slats
      g.fillStyle = 'rgba(0,0,0,.55)';
      for (let s = 0; s < 6; s++) g.fillRect(x + pw * .2, y + ph * .25 + s * 7, pw * .6, 3);
    }
    if (rnd() < .2) { g.fillStyle = 'rgba(160,200,200,.1)'; g.font = '10px Share Tech Mono, monospace'; g.fillText('HULL-' + Math.floor(rnd() * 900 + 100), x + 10, y + 18); }
  }
}

function build() {
  W = cv.width = innerWidth * Math.min(devicePixelRatio, 1.5);
  H = cv.height = innerHeight * Math.min(devicePixelRatio, 1.5);
  seed = 1337; layers = []; lights = []; vents = []; steam = [];
  const depths = [{ light: 0, s: .5 }, { light: 6, s: .8 }, { light: 14, s: 1.15 }];
  depths.forEach((d, li) => {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    if (li === 0) panelWall(g, W, H, 1);
    const pipes = [];
    const count = li === 0 ? 10 : li === 1 ? 8 : 5;
    for (let i = 0; i < count; i++) {
      const r = (6 + rnd() * 14) * d.s * (H / 900);
      const hue = rnd() < .2 ? 25 : 190;
      if (rnd() < .5) {
        const y = rnd() * H; pipes.push(pipe(g, -20, y, W + 20, y, r, hue, d.light));
      } else {
        const x = rnd() * W; pipes.push(pipe(g, x, -20, x, H + 20, r, hue, d.light));
      }
    }
    // elbows connecting pipes
    for (let i = 0; i < count / 2; i++) {
      const r = (8 + rnd() * 10) * d.s * (H / 900);
      const x = rnd() * W, y = rnd() * H, x2 = x + (rnd() - .5) * W * .5;
      pipe(g, x, y, x2, y, r, 190, d.light);
      pipe(g, x2, y, x2, y + (rnd() < .5 ? -1 : 1) * H * .4, r, 190, d.light);
      g.fillStyle = `hsl(190,12%,${16 + d.light}%)`;
      g.beginPath(); g.arc(x2, y, r * 1.3, 0, Math.PI * 2); g.fill();
      g.fillStyle = 'rgba(0,0,0,.5)'; g.beginPath(); g.arc(x2, y, r * .5, 0, Math.PI * 2); g.fill();
    }
    // tech boxes / consoles
    for (let i = 0; i < (li === 2 ? 4 : 6); i++) {
      const bw = (40 + rnd() * 90) * d.s, bh = (30 + rnd() * 70) * d.s, bx = rnd() * W, by = rnd() * H;
      const gr = g.createLinearGradient(bx, by, bx, by + bh);
      gr.addColorStop(0, `hsl(195,10%,${14 + d.light}%)`); gr.addColorStop(1, `hsl(195,10%,${5 + d.light * .5}%)`);
      g.fillStyle = gr; g.fillRect(bx, by, bw, bh);
      g.strokeStyle = 'rgba(0,0,0,.8)'; g.strokeRect(bx, by, bw, bh);
      for (let k = 0; k < 3; k++) lights.push({ x: bx + 8 + k * 9 * d.s, y: by + 8, r: 2.2 * d.s, ph: rnd() * 6, sp: 1 + rnd() * 4, c: rnd() < .5 ? '255,138,42' : (rnd() < .5 ? '43,214,195' : '255,50,40'), layer: li });
      if (rnd() < .5) { g.fillStyle = 'rgba(43,214,195,.15)'; g.fillRect(bx + 6, by + bh * .4, bw - 12, bh * .4); }
    }
    pipes.forEach(p => { if (rnd() < .35) vents.push({ x: p.horiz ? rnd() * W : p.x1, y: p.horiz ? p.y1 : rnd() * H, layer: li, next: rnd() * 4 }); });
    layers.push({ c, s: d.s });
  });
}

function frame(now) {
  const t = (now - t0) / 1000;
  ctx.fillStyle = '#020304'; ctx.fillRect(0, 0, W, H);
  layers.forEach((L, i) => {
    const ox = Math.sin(t * .05 + i) * 12 * L.s, oy = Math.cos(t * .04 + i * 2) * 8 * L.s;
    ctx.globalAlpha = i === 0 ? .9 : 1;
    ctx.drawImage(L.c, ox, oy);
    ctx.globalAlpha = 1;
    lights.filter(l => l.layer === i).forEach(l => {
      const a = Math.max(0, Math.sin(t * l.sp + l.ph)) > .3 ? 1 : .15;
      ctx.fillStyle = `rgba(${l.c},${a})`; ctx.beginPath(); ctx.arc(l.x + ox, l.y + oy, l.r, 0, 7); ctx.fill();
      if (a > .5) { ctx.fillStyle = `rgba(${l.c},.15)`; ctx.beginPath(); ctx.arc(l.x + ox, l.y + oy, l.r * 4, 0, 7); ctx.fill(); }
    });
    vents.filter(v => v.layer === i).forEach(v => {
      if (t > v.next) { v.next = t + 2 + Math.random() * 6; for (let k = 0; k < 14; k++) steam.push({ x: v.x + ox, y: v.y + oy, vx: (Math.random() - .5) * 40, vy: -20 - Math.random() * 40, life: 0, max: 1.5 + Math.random() * 2, r: 6 + Math.random() * 10 }); }
    });
  });
  // steam
  for (let i = steam.length - 1; i >= 0; i--) {
    const s = steam[i]; s.life += 1 / 60; s.x += s.vx / 60; s.y += s.vy / 60; s.r += .4;
    if (s.life > s.max) { steam.splice(i, 1); continue; }
    ctx.fillStyle = `rgba(170,200,200,${.08 * (1 - s.life / s.max)})`;
    ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 7); ctx.fill();
  }
  // sweeping emergency light
  const sx = (Math.sin(t * .6) * .5 + .5) * W;
  const g = ctx.createRadialGradient(sx, H * .2, 0, sx, H * .2, H * .9);
  g.addColorStop(0, 'rgba(255,110,30,.10)'); g.addColorStop(1, 'rgba(255,110,30,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  if (document.getElementById('ui').style.display !== 'none') requestAnimationFrame(frame);
}
addEventListener('resize', build);
build();
requestAnimationFrame(frame);
