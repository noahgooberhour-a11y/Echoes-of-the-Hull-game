// Sci-fi knife and the QuadBlaster plasma pistol, plus plasma bolts
import * as THREE from 'three';
import { basisQuat } from './util.js';
import { Audio } from './audio.js';

const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const v = (x, y, z) => new THREE.Vector3(x, y, z);
// hold orientations relative to grip space (see glove.js for the axes)
export const AIM_TILT = THREE.MathUtils.degToRad(30);
export const HOLD = {
  // pistol: model -Z (barrel) -> knuckles (-Y) tilted toward the thumb; model +Y -> thumb (-Z)
  pistol: new THREE.Quaternion().setFromAxisAngle(X, -Math.PI / 2 + AIM_TILT),
  // knife forward grip: blade (+Y) out of the thumb side, edge forward
  knifeFwd: basisQuat(v(-1, 0, 0), v(0, -0.34, -0.94).normalize(), v(0, 0.94, -0.34).normalize()),
  // reverse / ice-pick grip: blade out of the pinky side
  knifeRev: basisQuat(v(1, 0, 0), v(0, 0, 1), v(0, 1, 0)),
};
// fix knifeFwd handedness: build from blade & edge
(() => {
  const blade = v(0, -0.34, -0.94).normalize(), edgeImg = v(0, -0.94, 0.34).normalize(); // model -Z -> forward-ish
  const zImg = edgeImg.clone().negate(); const xImg = new THREE.Vector3().crossVectors(blade, zImg);
  HOLD.knifeFwd = basisQuat(xImg, blade, zImg);
  const bladeR = v(0, 0, 1), edgeR = v(0, -1, 0); const zR = edgeR.clone().negate(); const xR = new THREE.Vector3().crossVectors(bladeR, zR);
  HOLD.knifeRev = basisQuat(xR, bladeR, zR);
})();

let nextId = 1;
export class Item {
  constructor(type, obj, id) {
    this.type = type; this.obj = obj; this.id = id ?? (type + (nextId++));
    this.state = 'world'; this.holder = null; this.side = null; this.slot = null;
    this.vel = new THREE.Vector3(); this.ang = new THREE.Vector3(); this.resting = true;
    this.smoothPos = new THREE.Vector3(); this.smoothQuat = new THREE.Quaternion(); this.hasSmooth = false;
  }
  grabPoint(out) { return out.copy(this.obj.position); }
  physics(dt, world) {
    if (this.state !== 'world' || this.resting) return;
    this.vel.y -= 9.8 * dt;
    this.obj.position.addScaledVector(this.vel, dt);
    const w = this.ang.length(); if (w > 1e-3) this.obj.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(this.ang.clone().divideScalar(w), w * dt));
    if (world) { const n = world.pushSphere(this.obj.position, 0.05); if (n) { const vn = this.vel.dot(n); if (vn < 0) this.vel.addScaledVector(n, -vn * 1.3); this.vel.multiplyScalar(0.7); Audio.play('thud', this.obj.position, { vol: .4 }); } }
    const floorY = this.floorY ?? 0.03;
    if (this.obj.position.y < floorY) {
      this.obj.position.y = floorY; if (this.vel.y < -1) Audio.play('thud', this.obj.position, { vol: .5 });
      this.vel.y *= -0.25; this.vel.x *= 0.6; this.vel.z *= 0.6; this.ang.multiplyScalar(0.5);
      if (this.vel.lengthSq() < 0.05) { this.resting = true; this.vel.set(0, 0, 0); this.layFlat(); }
    }
  }
  layFlat() { // settle onto its side
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.obj.quaternion); fwd.y = 0; if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1); fwd.normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), fwd);
    if (this.type === 'knife') q.multiply(new THREE.Quaternion().setFromAxisAngle(X, -Math.PI / 2)).multiply(new THREE.Quaternion().setFromAxisAngle(Y, Math.PI / 2));
    else q.multiply(new THREE.Quaternion().setFromAxisAngle(Z, Math.PI / 2));
    this.obj.quaternion.copy(q);
  }
  drop(vel, ang) { this.state = 'world'; this.holder = null; this.side = null; this.vel.copy(vel || new THREE.Vector3()); this.ang.copy(ang || new THREE.Vector3()); this.resting = false; this.hasSmooth = false; }
}

export class Knife extends Item {
  constructor(assets, id) {
    const obj = assets.knife.template.clone(true);
    super('knife', obj, id);
    this.tipY = assets.knife.tipY; this.bladeStartY = assets.knife.bladeStart;
    this.grip = 'fwd'; this.flipT = 1; this.flipFrom = 'fwd';
    this.lastHit = new Map();
    this.tipPrev = new THREE.Vector3(); this.tipVel = new THREE.Vector3(); this.hasPrev = false;
  }
  holdQuat(out = new THREE.Quaternion()) {
    const a = this.flipFrom === 'fwd' ? HOLD.knifeFwd : HOLD.knifeRev, b = this.grip === 'fwd' ? HOLD.knifeFwd : HOLD.knifeRev;
    if (this.flipT >= 1) return out.copy(b);
    // spin through the flip
    const t = this.flipT;
    out.slerpQuaternions(a, b, t);
    out.multiply(new THREE.Quaternion().setFromAxisAngle(Z, Math.sin(t * Math.PI) * 1.2));
    return out;
  }
  flip() { this.flipFrom = this.grip; this.grip = this.grip === 'fwd' ? 'rev' : 'fwd'; this.flipT = 0; Audio.play('flip', this.obj.position); }
  update(dt) { if (this.flipT < 1) this.flipT = Math.min(1, this.flipT + dt / 0.22); }
  bladeSegment(a, b) {
    a.set(0, this.bladeStartY, 0).applyMatrix4(this.obj.matrixWorld);
    b.set(0, this.tipY, 0).applyMatrix4(this.obj.matrixWorld);
  }
  probes() { return [{ p: new THREE.Vector3(0, this.tipY - 0.01, 0), r: 0.012 }, { p: new THREE.Vector3(0, (this.tipY + this.bladeStartY) / 2, 0), r: 0.018 }]; }
}

export class Blaster extends Item {
  constructor(assets, id) {
    const src = assets.blaster;
    const obj = src.template.clone(true);
    super('blaster', obj, id);
    // per-instance materials so heat glow is independent
    this.coilMat = src.mats.mCoil.clone(); this.muzzleMat = src.mats.mMuzzle.clone();
    obj.traverse(o => { if (o.isMesh) { if (Array.isArray(o.material)) o.material = o.material.map(m => m === src.mats.mCoil ? this.coilMat : m === src.mats.mMuzzle ? this.muzzleMat : m); else if (o.material === src.mats.mCoil) o.material = this.coilMat; else if (o.material === src.mats.mMuzzle) o.material = this.muzzleMat; } });
    this.muzzle = src.muzzle.clone(); this.trigger = src.trigger.clone();
    this.shots = 0; this.cool = 0; this.kick = 0; this.maxShots = 5; this.coolTime = 10;
    // heat pips on the back of the frame
    this.pips = [];
    const pm = new THREE.MeshBasicMaterial({ color: 0xff8a2a });
    for (let i = 0; i < 5; i++) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.004, 0.01), pm.clone());
      p.position.set(-0.012 + i * 0.006, src.box.max.y + 0.003, src.box.max.z - 0.05);
      obj.add(p); this.pips.push(p);
    }
    this.light = null;
  }
  holdQuat(out = new THREE.Quaternion()) { return out.copy(HOLD.pistol); }
  muzzleWorld(p, dir) {
    p.copy(this.muzzle).applyMatrix4(this.obj.matrixWorld);
    dir.set(0, 0, -1).applyQuaternion(this.obj.quaternion).normalize();
  }
  canFire() { return this.cool <= 0 && this.shots < this.maxShots; }
  fired() {
    this.shots++; this.kick = 1;
    if (this.shots >= this.maxShots) { this.cool = this.coolTime; Audio.play('overheat', this.obj.position, { delay: .15 }); }
  }
  vent() { if (this.cool <= 0 && this.shots > 0) { this.cool = this.coolTime * (this.shots / this.maxShots); this.shots = this.maxShots; Audio.play('overheat', this.obj.position); } }
  update(dt) {
    this.kick = Math.max(0, this.kick - dt * 7);
    if (this.cool > 0) {
      this.cool -= dt;
      if (this.cool <= 0) { this.cool = 0; this.shots = 0; Audio.play('ventReady', this.obj.position); }
    }
    // coil glow: bright orange when ready, red & dim while cooling, flare when firing
    const heat = this.shots / this.maxShots;
    if (this.cool > 0) {
      const f = 1 - this.cool / this.coolTime;
      this.coilMat.emissive.setRGB(1, 0.12 + 0.3 * f, 0.02); this.coilMat.emissiveIntensity = 0.6 + 1.6 * f + Math.sin(performance.now() * 0.02) * 0.15;
    } else {
      this.coilMat.emissive.setRGB(1, 0.42 - heat * 0.2, 0.02); this.coilMat.emissiveIntensity = 2.6 + this.kick * 4;
    }
    this.muzzleMat.emissiveIntensity = 1 + this.kick * 8;
    this.pips.forEach((p, i) => { const on = this.cool > 0 ? (i / 5 < 1 - this.cool / this.coolTime) : i >= this.shots; p.material.color.setHex(on ? (this.cool > 0 ? 0xff3010 : 0xff9a3a) : 0x1a0a04); });
  }
  probes() { return [{ p: this.muzzle.clone().add(new THREE.Vector3(0, 0, 0.01)), r: 0.025 }, { p: new THREE.Vector3(0, 0.035, -0.12), r: 0.03 }, { p: new THREE.Vector3(0, 0.0, 0.0), r: 0.03 }]; }
}

// orange plasma bolt
const boltGeo = new THREE.CapsuleGeometry(0.012, 0.16, 3, 8); boltGeo.rotateX(Math.PI / 2);
const boltCore = new THREE.MeshBasicMaterial({ color: 0xffe2b0 });
const haloGeo = new THREE.CapsuleGeometry(0.03, 0.2, 3, 8); haloGeo.rotateX(Math.PI / 2);
const boltHalo = new THREE.MeshBasicMaterial({ color: 0xff6a10, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
export class Bolt {
  constructor(scene, pos, dir, ownerLocal, ownerId) {
    this.pos = pos.clone(); this.dir = dir.clone(); this.speed = 42; this.life = 2.2; this.local = ownerLocal; this.owner = ownerId;
    this.mesh = new THREE.Group();
    this.mesh.add(new THREE.Mesh(boltGeo, boltCore)); this.mesh.add(new THREE.Mesh(haloGeo, boltHalo));
    this.mesh.position.copy(pos); this.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), dir);
    scene.add(this.mesh); this.dead = false; this.scene = scene;
  }
  kill() { this.dead = true; this.scene.remove(this.mesh); }
}
