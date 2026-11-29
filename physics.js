// Axis-aligned box collision world with a uniform spatial hash
import * as THREE from 'three';

const CELL = 4;
export class World {
  constructor() { this.boxes = []; this.grid = new Map(); this.rails = []; }
  clear() { this.boxes = []; this.grid.clear(); this.rails = []; }
  key(i, j) { return i * 73856093 ^ j * 19349663; }
  add(min, max, tag = 'wall') {
    const b = { min: min.clone(), max: max.clone(), tag };
    const id = this.boxes.push(b) - 1;
    for (let i = Math.floor(min.x / CELL); i <= Math.floor(max.x / CELL); i++)
      for (let j = Math.floor(min.z / CELL); j <= Math.floor(max.z / CELL); j++) {
        const k = this.key(i, j); if (!this.grid.has(k)) this.grid.set(k, []); this.grid.get(k).push(id);
      }
    return b;
  }
  addBox(cx, cy, cz, sx, sy, sz, tag) { return this.add(new THREE.Vector3(cx - sx / 2, cy - sy / 2, cz - sz / 2), new THREE.Vector3(cx + sx / 2, cy + sy / 2, cz + sz / 2), tag); }
  near(p, r) {
    const out = new Set();
    for (let i = Math.floor((p.x - r) / CELL); i <= Math.floor((p.x + r) / CELL); i++)
      for (let j = Math.floor((p.z - r) / CELL); j <= Math.floor((p.z + r) / CELL); j++) {
        const l = this.grid.get(this.key(i, j)); if (l) l.forEach(id => out.add(id));
      }
    return out;
  }
  // push a sphere out of all boxes; returns the accumulated push normal (or null)
  pushSphere(p, r, ignoreY = false) {
    let any = null;
    for (const id of this.near(p, r + 0.1)) {
      const b = this.boxes[id];
      const cx = Math.max(b.min.x, Math.min(p.x, b.max.x));
      const cy = ignoreY ? p.y : Math.max(b.min.y, Math.min(p.y, b.max.y));
      const cz = Math.max(b.min.z, Math.min(p.z, b.max.z));
      if (ignoreY && (p.y < b.min.y - 0.01 || p.y > b.max.y + 0.01)) continue;
      let dx = p.x - cx, dy = p.y - cy, dz = p.z - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r * r) continue;
      let d = Math.sqrt(d2);
      if (d < 1e-6) {
        // center inside box: push along smallest axis
        const pen = [p.x - b.min.x, b.max.x - p.x, ignoreY ? 1e9 : p.y - b.min.y, ignoreY ? 1e9 : b.max.y - p.y, p.z - b.min.z, b.max.z - p.z];
        let m = 0; for (let k = 1; k < 6; k++) if (pen[k] < pen[m]) m = k;
        const n = [[-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1]][m];
        dx = n[0]; dy = n[1]; dz = n[2]; d = 0;
        p.x += dx * (pen[m] + r); p.y += dy * (pen[m] + r); p.z += dz * (pen[m] + r);
      } else {
        const push = r - d; dx /= d; dy /= d; dz /= d;
        p.x += dx * push; p.y += dy * push; p.z += dz * push;
      }
      any = any || new THREE.Vector3(); any.x += dx; any.y += dy; any.z += dz;
    }
    if (any) any.normalize();
    return any;
  }
  // distance from point to nearest box surface (negative inside)
  surfaceDist(p, maxR = 0.5) {
    let best = maxR;
    for (const id of this.near(p, maxR)) {
      const b = this.boxes[id];
      const dx = Math.max(b.min.x - p.x, 0, p.x - b.max.x), dy = Math.max(b.min.y - p.y, 0, p.y - b.max.y), dz = Math.max(b.min.z - p.z, 0, p.z - b.max.z);
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < best) best = d;
    }
    return best;
  }
  raycast(o, dir, maxD) {
    let best = maxD, hitN = null;
    const inv = [1 / (dir.x || 1e-12), 1 / (dir.y || 1e-12), 1 / (dir.z || 1e-12)];
    const ids = this.near(new THREE.Vector3().copy(o).addScaledVector(dir, maxD / 2), maxD / 2 + 1);
    for (const id of ids) {
      const b = this.boxes[id];
      let t1 = (b.min.x - o.x) * inv[0], t2 = (b.max.x - o.x) * inv[0];
      let tmin = Math.min(t1, t2), tmax = Math.max(t1, t2), ax = 0;
      t1 = (b.min.y - o.y) * inv[1]; t2 = (b.max.y - o.y) * inv[1];
      let m = Math.min(t1, t2); if (m > tmin) { tmin = m; ax = 1; } tmax = Math.min(tmax, Math.max(t1, t2));
      t1 = (b.min.z - o.z) * inv[2]; t2 = (b.max.z - o.z) * inv[2];
      m = Math.min(t1, t2); if (m > tmin) { tmin = m; ax = 2; } tmax = Math.min(tmax, Math.max(t1, t2));
      if (tmax >= Math.max(0, tmin) && tmin < best && tmin >= 0) {
        best = tmin; hitN = new THREE.Vector3(); hitN.setComponent(ax, -Math.sign(dir.getComponent(ax)));
      }
    }
    return hitN ? { dist: best, normal: hitN, point: new THREE.Vector3().copy(o).addScaledVector(dir, best) } : null;
  }
  addRail(a, b) { this.rails.push({ a: a.clone(), b: b.clone() }); }
  nearestRail(p, maxD) {
    let best = null, bd = maxD; const c = new THREE.Vector3();
    for (const r of this.rails) {
      const ab = new THREE.Vector3().subVectors(r.b, r.a);
      const t = Math.max(0, Math.min(1, new THREE.Vector3().subVectors(p, r.a).dot(ab) / ab.lengthSq()));
      c.copy(r.a).addScaledVector(ab, t);
      const d = c.distanceTo(p); if (d < bd) { bd = d; best = { rail: r, point: c.clone(), dist: d }; }
    }
    return best;
  }
}

// Navigation grid with BFS flow field toward players
export class NavGrid {
  constructor(minX, minZ, maxX, maxZ, cell = 0.5) {
    this.cell = cell; this.minX = minX; this.minZ = minZ;
    this.w = Math.ceil((maxX - minX) / cell) + 1; this.h = Math.ceil((maxZ - minZ) / cell) + 1;
    this.walk = new Uint8Array(this.w * this.h);
    this.dist = new Float32Array(this.w * this.h).fill(1e9);
  }
  idx(x, z) { const i = Math.floor((x - this.minX) / this.cell), j = Math.floor((z - this.minZ) / this.cell); if (i < 0 || j < 0 || i >= this.w || j >= this.h) return -1; return j * this.w + i; }
  center(k, out) { const i = k % this.w, j = Math.floor(k / this.w); return out.set(this.minX + (i + .5) * this.cell, 0, this.minZ + (j + .5) * this.cell); }
  markRect(x0, z0, x1, z1, v = 1) {
    for (let x = x0; x <= x1; x += this.cell * .5) for (let z = z0; z <= z1; z += this.cell * .5) { const k = this.idx(x, z); if (k >= 0) this.walk[k] = v; }
  }
  isWalk(x, z) { const k = this.idx(x, z); return k >= 0 && this.walk[k] === 1; }
  compute(sources) {
    const d = this.dist; d.fill(1e9);
    const q = new Int32Array(this.w * this.h * 4); let qh = 0, qt = 0;
    for (const s of sources) { const k = this.idx(s.x, s.z); if (k >= 0) { d[k] = 0; q[qt++] = k; } }
    const W = this.w;
    while (qh < qt) {
      const k = q[qh++], i = k % W, j = (k / W) | 0, dk = d[k];
      for (let n = 0; n < 8; n++) {
        const di = [1, -1, 0, 0, 1, 1, -1, -1][n], dj = [0, 0, 1, -1, 1, -1, 1, -1][n];
        const ni = i + di, nj = j + dj; if (ni < 0 || nj < 0 || ni >= W || nj >= this.h) continue;
        const nk = nj * W + ni; if (!this.walk[nk]) continue;
        if (n >= 4 && (!this.walk[j * W + ni] || !this.walk[nj * W + i])) continue;
        const nd = dk + (n >= 4 ? 1.414 : 1);
        if (nd < d[nk]) { d[nk] = nd; q[qt++] = nk; if (qt >= q.length) qt = q.length - 1; }
      }
    }
  }
  // direction to descend the field from world position
  flowDir(p, out) {
    const k = this.idx(p.x, p.z); out.set(0, 0, 0);
    if (k < 0) return out;
    const W = this.w, i = k % W, j = (k / W) | 0;
    let best = this.dist[k], bk = -1;
    for (let n = 0; n < 8; n++) {
      const ni = i + [1, -1, 0, 0, 1, 1, -1, -1][n], nj = j + [0, 0, 1, -1, 1, -1, 1, -1][n];
      if (ni < 0 || nj < 0 || ni >= W || nj >= this.h) continue;
      const nk = nj * W + ni; if (this.dist[nk] < best) { best = this.dist[nk]; bk = nk; }
    }
    if (bk >= 0) { this.center(bk, out); out.sub(p); out.y = 0; out.normalize(); }
    return out;
  }
}
