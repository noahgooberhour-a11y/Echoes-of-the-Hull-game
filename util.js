import * as THREE from 'three';

export const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const damp = (k, dt) => 1 - Math.exp(-k * dt);
export const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
export const pick = (arr, r = Math.random) => arr[Math.floor(r() * arr.length) % arr.length];

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// quaternion whose rotation maps model axes X,Y,Z onto the given (orthonormal) images
export function basisQuat(xImg, yImg, zImg) {
  const m = new THREE.Matrix4().makeBasis(xImg, yImg, zImg);
  return new THREE.Quaternion().setFromRotationMatrix(m);
}

export function axisQuat(x, y, z, ang) {
  return new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(x, y, z).normalize(), ang);
}

// simple 1D smooth noise for tremor
export function noise1(t) {
  const i = Math.floor(t), f = t - i;
  const h = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
  const u = f * f * (3 - 2 * f);
  return (h(i) * (1 - u) + h(i + 1) * u) * 2 - 1;
}

export function segPointDist(a, b, p, outClosest) {
  const ab = _t1.subVectors(b, a);
  const t = clamp(_t2.subVectors(p, a).dot(ab) / Math.max(1e-9, ab.lengthSq()), 0, 1);
  const c = (outClosest || _t3).copy(a).addScaledVector(ab, t);
  return c.distanceTo(p);
}
// closest distance between two segments
export function segSegDist(p1, q1, p2, q2) {
  const d1 = _s1.subVectors(q1, p1), d2 = _s2.subVectors(q2, p2), r = _s3.subVectors(p1, p2);
  const a = d1.dot(d1), e = d2.dot(d2), f = d2.dot(r);
  let s, t;
  if (a <= 1e-9 && e <= 1e-9) return r.length();
  if (a <= 1e-9) { s = 0; t = clamp(f / e, 0, 1); }
  else {
    const c = d1.dot(r);
    if (e <= 1e-9) { t = 0; s = clamp(-c / a, 0, 1); }
    else {
      const b = d1.dot(d2), den = a * e - b * b;
      s = den !== 0 ? clamp((b * f - c * e) / den, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp(-c / a, 0, 1); } else if (t > 1) { t = 1; s = clamp((b - c) / a, 0, 1); }
    }
  }
  const c1 = _s4.copy(p1).addScaledVector(d1, s), c2 = _s5.copy(p2).addScaledVector(d2, t);
  return c1.distanceTo(c2);
}
const _t1 = new THREE.Vector3(), _t2 = new THREE.Vector3(), _t3 = new THREE.Vector3();
const _s1 = new THREE.Vector3(), _s2 = new THREE.Vector3(), _s3 = new THREE.Vector3(), _s4 = new THREE.Vector3(), _s5 = new THREE.Vector3();

// velocity tracker for hands/weapons
export class VelTracker {
  constructor() { this.prev = new THREE.Vector3(); this.vel = new THREE.Vector3(); this.has = false; this.hist = []; }
  update(p, dt) {
    if (this.has && dt > 0) {
      const v = new THREE.Vector3().subVectors(p, this.prev).divideScalar(dt);
      this.hist.push(v); if (this.hist.length > 5) this.hist.shift();
      this.vel.set(0, 0, 0); this.hist.forEach(h => this.vel.add(h)); this.vel.divideScalar(this.hist.length);
    }
    this.prev.copy(p); this.has = true;
  }
}

// Rigid body for debris / ragdolls (no rotation coupling, but spins)
export class Debris {
  constructor(obj, vel, angVel, opts = {}) {
    this.obj = obj; this.vel = vel.clone(); this.ang = angVel.clone();
    this.radius = opts.radius ?? 0.08; this.bounce = opts.bounce ?? 0.3; this.life = opts.life ?? 15;
    this.age = 0; this.sleep = false; this.onLand = opts.onLand; this.landed = false; this.friction = opts.friction ?? 4; this.twitch = opts.twitch || 0; this.tag = opts.tag;
  }
  step(dt, world) {
    this.age += dt;
    // severed limbs twitch on the floor for a while before going limp
    if (this.twitch && this.age < this.twitch && this.landed && Math.random() < dt * 9 * (1 - this.age / this.twitch)) {
      this.sleep = false; this.ang.set((Math.random() - .5) * 18, (Math.random() - .5) * 18, (Math.random() - .5) * 18); this.vel.y += 0.6 + Math.random() * 0.6; this.vel.x += (Math.random() - .5) * 0.6; this.vel.z += (Math.random() - .5) * 0.6;
    }
    if (this.sleep) return;
    const o = this.obj;
    this.vel.y -= 9.8 * dt;
    o.position.addScaledVector(this.vel, dt);
    const w = this.ang.length();
    if (w > 1e-4) { _q.setFromAxisAngle(_t1.copy(this.ang).divideScalar(w), w * dt); o.quaternion.premultiply(_q); }
    if (o.position.y < this.radius) {
      o.position.y = this.radius;
      if (this.vel.y < -0.5 && this.onLand && !this.landed) { this.landed = true; this.onLand(this); }
      this.vel.y = -this.vel.y * this.bounce;
      this.vel.x *= Math.max(0, 1 - this.friction * dt); this.vel.z *= Math.max(0, 1 - this.friction * dt);
      this.ang.multiplyScalar(Math.max(0, 1 - 3 * dt));
      if (this.vel.lengthSq() < 0.02 && Math.abs(this.vel.y) < 0.3) { this.sleep = true; }
    }
    if (world) {
      const n = world.pushSphere(o.position, this.radius);
      if (n) { const vn = this.vel.dot(n); if (vn < 0) this.vel.addScaledVector(n, -vn * (1 + this.bounce)); }
    }
  }
}
const _q = new THREE.Quaternion();
