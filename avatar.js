// Full-body astronaut avatar with IK arms driven by the real controllers, finger curls,
// optional full cybernetic arm (from the .blend), procedural walk/run with stride-matched footsteps.
import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { Glove } from './glove.js';
import { clamp } from './util.js';

const UP = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);
const findB = (root, re) => { let r = null; root.traverse(o => { if (!r && o.isBone && re.test(o.name)) r = o; }); return r; };
const findN = (root, name) => { let r = null; root.traverse(o => { if (!r && o.name === name) r = o; }); return r; };
const HAND_SCALE = 1.12;
const qFlip = new THREE.Quaternion().setFromAxisAngle(UP, Math.PI); // grip space -> astronaut hand frame
const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _s = new THREE.Vector3();

export class Avatar {
  constructor(game, firstPerson) {
    this.game = game; this.fp = firstPerson;
    this.root = SkeletonUtils.clone(game.assets.astronaut.template);
    game.scene.add(this.root);
    this.parts = {};
    this.root.traverse(o => { if (o.isMesh) { o.frustumCulled = false; const n = o.parent && o.parent.name && o.parent.name.startsWith('astro_') ? o.parent.name : o.name; const key = (n.match(/astro_(\w+)/) || [])[1]; if (key) (this.parts[key] = this.parts[key] || []).push(o); } });
    if (this.fp && this.parts.head) this.parts.head.forEach(m => m.visible = false);
    const B = re => findB(this.root, re);
    this.b = { hips: B(/^hips$/i), spine: B(/^spine$/i), chest: B(/^chest$/i), neck: B(/^neck$/i), head: B(/^head$/i) };
    for (const s of ['L', 'R']) {
      for (const [k, n] of [['ua', 'upperArm'], ['fa', 'foreArm'], ['h', 'hand'], ['th', 'thigh'], ['sh', 'shin'], ['ft', 'foot'], ['i1', 'index1'], ['i2', 'index2'], ['f1', 'fingers1'], ['f2', 'fingers2'], ['tb', 'thumb1']])
        this.b[k + s] = B(new RegExp('^' + n + '\\.?' + s + '$', 'i'));
      if (this.b['h' + s]) this.b['h' + s].scale.setScalar(HAND_SCALE);
    }
    this.lenUA = this.b.faL ? this.b.faL.position.length() : 0.26; this.lenFA = this.b.hL ? this.b.hL.position.length() : 0.25;
    this.restDir = {
      ua: this.b.faL ? this.b.faL.position.clone().normalize() : new THREE.Vector3(0.4, -1, 0).normalize(),
      fa: this.b.hL ? this.b.hL.position.clone().normalize() : new THREE.Vector3(0.4, -1, 0).normalize(),
    };
    this.phase = 0; this.speed = 0; this.lastStep = 0; this.robotSide = null; this.robot = null;
    this.elbow = { L: new THREE.Vector3(), R: new THREE.Vector3() };
  }
  setRobot(side) {
    if (side === this.robotSide) return;
    if (this.robot) { this.robot.nodes.forEach(n => this.game.scene.remove(n)); this.robot = null; }
    this.robotSide = side;
    ['L', 'R'].forEach(s => (this.parts['arm' + s] || []).forEach(m => m.visible = true));
    if (!side) return;
    const S = side === 'left' ? 'L' : 'R';
    (this.parts['arm' + S] || []).forEach(m => m.visible = false);
    const tpl = this.game.assets.robotArm.full;
    const pick = name => { const n = findN(tpl, name); return n ? n.clone(true) : null; };
    const upper = pick('upper'), fore = pick('fore'), palm = pick('palm');
    const nodes = [upper, fore, palm].filter(Boolean);
    nodes.forEach(n => { n.matrixAutoUpdate = false; this.game.scene.add(n); n.traverse(o => { if (o.isMesh) o.frustumCulled = false; }); });
    // mount: robot arm (T-pose along +x, palm -z, thumb -y) -> astronaut bone frames
    const base = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0)));
    const mount = (dir, scale) => {
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir).multiply(base);
      const m = new THREE.Matrix4().compose(new THREE.Vector3(), q, new THREE.Vector3(scale, scale, scale));
      if (S === 'R') m.premultiply(new THREE.Matrix4().makeScale(-1, 1, 1));
      return m;
    };
    const handDir = new THREE.Vector3(0.13, -0.99, 0.13).normalize();
    this.robot = {
      nodes, upper, fore, palm, S,
      mUpper: mount(this.restDir.ua, this.lenUA / 3.03), mFore: mount(this.restDir.fa, this.lenFA / 3.81), mPalm: mount(handDir, 0.06),
      fingers: [0, 1, 2, 3].map(i => [0, 1, 2].map(k => palm ? findN(palm, `f${i}_${k}`) : null)),
      th: palm ? [findN(palm, 'th0'), findN(palm, 'th1')] : [],
    };
    this.robot.fingers.flat().concat(this.robot.th).forEach(n => { if (n) n.userData.rest = n.quaternion.clone(); });
  }
  // state: { head, headQuat, bodyYaw, alive, hands: {left:{pos,quat,curls}, right:{...}} }
  drive(st, dt) {
    const A = this.root, b = this.b;
    const fwd = new THREE.Vector3(Math.sin(st.bodyYaw), 0, Math.cos(st.bodyYaw));
    // walking speed from horizontal head motion (smoothed); gait phase advances by distance -> no foot sliding
    if (!this.prev) this.prev = st.head.clone();
    const dist = Math.hypot(st.head.x - this.prev.x, st.head.z - this.prev.z); this.prev.copy(st.head);
    const v = dist / Math.max(dt, 1e-3);
    this.speed += (v - this.speed) * (1 - Math.exp(-8 * dt));
    const crouchDrop = clamp(1.62 - st.head.y, -0.1, 0.9);
    A.position.set(st.head.x, 0, st.head.z).addScaledVector(fwd, this.fp ? -0.17 : -0.12);
    A.rotation.set(0, st.bodyYaw, 0);
    if (!st.alive) { A.rotation.set(-Math.PI / 2, st.bodyYaw, 0, 'YXZ'); A.position.y = 0.25; this.syncRobot(); return; }
    const run = this.speed > 2.2, moving = this.speed > 0.2;
    const stride = run ? 1.5 : 0.95; // metres per full gait cycle (two steps)
    this.phase += (moving ? dist / stride : 0) * Math.PI * 2;
    const amp = moving ? clamp(this.speed / (run ? 3 : 1.6), 0, 1) * (run ? 0.75 : 0.45) : 0;
    const s = Math.sin(this.phase), c = Math.cos(this.phase);
    const crouch = clamp(crouchDrop / 0.6, 0, 1);
    A.position.y = -Math.max(0, crouchDrop) * 0.35 + (moving ? Math.abs(c) * 0.02 * amp : 0);
    const setX = (bn, a) => { if (bn) bn.quaternion.setFromAxisAngle(X, a); };
    setX(b.thL, -s * amp - crouch * 1.1); setX(b.thR, s * amp - crouch * 1.1);
    setX(b.shL, Math.max(0, -c) * amp * 1.4 + crouch * 1.9); setX(b.shR, Math.max(0, c) * amp * 1.4 + crouch * 1.9);
    setX(b.ftL, -crouch * 0.6 + Math.max(0, s) * amp * 0.3); setX(b.ftR, -crouch * 0.6 + Math.max(0, -s) * amp * 0.3);
    if (b.spine) b.spine.quaternion.setFromAxisAngle(X, (run ? 0.22 : 0.05) * (moving ? 1 : 0) + crouch * 0.35).multiply(_q.setFromAxisAngle(UP, s * amp * 0.12));
    if (b.chest) b.chest.quaternion.setFromAxisAngle(UP, -s * amp * 0.1);
    A.updateMatrixWorld(true);
    if (b.head && b.neck) {
      const want = st.headQuat.clone().multiply(qFlip);
      b.head.quaternion.copy(b.neck.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(want));
    }
    // arms: two-bone IK from the shoulders to the controllers
    for (const S of ['L', 'R']) {
      const ua = b['ua' + S], fa = b['fa' + S], hb = b['h' + S]; if (!ua || !fa || !hb) continue;
      const hand = st.hands[S === 'L' ? 'left' : 'right']; if (!hand) continue;
      const handQ = hand.quat.clone().multiply(qFlip);
      const wrist = new THREE.Vector3(S === 'L' ? -0.012 : 0.012, 0.085, 0).applyQuaternion(hand.quat).add(hand.pos);
      ua.updateMatrixWorld(true);
      const sh = ua.getWorldPosition(new THREE.Vector3());
      const a = this.lenUA, bl = this.lenFA;
      const d = clamp(sh.distanceTo(wrist), 0.05, a + bl - 0.001);
      const dir = wrist.clone().sub(sh).normalize();
      const side = new THREE.Vector3().crossVectors(fwd, UP).multiplyScalar(S === 'L' ? -1 : 1);
      const pole = new THREE.Vector3(0, -1, 0).addScaledVector(side, 0.6).addScaledVector(fwd, -0.35).normalize();
      const cosA = clamp((a * a + d * d - bl * bl) / (2 * a * d), -1, 1);
      const perp = pole.clone().addScaledVector(dir, -pole.dot(dir)).normalize();
      const elbow = sh.clone().addScaledVector(dir, a * cosA).addScaledVector(perp, a * Math.sqrt(1 - cosA * cosA));
      this.elbow[S].copy(elbow);
      aim(ua, fa.position, elbow.clone().sub(sh)); ua.updateMatrixWorld(true);
      aim(fa, hb.position, wrist.clone().sub(elbow)); fa.updateMatrixWorld(true);
      hb.quaternion.copy(fa.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(handQ));
      // fingers
      const cu = hand.curls, sg = S === 'L' ? -1 : 1;
      const rest = (cu[2] + cu[3] + cu[4]) / 3;
      if (b['i1' + S]) b['i1' + S].quaternion.setFromAxisAngle(Z, sg * cu[1] * 1.45);
      if (b['i2' + S]) b['i2' + S].quaternion.setFromAxisAngle(Z, sg * cu[1] * 1.6);
      if (b['f1' + S]) b['f1' + S].quaternion.setFromAxisAngle(Z, sg * rest * 1.5);
      if (b['f2' + S]) b['f2' + S].quaternion.setFromAxisAngle(Z, sg * rest * 1.6);
      if (b['tb' + S]) b['tb' + S].quaternion.setFromAxisAngle(X, cu[0] * 0.95).multiply(_q.setFromAxisAngle(Z, sg * cu[0] * 0.4));
      if (this.robot && this.robot.S === S) this.poseRobotFingers(cu);
    }
    A.updateMatrixWorld(true);
    this.syncRobot();
    // footsteps exactly when a foot plants
    if (moving && !this.fp) { const ph = Math.floor(this.phase / Math.PI); if (ph !== this.lastStep) { this.lastStep = ph; this.game.playStep(A.position, run ? 0.9 : 0.55, this); } }
  }
  poseRobotFingers(cu) {
    const R = this.robot;
    R.fingers.forEach((ch, i) => ch.forEach((n, k) => { if (n) n.quaternion.copy(n.userData.rest).multiply(_q.setFromAxisAngle(UP, (i === 0 ? cu[1] : cu[1 + i]) * [1.25, 1.45, 1.1][k])); }));
    R.th.forEach((n, k) => { if (n) n.quaternion.copy(n.userData.rest).multiply(_q.setFromAxisAngle(X, cu[0] * (k ? 0.7 : 0.55))); });
  }
  syncRobot() {
    const R = this.robot; if (!R) return;
    const place = (node, bone, mnt, pos) => {
      if (!node || !bone) return;
      bone.matrixWorld.decompose(_v, _q, _s);
      if (pos) _v.copy(pos);
      node.matrix.compose(_v, _q, new THREE.Vector3(1, 1, 1)).multiply(mnt);
      node.matrixWorldNeedsUpdate = true; node.updateMatrixWorld(true);
    };
    const S = R.S, b = this.b;
    place(R.upper, b['ua' + S], R.mUpper); place(R.fore, b['fa' + S], R.mFore); place(R.palm, b['h' + S], R.mPalm);
    R.nodes.forEach(n => n.visible = this.root.visible);
  }
  setVisible(v) { this.root.visible = v; if (this.robot) this.robot.nodes.forEach(n => n.visible = v); }
  dispose() { this.game.scene.remove(this.root); if (this.robot) this.robot.nodes.forEach(n => this.game.scene.remove(n)); }
}
function aim(bone, childLocal, worldDir) {
  const pq = bone.parent.getWorldQuaternion(new THREE.Quaternion());
  const local = worldDir.clone().normalize().applyQuaternion(pq.invert());
  bone.quaternion.setFromUnitVectors(childLocal.clone().normalize(), local);
}

export class RemotePlayer {
  constructor(game, id) {
    this.game = game; this.id = id; this.local = false;
    this.head = new THREE.Vector3(0, 1.6, 0); this.headQuat = new THREE.Quaternion(); this.headFwd = new THREE.Vector3(0, 0, -1); this.headUp = new THREE.Vector3(0, 1, 0);
    this.bodyYaw = 0; this.alive = true; this.hp = 100; this.latchedBy = null; this.robotSide = null; this.ready = false;
    const mk = () => ({ pos: new THREE.Vector3(), quat: new THREE.Quaternion(), curls: [.1, .1, .1, .1, .1], tp: new THREE.Vector3(), tq: new THREE.Quaternion() });
    this.hands = { left: mk(), right: mk() };
    this.target = { head: this.head.clone(), quat: new THREE.Quaternion(), yaw: 0 };
    this.items = []; this.has = false;
    this.avatar = new Avatar(game, false);
    // anchors (for gameplay queries like fingertip / spider grabbing)
    this.gloves = { left: new Glove('left'), right: new Glove('right') };
  }
  setRobot(side) { if (side !== this.robotSide) { this.robotSide = side; this.avatar.setRobot(side); } }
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
    for (const s of ['left', 'right']) { const h = this.hands[s]; h.pos.lerp(h.tp, k); h.quat.slerp(h.tq, k); const g = this.gloves[s]; g.group.position.copy(h.pos); g.group.quaternion.copy(h.quat); }
    this.avatar.setVisible(this.has);
    if (!this.has) return;
    this.avatar.drive({ head: this.head, headQuat: this.headQuat, bodyYaw: this.bodyYaw, alive: this.alive, hands: this.hands }, dt);
  }
  dispose() { this.avatar.dispose(); }
}
