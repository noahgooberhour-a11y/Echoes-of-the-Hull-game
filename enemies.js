// BioMech spiders (common, leaping face-latchers) and skeletons (rarer, charging melee brutes)
import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { Audio } from './audio.js';
import { pieceMatrix } from './assets.js';
import { rand, clamp, basisQuat, axisQuat } from './util.js';

const UP = new THREE.Vector3(0, 1, 0);
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m1 = new THREE.Matrix4();

// rotates a bone about MODEL-space axes regardless of its rest orientation
class BoneRig {
  constructor(root, bone) {
    this.bone = bone; this.rest = bone.quaternion.clone();
    root.updateMatrixWorld(true);
    const rootInv = root.getWorldQuaternion(new THREE.Quaternion()).invert();
    const pw = bone.parent.getWorldQuaternion(new THREE.Quaternion());
    this.Rp = rootInv.multiply(pw); this.RpInv = this.Rp.clone().invert();
    this.q = new THREE.Quaternion();
  }
  set(qModel) { this.bone.quaternion.copy(this.RpInv).multiply(qModel).multiply(this.Rp).multiply(this.rest); }
  modelDirTo(root, child) {
    const a = this.bone.getWorldPosition(new THREE.Vector3()), b = child.getWorldPosition(new THREE.Vector3());
    const inv = root.getWorldQuaternion(new THREE.Quaternion()).invert();
    return b.sub(a).applyQuaternion(inv).normalize();
  }
}
const findB = (root, re) => { let r = null; root.traverse(o => { if (!r && o.isBone && re.test(o.name)) r = o; }); return r; };

function hasLOS(world, a, b) {
  _v1.subVectors(b, a); const d = _v1.length(); if (d < 1e-3) return true;
  _v1.divideScalar(d);
  const h = world.raycast(a, _v1, d); return !h;
}

// ============================ SPIDER ============================
export class Spider {
  constructor(mgr, id, pos, opts = {}) {
    this.mgr = mgr; this.id = id; this.type = 'spider'; const A = mgr.game.assets.spider;
    this.obj = SkeletonUtils.clone(A.template);
    this.obj.position.copy(pos); mgr.game.scene.add(this.obj);
    this.main = null; this.obj.traverse(o => { if (o.isSkinnedMesh && (!this.main || o.geometry.attributes.position.count > this.main.geometry.attributes.position.count)) this.main = o; });
    this.center = A.center.clone();
    this.legs = [];
    this.obj.updateMatrixWorld(true);
    const q0 = this.obj.quaternion.clone(); this.obj.quaternion.identity(); this.obj.updateMatrixWorld(true);
    A.chains.forEach((ch, ci) => {
      const bones = ch.names.map(n => findB(this.obj, new RegExp('^' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'))).filter(Boolean);
      if (bones.length < 2) return;
      const rig = new BoneRig(this.obj, bones[0]); const rig2 = new BoneRig(this.obj, bones[1]);
      const end = bones[bones.length - 1];
      const d = rig.modelDirTo(this.obj, end); const dh = new THREE.Vector3(d.x, 0, d.z).normalize();
      const lift = new THREE.Vector3().crossVectors(UP, dh).normalize();
      this.legs.push({ ci, bones, rig, rig2, end, dir: dh, liftAxis: lift, side: Math.sign(dh.x) || 1, front: dh.z, ripped: false, phase: (ci % 2) * Math.PI + (dh.x > 0 ? 0 : Math.PI / 2), chain: ch });
    });
    this.obj.quaternion.copy(q0); this.obj.updateMatrixWorld(true);
    this.state = opts.state || 'chase'; this.t = 0; this.yaw = opts.yaw ?? rand(0, 6.28);
    this.vel = new THREE.Vector3(); this.alive = true; this.hp = 1; this.leapCd = rand(0.5, 1.5);
    this.gait = rand(0, 6); this.speed = 0; this.target = null; this.netPos = pos.clone(); this.netYaw = this.yaw;
    this.ceiling = !!opts.ceiling; this.ripCount = 0; this.owner = null; this.wriggle = 0; this.skitter = 0;
    if (this.state === 'emerge') { this.obj.scale.setScalar(this.ceiling ? 1 : 0.01); }
    this.leap = null; this.heldPose = null;
  }
  worldCenter(out) { return out.copy(this.center).multiply(this.obj.scale).applyQuaternion(this.obj.quaternion).add(this.obj.position); }
  legTip(leg, out) { return leg.end.getWorldPosition(out); }
  socket(leg, out) { return leg.bones[0].getWorldPosition(out); }
  // --------------- host AI ---------------
  think(dt, G) {
    if (!this.alive) return;
    this.t += dt; this.leapCd -= dt;
    const W = G.level.world;
    const tgt = G.nearestPlayer(this.obj.position);
    this.target = tgt ? tgt.id : null;
    switch (this.state) {
      case 'emerge':
        if (this.ceiling) {
          this.vel.y -= 9.8 * dt; this.obj.position.addScaledVector(this.vel, dt);
          if (this.obj.position.y <= 0) { this.obj.position.y = 0; this.vel.set(0, 0, 0); this.setState('chase'); Audio.play('thud', this.obj.position, { vol: .5 }); Audio.play('screech', this.obj.position, { vol: .7 }); }
        } else {
          const s = Math.min(1, this.t / 0.7); this.obj.scale.setScalar(Math.max(0.01, s));
          if (s >= 1) this.setState('chase');
        }
        break;
      case 'chase': case 'walk': {
        if (!tgt) break;
        const head = tgt.head;
        const to = _v2.set(head.x - this.obj.position.x, 0, head.z - this.obj.position.z); const d = to.length();
        const eye = _v3.copy(this.obj.position).setY(0.25);
        const los = d < 9 && hasLOS(W, eye, new THREE.Vector3().copy(head).setY(0.4));
        let dir = new THREE.Vector3();
        if (los) dir.copy(to).normalize(); else G.level.nav.flowDir(this.obj.position, dir);
        if (dir.lengthSq() < 0.1) dir.copy(to).normalize();
        // flank a player who has been camping in one spot: circle to their side / back before leaping
        if (los && d > 1.8 && d < 7 && G.playerStill(tgt) > 2.5) {
          const side = (this.id % 2 ? 1 : -1);
          const around = new THREE.Vector3(-to.z, 0, to.x).normalize().multiplyScalar(side);
          const behind = new THREE.Vector3(-tgt.headFwd.x, 0, -tgt.headFwd.z).normalize();
          const goal = head.clone().setY(0).addScaledVector(around, 1.6).addScaledVector(behind, 1.2);
          const gd = goal.sub(this.obj.position).setY(0);
          if (gd.length() > 0.5) dir.copy(gd.normalize()).lerp(around, 0.3).normalize();
        }
        if (this.dodgeT > 0) { this.dodgeT -= dt; dir.copy(this.dodgeDir); }
        this.state = d > 13 ? 'walk' : 'chase';
        const sp = this.state === 'walk' ? 1.1 : (this.dodgeT > 0 ? 4.2 : 3.1 + (this.id % 5) * 0.12);
        for (const o of this.mgr.list) { if (o === this || !o.alive || o.type !== 'spider') continue; const dd = this.obj.position.distanceTo(o.obj.position); if (dd < 0.45 && dd > 1e-3) dir.addScaledVector(_v1.subVectors(this.obj.position, o.obj.position).setY(0).normalize(), (0.45 - dd) * 3); }
        dir.y = 0; dir.normalize();
        // momentum: accelerate toward the wanted velocity; braking hard at speed makes it skid
        const want = dir.clone().multiplyScalar(sp);
        const cur = this.vel.length();
        const braking = cur > 2.2 && (want.dot(this.vel) < cur * sp * 0.2);
        const accel = braking ? 5 : 16;
        const dv = want.sub(this.vel); if (dv.length() > accel * dt) dv.setLength(accel * dt);
        this.vel.add(dv); this.vel.y = 0;
        if (braking) { this.skidT = (this.skidT || 0) + dt; if (this.skidT < dt * 1.5) { Audio.play('skid', this.obj.position, { vol: .7 }); this.skidding = 0.4; } if (Math.random() < 0.6) G.fx.dustPuff(this.obj.position, 2); }
        else this.skidT = 0;
        this.skidding = Math.max(0, (this.skidding || 0) - dt);
        this.turnTo(Math.atan2(dir.x, dir.z), dt, braking ? 4 : 9);
        this.speed = this.vel.length();
        this.obj.position.addScaledVector(this.vel, dt);
        const p = this.obj.position; p.y = 0.2; const n = W.pushSphere(p, 0.22, true); p.y = 0;
        if (n) { const vn = this.vel.dot(n); if (vn < 0) this.vel.addScaledVector(n, -vn); }
        if (los && d < 2.5 && this.leapCd <= 0 && head.y > 0.3) this.startLeap(tgt);
        break;
      }
      case 'leap': {
        const L = this.leap; L.s += dt / L.T;
        const s = Math.min(1, L.s);
        // home slightly on the target head
        if (tgt && tgt.id === L.tid) L.end.lerp(tgt.head, dt * 2.5);
        this.obj.position.lerpVectors(L.start, L.end, s); this.obj.position.y += Math.sin(Math.PI * s) * L.h - this.center.y * s;
        const victim = G.playerById(L.tid);
        if (victim && victim.alive && this.worldCenter(_v1).distanceTo(victim.head) < 0.36 && !victim.latchedBy) { this.latchOn(victim); break; }
        const n = W.pushSphere(this.worldCenter(_v1), 0.12);
        if (n || s >= 1) { this.setState('fall'); this.vel.set(0, 0, 0); }
        break;
      }
      case 'fall': case 'thrown': {
        this.vel.y -= 9.8 * dt; this.obj.position.addScaledVector(this.vel, dt);
        const c = this.worldCenter(_v1); const n = W.pushSphere(c, 0.13);
        if (n) {
          const sp = this.vel.length();
          if (this.state === 'thrown' && sp > 3.2) { this.mgr.kill(this, 'splat', { n: n.toArray(), p: c.toArray(), d: this.vel.clone().normalize().toArray() }); return; }
          this.obj.position.add(_v2.copy(n).multiplyScalar(0.02)); this.vel.reflect(n).multiplyScalar(0.3);
        }
        if (this.obj.position.y <= 0) {
          this.obj.position.y = 0;
          if (this.state === 'thrown' && this.vel.y < -6) { this.mgr.kill(this, 'splat', { n: [0, 1, 0], p: this.obj.position.toArray(), d: [0, -1, 0] }); return; }
          this.vel.set(0, 0, 0); this.setState('recover'); this.leapCd = 1.2;
        }
        break;
      }
      case 'recover': if (this.t > 0.7) this.setState('chase'); break;
      case 'latched': {
        const victim = G.playerById(this.target = this.latchTarget);
        if (!victim || !victim.alive) { this.latchTarget = null; this.setState('fall'); if (victim) victim.latchedBy = null; }
        break;
      }
    }
  }
  turnTo(yaw, dt, rate) { let d = yaw - this.yaw; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; this.yaw += clamp(d, -rate * dt, rate * dt); }
  setState(s) { this.state = s; this.t = 0; if (s === 'leap' || s === 'fall' || s === 'recover') this.vel.set(0, 0, 0); }
  dodge(dir) { if ((this.dodgeT || 0) > 0 || (this.state !== 'chase' && this.state !== 'walk')) return; this.dodgeT = 0.35; this.dodgeDir = dir.clone().setY(0).normalize(); Audio.play('skitter', this.obj.position, { n: 4 }); }
  startLeap(tgt) {
    this.leap = { start: this.obj.position.clone(), end: tgt.head.clone().add(new THREE.Vector3(0, -0.05, 0)), s: 0, T: 0.5, h: 0.35, tid: tgt.id };
    this.setState('leap'); this.leapCd = 2.2;
    Audio.play('screech', this.obj.position); Audio.play('hiss', this.obj.position, { vol: .6 });
  }
  latchOn(victim) {
    this.setState('latched'); this.latchTarget = victim.id; victim.latchedBy = this;
    this.mgr.game.net.event({ e: 'latch', id: this.id, pid: victim.id });
    Audio.play('screech', victim.head, { vol: 1.2 }); Audio.play('squelch', victim.head);
  }
  // --------------- visuals ---------------
  animate(dt, G) {
    const legs = this.legs;
    // position / orientation
    if (this.state === 'latched') {
      const v = G.playerById(this.latchTarget);
      if (v) {
        const fwd = v.headFwd, up = v.headUp;
        const yImg = fwd.clone(), zImg = up.clone(), xImg = new THREE.Vector3().crossVectors(yImg, zImg);
        this.obj.quaternion.copy(basisQuat(xImg, yImg, zImg));
        const off = this.center.clone().applyQuaternion(this.obj.quaternion);
        this.obj.position.copy(v.head).addScaledVector(fwd, v.local ? 0.13 : 0.16).sub(off);
      }
    } else if (this.state === 'held') {
      if (this.heldPose) { this.obj.position.copy(this.heldPose.p); this.obj.quaternion.copy(this.heldPose.q); }
    } else if (this.alive) {
      if (!G.net.isHost) { this.obj.position.lerp(this.netPos, 1 - Math.exp(-14 * dt)); let d = this.netYaw - this.yaw; while (d > Math.PI) d -= 6.283; while (d < -Math.PI) d += 6.283; this.yaw += d * (1 - Math.exp(-12 * dt)); }
      const tilt = this.state === 'leap' ? -0.5 : (this.skidding > 0 ? 0.28 : -Math.min(0.15, (this.animSpeed || 0) * 0.04));
      let dyaw = this.yaw - (this.prevYaw ?? this.yaw); while (dyaw > Math.PI) dyaw -= 6.283; while (dyaw < -Math.PI) dyaw += 6.283; this.prevYaw = this.yaw;
      this.roll = (this.roll || 0) + (clamp(-dyaw / Math.max(dt, 1e-3) * 0.06, -0.3, 0.3) - (this.roll || 0)) * (1 - Math.exp(-8 * dt));
      this.obj.quaternion.setFromEuler(new THREE.Euler(tilt, this.yaw, this.roll, 'YXZ'));
      if (this.state === 'chase' || this.state === 'walk') this.obj.position.y = (G.net.isHost ? 0 : this.netPos.y) + Math.abs(Math.sin(this.gait)) * 0.012 * Math.min(1, (this.animSpeed || 0) / 2);
    }
    // gait
    const moving = this.alive && (this.state === 'chase' || this.state === 'walk');
    const run = this.state === 'chase';
    // gait advances with distance travelled (stride ~0.32 m) so the feet plant instead of sliding
    if (!this.lastPos) this.lastPos = this.obj.position.clone();
    const travelled = Math.hypot(this.obj.position.x - this.lastPos.x, this.obj.position.z - this.lastPos.z); this.lastPos.copy(this.obj.position);
    const gsp = travelled / Math.max(dt, 1e-3); this.animSpeed = (this.animSpeed || 0) + (gsp - (this.animSpeed || 0)) * (1 - Math.exp(-10 * dt));
    if (moving) this.gait += (travelled / 0.32) * Math.PI * 2 * (this.skidding > 0 ? 0.3 : 1);
    this.wriggle += dt * 14;
    for (const L of legs) {
      if (L.ripped) continue;
      let swing = 0, lift = 0, curl2 = 0;
      if (!this.alive) { const tumble = this.body ? Math.min(1, this.body.ang.length() / 8) : 0; const k = Math.max(0, 1 - this.deadT / 4); lift = -0.75 + Math.sin(this.wriggle * (0.7 + tumble * 3) + L.ci * 1.7) * (0.12 * k + 0.5 * tumble); swing = Math.sin(this.wriggle * 2.3 + L.ci) * 0.4 * tumble; curl2 = 0.9 - tumble * 0.4; }
      else if (moving) { const k = Math.min(1, (this.animSpeed || 0) / (run ? 3 : 1.2)); const ph = this.gait + L.phase; swing = Math.sin(ph) * (run ? 0.42 : 0.3) * (0.4 + 0.6 * k); lift = -Math.max(0, Math.cos(ph)) * (run ? 0.55 : 0.32) * (0.3 + 0.7 * k); if (this.skidding > 0) { swing = (L.front > 0 ? -0.35 : 0.2); lift = 0.15; } }
      else if (this.state === 'leap') { swing = L.front > 0 ? -0.5 : 0.3; lift = -0.5; }
      else if (this.state === 'latched') { lift = 0.75 + Math.sin(this.wriggle + L.ci) * 0.15; curl2 = 0.8; }
      else if (this.state === 'held' || this.state === 'thrown' || this.state === 'fall') { swing = Math.sin(this.wriggle * 1.3 + L.ci * 1.7) * 0.5; lift = Math.sin(this.wriggle + L.ci) * 0.5; }
      else { swing = Math.sin(this.wriggle * 0.15 + L.ci) * 0.05; }
      _q1.setFromAxisAngle(UP, swing * (L.side));
      _q2.setFromAxisAngle(L.liftAxis, lift);
      L.rig.set(_q1.multiply(_q2));
      if (curl2) L.rig2.set(_q2.setFromAxisAngle(L.liftAxis, curl2 * 0.8)); else L.rig2.set(_q2.identity());
    }
    // body bob
    if (moving) { this.skitter -= dt; if (this.skitter <= 0) { this.skitter = run ? 0.18 : 0.4; Audio.play('skitter', this.obj.position, { vol: run ? 0.8 : 0.4, n: run ? 5 : 3 }); } }
    if (!this.alive) {
      this.deadT = (this.deadT || 0) + dt;
      if (this.vaporize && this.deadT > 0.8) { const k = Math.max(0, 1 - (this.deadT - 0.8) / 1.2); this.obj.scale.setScalar(Math.max(0.001, k)); if (Math.random() < 0.5) G.fx.glow.emit(this.worldCenter(new THREE.Vector3()), new THREE.Vector3(rand(-.3, .3), rand(.2, .6), rand(-.3, .3)), new THREE.Color(1, .45, .1), 1, .008, 1.2); if (k <= 0 && this.obj.parent) { G.scene.remove(this.obj); const m = new THREE.Mesh(G.fx.decalGeo, G.fx.ashMat); m.rotation.x = -Math.PI / 2; m.position.set(this.obj.position.x, 0.013, this.obj.position.z); m.scale.setScalar(0.5); G.scene.add(m); G.fx.decals.push({ m, life: 120, age: 0 }); } }
      if (this.charMat) { this.charMat.emissiveIntensity = Math.max(0, 1.2 - this.deadT * 0.4) * (0.7 + Math.random() * 0.3); if (Math.random() < dt * 6 && this.deadT < 4) G.fx.smoke.emit(this.worldCenter(new THREE.Vector3()), new THREE.Vector3(rand(-.1, .1), rand(.3, .6), rand(-.1, .1)), new THREE.Color(.12, .11, .1), .4, rand(.05, .1), 2); }
      if (this.body) {
        const b = this.body; b.vel.y -= 9.8 * dt; this.obj.position.addScaledVector(b.vel, dt);
        const w = b.ang.length(); if (w > 1e-3) this.obj.quaternion.premultiply(_q1.setFromAxisAngle(_v1.copy(b.ang).divideScalar(w), w * dt));
        const n = G.level.world.pushSphere(this.worldCenter(_v1), 0.13); if (n) { this.obj.position.addScaledVector(n, 0.01); b.vel.reflect(n).multiplyScalar(0.3); }
        if (this.obj.position.y < 0.02) {
          this.obj.position.y = 0.02; b.vel.y *= -0.25; b.vel.x *= 0.6; b.vel.z *= 0.6; b.ang.multiplyScalar(0.6);
          if (!b.pooled) { b.pooled = true; G.fx.bloodPool(this.obj.position.x, this.obj.position.z, 0.9 + rand(0, 0.3)); G.fx.bloodBurst(this.worldCenter(_v1), 25, null, 1.2); Audio.play('squelch', this.obj.position); }
          if (b.vel.lengthSq() < 0.01) { b.vel.set(0, 0, 0); b.ang.set(0, 0, 0); }
        }
      }
    }
  }
  ragdoll(dir, power = 4.5) {
    this.alive = false; this.state = 'dead'; this.deadT = 0;
    this.body = { vel: dir.clone().multiplyScalar(power).add(new THREE.Vector3(0, 2.6, 0)), ang: new THREE.Vector3(rand(-8, 8), rand(-8, 8), rand(-8, 8)), pooled: false };
  }
  hideLeg(L) { L.ripped = true; L.bones[0].scale.setScalar(0.0001); }
  // build a detached leg mesh in world space
  buildLeg(L) {
    this.obj.updateMatrixWorld(true);
    const A = this.mgr.game.assets.spider, mat = A.mat;
    const g = new THREE.Group();
    const sock = this.socket(L, new THREE.Vector3());
    g.position.copy(sock);
    const bones = this.main.skeleton.bones;
    (L.chain.pieces || []).forEach(pc => {
      const name = A.template.userData.boneNames ? A.template.userData.boneNames[pc.bone] : null;
      const bi = name ? bones.findIndex(b => b.name === name) : pc.bone;
      if (bi < 0) return;
      const m = new THREE.Mesh(pc.geo, mat);
      pieceMatrix(this.main, bi, pc.center, _m1);
      _m1.premultiply(new THREE.Matrix4().makeTranslation(-sock.x, -sock.y, -sock.z));
      _m1.decompose(m.position, m.quaternion, m.scale);
      g.add(m);
    });
    if (!g.children.length) { // fallback simple limb
      const tip = this.legTip(L, new THREE.Vector3()); const len = tip.distanceTo(sock);
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.004, len, 6), mat); m.position.copy(tip).sub(sock).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(UP, tip.clone().sub(sock).normalize()); g.add(m);
    }
    return g;
  }
}

// ============================ SKELETON ============================
export class Skel {
  constructor(mgr, id, pos, opts = {}) {
    this.mgr = mgr; this.id = id; this.type = 'skel'; const A = mgr.game.assets.skeleton;
    this.obj = SkeletonUtils.clone(A.template); this.obj.position.copy(pos); mgr.game.scene.add(this.obj);
    this.main = null; this.obj.traverse(o => { if (o.isSkinnedMesh) this.main = o; });
    this.yaw = opts.yaw ?? 0; this.obj.quaternion.identity(); this.obj.updateMatrixWorld(true);
    const B = n => findB(this.obj, n);
    this.b = {
      hips: B(/^(hips|pelvis|spine)$/i), spine: B(/^spine$/i), spine1: B(/^spine1$/i), spine2: B(/^spine2$/i), chest: B(/^chest$/i), neck: B(/^neck$/i), head: B(/^head$/i),
      uaL: B(/upper_?arm\.?_?L$/i), uaR: B(/upper_?arm\.?_?R$/i), faL: B(/fore_?arm\.?_?L$/i), faR: B(/fore_?arm\.?_?R$/i), hL: B(/^hand\.?_?L$/i), hR: B(/^hand\.?_?R$/i),
      thL: B(/thigh\.?_?L$/i), thR: B(/thigh\.?_?R$/i), shL: B(/shin\.?_?L$/i), shR: B(/shin\.?_?R$/i), ftL: B(/^foot\.?_?L$/i), ftR: B(/^foot\.?_?R$/i),
    };
    this.rig = {};
    for (const k in this.b) if (this.b[k] && this.b[k].parent) this.rig[k] = new BoneRig(this.obj, this.b[k]);
    // which way the arms hang at rest -> compute a lowering rotation
    this.lower = {};
    ['L', 'R'].forEach(s => {
      const ua = this.rig['ua' + s], fa = this.b['fa' + s];
      if (ua && fa) {
        const d = ua.modelDirTo(this.obj, fa); const want = new THREE.Vector3(s === 'L' ? 0.22 : -0.22, -1, 0.05).normalize();
        if (Math.sign(d.x) !== (s === 'L' ? 1 : -1) && Math.abs(d.x) > 0.2) want.x *= -1;
        this.lower[s] = new THREE.Quaternion().setFromUnitVectors(d, want);
      } else this.lower[s] = new THREE.Quaternion();
    });
    this.obj.quaternion.setFromAxisAngle(UP, this.yaw);
    this.state = opts.state || 'rise'; this.t = 0; this.hp = 100; this.alive = true; this.chargeCd = rand(1, 3);
    this.vel = new THREE.Vector3(); this.phase = 0; this.netPos = pos.clone(); this.netYaw = this.yaw; this.speed = 0;
    this.struck = false; this.rattle = 0; this.dashDir = new THREE.Vector3();
    this.buildOrgans(mgr.game);
  }
  // exposed organs inside the ribcage (beating heart, breathing lungs, dangling tendons) + flesh-fused metal arm
  buildOrgans(G) {
    const chest = this.b.chest || this.b.spine2 || this.b.spine1 || this.b.spine; if (!chest) return;
    const q0 = this.obj.quaternion.clone(); this.obj.quaternion.identity(); this.obj.updateMatrixWorld(true);
    const ws = chest.getWorldScale(new THREE.Vector3()).x;
    const g = new THREE.Group(); chest.add(g); g.scale.setScalar(1 / ws);
    const target = chest.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, -0.07, 0.04));
    g.position.copy(chest.worldToLocal(target.clone()));
    g.quaternion.copy(chest.getWorldQuaternion(new THREE.Quaternion()).invert());
    const M = OrganMats();
    const heart = new THREE.Mesh(new THREE.SphereGeometry(0.05, 16, 12), M.heart); heart.scale.set(1, 1.25, 0.9); heart.position.set(-0.025, 0, 0.01); heart.rotation.z = 0.4; g.add(heart);
    const vessel = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.015, 0.09, 8), M.vessel); vessel.position.set(-0.01, 0.07, 0); vessel.rotation.z = -0.5; g.add(vessel);
    const lungs = [-1, 1].map(sx => { const l = new THREE.Mesh(new THREE.SphereGeometry(0.062, 14, 10), M.lung); l.scale.set(0.8, 1.35, 0.75); l.position.set(sx * 0.07, 0.03, -0.025); g.add(l); return l; });
    this.organs = { g, heart, lungs };
    // tendons / severed tubes hanging under the ribcage (spring chains)
    this.danglers = [[-0.05, -0.1, 0.02], [0.04, -0.11, 0.03], [0.0, -0.09, -0.02]].map(a => {
      const anchor = new THREE.Object3D(); anchor.position.set(...a); g.add(anchor);
      const segs = []; for (let k = 0; k < 4; k++) { const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.006, 0.04, 2, 6), M.vessel); m.frustumCulled = false; G.scene.add(m); segs.push(m); }
      return { anchor, pts: null, prev: null, segs };
    });
    // flesh-fused metal arm: inflamed ring of bruised tissue + surgical bolts where steel meets bone
    const fa = this.b.faR, hb = this.b.hR;
    if (fa && hb) {
      const wsf = fa.getWorldScale(new THREE.Vector3()).x;
      const ring = new THREE.Group(); fa.add(ring); ring.scale.setScalar(1 / wsf);
      const a = fa.getWorldPosition(new THREE.Vector3()), b = hb.getWorldPosition(new THREE.Vector3());
      ring.position.copy(fa.worldToLocal(a.clone().lerp(b, 0.72)));
      ring.quaternion.copy(fa.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize())));
      const t = new THREE.Mesh(new THREE.TorusGeometry(0.038, 0.016, 10, 18), M.flesh); t.rotation.x = Math.PI / 2; ring.add(t);
      for (let k = 0; k < 5; k++) { const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.03, 6), M.bolt); const ang = k / 5 * Math.PI * 2; bolt.position.set(Math.cos(ang) * 0.045, 0, Math.sin(ang) * 0.045); bolt.rotation.z = Math.PI / 2; bolt.rotation.y = -ang; ring.add(bolt); }
      this.armRing = ring;
    }
    this.obj.quaternion.copy(q0); this.obj.updateMatrixWorld(true);
    this.obj.traverse(o => { if (o.isMesh) o.castShadow = true; });
  }
  organWorld(out) { return this.organs ? this.organs.heart.getWorldPosition(out) : null; }
  think(dt, G) {
    if (!this.alive) return;
    this.t += dt; this.chargeCd -= dt;
    const W = G.level.world, tgt = G.nearestPlayer(this.obj.position);
    this.target = tgt ? tgt.id : null;
    const p = this.obj.position;
    const to = tgt ? _v2.set(tgt.head.x - p.x, 0, tgt.head.z - p.z) : _v2.set(0, 0, 0); const d = to.length();
    const move = (dir, sp) => { p.addScaledVector(dir, sp * dt); p.y = 0.5; W.pushSphere(p, 0.32, true); p.y = 0; };
    switch (this.state) {
      case 'rise': if (this.t > 1.1) { this.setState('walk'); Audio.play('growl', p); } break;
      case 'walk': {
        if (!tgt) break;
        const los = d < 10 && hasLOS(W, _v3.copy(p).setY(1.5), tgt.head);
        // retreat once when badly hurt
        if (this.hp < 35 && !this.retreated && d < 6) { this.retreated = true; this.setState('retreat'); Audio.play('growl', p, { vol: .8 }); break; }
        const dir = new THREE.Vector3();
        if (los) dir.copy(to).normalize(); else G.level.nav.flowDir(p, dir);
        if (dir.lengthSq() < 0.1) dir.copy(to).normalize();
        // flank a player who stays put: swing wide to their side
        if (los && d > 2 && d < 8 && G.playerStill(tgt) > 3) {
          const side = this.id % 2 ? 1 : -1, around = new THREE.Vector3(-to.z, 0, to.x).normalize().multiplyScalar(side);
          dir.lerp(around, 0.55).normalize();
        }
        for (const o of this.mgr.list) { if (o === this || !o.alive) continue; const dd = p.distanceTo(o.obj.position); if (dd < 0.7 && dd > 1e-3) dir.addScaledVector(_v1.subVectors(p, o.obj.position).setY(0).normalize(), (0.7 - dd) * 2); }
        dir.y = 0; dir.normalize();
        { const fd = dir.clone().add(_v1.copy(to).normalize()); this.turnTo(Math.atan2(fd.x, fd.z), dt, 4); } this.speed = 1.15; move(dir, 1.15);
        if (d < 1.45) this.setState('swing');
        else if (los && d > 2.6 && d < 7.5 && this.chargeCd <= 0) { this.setState('charge'); this.dashDir.copy(to).normalize(); Audio.play('roar', p); }
        this.rattle -= dt; if (this.rattle <= 0) { this.rattle = rand(1.5, 3.5); Audio.play('boneRattle', p, { vol: .6 }); if (Math.random() < .3) Audio.play('growl', p, { vol: .6 }); }
        break;
      }
      case 'retreat': {
        // back away from the threat, then hunker into cover
        const away = to.clone().negate().normalize(), flow = new THREE.Vector3(); G.level.nav.flowDir(p, flow);
        const dir = away.addScaledVector(flow, -0.5).normalize();
        this.turnTo(Math.atan2(to.x, to.z), dt, 5); this.speed = 1.6; move(dir, 1.6);
        if (this.t > 2.4) this.findCover(G, tgt);
        break;
      }
      case 'cover': {
        if (this.coverPt && p.distanceTo(this.coverPt) > 0.35 && this.t < 3) { const dir = this.coverPt.clone().sub(p).setY(0).normalize(); this.turnTo(Math.atan2(dir.x, dir.z), dt, 6); this.speed = 2.2; move(dir, 2.2); }
        else { this.speed = 0; if (tgt) this.turnTo(Math.atan2(to.x, to.z), dt, 3); }
        if (this.t > this.coverTime) { this.setState('walk'); this.chargeCd = 0; }
        break;
      }
      case 'charge': {
        if (this.t < 0.45) { this.turnTo(Math.atan2(to.x, to.z), dt, 6); this.dashDir.copy(to).normalize(); this.speed = 0; break; }
        this.dashDir.lerp(to.clone().normalize(), dt * 1.5).normalize();
        this.turnTo(Math.atan2(this.dashDir.x, this.dashDir.z), dt, 5);
        this.speed = 5.6; const before = p.clone(); move(this.dashDir, 5.6);
        if (d < 1.35) { this.setState('swing'); this.chargeCd = rand(4, 6); }
        else if (this.t > 2.0 || before.distanceTo(p) < 5.6 * dt * 0.4) { this.setState('walk'); this.chargeCd = rand(3, 5); }
        break;
      }
      case 'swing': {
        if (this.t < 0.45) this.turnTo(Math.atan2(to.x, to.z), dt, 6);
        if (this.t < 0.6 && d > 0.9) move(_v1.copy(to).normalize(), 0.8);
        if (this.t > 1.05) this.setState(d < 1.45 ? 'swing' : 'walk');
        break;
      }
      case 'stun': case 'blocked': {
        p.addScaledVector(this.vel, dt); this.vel.multiplyScalar(Math.exp(-4 * dt)); p.y = 0.5; W.pushSphere(p, 0.32, true); p.y = 0;
        if (this.t > (this.state === 'stun' ? 1.4 : 0.75)) { if (this.state === 'stun' && tgt && Math.random() < 0.65) this.findCover(G, tgt); else this.setState('walk'); }
        break;
      }
    }
  }
  turnTo(yaw, dt, rate) { let d = yaw - this.yaw; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; this.yaw += clamp(d, -rate * dt, rate * dt); }
  setState(s) { if (s === 'swing') { this.struck = false; Audio.play('whoosh', this.obj.position, { delay: .4 }); } this.state = s; this.t = 0; }
  // pick a nearby walkable spot that breaks line of sight to the shooter
  findCover(G, tgt) {
    const p = this.obj.position, W = G.level.world; let best = null, bd = 1e9;
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2, r = 1.5 + (i % 3) * 1.2;
      const c = new THREE.Vector3(p.x + Math.cos(a) * r, 0, p.z + Math.sin(a) * r);
      if (!G.level.nav.isWalk(c.x, c.z)) continue;
      if (hasLOS(W, c.clone().setY(1.3), tgt.head)) continue;
      if (!hasLOS(W, p.clone().setY(1), c.clone().setY(1))) continue;
      const score = c.distanceTo(p) - c.distanceTo(tgt.head) * 0.2;
      if (score < bd) { bd = score; best = c; }
    }
    if (best) { this.coverPt = best; this.coverTime = rand(1.6, 2.8); this.setState('cover'); } else this.setState('walk');
  }
  stun(dir, power = 3) { if (!this.alive) return; this.setState('stun'); this.vel.copy(dir).setY(0).normalize().multiplyScalar(power); }
  hitOrgan(a, b, r = 0.11) { const c = this.organWorld(new THREE.Vector3()); return c && segPointDistE(a, b, c) < r ? c : null; }
  hitSegments() {
    const w = k => this.b[k] ? this.b[k].getWorldPosition(new THREE.Vector3()) : null;
    const hips = w('spine') || this.obj.position.clone().setY(1), chest = w('chest') || hips.clone().setY(1.4), head = w('head') || chest.clone().setY(1.7);
    const headTop = head.clone().add(new THREE.Vector3(0, 0.18, 0));
    const segs = [[hips.clone().setY(Math.max(0.4, hips.y - 0.25)), chest, 0.2], [chest, headTop, 0.15]];
    const ua = w('uaR'), hr = w('hR'), ual = w('uaL'), hl = w('hL');
    if (ua && hr) segs.push([ua, hr, 0.08]); if (ual && hl) segs.push([ual, hl, 0.08]);
    return segs;
  }
  strikeHand(out) { return (this.b.hR || this.b.faR || this.b.head).getWorldPosition(out); }
  animate(dt, G) {
    if (!this.alive) return;
    if (!G.net.isHost) { this.obj.position.lerp(this.netPos, 1 - Math.exp(-12 * dt)); let d = this.netYaw - this.yaw; while (d > Math.PI) d -= 6.283; while (d < -Math.PI) d += 6.283; this.yaw += d * (1 - Math.exp(-10 * dt)); this.t += dt; }
    this.obj.quaternion.setFromAxisAngle(UP, this.yaw);
    const R = this.rig, X = new THREE.Vector3(1, 0, 0), Yv = UP, Zv = new THREE.Vector3(0, 0, 1);
    const set = (k, q) => { if (R[k]) R[k].set(q); };
    const qa = (ax, a) => new THREE.Quaternion().setFromAxisAngle(ax, a);
    let walkAmp = 0, lean = 0, armSwing = 0;
    const st = this.state;
    if (!this.lastPos) this.lastPos = this.obj.position.clone();
    const travelled = Math.hypot(this.obj.position.x - this.lastPos.x, this.obj.position.z - this.lastPos.z); this.lastPos.copy(this.obj.position);
    const v = travelled / Math.max(dt, 1e-3); this.animSpeed = (this.animSpeed || 0) + (v - (this.animSpeed || 0)) * (1 - Math.exp(-8 * dt));
    const sp = this.animSpeed;
    if (sp > 0.15 && st !== 'stun' && st !== 'blocked' && st !== 'rise') { const run = sp > 2.5; walkAmp = clamp(sp / (run ? 5.5 : 1.2), 0.25, 1) * (run ? 0.8 : 0.42); lean = run ? 0.42 : 0.08; armSwing = run ? 0.8 : 0.35; }
    if (st === 'charge' && this.t < 0.45) lean = -0.15;
    if (st === 'retreat') lean = -0.1;
    // stride: ~1.3 m per gait cycle walking, ~2.6 m charging -> feet stay planted
    this.phase += (travelled / (sp > 2.5 ? 2.6 : 1.3)) * Math.PI * 2;
    const s = Math.sin(this.phase), c = Math.cos(this.phase);
    let thL = -s * walkAmp, thR = s * walkAmp, shL = Math.max(0, -c) * walkAmp * 1.4, shR = Math.max(0, c) * walkAmp * 1.4;
    let uaLq = qa(X, s * armSwing).multiply(this.lower.L), uaRq = qa(X, -s * armSwing).multiply(this.lower.R);
    let faL = qa(X, -0.3 - armSwing * 0.3), faR = qa(X, -0.3 - armSwing * 0.3);
    let spine = qa(X, lean).multiply(qa(Yv, s * walkAmp * 0.15)), head = qa(X, -lean * 0.5);
    let yBase = 0;
    if (st === 'rise') { const k = 1 - clamp(this.t / 1.1, 0, 1); thL = thR = -1.3 * k; shL = shR = 2.2 * k; spine = qa(X, 0.9 * k); yBase = -0.55 * k; }
    if (st === 'swing') {
      const t = this.t; let a; // arm raise angle (negative = forward/up)
      if (t < 0.45) a = -2.5 * (t / 0.45); else if (t < 0.66) a = -2.5 + 3.0 * ((t - 0.45) / 0.21); else a = 0.5 * (1 - (t - 0.66) / 0.4);
      const twist = t < 0.45 ? -0.5 * (t / 0.45) : (t < 0.66 ? -0.5 + 1.1 * ((t - 0.45) / 0.21) : 0.6 * (1 - (t - 0.66) / 0.4));
      uaRq = qa(X, a).multiply(qa(Zv, 0.25)).multiply(this.lower.R);
      faR = qa(X, -0.5);
      spine = qa(Yv, twist).multiply(qa(X, 0.18));
      uaLq = qa(X, -0.6).multiply(this.lower.L);
      thL = -0.25; thR = 0.15;
      // local strike resolution on every client for its own player
      if (!this.struck && t >= 0.55) { this.struck = true; G.resolveStrike(this); }
    }
    if (st === 'stun' || st === 'blocked') {
      const k = Math.sin(this.t * 20) * Math.max(0, 1 - this.t);
      spine = qa(X, -0.35 + k * 0.1); head = qa(X, -0.5); uaLq = qa(X, -1.2 + k).multiply(this.lower.L); uaRq = qa(X, -1.4 - k).multiply(this.lower.R);
      thL = 0.3; thR = -0.2;
    }
    if (st === 'cover' && this.speed === 0) { const k = Math.min(1, this.t * 3); thL = thR = -1.0 * k; shL = shR = 1.8 * k; spine = qa(X, 0.6 * k); yBase = -0.35 * k; uaLq = qa(X, -1.2 * k).multiply(this.lower.L); uaRq = qa(X, -1.0 * k).multiply(this.lower.R); }
    this.obj.position.y = yBase + (walkAmp > 0 ? Math.abs(c) * 0.03 * walkAmp : 0);
    set('thL', qa(X, thL)); set('thR', qa(X, thR)); set('shL', qa(X, shL)); set('shR', qa(X, shR));
    set('uaL', uaLq); set('uaR', uaRq); set('faL', faL); set('faR', faR);
    set(R.spine1 ? 'spine1' : 'spine', spine); set('head', head);
    // heartbeat (faster when charging) and breathing
    if (this.organs) {
      this.beatT = (this.beatT || 0) + dt * (st === 'charge' || st === 'swing' ? 2.2 : 1.2);
      const beat = Math.pow(Math.max(0, Math.sin(this.beatT * 6.2832)), 10) + 0.6 * Math.pow(Math.max(0, Math.sin(this.beatT * 6.2832 - 0.6)), 12);
      this.organs.heart.scale.set(1 + beat * 0.14, 1.25 + beat * 0.16, 0.9 + beat * 0.12);
      const br = Math.sin(G.time * 1.6 + this.id) * 0.06; this.organs.lungs.forEach(l => l.scale.set(0.8 + br, 1.35 + br * 1.4, 0.75 + br));
      if (this.organHurt > 0) { this.organHurt -= dt; OrganMats().heart.emissiveIntensity = 0.6; }
    }
    if (this.danglers) {
      this.obj.updateMatrixWorld(true);
      for (const D of this.danglers) {
        const root = D.anchor.getWorldPosition(new THREE.Vector3());
        if (!D.pts) { D.pts = [0, 1, 2, 3, 4].map(k => root.clone().add(new THREE.Vector3(0, -k * 0.045, 0))); D.prev = D.pts.map(p => p.clone()); }
        D.pts[0].copy(root);
        for (let k = 1; k < 5; k++) { const p = D.pts[k], q = D.prev[k]; const vx = (p.x - q.x) * 0.94, vy = (p.y - q.y) * 0.94, vz = (p.z - q.z) * 0.94; q.copy(p); p.x += vx; p.y += vy - 9.8 * dt * dt; p.z += vz; }
        for (let it = 0; it < 3; it++) for (let k = 0; k < 4; k++) { const a = D.pts[k], b = D.pts[k + 1]; const dd = a.distanceTo(b) || 1e-4, diff = (dd - 0.045) / dd; const cx = (b.x - a.x) * diff, cy = (b.y - a.y) * diff, cz = (b.z - a.z) * diff; if (k > 0) { a.x += cx * .5; a.y += cy * .5; a.z += cz * .5; b.x -= cx * .5; b.y -= cy * .5; b.z -= cz * .5; } else { b.x -= cx; b.y -= cy; b.z -= cz; } }
        D.segs.forEach((m, k) => { const a = D.pts[k], b = D.pts[k + 1]; m.position.copy(a).add(b).multiplyScalar(.5); m.quaternion.setFromUnitVectors(UP, _v1.subVectors(b, a).normalize()); m.visible = this.obj.visible; });
      }
    }
    // walking footsteps
    if (walkAmp > 0) { const ph = Math.floor(this.phase / Math.PI); if (ph !== this.lastStep) { this.lastStep = ph; Audio.play('step', this.obj.position, { vol: st === 'charge' ? 1 : 0.6 }); if (Math.random() < .3) Audio.play('boneRattle', this.obj.position, { vol: .3 }); } }
  }
  // bones fly everywhere
  explode(dir, G) {
    this.alive = false; this.state = 'dead';
    this.obj.updateMatrixWorld(true);
    const A = G.assets.skeleton, mats = this.main.material;
    const center = this.obj.position.clone().setY(1.1);
    const groups = new Map();
    A.pieces.forEach(pc => {
      const m = new THREE.Mesh(pc.geo, Array.isArray(mats) ? (mats[pc.mat] || mats[0]) : mats);
      pieceMatrix(this.main, pc.bone, pc.center, _m1); _m1.decompose(m.position, m.quaternion, m.scale);
      const away = m.position.clone().sub(center).setY(0).normalize();
      const vel = away.multiplyScalar(rand(2, 5)).add(new THREE.Vector3(0, rand(2.5, 6), 0)).addScaledVector(dir, rand(1.5, 4));
      G.fx.addDebris(m, vel, new THREE.Vector3(rand(-14, 14), rand(-14, 14), rand(-14, 14)), { radius: 0.05, bounce: 0.45, life: 25, onLand: d => Audio.play('boneRattle', d.obj.position, { vol: .35 }) });
    });
    for (let i = 0; i < 40; i++) G.fx.smoke.emit(center.clone().add(new THREE.Vector3(rand(-.3, .3), rand(-.6, .6), rand(-.3, .3))), new THREE.Vector3(rand(-1, 1), rand(0, 1), rand(-1, 1)), new THREE.Color(.75, .7, .6), 0.35, rand(0.05, 0.12), rand(1, 2.5));
    G.fx.sparkBurst(center, 30, dir, new THREE.Color(0.6, 1, 0.8), 4);
    Audio.play('boneShatter', center, { vol: 1.2 });
    G.scene.remove(this.obj);
    if (this.danglers) this.danglers.forEach(D => D.segs.forEach(m => { G.scene.remove(m); if (D.pts) { m.position.copy(D.pts[0]); G.fx.addDebris(m, new THREE.Vector3(rand(-2, 2), rand(1, 3), rand(-2, 2)), new THREE.Vector3(rand(-9, 9), rand(-9, 9), rand(-9, 9)), { radius: .02, life: 20 }); } }));
    if (this.organs) { const c = this.organs.heart.getWorldPosition(new THREE.Vector3()); G.fx.goreBurst(c, dir, 0.6); }
  }
}
let _om = null;
function OrganMats() {
  if (_om) return _om;
  _om = {
    heart: new THREE.MeshPhysicalMaterial({ color: 0x5c0f14, roughness: .07, metalness: 0, clearcoat: 1, clearcoatRoughness: .04, sheen: 1, sheenColor: new THREE.Color(0xff5a40), sheenRoughness: .3, emissive: 0x3a0406, emissiveIntensity: .6, envMapIntensity: 1.5 }),
    lung: new THREE.MeshPhysicalMaterial({ color: 0x7a3a40, roughness: .12, clearcoat: .9, clearcoatRoughness: .08, sheen: 1, sheenColor: new THREE.Color(0xffa090), emissive: 0x2a0808, emissiveIntensity: .4, envMapIntensity: 1.3 }),
    vessel: new THREE.MeshPhysicalMaterial({ color: 0x3a0a10, roughness: .1, clearcoat: 1, sheen: .6, sheenColor: new THREE.Color(0xff6050), envMapIntensity: 1.3 }),
    flesh: new THREE.MeshPhysicalMaterial({ color: 0x6a2a3a, roughness: .25, clearcoat: .5, sheen: 1, sheenColor: new THREE.Color(0xc04050), emissive: 0x200508, emissiveIntensity: .5 }),
    bolt: new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: .95, roughness: .25 }),
  };
  return _om;
}
function segPointDistE(a, b, p) { const ab = new THREE.Vector3().subVectors(b, a); const t = clamp(new THREE.Vector3().subVectors(p, a).dot(ab) / Math.max(1e-9, ab.lengthSq()), 0, 1); return a.clone().addScaledVector(ab, t).distanceTo(p); }

// ============================ MANAGER ============================
export class EnemyManager {
  constructor(game) { this.game = game; this.list = []; this.byId = new Map(); this.nextId = 1; this.snapT = 0; this.flowT = 0; this.halves = []; }
  clear() { this.list.forEach(e => this.game.scene.remove(e.obj)); this.list = []; this.byId.clear(); this.halves.forEach(h => this.game.scene.remove(h)); this.halves = []; }
  get aliveCount() { return this.list.filter(e => e.alive).length; }
  spawn(type, pos, opts = {}, id = null) {
    if (id == null) id = this.nextId++; else this.nextId = Math.max(this.nextId, id + 1);
    if (this.byId.has(id)) return this.byId.get(id);
    const e = type === 'spider' ? new Spider(this, id, pos, opts) : new Skel(this, id, pos, opts);
    this.list.push(e); this.byId.set(id, e);
    if (this.game.net.isHost) this.game.net.event({ e: 'spawn', id, type, p: pos.toArray(), o: { state: opts.state, ceiling: opts.ceiling, yaw: e.yaw } });
    if (type === 'spider') { Audio.play(opts.ceiling ? 'vent' : 'hiss', pos); } else Audio.play('growl', pos);
    return e;
  }
  update(dt) {
    const G = this.game;
    if (G.net.isHost) {
      this.flowT -= dt;
      if (this.flowT <= 0) { this.flowT = 0.35; G.level.nav.compute(G.players.filter(p => p.alive).map(p => p.head)); }
      for (const e of this.list) if (e.state !== 'held' && e.state !== 'dead') e.think(dt, G);
      this.snapT -= dt;
      if (this.snapT <= 0 && G.net.peers > 0) {
        this.snapT = 0.1;
        G.net.send({ t: 'snap', l: this.list.filter(e => e.alive && e.state !== 'held').map(e => [e.id, e.state, +e.obj.position.x.toFixed(3), +e.obj.position.y.toFixed(3), +e.obj.position.z.toFixed(3), +e.yaw.toFixed(3), +e.t.toFixed(2), e.latchTarget || 0]) }, false);
      }
    }
    for (const e of this.list) e.animate(dt, G);
    // culling: hide enemies in non-visible segments
    for (const e of this.list) { if (!e.alive && e.type === 'skel') continue; const seg = G.level.segmentAt(e.obj.position.x, e.obj.position.z); e.obj.visible = !seg || seg.visible !== false || e.state === 'latched' || e.state === 'held'; }
    // remove old corpses
    for (let i = this.list.length - 1; i >= 0; i--) { const e = this.list[i]; if (!e.alive) { e.deadAge = (e.deadAge || 0) + dt; if (e.deadAge > 40 || e.type === 'skel') { if (e.type !== 'skel') G.scene.remove(e.obj); if (e.deadAge > 1) { this.list.splice(i, 1); } } } }
  }
  applySnap(l) {
    for (const s of l) {
      const e = this.byId.get(s[0]); if (!e || !e.alive) continue;
      if (e.state === 'held' && e.owner === this.game.localId) continue;
      if (e.state !== s[1]) { if (s[1] === 'swing' && e.type === 'skel') e.struck = false; e.state = s[1]; e.t = s[6]; }
      else if (Math.abs(e.t - s[6]) > 0.25) e.t = s[6];
      e.netPos.set(s[2], s[3], s[4]); e.netYaw = s[5];
      if (e.type === 'spider') { if (s[1] === 'emerge' || s[1] === 'leap' || s[1] === 'fall') e.obj.scale.setScalar(1); e.latchTarget = s[7] || null; }
    }
  }
  // ---- kills (executed identically on every client) ----
  kill(e, mode, prm = {}, fromNet = false) {
    if (!e || !e.alive) return;
    const G = this.game;
    if (!fromNet) G.net.event({ e: 'kill', id: e.id, mode, prm });
    const victim = e.latchTarget ? G.playerById(e.latchTarget) : null; if (victim) victim.latchedBy = null;
    if (e.type === 'skel') { e.explode(new THREE.Vector3().fromArray(prm.d || [0, 0, 1]), G); G.onKill(e); return; }
    const c = e.worldCenter(new THREE.Vector3());
    e.obj.scale.setScalar(1);
    const d = new THREE.Vector3().fromArray(prm.d || [0, 1, 0]);
    const force = prm.f ?? (mode === 'plasma' ? 6 : mode === 'crush' ? 4.5 : mode === 'splat' ? 5 : mode === 'cut' ? 3 : 2);
    // two-part kill sound: brittle shell crack, then a wet squish (pitch randomised every kill)
    Audio.play('crack', c, { vary: .35 }); Audio.play('squelch', c, { delay: .035, vary: .35, vol2: 1.1 });
    if (mode === 'cut') { this.cutSpider(e, new THREE.Vector3().fromArray(prm.n), new THREE.Vector3().fromArray(prm.p || c.toArray()), d); G.onKill(e); return; }
    // strong hits rip 2-4 legs off; they twitch on the floor before going limp
    if (force >= 3.5) this.detachLegs(e, 2 + Math.floor(Math.random() * 3), d, force);
    if (mode === 'crush') {
      // flatten the body along the impact axis
      const lv = d.clone().applyQuaternion(e.obj.quaternion.clone().invert()); const ax = Math.abs(lv.x) > Math.abs(lv.y) ? (Math.abs(lv.x) > Math.abs(lv.z) ? 'x' : 'z') : (Math.abs(lv.y) > Math.abs(lv.z) ? 'y' : 'z');
      e.obj.scale.set(1.25, 1.25, 1.25); e.obj.scale[ax] = 0.32; e.crushed = true;
      Audio.play('crunch', c, { vary: .3 });
    }
    e.ragdoll(d, mode === 'plasma' ? 5 : mode === 'splat' ? 0.5 : mode === 'crush' ? 0.8 : 1.5);
    const dm = G.assets.spider.mat.clone(); dm.emissiveIntensity = 0;
    if (mode === 'plasma') {
      // flash-burn into glowing embers and smoke; the husk chars and crumbles to ash
      G.fx.emberBurst(c, d); Audio.play('crackle', c); Audio.play('cauterize', c, { vol: .6 });
      dm.color.setHex(0x2a2218); dm.emissive.setHex(0xff4a00); dm.emissiveIntensity = 1.4; e.charMat = dm; e.vaporize = true;
      G.fx.droplets(c, d, 4);
    } else {
      G.fx.goreBurst(c, d, mode === 'splat' ? 1.1 : 0.85);
      G.fx.projectSplat(c, d.lengthSq() > 0.1 ? d : new THREE.Vector3(0, -1, 0));
      G.fx.droplets(c, d);
      G.fx.addBleeder(() => e.obj.parent ? e.worldCenter(new THREE.Vector3()) : null, 3.5);
      // abdomen bursts under high force: pressurised spore mist + chunks
      if (force >= 4.5) { G.fx.sporeBurst(c, d); G.fx.goreBurst(c, d, 0.5); Audio.play('sporePop', c); }
      if (mode === 'splat' && prm.n) { const n = new THREE.Vector3().fromArray(prm.n); if (Math.abs(n.y) < 0.5) G.fx.decal(new THREE.Vector3().fromArray(prm.p), n, 0.7, G.fx.wallBloodMat, 60); }
    }
    e.obj.traverse(o => { if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map(() => dm) : dm; });
    G.onKill(e);
  }
  detachLegs(e, n, d, force) {
    const G = this.game; e.obj.updateMatrixWorld(true);
    const legs = e.legs.filter(L => !L.ripped).sort(() => Math.random() - 0.5).slice(0, n);
    for (const L of legs) {
      const leg = e.buildLeg(L); e.hideLeg(L);
      const out = L.dir.clone().applyQuaternion(e.obj.quaternion);
      const v = out.multiplyScalar(rand(1.5, 3.5)).addScaledVector(d, force * 0.4).add(new THREE.Vector3(0, rand(1.5, 3), 0));
      G.fx.addDebris(leg, v, new THREE.Vector3(rand(-14, 14), rand(-14, 14), rand(-14, 14)), { radius: .03, bounce: .3, life: 30, twitch: 3, tag: 'leg', onLand: dd => { G.fx.drip(dd.obj.position.clone().setY(0.05)); Audio.play('gibLand', dd.obj.position, { vol: .4 }); } });
      const sock = e.socket(L, new THREE.Vector3()); G.fx.bloodBurst(sock, 12, out, 1.2);
    }
  }
  cutSpider(e, n, p, d) {
    const G = this.game; e.alive = false; e.state = 'dead';
    e.obj.updateMatrixWorld(true);
    // bake current pose into world-space geometry
    const parts = [];
    const v = new THREE.Vector3();
    e.obj.traverse(o => {
      if (!o.isMesh || !o.visible) return;
      const src = o.geometry, pos = src.attributes.position, out = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) { o.getVertexPosition(i, v); v.applyMatrix4(o.matrixWorld); out[i * 3] = v.x; out[i * 3 + 1] = v.y; out[i * 3 + 2] = v.z; }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(out, 3)); if (src.attributes.uv) g.setAttribute('uv', src.attributes.uv); if (src.index) g.setIndex(src.index);
      g.computeVertexNormals(); parts.push(g);
    });
    G.scene.remove(e.obj);
    const c = e.worldCenter(new THREE.Vector3());
    n.normalize();
    const capMat = G.fx.freshMat(new THREE.MeshStandardMaterial({ color: 0x2a5a3a, emissive: 0x9aff50, emissiveIntensity: 0, roughness: 0.15, metalness: .3, side: THREE.DoubleSide })); G.fx.glowing[G.fx.glowing.length - 1].peak = 1.4;
    for (let i = 0; i < 24; i++) G.fx.smoke.emit(p, new THREE.Vector3(rand(-.3, .3), rand(.3, .8), rand(-.3, .3)), new THREE.Color(.5, .55, .5), .35, rand(.03, .07), rand(1, 2));
    Audio.play('cauterize', p);
    [1, -1].forEach(sign => {
      const half = new THREE.Group(); half.position.copy(c);
      const localPlane = new THREE.Plane(n.clone().multiplyScalar(sign), -n.dot(p) * sign).translate(c.clone().negate());
      const worldPlane = localPlane.clone();
      const mat = G.assets.spider.mat.clone(); mat.clippingPlanes = [worldPlane]; mat.side = THREE.DoubleSide;
      parts.forEach(g => { const m = new THREE.Mesh(g, mat); m.position.copy(c).negate(); m.frustumCulled = false; half.add(m); });
      const cap = new THREE.Mesh(new THREE.CircleGeometry(0.075, 14), capMat);
      const ppos = p.clone().sub(c); const dist = n.dot(ppos); cap.position.copy(n).multiplyScalar(dist); cap.lookAt(cap.position.clone().addScaledVector(n, -sign)); half.add(cap);
      half.children[0].onBeforeRender = () => { worldPlane.copy(localPlane).applyMatrix4(half.matrixWorld); };
      half.children.forEach(ch => { if (ch !== cap) ch.onBeforeRender = half.children[0].onBeforeRender; });
      const vel = n.clone().multiplyScalar(sign * rand(1.2, 2)).addScaledVector(d, 0.35).add(new THREE.Vector3(0, 1.5, 0));
      G.fx.addDebris(half, vel, new THREE.Vector3(rand(-9, 9), rand(-9, 9), rand(-9, 9)), { radius: 0.06, bounce: 0.2, life: 40, onLand: dd => { G.fx.bloodPool(dd.obj.position.x, dd.obj.position.z, 0.55); Audio.play('squelch', dd.obj.position, { vol2: .6 }); } });
      this.halves.push(half); if (this.halves.length > 30) G.scene.remove(this.halves.shift());
      half.userData.cap = cap;
    });
    // goo strings between the halves for a moment
    const hs = this.halves.slice(-2);
    for (let i = 0; i < 4; i++) {
      const oa = new THREE.Vector3(rand(-.03, .03), rand(-.03, .03), rand(-.03, .03)), ob = oa.clone();
      G.fx.strand(() => hs[0].localToWorld(_v1.copy(hs[0].userData.cap.position).add(oa)).clone(), () => hs[1].localToWorld(_v2.copy(hs[1].userData.cap.position).add(ob)).clone(), { radius: 0.004, breakAt: 0.22 + rand(0, .15) });
    }
    G.fx.goreBurst(p, n, 0.5); G.fx.droplets(p, d, 8); G.fx.projectSplat(p, d.lengthSq() > .1 ? d : n);
    hs.forEach(h => G.fx.addBleeder(() => h.parent ? h.localToWorld(h.userData.cap.position.clone()) : null, 4));
    Audio.play('slash', p); Audio.play('squelch', p, { vol2: 1.3 }); Audio.play('screech', p, { vol: .5 });
  }
}
