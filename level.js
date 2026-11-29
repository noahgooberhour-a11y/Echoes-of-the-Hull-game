// Procedural hull layout assembled from the scifienv.fbx kit: random turns, branches, rooms and corridors
import * as THREE from 'three';
import { MAT } from './assets.js';
import { mulberry32 } from './util.js';
import { World, NavGrid } from './physics.js';

const DX = [1, 0, -1, 0], DZ = [0, 1, 0, -1];

export function kitMetrics(kit) {
  const cs = kit.corridors.length ? kit.corridors : [fallbackCorridor()];
  if (!kit.corridors.length) kit.corridors.push(cs[0]);
  const clear = cs.map(c => c.clearance).sort((a, b) => a - b)[Math.floor(cs.length / 2)];
  const s = THREE.MathUtils.clamp(2.15 / clear, 0.9, 1.75);
  const outerW = Math.max(...cs.map(c => c.size.z)) * s;
  const outerH = Math.max(...cs.map(c => c.size.y)) * s;
  const innerHW = Math.min(...cs.map(c => c.halfWidth)) * s;
  const floorOff = Math.max(...cs.map(c => c.floorTop)) * s;
  return { s, outerW, outerH, innerHW: Math.max(0.55, Math.min(innerHW, outerW / 2 - 0.1)), floorOff, R: 6.2, H: Math.max(3.0, outerH + 0.25), corrLen: 7.2 };
}

function fallbackCorridor() {
  const g = new THREE.Group();
  const add = (w, h, d, x, y, z, m) => { const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); mesh.position.set(x, y, z); g.add(mesh); };
  add(2.6, 0.1, 2.2, 0, 0.05, 0, MAT.floor); add(2.6, 0.1, 2.2, 0, 2.25, 0, MAT.hull);
  add(2.6, 2.3, 0.15, 0, 1.15, 1.05, MAT.hull); add(2.6, 2.3, 0.15, 0, 1.15, -1.05, MAT.hull);
  return { group: g, size: new THREE.Vector3(2.6, 2.3, 2.25), halfWidth: 0.95, floorTop: 0.1, clearance: 2.1, length: 2.6 };
}

function box(w, h, d, mat, uvScale = 0.5) {
  const geo = new THREE.BoxGeometry(w, h, d);
  // world-ish UV scale so panels are ~2m
  const uv = geo.attributes.uv, n = geo.attributes.normal, p = geo.attributes.position;
  for (let i = 0; i < uv.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
    let u, v; if (ay > .5) { u = p.getX(i); v = p.getZ(i); } else if (ax > .5) { u = p.getZ(i); v = p.getY(i); } else { u = p.getX(i); v = p.getY(i); }
    uv.setXY(i, u * uvScale + 0.5, v * uvScale + 0.5);
  }
  return new THREE.Mesh(geo, mat);
}

// builds one room shell (floor, ceiling, walls with door openings) + colliders
export function buildRoomShell(kit, M, world, center, R, H, doors, rng, group, opts = {}) {
  const half = R / 2, T = 0.35;
  // floor from kit tiles (2x2), fallback plane
  const tiles = kit.floors.length ? kit.floors : null;
  const n = 2, ts = R / n;
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
    const x = center.x - half + ts * (a + .5), z = center.z - half + ts * (b + .5);
    if (tiles) {
      const t = tiles[Math.floor(rng() * tiles.length)];
      const m = t.group.clone();
      m.scale.set(ts / t.size.x, 1, ts / t.size.z);
      m.position.set(x, -t.size.y + 0.01, z);
      if (rng() < .5) m.rotation.y = Math.PI;
      group.add(m);
    } else { const f = box(ts, 0.1, ts, MAT.floor, .45); f.position.set(x, -0.05, z); group.add(f); }
  }
  const under = box(R + 1, 0.2, R + 1, MAT.darkMetal); under.position.set(center.x, -0.2, center.z); group.add(under);
  // ceiling
  const ceil = box(R + 0.4, 0.2, R + 0.4, opts.ceilMat || MAT.hullDark); ceil.position.set(center.x, H + 0.1, center.z); group.add(ceil);
  // ceiling beams
  for (let k = -1; k <= 1; k += 2) { const bm = box(R, 0.25, 0.3, MAT.darkMetal); bm.position.set(center.x, H - 0.12, center.z + k * R * 0.25); group.add(bm); }
  // walls
  for (let d = 0; d < 4; d++) {
    const nx = DX[d], nz = DZ[d];
    const wc = new THREE.Vector3(center.x + nx * (half + T / 2), 0, center.z + nz * (half + T / 2));
    const along = nx !== 0 ? 'z' : 'x';
    const len = R + T * 2;
    const parts = [];
    if (doors.has(d)) {
      const dw = M.outerW, dh = M.outerH;
      const side = (len - dw) / 2;
      parts.push({ off: -(dw / 2 + side / 2), l: side, h: H, y: H / 2 });
      parts.push({ off: (dw / 2 + side / 2), l: side, h: H, y: H / 2 });
      parts.push({ off: 0, l: dw, h: H - dh, y: dh + (H - dh) / 2 });
      // door frame trim
      const fm = MAT.darkMetal;
      const fr = [[0.12, dh, -dw / 2 - 0.06, dh / 2], [0.12, dh, dw / 2 + 0.06, dh / 2]];
      fr.forEach(([w, h, o, y]) => { const b = along === 'z' ? box(T + 0.1, h, w, fm) : box(w, h, T + 0.1, fm); b.position.set(wc.x + (along === 'x' ? o : 0), y, wc.z + (along === 'z' ? o : 0)); group.add(b); });
      const top = along === 'z' ? box(T + 0.1, 0.14, dw + 0.24, fm) : box(dw + 0.24, 0.14, T + 0.1, fm);
      top.position.set(wc.x, dh + 0.07, wc.z); group.add(top);
      const strip = along === 'z' ? box(0.04, 0.05, dw * 0.8, MAT.lightAmber) : box(dw * 0.8, 0.05, 0.04, MAT.lightAmber);
      strip.position.set(center.x + nx * (half - 0.03), dh + 0.18, center.z + nz * (half - 0.03)); group.add(strip);
    } else parts.push({ off: 0, l: len, h: H, y: H / 2 });
    parts.forEach(p => {
      const mat = opts.wallMat || (rng() < 0.15 ? MAT.hullRust : MAT.hull);
      const w = along === 'z' ? box(T, p.h, p.l, mat) : box(p.l, p.h, T, mat);
      const x = wc.x + (along === 'x' ? p.off : 0), z = wc.z + (along === 'z' ? p.off : 0);
      w.position.set(x, p.y, z); group.add(w);
      if (along === 'z') world.addBox(x, p.y, z, T, p.h, p.l); else world.addBox(x, p.y, z, p.l, p.h, T);
    });
    // wall pipes along the top
    if (!opts.noPipes) {
      const pipeR = 0.07 + rng() * 0.05;
      const pg = new THREE.CylinderGeometry(pipeR, pipeR, R - 0.2, 10, 1);
      const pipe = new THREE.Mesh(pg, MAT.tank);
      if (along === 'z') pipe.rotation.x = Math.PI / 2; else pipe.rotation.z = Math.PI / 2;
      pipe.position.set(center.x + nx * (half - pipeR - 0.03), H - 0.35 - rng() * 0.3, center.z + nz * (half - pipeR - 0.03));
      group.add(pipe);
    }
  }
  // corner vertical pipes
  for (let k = 0; k < 4; k++) {
    const sx = k & 1 ? 1 : -1, sz = k & 2 ? 1 : -1;
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, H, 10), MAT.tank);
    p.position.set(center.x + sx * (half - 0.15), H / 2, center.z + sz * (half - 0.15)); group.add(p);
    world.addBox(p.position.x, H / 2, p.position.z, 0.2, H, 0.2);
  }
  // light fixtures
  const lights = [];
  const lp = [[-R * 0.22, 0], [R * 0.22, 0]];
  lp.forEach(([ox, oz]) => {
    const f = box(1.2, 0.06, 0.28, opts.lightMat || MAT.lightPanel); f.position.set(center.x + ox, H - 0.03, center.z + oz); group.add(f);
    lights.push(new THREE.Vector3(center.x + ox, H - 0.25, center.z + oz));
  });
  return lights;
}

export function addRail(kit, world, group, a, b) {
  const len = a.distanceTo(b);
  let mesh;
  if (kit.rail) {
    mesh = kit.rail.group.clone();
    mesh.scale.set(len / kit.rail.size.x, 1, 1);
    mesh.position.copy(a).add(b).multiplyScalar(0.5); mesh.position.y -= kit.rail.size.y / 2;
    mesh.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);
  } else {
    mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, len, 8), MAT.darkMetal);
    mesh.position.copy(a).add(b).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3().subVectors(b, a).normalize());
  }
  group.add(mesh);
  // brackets
  [a, b].forEach(p => { const br = box(0.05, 0.05, 0.1, MAT.darkMetal); br.position.copy(p); group.add(br); });
  world.addRail(a, b);
}

export function buildLevel(kit, seed, nPlayers) {
  const rng = mulberry32(seed);
  const M = kitMetrics(kit);
  const R = M.R, H = M.H, P = R + M.corrLen;
  const world = new World();
  const root = new THREE.Group(); root.name = 'hull';
  // ---- layout: random walk with turns ----
  const N = 9 + Math.min(2, nPlayers - 1);
  let rooms, attempts = 0;
  while (true) {
    attempts++;
    rooms = [{ i: 0, j: 0, dirs: new Set(), type: 'airlock', idx: 0 }];
    const occ = new Set(['0,0']);
    let dir = 0, ok = true;
    for (let k = 1; k < N; k++) {
      const last = rooms[rooms.length - 1];
      const opts = [];
      const cand = [[dir, 0.42], [(dir + 1) % 4, 0.29], [(dir + 3) % 4, 0.29]];
      if (k === 1) cand.splice(1); // first corridor goes straight out of the airlock
      cand.forEach(([d, w]) => { const key = (last.i + DX[d]) + ',' + (last.j + DZ[d]); if (!occ.has(key)) opts.push([d, w]); });
      if (!opts.length) { ok = false; break; }
      let tw = opts.reduce((s, o) => s + o[1], 0), r = rng() * tw, choice = opts[0][0];
      for (const o of opts) { if ((r -= o[1]) <= 0) { choice = o[0]; break; } }
      dir = choice;
      const nr = { i: last.i + DX[dir], j: last.j + DZ[dir], dirs: new Set(), type: 'room', idx: k };
      last.dirs.add(dir); nr.dirs.add((dir + 2) % 4); nr.from = (dir + 2) % 4;
      rooms.push(nr); occ.add(nr.i + ',' + nr.j);
    }
    if (ok) {
      // side branches (dead-end nests)
      const branchTarget = 2 + (nPlayers > 1 ? 1 : 0);
      const candidates = rooms.slice(2, N - 1).sort(() => rng() - 0.5);
      let made = 0;
      for (const r0 of candidates) {
        if (made >= branchTarget) break;
        for (let d = 0; d < 4; d++) {
          if (r0.dirs.has(d)) continue;
          const key = (r0.i + DX[d]) + ',' + (r0.j + DZ[d]);
          if (occ.has(key)) continue;
          const br = { i: r0.i + DX[d], j: r0.j + DZ[d], dirs: new Set([(d + 2) % 4]), type: 'nest', idx: r0.idx, parent: r0, from: (d + 2) % 4 };
          r0.dirs.add(d); rooms.push(br); occ.add(key); made++; break;
        }
      }
      break;
    }
    if (attempts > 50) break;
  }
  const path = rooms.filter(r => r.type !== 'nest');
  path[path.length - 1].type = 'core';
  path[Math.floor(path.length * 0.5)].type = 'armory';
  // ---- build geometry ----
  const segments = [];
  const allLights = [];
  rooms.forEach(r => {
    r.center = new THREE.Vector3(r.i * P, 0, r.j * P);
    const g = new THREE.Group(); root.add(g);
    const lightMat = r.type === 'nest' || r.type === 'core' ? MAT.lightRed : MAT.lightPanel;
    const lights = buildRoomShell(kit, M, world, r.center, R, H, r.dirs, rng, g, { lightMat });
    lights.forEach(l => allLights.push({ pos: l, color: r.type === 'nest' || r.type === 'core' ? 0xff3322 : (r.type === 'armory' ? 0xffa050 : 0xbfe6ff), room: r }));
    r.group = g; r.lights = lights;
    r.seg = { id: segments.length, kind: 'room', room: r, group: g, rect: { x0: r.center.x - R / 2, x1: r.center.x + R / 2, z0: r.center.z - R / 2, z1: r.center.z + R / 2 }, nbr: [] };
    segments.push(r.seg);
    decorateRoom(kit, M, world, r, rng, g);
  });
  // corridors
  const corridors = [];
  rooms.forEach(r => {
    r.dirs.forEach(d => {
      if (d !== 0 && d !== 1) return; // build each connection once (from the -X/-Z side)
      const o = rooms.find(q => q.i === r.i + DX[d] && q.j === r.j + DZ[d]); if (!o) return;
      const g = new THREE.Group(); root.add(g);
      const variant = kit.corridors[Math.floor(rng() * kit.corridors.length)];
      const L = M.corrLen, ml = variant.length * M.s;
      const n = Math.max(1, Math.round(L / ml)), sx = L / (n * ml);
      const start = new THREE.Vector3().copy(r.center).add(new THREE.Vector3(DX[d] * R / 2, 0, DZ[d] * R / 2));
      for (let k = 0; k < n; k++) {
        const m = variant.group.clone();
        m.scale.set(M.s * sx, M.s, M.s);
        const t = (k + 0.5) * (L / n);
        m.position.set(start.x + DX[d] * t, -variant.floorTop * M.s + 0.005, start.z + DZ[d] * t);
        m.rotation.y = d === 1 ? -Math.PI / 2 : 0;
        if (rng() < 0.5) m.rotation.y += Math.PI;
        g.add(m);
      }
      // corridor colliders: two side walls + ceiling clamp handled by player
      const mid = new THREE.Vector3().copy(start).addScaledVector(new THREE.Vector3(DX[d], 0, DZ[d]), L / 2);
      const hw = M.innerHW;
      if (d === 0) { world.addBox(mid.x, 1.5, mid.z + hw + 0.25, L + 0.2, 3, 0.5); world.addBox(mid.x, 1.5, mid.z - hw - 0.25, L + 0.2, 3, 0.5); }
      else { world.addBox(mid.x + hw + 0.25, 1.5, mid.z, 0.5, 3, L + 0.2); world.addBox(mid.x - hw - 0.25, 1.5, mid.z, 0.5, 3, L + 0.2); }
      // handrails along one side
      const side = rng() < 0.5 ? 1 : -1;
      const off = hw - 0.06;
      const a = new THREE.Vector3(start.x + (d === 0 ? 0.4 : side * off), 1.05, start.z + (d === 0 ? side * off : 0.4));
      const b = new THREE.Vector3(start.x + (d === 0 ? L - 0.4 : side * off), 1.05, start.z + (d === 0 ? side * off : L - 0.4));
      addRail(kit, world, g, a, b);
      // dim corridor strip light
      const strip = box(d === 0 ? L * 0.9 : 0.05, 0.04, d === 0 ? 0.05 : L * 0.9, MAT.lightAmber);
      strip.position.set(mid.x + (d === 1 ? -side * (hw - 0.1) : 0), 0.06, mid.z + (d === 0 ? -side * (hw - 0.1) : 0));
      g.add(strip);
      allLights.push({ pos: mid.clone().setY(M.outerH * 0.8), color: 0xffb070, dim: true });
      const seg = { id: segments.length, kind: 'corridor', group: g, a: r, b: o, dir: d, mid, len: L, rect: d === 0 ? { x0: start.x, x1: start.x + L, z0: mid.z - hw, z1: mid.z + hw } : { x0: mid.x - hw, x1: mid.x + hw, z0: start.z, z1: start.z + L }, nbr: [r.seg, o.seg] };
      r.seg.nbr.push(seg); o.seg.nbr.push(seg);
      segments.push(seg); corridors.push(seg);
      (r.corr = r.corr || {})[d] = seg; (o.corr = o.corr || {})[(d + 2) % 4] = seg;
    });
  });
  // ---- nav grid ----
  let minX = 1e9, minZ = 1e9, maxX = -1e9, maxZ = -1e9;
  rooms.forEach(r => { minX = Math.min(minX, r.center.x - R); maxX = Math.max(maxX, r.center.x + R); minZ = Math.min(minZ, r.center.z - R); maxZ = Math.max(maxZ, r.center.z + R); });
  const nav = new NavGrid(minX, minZ, maxX, maxZ, 0.5);
  rooms.forEach(r => nav.markRect(r.center.x - R / 2 + 0.45, r.center.z - R / 2 + 0.45, r.center.x + R / 2 - 0.45, r.center.z + R / 2 - 0.45));
  corridors.forEach(c => { const q = c.rect, sh = 0.3; if (c.dir === 0) nav.markRect(q.x0 - 0.6, q.z0 + sh, q.x1 + 0.6, q.z1 - sh); else nav.markRect(q.x0 + sh, q.z0 - 0.6, q.x1 - sh, q.z1 + 0.6); });
  world.boxes.forEach(b => { if (b.tag === 'prop') nav.markRect(b.min.x - 0.3, b.min.z - 0.3, b.max.x + 0.3, b.max.z + 0.3, 0); });
  const level = { root, world, nav, rooms, path, segments, corridors, lights: allLights, M, R, H, P, seed };
  level.segmentAt = (x, z) => {
    for (const s of segments) { const q = s.rect; if (x >= q.x0 - 0.05 && x <= q.x1 + 0.05 && z >= q.z0 - 0.05 && z <= q.z1 + 0.05) return s; }
    return null;
  };
  return level;
}

function decorateRoom(kit, M, world, r, rng, g) {
  const R = M.R, H = M.H, c = r.center, half = R / 2;
  const free = d => !r.dirs.has(d);
  r.vents = []; r.spawn = [];
  // props in corners (kit crates & tanks), keep door lanes clear
  const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
  corners.forEach(([sx, sz]) => {
    if (r.type === 'airlock' || rng() < 0.3) return;
    const useCrate = kit.crates.length && rng() < 0.65;
    const src = useCrate ? kit.crates[Math.floor(rng() * kit.crates.length)] : (kit.tanks.length ? kit.tanks[Math.floor(rng() * kit.tanks.length)] : null);
    if (!src) return;
    const m = src.group.clone();
    const maxDim = Math.max(src.size.x, src.size.z);
    const sc = Math.min(1, 1.5 / maxDim);
    m.scale.setScalar(sc);
    const sizeX = src.size.x * sc, sizeZ = src.size.z * sc, sizeY = src.size.y * sc;
    const x = c.x + sx * (half - 0.35 - sizeX / 2), z = c.z + sz * (half - 0.35 - sizeZ / 2);
    m.position.set(x, 0, z); g.add(m);
    world.addBox(x, sizeY / 2, z, sizeX, sizeY, sizeZ, 'prop');
    if (useCrate && rng() < 0.4) { const m2 = src.group.clone(); m2.scale.setScalar(sc * 0.8); m2.position.set(x, sizeY, z); m2.rotation.y = 0.3; g.add(m2); world.addBox(x, sizeY + sizeY * 0.4, z, sizeX * 0.8, sizeY * 0.8, sizeZ * 0.8, 'prop'); }
  });
  // wall handrails on closed walls
  for (let d = 0; d < 4; d++) {
    if (!free(d) || rng() < 0.35) continue;
    const nx = DX[d], nz = DZ[d], w = half - 0.08;
    const a = new THREE.Vector3(c.x + nx * w + (nz ? -1.2 : 0), 1.1, c.z + nz * w + (nx ? -1.2 : 0));
    const b = new THREE.Vector3(c.x + nx * w + (nz ? 1.2 : 0), 1.1, c.z + nz * w + (nx ? 1.2 : 0));
    addRail(kit, world, g, a, b);
  }
  // vents (enemy spawn points): low wall vents + ceiling hatches
  for (let d = 0; d < 4; d++) {
    if (!free(d)) continue;
    const nx = DX[d], nz = DZ[d], off = (rng() - 0.5) * (R - 2.5);
    const p = new THREE.Vector3(c.x + nx * (half - 0.02) + (nz ? off : 0), 0.35, c.z + nz * (half - 0.02) + (nx ? off : 0));
    const v = box(nz ? 0.9 : 0.06, 0.5, nx ? 0.9 : 0.06, MAT.rubber); v.position.copy(p); g.add(v);
    for (let k = 0; k < 4; k++) { const s = box(nz ? 0.8 : 0.08, 0.04, nx ? 0.8 : 0.08, MAT.darkMetal); s.position.copy(p).add(new THREE.Vector3(-nx * 0.02, -0.18 + k * 0.12, -nz * 0.02)); g.add(s); }
    r.vents.push({ pos: new THREE.Vector3(p.x - nx * 0.5, 0, p.z - nz * 0.5), ceiling: false });
  }
  for (let k = 0; k < 2; k++) {
    const p = new THREE.Vector3(c.x + (rng() - 0.5) * (R - 2), H - 0.02, c.z + (rng() - 0.5) * (R - 2));
    const hatch = box(0.8, 0.04, 0.8, MAT.rubber); hatch.position.copy(p); g.add(hatch);
    const rim = box(0.9, 0.06, 0.06, MAT.darkMetal); rim.position.copy(p).add(new THREE.Vector3(0, -0.02, 0.42)); g.add(rim);
    const rim2 = rim.clone(); rim2.position.z -= 0.84; g.add(rim2);
    r.vents.push({ pos: new THREE.Vector3(p.x, H - 0.3, p.z), ceiling: true });
  }
  if (!r.vents.length) r.vents.push({ pos: c.clone().add(new THREE.Vector3(1, 0, 1)), ceiling: false });
  // airlock: player spawns and a knife bench in front of each player
  if (r.type === 'airlock') {
    const out = [...r.dirs][0] ?? 0;
    const fx = DX[out], fz = DZ[out], rx = -fz, rz = fx;
    r.forward = new THREE.Vector3(fx, 0, fz);
    r.playerSpawns = []; r.knifeSpots = [];
    for (let k = 0; k < 3; k++) {
      const lat = (k - 1) * 1.4;
      const sp = new THREE.Vector3(c.x - fx * 1.6 + rx * lat, 0, c.z - fz * 1.6 + rz * lat);
      r.playerSpawns.push(sp);
      const bench = new THREE.Vector3(sp.x + fx * 0.75, 0, sp.z + fz * 0.75);
      const tb = box(0.7, 0.9, 0.45, MAT.hullDark); tb.position.set(bench.x, 0.45, bench.z); tb.rotation.y = Math.atan2(fx, fz); g.add(tb);
      const top = box(0.74, 0.04, 0.5, MAT.darkMetal); top.position.set(bench.x, 0.92, bench.z); top.rotation.y = tb.rotation.y; g.add(top);
      const strip = box(0.6, 0.02, 0.03, MAT.lightAmber); strip.position.set(bench.x - fx * 0.26, 0.86, bench.z - fz * 0.26); strip.rotation.y = tb.rotation.y; g.add(strip);
      world.addBox(bench.x, 0.45, bench.z, Math.abs(fx) ? 0.45 : 0.7, 0.9, Math.abs(fx) ? 0.7 : 0.45, 'prop');
      r.knifeSpots.push(new THREE.Vector3(bench.x, 0.96, bench.z));
    }
    // big sealed airlock door behind the crew
    const back = (out + 2) % 4;
    const dp = new THREE.Vector3(c.x + DX[back] * (half - 0.05), 1.3, c.z + DZ[back] * (half - 0.05));
    const door = box(DX[back] ? 0.1 : 2.6, 2.6, DZ[back] ? 0.1 : 2.6, MAT.hullRust); door.position.copy(dp); g.add(door);
    for (let s = -2; s <= 2; s++) { const st = box(DX[back] ? 0.12 : 0.18, 2.6, DZ[back] ? 0.12 : 0.18, MAT.lightRed); st.position.copy(dp).add(new THREE.Vector3(DZ[back] ? s * 0.5 : 0, 0, DX[back] ? s * 0.5 : 0)); st.scale.set(DX[back] ? 1 : 0.15, 0.02, DZ[back] ? 1 : 0.15); st.position.y = 2.65; g.add(st); }
  }
  if (r.type === 'armory') {
    r.blasterSpots = [];
    const into = r.from ?? 0; const fx = -DX[into], fz = -DZ[into]; const rx = -fz, rz = fx;
    for (let k = 0; k < 3; k++) {
      const lat = (k - 1) * 1.1;
      const p = new THREE.Vector3(c.x + fx * 1.2 + rx * lat, 0, c.z + fz * 1.2 + rz * lat);
      const ped = box(0.55, 1.0, 0.55, MAT.hullDark); ped.position.set(p.x, 0.5, p.z); g.add(ped);
      const glow = box(0.5, 0.03, 0.5, MAT.lightAmber); glow.position.set(p.x, 1.015, p.z); g.add(glow);
      world.addBox(p.x, 0.5, p.z, 0.55, 1.0, 0.55, 'prop');
      r.blasterSpots.push(new THREE.Vector3(p.x, 1.1, p.z));
    }
  }
}
