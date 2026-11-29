// Remote crewmates: rigged astronaut body with procedural walk/run, arm IK to their real hands, EVA gloves
import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { Glove } from './glove.js';
import { clamp } from './util.js';

const UP = new THREE.Vector3(0, 1, 0);
const findB = (root, re) => { let r = null; root.traverse(o => { if (!r && o.isBone && re.test(o.name)) r = o; }); return r; };

export class RemotePlayer {
  constructor(game, id) {
    this.game = game; this.id = id; this.local = false;
    this.head = new THREE.Vector3(0, 1.6, 0); this.headQuat = new THREE.Quaternion(); this.headFwd = new THREE.Vector3(0, 0, -1); this.headUp = new THREE.Vector3(0, 1, 0);
    this.bodyYaw = 0; this.alive = true; this.hp = 100; this.latchedBy = null; this.robotSide = null; this.ready = false;
    this.hands = { left: { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), curls: [.1, .1, .1, .1, .1], tp: new THREE.Vector3(), tq: new THREE.Quaternion() }, right: { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), curls: [.1, .1, .1, .1, .1], tp: new THREE.Vector3(), tq: new THREE.Quaternion() } };
    this.target = { head: this.head.clone(), quat: new THREE.Quaternion(), yaw: 0 };
    this.items = []; this.has = false;
    this.avatar = SkeletonUtils.clone(game.assets.astronaut.template);
    game.scene.add(this.avatar);
    const B = re => findB(this.avatar, re);
    this.b = { hips: B(/^hips$/i), spine: B(/^spine$/i), chest: B(/^chest$/i), neck: B(/^neck$/i), head: B(/^head$/i) };
    for (const s of ['L', 'R']) {
      this.b['ua' + s] = B(new RegExp('^upperArm\\.?' + s + '$', 'i')); this.b['fa' + s] = B(new RegExp('^foreArm\\.?' + s + '$', 'i')); this.b['h' + s] = B(new RegExp('^hand\\.?' + s + '$', 'i'));
      this.b['th' + s] = B(new RegExp('^thigh\\.?' + s + '$', 'i')); this.b['sh' + s] = B(new RegExp('^shin\\.?' + s + '$', 'i')); this.b['ft' + s] = B(new RegExp('^foot\\.?' + s + '$', 'i'));
    }
    // gloves replace the astronaut's own hands
    ['hL', 'hR'].forEach(k => { if (this.b[k]) this.b[k].scale.setScalar(0.05); });
    this.lenUA = this.b.faL ? this.b.faL.position.length() : 0.27; this.lenFA = this.b.hL ? this.b.hL.position.length() : 0.25;
    this.phase = 0; this.speed = 0; this.prevHead = new THREE.Vector3(); this.stepT = 0;
    this.buildGloves();
    this.label = null;
  }
  buildGloves() {
    if (this.gloves) Object.values(this.gloves).forEach(g => this.game.scene.remove(g.group));
    this.gloves = { left: new Glove('left', this.robotSide === 'left', this.game.assets.robotArm.template), right: new Glove('right', this.robotSide === 'right', this.game.assets.robotArm.template) };
    Object.values(this.gloves).forEach(g => this.game.scene.add(g.group));
  }
  setRobot(side) { if (side !== this.robotSide) { this.robotSide = side; this.buildGloves(); } }
  applyPose(m) {
    const t = this.target;
    t.head.fromArray(m.h, 0); t.quat.fromArray(m.h, 3); t.yaw = m.by;
    for (const s of ['left', 'right']) { const a = m[s === 'left' ? 'l' : 'r'], h = this.hands[s]; h.tp.fromArray(a, 0); h.tq.fromArray(a, 3); h.curls = a.slice(7, 12); }
    this.alive = !!m.al; this.hp = m.hp; this.items = m.it || []; this.spiders = m.sp || [];
    if (!this.has) { this.head.copy(t.head); this.headQuat.copy(t.quat); this.bodyYaw = t.yaw; for (const s of ['left', 'right']) { this.hands[s].pos.copy(this.hands[s].tp); this.hands[s].quat.copy(this.hands[s].tq); } this.has = true; }
  }
  update(dt) {
    const k = 1 - Math.exp(-16 * dt);
    this.head.lerp(this.target.head, k); this.headQuat.slerp(this.target.quat, k);
    let dy = this.target.yaw - this.bodyYaw; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI; this.bodyYaw += dy * k;
    this.headFwd.set(0, 0, -1).applyQuaternion(this.headQuat); this.headUp.set(0, 1, 0).applyQuaternion(this.headQuat);
    for (const s of ['left', 'right']) { const h = this.hands[s]; h.pos.lerp(h.tp, k); h.quat.slerp(h.tq, k); }
    // speed for gait
    const v = Math.hypot(this.head.x - this.prevHead.x, this.head.z - this.prevHead.z) / Math.max(dt, 1e-3);
    this.prevHead.copy(this.head); this.speed += (v - this.speed) * (1 - Math.exp(-6 * dt));
    const vis = this.has && this.alive;
    this.avatar.visible = this.has; Object.values(this.gloves).forEach(g => g.group.visible = vis);
    if (!this.has) return;
    this.pose(dt);
    for (const s of ['left', 'right']) { const g = this.gloves[s], h = this.hands[s]; g.group.position.copy(h.pos); g.group.quaternion.copy(h.quat); g.setTarget(h.curls); g.update(dt); }
  }
  pose(dt) {
    const A = this.avatar, b = this.b;
    const fwd = new THREE.Vector3(Math.sin(this.bodyYaw), 0, Math.cos(this.bodyYaw));
    const crouchDrop = clamp(1.62 - this.head.y, -0.1, 0.9);
    A.position.set(this.head.x, 0, this.head.z).addScaledVector(fwd, -0.12);
    A.rotation.set(0, this.bodyYaw, 0);
    if (!this.alive) { A.rotation.set(-Math.PI / 2, this.bodyYaw, 0, 'YXZ'); A.position.y = 0.25; return; }
    const sp = this.speed, run = sp > 2.2, moving = sp > 0.25;
    this.phase += dt * (run ? 11 : 7) * (moving ? 1 : 0);
    const amp = moving ? (run ? 0.7 : 0.42) : 0;
    const s = Math.sin(this.phase), c = Math.cos(this.phase);
    const X = new THREE.Vector3(1, 0, 0);
    const crouch = clamp(crouchDrop / 0.6, 0, 1);
    A.position.y = -Math.max(0, crouchDrop) * 0.35;
    const setX = (bn, a) => { if (bn) bn.quaternion.setFromAxisAngle(X, a); };
    setX(b.thL, -s * amp - crouch * 1.1); setX(b.thR, s * amp - crouch * 1.1);
    setX(b.shL, Math.max(0, -c) * amp * 1.3 + crouch * 1.9); setX(b.shR, Math.max(0, c) * amp * 1.3 + crouch * 1.9);
    setX(b.ftL, -crouch * 0.6); setX(b.ftR, -crouch * 0.6);
    setX(b.spine, (run ? 0.25 : 0.05) * (moving ? 1 : 0) + crouch * 0.35);
    if (b.chest) b.chest.quaternion.identity();
    A.updateMatrixWorld(true);
    // head looks where the player looks (astronaut faces +Z, camera looks -Z)
    if (b.head && b.neck) {
      const want = this.headQuat.clone().multiply(new THREE.Quaternion().setFromAxisAngle(UP, Math.PI));
      const pw = b.neck.getWorldQuaternion(new THREE.Quaternion()).invert();
      b.head.quaternion.copy(pw.multiply(want));
    }
    // two-bone IK: shoulders -> real controller positions
    for (const S of ['L', 'R']) {
      const ua = b['ua' + S], fa = b['fa' + S], hb = b['h' + S]; if (!ua || !fa || !hb) continue;
      const hand = this.hands[S === 'L' ? 'left' : 'right'];
      const wrist = new THREE.Vector3(0, 0.085, 0).applyQuaternion(hand.quat).add(hand.pos);
      const sh = ua.getWorldPosition(new THREE.Vector3());
      const a = this.lenUA, bl = this.lenFA;
      const d = clamp(sh.distanceTo(wrist), 0.05, a + bl - 0.001);
      const dir = wrist.clone().sub(sh).normalize();
      // elbow points down / outward / back
      const side = new THREE.Vector3().crossVectors(fwd, UP).multiplyScalar(S === 'L' ? -1 : 1);
      const pole = new THREE.Vector3(0, -1, 0).addScaledVector(side, 0.5).addScaledVector(fwd, -0.3).normalize();
      const cosA = clamp((a * a + d * d - bl * bl) / (2 * a * d), -1, 1);
      const perp = pole.clone().addScaledVector(dir, -pole.dot(dir)).normalize();
      const elbow = sh.clone().addScaledVector(dir, a * cosA).addScaledVector(perp, a * Math.sqrt(1 - cosA * cosA));
      aim(ua, fa.position, elbow.clone().sub(sh));
      ua.updateMatrixWorld(true);
      aim(fa, hb.position, wrist.clone().sub(elbow));
    }
    // footsteps
    if (moving) { const ph = Math.floor(this.phase / Math.PI); if (ph !== this.lastStep) { this.lastStep = ph; this.game.audio.play('step', this.avatar.position.clone().setY(0.05), { vol: run ? .8 : .5 }); } }
  }
  dispose() { this.game.scene.remove(this.avatar); Object.values(this.gloves).forEach(g => this.game.scene.remove(g.group)); }
}
// rotate bone so that its child (at childLocal) points along world direction
function aim(bone, childLocal, worldDir) {
  const pq = bone.parent.getWorldQuaternion(new THREE.Quaternion());
  const local = worldDir.clone().normalize().applyQuaternion(pq.invert());
  bone.quaternion.setFromUnitVectors(childLocal.clone().normalize(), local);
}
