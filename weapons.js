// Sci-fi knife and the QuadBlaster plasma pistol, plus plasma bolts
import * as THREE from 'three';
import { basisQuat } from './util.js';
import { Audio } from './audio.js';
import * as T from './textures.js';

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

let CTX = null; // game context (fx / scene / time)
export function setWeaponContext(g) { CTX = g; }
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
    this.stain = 0; this.dripT = 0; this.time = Math.random() * 10;
    // per-knife layered plasma shader: white-hot core, emerald fresnel edge, two scrolling turbulence layers
    const mesh = obj.children[0];
    const mats = mesh.material.slice();
    const blade = mats[2].clone(); mats[2] = blade; mesh.material = mats;
    this.uni = { uTime: { value: 0 }, uStain: { value: 0 }, uHeat: { value: 1 } };
    blade.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, this.uni);
      sh.fragmentShader = 'uniform float uTime; uniform float uStain; uniform float uHeat;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { vec3 vd = normalize( vViewPosition ); float fres = pow( 1.0 - abs( dot( normalize( vNormal ), vd ) ), 2.0 );
          vec2 q = vEmissiveMapUv;
          float n1 = sin( q.y * 38.0 - uTime * 9.0 + sin( q.x * 23.0 + uTime * 3.0 ) * 2.0 );
          float n2 = sin( q.y * 71.0 + uTime * 14.0 + cos( q.x * 41.0 - uTime * 5.0 ) * 1.6 );
          float turb = 0.6 + 0.25 * n1 + 0.15 * n2;
          vec3 core = vec3( 1.0, 1.0, 0.92 ) * 2.6, edge = vec3( 0.12, 1.0, 0.38 ) * 2.4;
          vec3 plasma = mix( core, edge, clamp( fres * 1.6 + 0.25, 0.0, 1.0 ) ) * turb * uHeat;
          totalEmissiveRadiance = mix( plasma, totalEmissiveRadiance * 0.3 + vec3( 0.02, 0.18, 0.12 ), uStain * 0.75 ); }`);
    };
    blade.customProgramCacheKey = () => 'plasmaBlade';
    this.bladeMat = blade;
    // energy arcs from the hilt emitter into the blade base
    const ag = new THREE.BufferGeometry(); ag.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * 18), 3));
    this.arcs = new THREE.LineSegments(ag, new THREE.LineBasicMaterial({ color: 0xa8ffc8, transparent: true, opacity: .9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.arcs.frustumCulled = false; obj.add(this.arcs);
    // heat shimmer sheath around the blade
    const len = this.tipY - this.bladeStartY;
    const sg = new THREE.PlaneGeometry(0.05, len, 1, 8); sg.translate(0, this.bladeStartY + len / 2, 0);
    this.sheath = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ color: 0x3aff7a, transparent: true, opacity: .12, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    const s2 = this.sheath.clone(); s2.rotation.y = Math.PI / 2; obj.add(this.sheath); obj.add(s2); this.sheath2 = s2;
    // motion trail ribbon
    this.trailN = 12; this.trailPts = [];
    const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.trailN * 2 * 3), 3)); tg.setAttribute('alpha', new THREE.BufferAttribute(new Float32Array(this.trailN * 2), 1));
    const idx = []; for (let i = 0; i < this.trailN - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } tg.setIndex(idx);
    this.trail = new THREE.Mesh(tg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: 'attribute float alpha; varying float vA; void main(){ vA = alpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'varying float vA; void main(){ gl_FragColor = vec4(0.25,1.0,0.5,vA*0.55); }' }));
    this.trail.frustumCulled = false; this.trail.visible = false;
  }
  holdQuat(out = new THREE.Quaternion()) {
    const a = this.flipFrom === 'fwd' ? HOLD.knifeFwd : HOLD.knifeRev, b = this.grip === 'fwd' ? HOLD.knifeFwd : HOLD.knifeRev;
    if (this.flipT >= 1) return out.copy(b);
    const t = this.flipT;
    out.slerpQuaternions(a, b, t);
    out.multiply(new THREE.Quaternion().setFromAxisAngle(Z, Math.sin(t * Math.PI) * 1.2));
    return out;
  }
  flip() { this.flipFrom = this.grip; this.grip = this.grip === 'fwd' ? 'rev' : 'fwd'; this.flipT = 0; Audio.play('flip', this.obj.position); }
  splatter() { this.stain = 1; }
  update(dt) {
    if (this.flipT < 1) this.flipT = Math.min(1, this.flipT + dt / 0.22);
    this.time += dt; this.uni.uTime.value = this.time; this.stain = Math.max(0, this.stain - dt / 20); this.uni.uStain.value = this.stain;
    this.uni.uHeat.value = 0.9 + Math.random() * 0.2;
    // arcs
    const p = this.arcs.geometry.attributes.position, a = p.array, y0 = this.bladeStartY - 0.03, y1 = this.bladeStartY + 0.02;
    for (let s = 0; s < 3; s++) { let x = (s - 1) * 0.01, z = 0.012 * (s % 2 ? 1 : -1), y = y0; for (let k = 0; k < 3; k++) { const i = (s * 3 + k) * 6; a[i] = x; a[i + 1] = y; a[i + 2] = z; x += (Math.random() - .5) * 0.012; y += (y1 - y0) / 3; z += (Math.random() - .5) * 0.012; a[i + 3] = x; a[i + 4] = y; a[i + 5] = z; } }
    p.needsUpdate = true; this.arcs.visible = Math.random() < 0.7;
    const sh = 0.08 + Math.sin(this.time * 31) * 0.03 + Math.random() * 0.03; this.sheath.material.opacity = sh; this.sheath.scale.x = 1 + Math.sin(this.time * 17) * 0.15;
    if (CTX && Math.random() < dt * 4) CTX.fx.sparks.emit(new THREE.Vector3(0, y0 + 0.01, 0).applyMatrix4(this.obj.matrixWorld), new THREE.Vector3((Math.random() - .5), Math.random(), (Math.random() - .5)).multiplyScalar(0.6), new THREE.Color(.6, 1, .7), 1, .004, .25);
    // drips of alien ichor slide off a stained blade
    if (this.stain > 0.15 && CTX) { this.dripT -= dt; if (this.dripT <= 0) { this.dripT = 0.25 + Math.random() * 0.4; CTX.fx.drip(new THREE.Vector3(0, this.bladeStartY + Math.random() * (this.tipY - this.bladeStartY), 0).applyMatrix4(this.obj.matrixWorld)); } }
  }
  // motion trail: sample blade base/tip while slashing
  updateTrail(speed) {
    if (!this.trail.parent && CTX) CTX.scene.add(this.trail);
    const base = new THREE.Vector3(0, this.bladeStartY + 0.03, 0).applyMatrix4(this.obj.matrixWorld), tip = new THREE.Vector3(0, this.tipY, 0).applyMatrix4(this.obj.matrixWorld);
    this.trailPts.unshift([base, tip, speed > 1.6 ? 1 : 0]); if (this.trailPts.length > this.trailN) this.trailPts.pop();
    const P = this.trail.geometry.attributes.position, A = this.trail.geometry.attributes.alpha; let any = false;
    for (let i = 0; i < this.trailN; i++) { const e = this.trailPts[Math.min(i, this.trailPts.length - 1)]; P.setXYZ(i * 2, e[0].x, e[0].y, e[0].z); P.setXYZ(i * 2 + 1, e[1].x, e[1].y, e[1].z); const al = e[2] * (1 - i / this.trailN); A.setX(i * 2, al * 0.3); A.setX(i * 2 + 1, al); if (al > 0) any = true; }
    P.needsUpdate = true; A.needsUpdate = true; this.trail.visible = any;
  }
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
    this.shots = 0; this.cool = 0; this.kick = 0; this.maxShots = 20; this.coolTime = 5;
    // heat pips on the back of the frame
    this.pips = [];
    const pm = new THREE.MeshBasicMaterial({ color: 0xff8a2a });
    for (let i = 0; i < 5; i++) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.004, 0.01), pm.clone());
      p.position.set(-0.012 + i * 0.006, src.box.max.y + 0.003, src.box.max.z - 0.05);
      obj.add(p); this.pips.push(p);
    }
    this.light = null; this.steamT = 0; this.warnT = 0;
    // coil/vent meshes animate (rails snap back on each shot)
    this.coils = []; obj.traverse(o => { if (o.isMesh && [].concat(o.material).includes(this.coilMat)) this.coils.push(o); });
    // heat haze above the barrel
    this.haze = new THREE.Mesh(new THREE.PlaneGeometry(0.06, 0.25), new THREE.MeshBasicMaterial({ color: 0xff9a50, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    this.haze.rotation.x = -Math.PI / 2; this.haze.position.set(0, src.box.max.y + 0.03, -0.1); obj.add(this.haze);
  }
  get heat() { return this.cool > 0 ? this.cool / this.coolTime : this.shots / this.maxShots; }
  holdQuat(out = new THREE.Quaternion()) { return out.copy(HOLD.pistol); }
  muzzleWorld(p, dir) {
    p.copy(this.muzzle).applyMatrix4(this.obj.matrixWorld);
    dir.set(0, 0, -1).applyQuaternion(this.obj.quaternion).normalize();
  }
  canFire() { return this.cool <= 0 && this.shots < this.maxShots; }
  fired() {
    this.shots++; this.kick = 1; Audio.play('emThump', this.obj.position);
    if (this.shots >= this.maxShots) { this.cool = this.coolTime; Audio.play('overheat', this.obj.position, { delay: .15 }); }
  }
  vent() { return this.ventDump(); }
  update(dt) {
    this.kick = Math.max(0, this.kick - dt * 7);
    if (this.cool > 0) {
      this.cool -= dt;
      if (this.cool <= 0) { this.cool = 0; this.shots = 0; Audio.play('ventReady', this.obj.position); }
    }
    // vents glow cool green -> warning orange -> red as heat builds
    const h = this.heat;
    const c = h < 0.5 ? new THREE.Color(0.15, 1, 0.45).lerp(new THREE.Color(1, 0.55, 0.08), h * 2) : new THREE.Color(1, 0.55, 0.08).lerp(new THREE.Color(1, 0.08, 0.02), (h - 0.5) * 2);
    this.coilMat.emissive.copy(c); this.coilMat.color.copy(c).multiplyScalar(0.6);
    this.coilMat.emissiveIntensity = (this.cool > 0 ? 1.2 + Math.sin(performance.now() * 0.02) * 0.3 : 1.6 + h * 1.8) + this.kick * 4;
    this.muzzleMat.emissiveIntensity = 1 + this.kick * 8;
    // rails snap back & outward on each shot (electromagnetic kick)
    this.coils.forEach((m, i) => { m.position.z = this.kick * 0.012; m.position.x = (i % 2 ? 1 : -1) * this.kick * 0.002; });
    const left = this.maxShots - this.shots; this.pips.forEach((p, i) => { const on = this.cool > 0 ? (i / 5 < 1 - this.cool / this.coolTime) : i < Math.ceil(left / (this.maxShots / 5)); p.material.color.setHex(on ? (this.cool > 0 ? 0xff3010 : 0xff9a3a) : 0x1a0a04); });
    // >80% heat: steam from the side vents, heat shimmer over the barrel, warning pulses
    const hot = h >= 0.8;
    this.haze.material.opacity = hot ? 0.06 + Math.random() * 0.06 : Math.max(0, this.haze.material.opacity - dt);
    this.haze.scale.set(1 + Math.sin(performance.now() * 0.03) * 0.2, 1, 1);
    if (hot && CTX) {
      this.steamT -= dt;
      if (this.steamT <= 0) { this.steamT = 0.05; for (const sx of [-1, 1]) CTX.fx.smoke.emit(new THREE.Vector3(sx * 0.02, 0.02, -0.05).applyMatrix4(this.obj.matrixWorld), new THREE.Vector3(sx, 0.6, 0).applyQuaternion(this.obj.quaternion).multiplyScalar(0.4), new THREE.Color(.85, .85, .85), .3, .025, .8); }
      if (!this.hissed) { this.hissed = true; Audio.play('steamHiss', this.obj.position, { vol: .5 }); }
    } else this.hissed = false;
    this.warnHot = hot;
  }
  ventDump() { // manual heat dump (button or wrist flick)
    if (this.shots === 0 && this.cool <= 0) return false;
    if (this.cool <= 0) { this.cool = Math.max(1.2, this.coolTime * (this.shots / this.maxShots) * 0.6); this.shots = this.maxShots; }
    Audio.play('pneumatic', this.obj.position);
    if (CTX) for (let i = 0; i < 40; i++) CTX.fx.smoke.emit(new THREE.Vector3((Math.random() - .5) * 0.04, 0.02, -0.06 - Math.random() * 0.1).applyMatrix4(this.obj.matrixWorld), new THREE.Vector3((Math.random() - .5) * 2, Math.random() * 1.2, (Math.random() - .5) * 2), new THREE.Color(.9, .9, .9), .4, .03 + Math.random() * .04, 1 + Math.random());
    return true;
  }
  probes() { return [{ p: this.muzzle.clone().add(new THREE.Vector3(0, 0, 0.01)), r: 0.025 }, { p: new THREE.Vector3(0, 0.035, -0.12), r: 0.03 }, { p: new THREE.Vector3(0, 0.0, 0.0), r: 0.03 }]; }
}

// plasma orb: white-hot core, turbulent aura, short fading tail
const coreGeo = new THREE.SphereGeometry(0.018, 12, 8);
const coreMat = new THREE.MeshBasicMaterial({ color: 0xfff4e0, toneMapped: false });
const auraGeo = new THREE.IcosahedronGeometry(0.045, 1);
const auraMat = new THREE.MeshBasicMaterial({ color: 0xff7a18, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
const tailGeo = new THREE.ConeGeometry(0.03, 0.32, 10, 1, true); tailGeo.translate(0, -0.16, 0); tailGeo.rotateX(-Math.PI / 2);
const tailMat = new THREE.MeshBasicMaterial({ color: 0xff5a10, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
export class Bolt {
  constructor(scene, pos, dir, ownerLocal, ownerId) {
    this.pos = pos.clone(); this.dir = dir.clone(); this.speed = 38; this.life = 2.2; this.local = ownerLocal; this.owner = ownerId;
    this.mesh = new THREE.Group();
    this.aura = new THREE.Mesh(auraGeo, auraMat);
    this.mesh.add(new THREE.Mesh(coreGeo, coreMat)); this.mesh.add(this.aura);
    const tail = new THREE.Mesh(tailGeo, tailMat); tail.rotation.y = Math.PI; this.mesh.add(tail);
    this.mesh.position.copy(pos); this.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), dir);
    scene.add(this.mesh); this.dead = false; this.scene = scene; this.t = 0;
  }
  animate(dt) { this.t += dt; const s = 1 + Math.sin(this.t * 60) * 0.18 + Math.random() * 0.12; this.aura.scale.set(s, s * (0.9 + Math.random() * 0.2), s); this.aura.rotation.set(Math.random() * 6, Math.random() * 6, 0); }
  kill() { this.dead = true; this.scene.remove(this.mesh); }
}

// =====================================================================================
// DXF plasma SMG (hangar defence weapon). Stand-in model built from parts until the
// DXFRailgun model is supplied; every mechanic hooks onto named parts.
// Canonical frame: barrel -Z, up +Y, origin at the pistol grip (fist centre).
// =====================================================================================
function smgMaterials() {
  if (smgMaterials.m) return smgMaterials.m;
  const t = T.smgTextures();
  smgMaterials.m = {
    polymer: new THREE.MeshStandardMaterial({ map: t.polymer, color: 0xffffff, roughness: .85, metalness: .1, envMapIntensity: .6 }),
    gunmetal: new THREE.MeshStandardMaterial({ map: t.gunmetal, color: 0xffffff, roughness: .32, metalness: .92, envMapIntensity: 1.5 }),
    stipple: new THREE.MeshStandardMaterial({ map: t.stipple, normalMap: t.stippleN, color: 0xffffff, roughness: .95, metalness: 0 }),
    shroud: new THREE.MeshStandardMaterial({ map: t.shroud, color: 0xffffff, roughness: .35, metalness: .9, envMapIntensity: 1.4 }),
    drumGlass: new THREE.MeshPhysicalMaterial({ color: 0x9fe8e0, roughness: .08, metalness: 0, transparent: true, opacity: .3, clearcoat: 1, envMapIntensity: 2, depthWrite: false, side: THREE.FrontSide }),
    drumFrame: new THREE.MeshStandardMaterial({ color: 0x1c1f22, roughness: .5, metalness: .8, wireframe: true, transparent: true, opacity: .35 }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0xcfe8ff, roughness: .12, metalness: 0, transmission: 0, transparent: true, opacity: .22, clearcoat: 1, envMapIntensity: 1.5, depthWrite: false }),
  };
  return smgMaterials.m;
}
function buildSMG() {
  const M = smgMaterials(), g = new THREE.Group(), parts = {};
  const add = (geo, mat, x, y, z, name, parent = g) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); if (name) parts[name] = m; return m; };
  const B = (w, h, d) => new THREE.BoxGeometry(w, h, d), C = (r, l, s = 16) => new THREE.CylinderGeometry(r, r, l, s).rotateX(Math.PI / 2);
  add(B(0.05, 0.075, 0.26), M.polymer, 0, 0.065, -0.07, 'receiver');
  add(B(0.054, 0.012, 0.24), M.gunmetal, 0, 0.108, -0.07);                       // top rail
  for (let i = 0; i < 10; i++) add(B(0.056, 0.006, 0.008), M.gunmetal, 0, 0.117, -0.17 + i * 0.022);
  const pg = add(B(0.034, 0.1, 0.045), M.stipple, 0, -0.01, 0.0, 'grip'); pg.rotation.x = 0.28;
  add(B(0.036, 0.022, 0.07), M.polymer, 0, 0.02, -0.035);                         // trigger guard block
  add(B(0.004, 0.025, 0.006), M.gunmetal, 0, 0.012, -0.035, 'trigger');
  add(B(0.028, 0.085, 0.034), M.stipple, 0, -0.018, -0.2, 'foregrip');            // vertical foregrip
  add(B(0.03, 0.04, 0.12), M.polymer, 0, 0.03, 0.11);                              // stock stub
  // barrel shroud (perforated, heat blued) + inner plasma coils + reciprocating accelerator rails
  const shroudM = M.shroud.clone(); shroudM.emissive = new THREE.Color(1, .35, .05); shroudM.emissiveIntensity = 0; add(C(0.026, 0.13), shroudM, 0, 0.07, -0.255, 'shroud'); add(C(0.011, 0.12), M.gunmetal, 0, 0.07, -0.36);
  const coilMat = new THREE.MeshStandardMaterial({ color: 0x40ffe0, emissive: 0x30ffd0, emissiveIntensity: 1.6, metalness: .4, roughness: .3, toneMapped: false });
  for (let i = 0; i < 5; i++) add(new THREE.TorusGeometry(0.018, 0.0045, 6, 16), coilMat, 0, 0.07, -0.33 - i * 0.017);
  const rails = new THREE.Group(); g.add(rails); parts.rails = rails;
  for (const sx of [-1, 1]) add(B(0.006, 0.01, 0.2), M.gunmetal, sx * 0.03, 0.07, -0.29, null, rails);
  add(C(0.014, 0.03), M.gunmetal, 0, 0.07, -0.405, 'muzzle');
  // side thermal vents (pop open on overheat)
  const vents = [];
  for (const sx of [-1, 1]) { const v = add(B(0.004, 0.035, 0.08), M.gunmetal, sx * 0.027, 0.07, -0.08); v.userData.sx = sx; vents.push(v); }
  parts.vents = vents;
  // translucent plasma canister on the left side + glowing fluid
  const can = new THREE.Group(); can.position.set(-0.042, 0.04, -0.08); g.add(can); parts.canPort = can;
  // chamber inspection window with swirling plasma
  const win = add(B(0.002, 0.03, 0.06), M.glass, 0.0262, 0.07, -0.12, 'window');
  const plasmaMat = new THREE.MeshBasicMaterial({ color: 0x40ffd0, transparent: true, opacity: .8, toneMapped: false, blending: THREE.AdditiveBlending });
  add(B(0.001, 0.026, 0.056), plasmaMat, 0.0255, 0.07, -0.12, 'plasma');
  // fire-selector lever by the right thumb + charging handle on the left
  const sel = add(B(0.004, 0.006, 0.022), M.gunmetal, 0.028, 0.06, -0.005, 'selector'); sel.geometry.translate(0, 0, -0.008);
  add(B(0.02, 0.012, 0.012), M.gunmetal, -0.036, 0.085, -0.04, 'handle');
  // holographic reflex sight
  add(B(0.03, 0.006, 0.03), M.gunmetal, 0, 0.12, -0.03);
  const glassS = add(new THREE.PlaneGeometry(0.03, 0.026), M.glass, 0, 0.138, -0.03, 'sightGlass');
  const ret = new THREE.Mesh(new THREE.PlaneGeometry(0.022, 0.022), new THREE.MeshBasicMaterial({ map: T.smgTextures().reticle, color: 0x40ff60, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  ret.position.set(0, 0.138, -0.031); g.add(ret); parts.reticle = ret;
  return { g, parts, coilMat, plasmaMat };
}
let GUNM = null; // baked Plasma_Gun.obj geometry (set by the first SMG)
const _pl = new THREE.Vector3();
function buildDrumCanister() {
  const g = new THREE.Group(), M = smgMaterials();
  const geo = GUNM.drumLocal;
  // translucent drum shell + glowing plasma whose surface stays level with gravity (world clip plane)
  const shell = new THREE.Mesh(geo, M.drumGlass); shell.renderOrder = 2; shell.castShadow = true; g.add(shell);
  const plane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
  const fluidMat = new THREE.MeshBasicMaterial({ color: 0x40ffd0, transparent: true, opacity: .8, toneMapped: false, clippingPlanes: [plane], side: THREE.DoubleSide, depthWrite: false });
  const fluid = new THREE.Mesh(geo, fluidMat); fluid.scale.setScalar(0.86); fluid.renderOrder = 1; g.add(fluid);
  const r = GUNM.drumR;
  g.userData = { fluid, fluidMat, setLevel(level, slosh = 0) {
    g.updateMatrixWorld(true); g.getWorldPosition(_pl);
    const L = Math.max(0, level); fluid.visible = L > 0.01;
    plane.constant = _pl.y - r * 0.86 + 2 * r * 0.86 * L + slosh; // plane: -y + c >= 0 keeps everything below the surface
  } };
  return g;
}
export function buildCanister() {
  if (GUNM) return buildDrumCanister();
  const g = new THREE.Group();
  const M = smgMaterials();
  const shell = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.1, 14, 1, true), M.glass); g.add(shell);
  for (const y of [-0.05, 0.05]) { const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.012, 14), M.gunmetal); cap.position.y = y; g.add(cap); }
  const fluidMat = new THREE.MeshBasicMaterial({ color: 0x40ffd0, transparent: true, opacity: .75, toneMapped: false });
  const fluid = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.096, 12), fluidMat); shell.renderOrder = 2; fluid.geometry.translate(0, 0.048, 0); fluid.position.y = -0.048; g.add(fluid);
  g.userData = { fluid, fluidMat, setLevel(l, slosh = 0) { fluid.scale.y = Math.max(0.02, l) * (1 + slosh * 4); } };
  return g;
}
export class Canister extends Item {
  constructor(id) { super('canister', buildCanister(), id); this.level = 1; this.hot = 0; this.floorY = 0.03; }
  holdQuat(out = new THREE.Quaternion()) { return out.copy(HOLD.knifeFwd); }
  probes() { return [{ p: new THREE.Vector3(0, 0.05, 0), r: 0.02 }]; }
  update(dt) { this.hot = Math.max(0, this.hot - dt / 6); this.obj.userData.setLevel(this.level); this.obj.userData.fluidMat.color.setRGB(.25 + this.hot * .75, 1 - this.hot * .5, .82 - this.hot * .7); if (this.hot > .2 && CTX && Math.random() < dt * 8) CTX.fx.smoke.emit(this.obj.position.clone().add(new THREE.Vector3(0, .06, 0)), new THREE.Vector3((Math.random() - .5) * .1, .3, (Math.random() - .5) * .1), new THREE.Color(.8, .8, .8), .25, .02, 1); }
}
export class SMG extends Item {
  constructor(assets, id) {
    if (assets && assets.plasmaGun && !GUNM) GUNM = bakeGun(assets.plasmaGun);
    const b = GUNM ? buildModelSMG() : buildSMG();
    super('smg', b.g, id);
    this.parts = b.parts; this.coilMat = b.coilMat; this.plasmaMat = b.plasmaMat; this.heatU = b.heatU;
    if (GUNM) { this.muzzle = GUNM.muzzle.clone(); this.foregrip = new THREE.Vector3(0, -0.025, -0.262); this.handle = new THREE.Vector3(-0.032, 0.1, -0.035); this.port = GUNM.drumC.clone(); }
    else { this.muzzle = new THREE.Vector3(0, 0.07, -0.42); this.foregrip = new THREE.Vector3(0, -0.015, -0.2); this.handle = new THREE.Vector3(-0.04, 0.085, -0.04); this.port = new THREE.Vector3(-0.042, 0.04, -0.08); }
    this.heat = 0; this.mode = 'auto'; this.ammo = 60; this.maxAmmo = 60; this.jammed = false; this.locked = false; this.hasCan = true; this.canLevel = 1;
    this.fireT = 0; this.burst = 0; this.bloom = 0; this.spin = 0; this.rec = 0; this.holdT = 0; this.ventOpen = 0; this.time = 0; this.boltN = 0;
    // the canister currently loaded
    this.can = buildCanister(); if (!GUNM) this.can.rotation.x = Math.PI / 2; this.parts.canPort.add(this.can);
  }
  holdQuat(out = new THREE.Quaternion()) { return out.copy(HOLD.pistol); }
  world(v, out = new THREE.Vector3()) { return out.copy(v).applyMatrix4(this.obj.matrixWorld); }
  canFire() { return !this.jammed && !this.locked && this.hasCan && this.ammo > 0; }
  toggleMode() { this.mode = this.mode === 'auto' ? 'burst' : 'auto'; this.parts.selector.rotation.y = this.mode === 'auto' ? 0.6 : -0.3; Audio.play('tick', this.obj.position, { vol: 1 }); Audio.play('holster', this.obj.position, { vol: .5 }); }
  // returns spread (radians) for this shot; heat & bloom build up
  shot() {
    this.ammo--; this.boltN++; this.rec = 1; this.spin = 1;
    this.heat = Math.min(1, this.heat + (this.mode === 'burst' ? 0.022 : 0.034));
    this.bloom = Math.min(1, this.bloom + 0.09);
    if (this.heat >= 1) { this.locked = true; this.ventOpen = 1; Audio.play('pneumatic', this.obj.position); Audio.play('steamHiss', this.obj.position); }
    else if (this.heat > 0.6 && Math.random() < (this.heat - 0.6) * 0.06) { this.jammed = true; Audio.play('dryFire', this.obj.position); }
    return THREE.MathUtils.degToRad(0.5 + this.bloom * 5.5 + this.heat * 1.5);
  }
  rack() { // charging handle racked by the off-hand: clears jams, purges heat
    const had = this.jammed || this.locked;
    this.jammed = false;
    if (this.locked || this.heat > 0.5) { this.heat = Math.min(this.heat, 0.3); this.locked = false; this.ventOpen = 1; Audio.play('pneumatic', this.obj.position); }
    Audio.play('clank', this.obj.position, { vol: 1 });
    if (CTX) CTX.fx.sparkBurst(this.world(this.handle), 18, null, new THREE.Color(1, .8, .4), 1.6);
    return had;
  }
  eject() {
    if (!this.hasCan) return null;
    this.hasCan = false; const lvl = this.ammo / this.maxAmmo; this.ammo = 0;
    this.can.visible = false; Audio.play('pneumatic', this.obj.position, { vol: .5 });
    return { level: lvl, pos: this.world(this.port), quat: this.obj.quaternion.clone() };
  }
  insert(c) { this.hasCan = true; this.ammo = Math.round(this.maxAmmo * c.level); this.can.visible = true; Audio.play('emThump', this.obj.position, { vol: 1.2 }); Audio.play('clank', this.obj.position); }
  update(dt) {
    this.time += dt;
    if (!this.firing) { this.heat = Math.max(0, this.heat - dt * (this.locked ? 0.12 : 0.17)); this.bloom = Math.max(0, this.bloom - dt * 1.8); }
    if (this.locked && this.heat < 0.35) { this.locked = false; Audio.play('ventReady', this.obj.position); }
    this.rec = Math.max(0, this.rec - dt * 14); this.spin = Math.max(0, this.spin - dt * 10);
    // rails reciprocate with the fire rate
    this.parts.rails.position.z = Math.sin(this.time * 70) * 0.006 * this.spin + this.rec * 0.008;
    // coils & shroud glow cool cyan -> molten orange with heat
    const h = this.heat, c = new THREE.Color(0.2, 1, 0.85).lerp(new THREE.Color(1, 0.45, 0.05), Math.min(1, h * 1.25)); if (h > 0.85) c.lerp(new THREE.Color(1, 0.12, 0.02), (h - 0.85) / 0.15);
    this.coilMat.emissive.copy(c); this.coilMat.color.copy(c); this.coilMat.emissiveIntensity = 1.1 + h * 0.6 + this.rec * 1.2;
    if (this.heatU) { this.heatU.uHeat.value = h; this.heatU.uHeatCol.value.copy(c); this.heatU.uTime.value = this.time; this.heatU.uFire.value = this.rec; }
    else { this.parts.shroud.material.emissiveIntensity = Math.max(0, h - 0.35) * 2.2; this.parts.shroud.material.emissive.copy(c); }
    if (this.parts.trigger) this.parts.trigger.position.z = (this.trigV || 0) * 0.006;
    if (this.plasmaMat.map) { this.plasmaMat.map.offset.x = this.time * 0.6; this.plasmaMat.map.offset.y = Math.sin(this.time * 1.7) * 0.3; this.plasmaMat.map.rotation = this.time * 0.8; }
    this.kick = Math.max(0, (this.kick || 0) - dt * 9); this.kickYaw = (this.kickYaw || 0) * Math.exp(-dt * 9);
    // turbine hum: spools up in pitch while firing, winds down with cooling ticks when released
    this.spool = THREE.MathUtils.clamp((this.spool || 0) + (this.firing ? dt * 1.4 : -dt * 0.7), 0, 1);
    if (this.state === 'held' && !this.hum && Audio.ctx) this.hum = Audio.loop('turbine', this.obj.position, 1);
    if (this.state !== 'held' && this.hum) { this.hum.stop(); this.hum = null; }
    if (this.hum) { const t0 = Audio.ctx.currentTime, k = this.spool; this.hum.setPos(this.obj.position); this.hum.o1.frequency.setTargetAtTime(70 + k * 300, t0, .06); this.hum.o2.frequency.setTargetAtTime(141 + k * 610, t0, .06); this.hum.flt.frequency.setTargetAtTime(400 + k * 2400, t0, .06); this.hum.g.gain.setTargetAtTime(0.012 + k * 0.09, t0, .06); }
    if (this.wasFiring && !this.firing) this.windDown = 0.6 + this.heat * 2.5;
    this.wasFiring = this.firing;
    // chamber window plasma swirl + canister fluid (level drops, bubbles while firing)
    this.plasmaMat.opacity = 0.5 + 0.3 * Math.sin(this.time * 20 + this.rec * 6) + this.rec * 0.3; this.plasmaMat.color.copy(c);
    const lvl = this.hasCan ? this.ammo / this.maxAmmo : 0;
    this.can.userData.setLevel(lvl, this.firing ? Math.sin(this.time * 60) * 0.002 + (Math.random() - .5) * 0.002 : 0); this.can.userData.fluidMat.color.copy(c); this.can.userData.fluidMat.opacity = 0.7 + (this.firing ? Math.random() * 0.25 : 0.05 * Math.sin(this.time * 3));
    // vents
    this.ventOpen = Math.max(0, this.ventOpen - dt * 0.35);
    this.parts.vents.forEach(v => { v.rotation.y = v.userData.sx * this.ventOpen * 0.9; v.position.x = v.userData.sx * ((v.userData.x0 || 0.027) + this.ventOpen * 0.006); });
    if (this.ventOpen > 0.3 && CTX && Math.random() < 0.7) for (const v of this.parts.vents) CTX.fx.smoke.emit(this.world(v.position), new THREE.Vector3(v.userData.sx, 0.4, 0).applyQuaternion(this.obj.quaternion).multiplyScalar(0.7), new THREE.Color(.9, .9, .9), .35, .035, 1);
    // reflex sight: reticle shrinks and turns flashing red with heat / low ammo
    const crit = h > 0.75 || lvl < 0.2 || this.jammed || this.locked;
    const rc = crit ? (Math.sin(this.time * 18) > 0 ? 0xff2020 : 0x501010) : h > 0.5 ? 0xffb030 : 0x40ff60;
    this.parts.reticle.material.color.setHex(rc); this.parts.reticle.scale.setScalar(1 - h * 0.35);
    if (this.windDown > 0) { this.windDown -= dt; if (Math.random() < dt * (4 + this.heat * 10)) Audio.play('coolTick', this.obj.position, { vol: .6 }); }
  }
  probes() { return GUNM ? [{ p: this.muzzle.clone(), r: 0.025 }, { p: new THREE.Vector3(0, 0.087, -0.3), r: 0.028 }, { p: new THREE.Vector3(0, 0.085, 0.03), r: 0.03 }, { p: this.port.clone(), r: 0.045 }] : [{ p: this.muzzle.clone(), r: 0.025 }, { p: new THREE.Vector3(0, 0.07, -0.2), r: 0.03 }, { p: new THREE.Vector3(0, 0.05, 0.05), r: 0.03 }]; }
}

// ---- Plasma_Gun.obj model version ----
function bakeGun(m) {
  const d = m.drum; d.computeBoundingBox(); const c = d.boundingBox.getCenter(new THREE.Vector3()), sz = d.boundingBox.getSize(new THREE.Vector3());
  const local = d.clone(); local.translate(-c.x, -c.y, -c.z); local.computeBoundingSphere();
  const b = m.body; b.computeBoundingBox();
  // muzzle: centre of the front face of the barrel
  const pos = b.attributes.position; let zMin = 1e9; for (let i = 0; i < pos.count; i++) zMin = Math.min(zMin, pos.getZ(i));
  let sy = 0, n = 0; for (let i = 0; i < pos.count; i++) if (pos.getZ(i) < zMin + 0.004) { sy += pos.getY(i); n++; }
  return { body: b, trigger: m.trigger, drumLocal: local, drumC: c, drumR: Math.max(sz.x, sz.y, sz.z) / 2, muzzle: new THREE.Vector3(0, sy / n, zMin - 0.005) };
}
function plasmaSwirlTex() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  x.fillStyle = '#000'; x.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 70; i++) { const gx = Math.random() * 128, gy = Math.random() * 128, r = 6 + Math.random() * 22; const gr = x.createRadialGradient(gx, gy, 0, gx, gy, r); gr.addColorStop(0, 'rgba(255,255,255,' + (0.25 + Math.random() * 0.4) + ')'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.beginPath(); x.arc(gx, gy, r, 0, 7); x.fill(); }
  x.strokeStyle = 'rgba(255,255,255,.5)'; x.lineWidth = 2; for (let i = 0; i < 8; i++) { x.beginPath(); for (let a = 0; a < 6; a += 0.2) { const r = a * 9; x.lineTo(64 + Math.cos(a + i) * r, 64 + Math.sin(a + i) * r); } x.stroke(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.center.set(.5, .5); return t;
}
// one material for the whole gun: zones by position (polymer frame, stippled grip, brushed/heat-blued barrel with
// soot and coil bands), procedural edge wear + groove grime, and heat glow driven by uniforms
function gunMaterial() {
  const U = { uHeat: { value: 0 }, uHeatCol: { value: new THREE.Color(0.2, 1, 0.85) }, uTime: { value: 0 }, uFire: { value: 0 } };
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .5, metalness: .5, envMapIntensity: 0.8 });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = 'varying vec3 vGP;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vGP = position;');
    sh.fragmentShader = `varying vec3 vGP; uniform float uHeat, uTime, uFire; uniform vec3 uHeatCol;
float gh(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float gn(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(gh(i), gh(i + vec3(1,0,0)), f.x), mix(gh(i + vec3(0,1,0)), gh(i + vec3(1,1,0)), f.x), f.y), mix(mix(gh(i + vec3(0,0,1)), gh(i + vec3(1,0,1)), f.x), mix(gh(i + vec3(0,1,1)), gh(i + vec3(1,1,1)), f.x), f.y), f.z); }
float zGrip, zBarrel, zMuz, zEdge;
` + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
  { vec3 P = vGP;
    zGrip = (1.0 - smoothstep(-0.008, 0.012, P.y)) * smoothstep(-0.075, -0.055, P.z) * (1.0 - smoothstep(0.07, 0.09, P.z));
    zBarrel = (1.0 - smoothstep(-0.265, -0.245, P.z)) * smoothstep(0.04, 0.055, P.y);
    zMuz = 1.0 - smoothstep(-0.47, -0.40, P.z);
    zEdge = smoothstep(0.985, 1.0, sin(P.z * 900.0 + gn(P * 40.0) * 30.0)) * smoothstep(0.62, 0.7, gn(P * 25.0));
    float n = gn(P * 160.0) * 0.6 + gn(P * 35.0) * 0.4;
    vec3 polymer = vec3(0.018, 0.019, 0.021) * (0.85 + 0.3 * n);
    vec3 metal = vec3(0.2, 0.205, 0.215) * (0.72 + 0.4 * gn(vec3(P.x * 900.0, P.y * 900.0, P.z * 14.0)));
    vec3 col = mix(polymer, metal, zBarrel);
    float bt = clamp((-P.z - 0.26) / 0.2, 0.0, 1.0);
    vec3 blu = mix(vec3(0.6, 0.45, 0.16), mix(vec3(0.32, 0.12, 0.38), vec3(0.07, 0.16, 0.5), smoothstep(0.35, 1.0, bt)), smoothstep(0.0, 0.35, bt));
    col = mix(col, col * 0.45 + blu * 0.55, zBarrel * 0.6);
    col *= 1.0 - zMuz * 0.75 * (0.55 + 0.45 * n);                          // carbon soot
    float st = step(0.5, gn(P * 1100.0));
    col = mix(col, vec3(0.008 + 0.01 * st), zGrip);                         // rubber stippling
    col *= 0.7 + 0.35 * smoothstep(0.25, 0.7, gn(P * 70.0));             // grime in the grooves
    col = mix(col, vec3(0.3, 0.31, 0.3), zEdge * 0.7 * (1.0 - zGrip)); // scuffs / chipped coating
    diffuseColor.rgb = col; }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = clamp(mix(mix(0.72, 0.32, zBarrel), 0.96, zGrip) + zMuz * 0.3 - zEdge * 0.2, 0.05, 1.0);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
  metalnessFactor = mix(mix(0.05, 0.92, max(zBarrel, zEdge * 0.8)), 0.0, zGrip);`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
  // the helmet lamp sits ~40 cm from a held gun and would bleach the matte polymer white: soften near direct light
  { float k = mix(0.07, 1.0, smoothstep(0.3, 1.5, length(vViewPosition))); reflectedLight.directDiffuse *= k; reflectedLight.directSpecular *= mix(0.25, 1.0, k); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  { vec3 P = vGP;
    float coil = zBarrel * (1.0 - smoothstep(-0.27, -0.25, P.z)) * smoothstep(-0.36, -0.34, P.z) * smoothstep(0.6, 0.85, abs(fract(P.z * 90.0) - 0.5) * 2.0);
    float perf = zBarrel * step(0.8, gn(vec3(P.x * 420.0, P.y * 420.0, P.z * 140.0)));
    float hh = uHeat * uHeat;
    totalEmissiveRadiance += uHeatCol * (coil * (0.5 + hh * 2.2 + uFire * 1.5) + perf * hh * 2.0 + zBarrel * smoothstep(0.3, 1.0, uHeat) * 0.7); }`);
  };
  m.customProgramCacheKey = () => 'dxfgun';
  return { m, U };
}
function buildModelSMG() {
  const M = smgMaterials(), g = new THREE.Group(), parts = {};
  const add = (geo, mat, x, y, z, name, parent = g) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); if (name) parts[name] = m; return m; };
  const B = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const { m: gm, U } = gunMaterial();
  const body = new THREE.Mesh(GUNM.body, gm); body.castShadow = true; g.add(body); parts.shroud = body;
  if (GUNM.trigger) { const t = new THREE.Mesh(GUNM.trigger, new THREE.MeshStandardMaterial({ color: 0x8a8d90, metalness: .9, roughness: .3 })); g.add(t); parts.trigger = t; }
  // coil glow colour source (shared with the HUD logic)
  const coilMat = new THREE.MeshStandardMaterial({ color: 0x40ffe0, emissive: 0x30ffd0, emissiveIntensity: 1.6, toneMapped: false });
  // reciprocating accelerator rails along both sides of the barrel
  const rails = new THREE.Group(); g.add(rails); parts.rails = rails;
  for (const sx of [-1, 1]) { add(B(0.004, 0.008, 0.17), M.gunmetal, sx * 0.027, 0.075, -0.36, null, rails); add(B(0.003, 0.003, 0.16), coilMat, sx * 0.029, 0.075, -0.36, null, rails); }
  // vertical stippled foregrip under the front of the receiver
  add(B(0.026, 0.07, 0.03), M.stipple, 0, -0.004, -0.262, 'foregrip'); add(B(0.03, 0.014, 0.04), M.gunmetal, 0, 0.033, -0.262);
  // side thermal vents (pop open on overheat)
  const vents = []; for (const sx of [-1, 1]) { const v = add(B(0.003, 0.03, 0.06), M.gunmetal, sx * 0.03, 0.07, -0.1); v.userData.sx = sx; v.userData.x0 = 0.03; vents.push(v); } parts.vents = vents;
  // drum canister port (the drum from the model is the removable plasma canister)
  const can = new THREE.Group(); can.position.copy(GUNM.drumC); g.add(can); parts.canPort = can;
  // chamber window with swirling plasma on the right side of the receiver
  const tex = plasmaSwirlTex();
  const plasmaMat = new THREE.MeshBasicMaterial({ color: 0x40ffd0, map: tex, transparent: true, opacity: .8, toneMapped: false, blending: THREE.AdditiveBlending, depthWrite: false });
  const win = add(new THREE.PlaneGeometry(0.05, 0.022), plasmaMat, 0.0305, 0.085, -0.15, 'plasma'); win.rotation.y = Math.PI / 2;
  const gl = add(new THREE.PlaneGeometry(0.054, 0.026), M.glass, 0.0315, 0.085, -0.15, 'window'); gl.rotation.y = Math.PI / 2;
  const frame = add(B(0.003, 0.03, 0.058), M.gunmetal, 0.0295, 0.085, -0.15); frame.scale.set(1, 1, 1);
  // stencils
  const sten = (txt, w, x, y, z, ry, col = '#d8a530') => { const c = document.createElement('canvas'); c.width = 256; c.height = 48; const k = c.getContext('2d'); k.fillStyle = col; k.font = 'bold 30px monospace'; k.fillText(txt, 6, 34); for (let i = 0; i < 40; i++) k.clearRect(Math.random() * 256, Math.random() * 48, 2 + Math.random() * 5, 2 + Math.random() * 4); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; const p = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 48 / 256), new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: .8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })); p.position.set(x, y, z); p.rotation.y = ry; g.add(p); };
  sten('HIGH VOLTAGE', 0.05, 0.0302, 0.06, -0.075, Math.PI / 2); sten('VENT HOT GAS', 0.045, -0.0302, 0.06, -0.12, -Math.PI / 2); sten('DXF-0451-RG', 0.04, 0.0302, 0.112, -0.05, Math.PI / 2, '#c8ccd0');
  // fire selector by the right thumb + charging handle on the left
  const sel = add(B(0.004, 0.006, 0.02), M.gunmetal, 0.031, 0.058, -0.012, 'selector'); sel.geometry.translate(0, 0, -0.007);
  add(B(0.018, 0.012, 0.014), M.gunmetal, -0.033, 0.1, -0.035, 'handle');
  // holographic reflex sight on the top rail
  const top = GUNM.body.boundingBox.max.y;
  add(B(0.028, 0.006, 0.03), M.gunmetal, 0, top + 0.003, -0.06);
  for (const sx of [-1, 1]) add(B(0.003, 0.03, 0.006), M.gunmetal, sx * 0.014, top + 0.018, -0.07);
  add(new THREE.PlaneGeometry(0.026, 0.024), M.glass, 0, top + 0.02, -0.07, 'sightGlass');
  const ret = new THREE.Mesh(new THREE.PlaneGeometry(0.02, 0.02), new THREE.MeshBasicMaterial({ map: T.smgTextures().reticle, color: 0x40ff60, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  ret.position.set(0, top + 0.02, -0.071); g.add(ret); parts.reticle = ret;
  return { g, parts, coilMat, plasmaMat, heatU: U };
}

// comet-shaped SMG plasma bolt: white-hot head, turbulent aura, jagged tail, helical wobble, ember sparks
const sHead = new THREE.SphereGeometry(0.011, 8, 6), sHeadM = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
const sAura = new THREE.CapsuleGeometry(0.02, 0.06, 2, 8).rotateX(Math.PI / 2), sAuraM = new THREE.MeshBasicMaterial({ color: 0x30ffd0, transparent: true, opacity: .5, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
const sTail = new THREE.ConeGeometry(0.016, 0.22, 6, 1, true).translate(0, -0.11, 0).rotateX(-Math.PI / 2), sTailM = new THREE.MeshBasicMaterial({ color: 0x20c8ff, transparent: true, opacity: .35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
export class SmgBolt {
  constructor(scene, pos, dir, ownerLocal, ownerId, lit) {
    this.kind = 'smg'; this.origin = pos.clone(); this.pos = pos.clone(); this.dir = dir.clone(); this.speed = 55; this.life = 1.4; this.local = ownerLocal; this.owner = ownerId; this.lit = lit;
    this.mesh = new THREE.Group(); this.aura = new THREE.Mesh(sAura, sAuraM.clone());
    this.mesh.add(new THREE.Mesh(sHead, sHeadM)); this.mesh.add(this.aura); const tail = new THREE.Mesh(sTail, sTailM); tail.rotation.y = Math.PI; this.mesh.add(tail);
    this.mesh.position.copy(pos); this.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), dir);
    scene.add(this.mesh); this.scene = scene; this.dead = false; this.t = 0; this.phase = Math.random() * 6.28; this.snapped = false;
    this.side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize(); if (this.side.lengthSq() < .5) this.side.set(1, 0, 0);
    this.up = new THREE.Vector3().crossVectors(this.side, dir).normalize();
  }
  // helical corkscrew offset (~3-4 cm wide)
  wobble(out) { const a = this.t * 55 + this.phase, r = 0.018; return out.copy(this.side).multiplyScalar(Math.cos(a) * r).addScaledVector(this.up, Math.sin(a) * r); }
  animate(dt) {
    this.t += dt; const s = 0.8 + Math.random() * 0.5; this.aura.scale.set(s, s, 0.8 + Math.random() * 0.6); this.aura.material.opacity = 0.35 + Math.random() * 0.3;
    this.mesh.position.copy(this.pos).add(this.wobble(new THREE.Vector3()));
    if (CTX && Math.random() < dt * 40) CTX.fx.glow.emit(this.mesh.position, new THREE.Vector3((Math.random() - .5), (Math.random() - .5), (Math.random() - .5)).multiplyScalar(0.8), new THREE.Color(.5, 1, .9), .9, .004, .25);
  }
  kill() { this.dead = true; this.scene.remove(this.mesh); }
}
