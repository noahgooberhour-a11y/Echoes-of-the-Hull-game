// Particles, gore decals, stringy goo strands, debris and ambient dust
import * as THREE from 'three';
import * as T from './textures.js';
import { Debris, rand } from './util.js';

const VS = `
attribute float size; attribute vec4 col; varying vec4 vCol; uniform float scale;
void main(){ vCol = col; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = size * scale * projectionMatrix[1][1] / max(0.05, -mv.z); gl_Position = projectionMatrix * mv; }`;
const FS = `uniform sampler2D map; varying vec4 vCol; void main(){ vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(vCol.rgb, vCol.a * t.a); if (gl_FragColor.a < 0.01) discard; }`;

class ParticleSystem {
  constructor(scene, cap, blending, gravity = 9.8, drag = 0.5) {
    this.cap = cap; this.n = 0; this.gravity = gravity; this.drag = drag;
    this.pos = new Float32Array(cap * 3); this.col = new Float32Array(cap * 4); this.size = new Float32Array(cap);
    this.vel = new Float32Array(cap * 3); this.life = new Float32Array(cap); this.max = new Float32Array(cap); this.base = new Float32Array(cap * 4); this.size0 = new Float32Array(cap); this.flags = new Uint8Array(cap);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('col', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({ uniforms: { map: { value: T.softDot() }, scale: { value: 450 } }, vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, blending });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false; scene.add(this.points);
    this.geo = g;
  }
  emit(p, v, color, alpha, size, life, flag = 0) {
    let i = this.n < this.cap ? this.n++ : Math.floor(Math.random() * this.cap);
    this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
    this.vel[i * 3] = v.x; this.vel[i * 3 + 1] = v.y; this.vel[i * 3 + 2] = v.z;
    this.base[i * 4] = color.r; this.base[i * 4 + 1] = color.g; this.base[i * 4 + 2] = color.b; this.base[i * 4 + 3] = alpha;
    this.size0[i] = size; this.life[i] = 0; this.max[i] = life; this.flags[i] = flag;
  }
  update(dt, onFloor) {
    for (let i = 0; i < this.n; i++) {
      this.life[i] += dt;
      if (this.life[i] >= this.max[i]) {
        const j = --this.n;
        if (i !== j) {
          for (let k = 0; k < 3; k++) { this.pos[i * 3 + k] = this.pos[j * 3 + k]; this.vel[i * 3 + k] = this.vel[j * 3 + k]; }
          for (let k = 0; k < 4; k++) this.base[i * 4 + k] = this.base[j * 4 + k];
          this.size0[i] = this.size0[j]; this.life[i] = this.life[j]; this.max[i] = this.max[j]; this.flags[i] = this.flags[j];
        }
        i--; continue;
      }
      const dr = Math.max(0, 1 - this.drag * dt);
      this.vel[i * 3 + 1] -= this.gravity * dt;
      this.vel[i * 3] *= dr; this.vel[i * 3 + 1] *= dr; this.vel[i * 3 + 2] *= dr;
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.pos[i * 3 + 1] < 0.01) {
        this.pos[i * 3 + 1] = 0.01;
        if (onFloor && this.flags[i] === 1 && this.vel[i * 3 + 1] < -0.5) { onFloor(this.pos[i * 3], this.pos[i * 3 + 2]); this.flags[i] = 0; }
        this.vel[i * 3 + 1] *= -0.2; this.vel[i * 3] *= 0.5; this.vel[i * 3 + 2] *= 0.5;
      }
      const f = this.life[i] / this.max[i];
      this.col[i * 4] = this.base[i * 4]; this.col[i * 4 + 1] = this.base[i * 4 + 1]; this.col[i * 4 + 2] = this.base[i * 4 + 2];
      this.col[i * 4 + 3] = this.base[i * 4 + 3] * (1 - f * f);
      this.size[i] = this.size0[i] * (1 - f * 0.4);
    }
    this.geo.setDrawRange(0, this.n);
    this.geo.attributes.position.needsUpdate = true; this.geo.attributes.col.needsUpdate = true; this.geo.attributes.size.needsUpdate = true;
  }
}

// Stringy goo strand between two moving anchors (verlet rope rendered with instanced cylinders)
class Strand {
  constructor(getA, getB, opts) {
    this.getA = getA; this.getB = getB; this.n = opts.n || 7; this.r0 = opts.radius || 0.006; this.breakAt = opts.breakAt || 0.4;
    this.pts = []; this.prev = [];
    const a = getA(), b = getB();
    for (let i = 0; i < this.n; i++) { const p = new THREE.Vector3().lerpVectors(a, b, i / (this.n - 1)); this.pts.push(p); this.prev.push(p.clone()); }
    this.rest = Math.max(0.02, a.distanceTo(b)) / (this.n - 1);
    this.broken = false; this.age = 0; this.dead = false; this.jitter = new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).multiplyScalar(0.01);
  }
  step(dt) {
    this.age += dt;
    const a = this.getA(), b = this.getB();
    for (let i = 0; i < this.n; i++) {
      const p = this.pts[i], q = this.prev[i];
      const vx = (p.x - q.x) * 0.96, vy = (p.y - q.y) * 0.96, vz = (p.z - q.z) * 0.96;
      q.copy(p); p.x += vx; p.y += vy - 9.8 * dt * dt * 0.6; p.z += vz;
    }
    if (!this.broken) { this.pts[0].copy(a).add(this.jitter); this.pts[this.n - 1].copy(b).add(this.jitter); }
    for (let it = 0; it < 4; it++) for (let i = 0; i < this.n - 1; i++) {
      const p = this.pts[i], q = this.pts[i + 1];
      const d = p.distanceTo(q); if (d < 1e-6) continue;
      const target = this.rest * (this.broken ? 1 : 1.0);
      if (d < target) continue; // goo only pulls, sags freely
      const k = (d - target) / d * 0.5 * 0.35;
      const dx = (q.x - p.x) * k, dy = (q.y - p.y) * k, dz = (q.z - p.z) * k;
      if (this.broken || i > 0) { p.x += dx; p.y += dy; p.z += dz; }
      if (this.broken || i + 1 < this.n - 1) { q.x -= dx; q.y -= dy; q.z -= dz; }
    }
    if (!this.broken) {
      this.pts[0].copy(a); this.pts[this.n - 1].copy(b);
      if (a.distanceTo(b) > this.breakAt) { this.broken = true; this.brokeAt = this.age; return 'snap'; }
    } else if (this.age - this.brokeAt > 1.4) this.dead = true;
    return null;
  }
  length() { let L = 0; for (let i = 0; i < this.n - 1; i++) L += this.pts[i].distanceTo(this.pts[i + 1]); return L; }
}

export class FX {
  constructor(scene, world) {
    this.scene = scene; this.world = world;
    this.sparks = new ParticleSystem(scene, 900, THREE.AdditiveBlending, 6, 1.2);
    this.glow = new ParticleSystem(scene, 500, THREE.AdditiveBlending, 0, 2.5);
    this.blood = new ParticleSystem(scene, 900, THREE.NormalBlending, 9.8, 0.4);
    this.smoke = new ParticleSystem(scene, 400, THREE.NormalBlending, -0.4, 1.5);
    this.decals = []; this.strands = []; this.debris = []; this.pools = [];
    const splat = T.splatTex();
    this.bloodMat = new THREE.MeshStandardMaterial({ color: 0x1e3a0a, alphaMap: splat, transparent: true, roughness: 0.12, metalness: 0.1, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, emissive: 0x0a2a02, emissiveIntensity: 0.6 });
    this.scorchMat = new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: T.scorchTex(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, opacity: 0.85 });
    this.decalGeo = new THREE.PlaneGeometry(1, 1);
    // goo strand instanced segments
    this.gooMat = new THREE.MeshStandardMaterial({ color: 0x2f5a12, emissive: 0x153a05, emissiveIntensity: 0.7, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.92 });
    const seg = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true); seg.translate(0, 0.5, 0);
    this.gooMesh = new THREE.InstancedMesh(seg, this.gooMat, 600); this.gooMesh.count = 0; this.gooMesh.frustumCulled = false; scene.add(this.gooMesh);
    this.dust = this.makeDust(scene);
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._v = new THREE.Vector3(); this._s = new THREE.Vector3(); this._up = new THREE.Vector3(0, 1, 0);
  }
  setScale(s) { [this.sparks, this.glow, this.blood, this.smoke].forEach(p => p.mat.uniforms.scale.value = s); this.dust.material.uniforms.scale.value = s; }
  makeDust(scene) {
    const N = 1600, pos = new Float32Array(N * 3), col = new Float32Array(N * 4), size = new Float32Array(N);
    for (let i = 0; i < N; i++) { pos[i * 3] = rand(-8, 8); pos[i * 3 + 1] = rand(0, 3); pos[i * 3 + 2] = rand(-8, 8); col[i * 4] = .75; col[i * 4 + 1] = .8; col[i * 4 + 2] = .78; col[i * 4 + 3] = rand(0.08, 0.35); size[i] = rand(0.006, 0.02); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('col', new THREE.BufferAttribute(col, 4)); g.setAttribute('size', new THREE.BufferAttribute(size, 1));
    const mat = new THREE.ShaderMaterial({ uniforms: { map: { value: T.softDot() }, scale: { value: 450 } }, vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const p = new THREE.Points(g, mat); p.frustumCulled = false; scene.add(p);
    p.userData.vel = Array.from({ length: N }, () => new THREE.Vector3(rand(-.03, .03), rand(-.02, .02), rand(-.03, .03)));
    return p;
  }
  updateDust(dt, center, t) {
    const p = this.dust.geometry.attributes.position, a = p.array, v = this.dust.userData.vel;
    for (let i = 0; i < v.length; i++) {
      a[i * 3] += (v[i].x + Math.sin(t * 0.3 + i) * 0.01) * dt; a[i * 3 + 1] += v[i].y * dt; a[i * 3 + 2] += (v[i].z + Math.cos(t * 0.27 + i) * 0.01) * dt;
      // wrap around the viewer
      let dx = a[i * 3] - center.x, dz = a[i * 3 + 2] - center.z;
      if (dx > 8) a[i * 3] -= 16; else if (dx < -8) a[i * 3] += 16;
      if (dz > 8) a[i * 3 + 2] -= 16; else if (dz < -8) a[i * 3 + 2] += 16;
      if (a[i * 3 + 1] > 3.2) a[i * 3 + 1] = 0.05; else if (a[i * 3 + 1] < 0) a[i * 3 + 1] = 3.1;
    }
    p.needsUpdate = true;
  }
  // ---- emitters ----
  sparkBurst(p, n = 30, dir = null, color = new THREE.Color(1, .7, .3), speed = 4) {
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3(rand(-1, 1), rand(-0.3, 1), rand(-1, 1)).normalize().multiplyScalar(rand(0.3, 1) * speed);
      if (dir) v.addScaledVector(dir, speed * 0.7);
      this.sparks.emit(p, v, color, 1, rand(0.006, 0.014), rand(0.25, 0.8));
    }
    this.glow.emit(p, new THREE.Vector3(), color, 0.9, 0.25, 0.12);
  }
  plasmaSplash(p, n) {
    const c = new THREE.Color(1, .55, .12);
    for (let i = 0; i < 26; i++) { const v = new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize().multiplyScalar(rand(1, 4)); if (n) v.addScaledVector(n, 2); this.sparks.emit(p, v, c, 1, rand(0.01, 0.02), rand(0.2, 0.6)); }
    this.glow.emit(p, new THREE.Vector3(), c, 1, 0.5, 0.18);
    for (let i = 0; i < 5; i++) this.smoke.emit(p, new THREE.Vector3(rand(-.2, .2), rand(0, .3), rand(-.2, .2)), new THREE.Color(.15, .13, .12), 0.4, rand(0.08, 0.16), rand(1, 2));
    if (n) this.decal(p, n, 0.22, this.scorchMat, 12);
  }
  bloodBurst(p, n = 40, dir = null, speed = 2.5) {
    const c = new THREE.Color(0.12, 0.26, 0.04);
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3(rand(-1, 1), rand(-0.2, 1.2), rand(-1, 1)).normalize().multiplyScalar(rand(0.2, 1) * speed);
      if (dir) v.addScaledVector(dir, speed * 0.6);
      this.blood.emit(p, v, c, 0.95, rand(0.008, 0.03), rand(0.6, 1.5), Math.random() < 0.25 ? 1 : 0);
    }
  }
  drip(p) { this.blood.emit(p, new THREE.Vector3(rand(-.05, .05), -0.2, rand(-.05, .05)), new THREE.Color(.12, .26, .04), 0.95, rand(0.006, 0.012), 1.2, 1); }
  bloodPool(x, z, size = 0.9) {
    const m = new THREE.Mesh(this.decalGeo, this.bloodMat);
    m.rotation.x = -Math.PI / 2; m.rotation.z = Math.random() * 6.28; m.position.set(x, 0.012 + this.pools.length * 0.0004 % 0.008, z);
    m.scale.setScalar(0.05); this.scene.add(m);
    this.pools.push({ m, target: size, age: 0 });
    if (this.pools.length > 70) { const o = this.pools.shift(); this.scene.remove(o.m); }
  }
  decal(p, n, size, mat, life = 30) {
    const m = new THREE.Mesh(this.decalGeo, mat);
    m.position.copy(p).addScaledVector(n, 0.01); m.lookAt(this._v.copy(p).add(n)); m.scale.setScalar(size);
    this.scene.add(m); this.decals.push({ m, life, age: 0 });
    if (this.decals.length > 60) { const o = this.decals.shift(); this.scene.remove(o.m); }
  }
  clear() {
    [...this.decals, ...this.pools].forEach(d => this.scene.remove(d.m)); this.decals = []; this.pools = [];
    this.debris.forEach(d => this.scene.remove(d.obj)); this.debris = []; this.strands = [];
    [this.sparks, this.glow, this.blood, this.smoke].forEach(p => { p.n = 0; p.geo.setDrawRange(0, 0); });
    this.gooMesh.count = 0;
  }
  strand(getA, getB, opts = {}) { const s = new Strand(getA, getB, opts); this.strands.push(s); return s; }
  addDebris(obj, vel, ang, opts) { this.scene.add(obj); const d = new Debris(obj, vel, ang, opts); this.debris.push(d); return d; }
  update(dt) {
    this.sparks.update(dt); this.glow.update(dt); this.smoke.update(dt);
    this.blood.update(dt, (x, z) => { if (Math.random() < 0.35) this.bloodPool(x, z, rand(0.08, 0.2)); });
    for (const p of this.pools) { if (p.age < 3) { p.age += dt; const s = p.target * (1 - Math.exp(-p.age * 1.6)); p.m.scale.setScalar(Math.max(0.05, s)); } }
    for (let i = this.decals.length - 1; i >= 0; i--) { const d = this.decals[i]; d.age += dt; if (d.age > d.life) { this.scene.remove(d.m); this.decals.splice(i, 1); } }
    // debris
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i]; d.step(dt, this.world);
      if (d.age > d.life) { this.scene.remove(d.obj); this.debris.splice(i, 1); }
    }
    // strands
    let k = 0; const M = this._m;
    for (let i = this.strands.length - 1; i >= 0; i--) {
      const s = this.strands[i]; const ev = s.step(dt);
      if (ev === 'snap') { s.pts.forEach((p, j) => { if (j % 2) this.drip(p); }); if (this.onSnap) this.onSnap(s.pts[Math.floor(s.n / 2)]); }
      if (s.dead) { this.strands.splice(i, 1); continue; }
      const L = s.length(), stretch = Math.max(1, L / Math.max(0.01, s.rest * (s.n - 1)));
      const r = s.r0 / Math.sqrt(stretch) * (s.broken ? Math.max(0, 1 - (s.age - s.brokeAt) / 1.4) : 1);
      for (let j = 0; j < s.n - 1 && k < 600; j++) {
        const a = s.pts[j], b = s.pts[j + 1];
        const d = this._v.subVectors(b, a); const len = d.length(); if (len < 1e-5) continue;
        this._q.setFromUnitVectors(this._up, d.divideScalar(len));
        const thin = 0.55 + 0.45 * Math.sin(Math.PI * (j + 0.5) / (s.n - 1));
        M.compose(a, this._q, this._s.set(r * thin, len, r * thin));
        this.gooMesh.setMatrixAt(k++, M);
      }
      if (!s.broken && Math.random() < dt * 3) this.drip(s.pts[Math.floor(Math.random() * s.n)]);
    }
    this.gooMesh.count = k; this.gooMesh.instanceMatrix.needsUpdate = true;
  }
}
