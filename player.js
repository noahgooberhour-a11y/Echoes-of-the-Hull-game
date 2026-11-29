// Local player: XR input, locomotion, zero-G recoil, hands, grips, holsters, weapon handling, spider wrangling
import * as THREE from 'three';
import { Glove, POSES } from './glove.js';
import { Audio } from './audio.js';
import { VelTracker, noise1, clamp, rand, segPointDist, segSegDist, basisQuat } from './util.js';
import { Knife, Blaster } from './weapons.js';
import { makePanel } from './textures.js';

const UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4();

// chest rig slot poses from a head position + body yaw (shared with remote avatars)
export function chestFrame(head, yaw) {
  const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)), right = new THREE.Vector3(-fwd.z, 0, fwd.x);
  // note: right = fwd x up
  right.crossVectors(fwd, UP).normalize();
  const chest = head.clone().add(new THREE.Vector3(0, -0.4, 0)).addScaledVector(fwd, 0.07);
  return { chest, fwd, right };
}
export function slotPose(type, head, yaw, outP, outQ) {
  const { chest, fwd, right } = chestFrame(head, yaw);
  if (type === 'knife') {
    outP.copy(chest).addScaledVector(right, -0.11).addScaledVector(fwd, 0.08).add(new THREE.Vector3(0, 0.03, 0));
    // blade (+Y) points down, edge forward (-Z) -> fwd
    const y = new THREE.Vector3(0, -1, 0), z = fwd.clone().negate(), x = new THREE.Vector3().crossVectors(y, z);
    outQ.copy(basisQuat(x, y, z));
  } else {
    outP.copy(chest).addScaledVector(right, 0.13).addScaledVector(fwd, 0.09).add(new THREE.Vector3(0, -0.02, 0));
    // muzzle (-Z) down, top (+Y) forward
    const z = new THREE.Vector3(0, 1, 0), y = fwd.clone(), x = new THREE.Vector3().crossVectors(y, z);
    outQ.copy(basisQuat(x, y, z));
  }
}

class Hand {
  constructor(side, player) {
    this.side = side; this.player = player;
    this.grip = null; this.ray = null; this.source = null; this.connected = false;
    this.pos = new THREE.Vector3(); this.quat = new THREE.Quaternion();
    this.vis = new THREE.Object3D(); // corrected pose
    this.track = new VelTracker();
    this.held = null; this.spider = null; this.leg = null; this.legGrab = null; this.rail = null; this.support = false;
    this.gripV = 0; this.trig = 0; this.trigTouch = false; this.a = false; this.b = false; this.stick = false; this.ax = [0, 0];
    this.prev = { grip: 0, trig: 0, a: false, b: false, stick: false };
    this.braced = false; this.touching = false;
  }
  pressed(k) { return k === 'grip' ? this.gripV > 0.6 && this.prev.grip <= 0.6 : k === 'trig' ? this.trig > 0.7 && this.prev.trig <= 0.7 : this[k] && !this.prev[k]; }
  released(k) { return k === 'grip' ? this.gripV < 0.35 && this.prev.grip >= 0.35 : false; }
  pulse(v, ms) { try { const h = this.source && this.source.gamepad && this.source.gamepad.hapticActuators; if (h && h[0]) h[0].pulse(v, ms); } catch (e) { } }
  readGamepad() {
    this.prev.grip = this.gripV; this.prev.trig = this.trig; this.prev.a = this.a; this.prev.b = this.b; this.prev.stick = this.stick;
    const gp = this.source && this.source.gamepad; if (!gp) return;
    const B = gp.buttons;
    this.trig = B[0] ? B[0].value : 0; this.trigTouch = B[0] ? (B[0].touched || B[0].value > 0.02) : false;
    this.gripV = B[1] ? B[1].value : 0; this.stick = B[3] ? B[3].pressed : false;
    this.a = B[4] ? B[4].pressed : false; this.b = B[5] ? B[5].pressed : false;
    this.ax[0] = gp.axes[2] || 0; this.ax[1] = gp.axes[3] || 0;
  }
}

export class LocalPlayer {
  constructor(game) {
    this.game = game; this.id = game.localId; this.local = true;
    this.rig = new THREE.Group(); this.rig.name = 'playerRig';
    this.camera = game.camera; this.rig.add(this.camera);
    this.head = new THREE.Vector3(); this.headFwd = new THREE.Vector3(0, 0, -1); this.headUp = new THREE.Vector3(0, 1, 0); this.headQuat = new THREE.Quaternion();
    this.bodyYaw = 0; this.vel = new THREE.Vector3(); this.spin = 0; this.hp = 100; this.alive = true; this.fatigue = 0;
    this.hands = { left: new Hand('left', this), right: new Hand('right', this) };
    this.holster = { knife: null, blaster: null };
    this.robotSide = null; this.latchedBy = null; this.sprint = false; this.snapCd = 0; this.stepDist = 0; this.downT = 0; this.flash = 0; this.hurtFlash = 0;
    this.makeGloves();
    this.makeChestRig();
    this.makeOverlays();
  }
  makeGloves() {
    for (const s of ['left', 'right']) {
      const h = this.hands[s];
      if (h.glove) this.game.scene.remove(h.glove.group);
      h.glove = new Glove(s, this.robotSide === s, this.game.assets.robotArm.template);
      this.game.scene.add(h.glove.group);
    }
    // wrist computer on the left forearm
    const panel = makePanel(256, 160); this.wrist = panel;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.085, 0.053), new THREE.MeshBasicMaterial({ map: panel.tex, transparent: true }));
    m.rotation.set(0, Math.PI / 2, Math.PI / 2);
    const hp = this.hands.left.glove.wristPanel; hp.add(m); m.position.set(0.003, 0, 0);
    if (this.hands.left.glove.inner.scale.x < 0) m.scale.x = -1;
    this.wristT = 0;
  }
  setRobot(side) { this.robotSide = side; this.makeGloves(); }
  makeChestRig() {
    const g = new THREE.Group(); this.chestRig = g;
    const strap = new THREE.MeshStandardMaterial({ color: 0x2a2c2e, roughness: .8 });
    const pouch = new THREE.MeshStandardMaterial({ color: 0x3d3f35, roughness: .85 });
    const buckle = new THREE.MeshStandardMaterial({ color: 0xff7a1a, emissive: 0x401800, metalness: .5, roughness: .4 });
    for (const s of [-1, 1]) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.42, 0.012), strap); b.position.set(s * 0.08, -0.1, 0.1); b.rotation.z = s * 0.35; g.add(b); }
    const belt = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.05, 0.012), strap); belt.position.set(0, -0.2, 0.11); g.add(belt);
    const bk = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.02), buckle); bk.position.set(0, -0.05, 0.12); g.add(bk);
    const kp = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.16, 0.03), pouch); kp.position.set(-0.11, -0.05, 0.1); g.add(kp);
    const bp = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.13, 0.05), pouch); bp.position.set(0.13, -0.1, 0.1); g.add(bp);
    this.game.scene.add(g);
  }
  makeOverlays() {
    // damage / suffocation vignette and HUD message panel attached to the head
    const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
    const gr = x.createRadialGradient(128, 128, 40, 128, 128, 128); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(255,255,255,1)'); x.fillStyle = gr; x.fillRect(0, 0, 256, 256);
    const t = new THREE.CanvasTexture(c);
    this.vignette = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: 0, color: 0xff2010, depthTest: false, depthWrite: false }));
    this.vignette.position.z = -0.12; this.vignette.renderOrder = 999; this.camera.add(this.vignette);
    const p = makePanel(1024, 256); this.msg = p;
    this.msgMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.3), new THREE.MeshBasicMaterial({ map: p.tex, transparent: true, opacity: 0, depthTest: false }));
    this.msgMesh.position.set(0, 0.12, -1.3); this.msgMesh.renderOrder = 998; this.camera.add(this.msgMesh); this.msgT = 0;
  }
  message(text, sub = '', dur = 4, color = '#ff9a3a') {
    const { ctx, canvas, tex } = this.msg; ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(4,10,12,.55)'; ctx.fillRect(0, 40, 1024, 176);
    ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.strokeRect(6, 42, 1012, 172);
    ctx.fillStyle = color; ctx.font = 'bold 72px Orbitron, monospace'; ctx.textAlign = 'center'; ctx.fillText(text, 512, 132);
    ctx.fillStyle = '#bfe0dc'; ctx.font = '32px monospace'; ctx.fillText(sub, 512, 188);
    tex.needsUpdate = true; this.msgT = dur;
  }
  spawnAt(p, facing) {
    this.rig.position.set(p.x, 0, p.z); this.rig.rotation.set(0, 0, 0); this.rig.quaternion.identity();
    // turn rig so the player faces `facing`, keeping headset yaw in account
    const yawHead = this.game.xr ? 0 : 0;
    this.rig.rotation.y = Math.atan2(-facing.x, -facing.z) - yawHead;
    this.vel.set(0, 0, 0); this.spin = 0; this.hp = 100; this.alive = true; this.latchedBy = null; this.fatigue = 0;
    this.bodyYaw = Math.atan2(facing.x, facing.z);
    const inp = this.game.input;
    if (inp && inp.desktop) { inp.yaw = this.rig.rotation.y; inp.pitch = 0; this.rig.rotation.y = 0; }
  }
  // ------------------------------------------------------------
  update(dt, input) {
    const G = this.game, W = G.world;
    const L = this.hands.left, R = this.hands.right;
    // ---- head pose ----
    this.rig.updateMatrixWorld(true);
    this.camera.getWorldPosition(this.head); this.camera.getWorldQuaternion(this.headQuat);
    this.headFwd.set(0, 0, -1).applyQuaternion(this.headQuat); this.headUp.set(0, 1, 0).applyQuaternion(this.headQuat);
    const hyaw = Math.atan2(this.headFwd.x, this.headFwd.z);
    let dy = hyaw - this.bodyYaw; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI;
    if (Math.abs(dy) > 0.6) this.bodyYaw += (Math.abs(dy) - 0.6) * Math.sign(dy);
    this.bodyYaw += dy * (1 - Math.exp(-1.5 * dt));
    // ---- inputs ----
    input.read(this);
    // ---- locomotion (left stick), sprint (left stick click), snap turn (right stick) ----
    if (this.alive) {
      const mx = L.ax[0], my = L.ax[1];
      const mag = Math.hypot(mx, my);
      if (L.pressed('stick') || input.sprintKey) this.sprint = !this.sprint || input.sprintKey;
      if (mag < 0.15 && !input.sprintKey) this.sprint = false;
      if (mag > 0.15) {
        const fwd = _v.set(this.headFwd.x, 0, this.headFwd.z).normalize(), right = _v2.crossVectors(fwd, UP).normalize();
        const sp = (this.sprint ? 3.1 : 1.6) * Math.min(1, mag);
        const mv = _v3.set(0, 0, 0).addScaledVector(fwd, -my).addScaledVector(right, mx).multiplyScalar(sp * dt);
        this.rig.position.add(mv); this.stepDist += mv.length();
        if (this.stepDist > (this.sprint ? 0.75 : 0.6)) { this.stepDist = 0; Audio.play('step', this.head.clone().setY(0.05), { vol: this.sprint ? 0.9 : 0.6 }); }
      }
      this.snapCd -= dt;
      const tx = R.ax[0];
      if (Math.abs(tx) > 0.7 && this.snapCd <= 0) { this.rotateRig(-Math.sign(tx) * Math.PI / 6); this.snapCd = 0.3; }
      if (Math.abs(tx) < 0.3) this.snapCd = 0;
      if (input.turn) this.rotateRig(input.turn);
    }
    // recoil drift & spin (mag boots damp it)
    this.rig.position.addScaledVector(this.vel, dt);
    this.vel.multiplyScalar(Math.exp(-3.2 * dt));
    if (Math.abs(this.spin) > 1e-3) { this.rotateRig(this.spin * dt); this.spin *= Math.exp(-2.6 * dt); }
    // body collision (two spheres)
    this.rig.updateMatrixWorld(true); this.camera.getWorldPosition(this.head);
    for (const y of [0.45, 1.25]) {
      const p = _v.set(this.head.x, y, this.head.z); const o = p.clone();
      if (W.pushSphere(p, 0.27)) { this.rig.position.x += p.x - o.x; this.rig.position.z += p.z - o.z; this.head.x += p.x - o.x; this.head.z += p.z - o.z; }
    }
    this.rig.updateMatrixWorld(true);
    this.camera.getWorldPosition(this.head);
    // ---- hands ----
    for (const h of [L, R]) this.updateHandPose(h, dt, input);
    this.updateBracing(dt);
    for (const h of [L, R]) this.handInteract(h, dt);
    for (const h of [L, R]) this.updateHeld(h, dt);
    this.updateHolsters();
    this.updateStatus(dt);
    this.updateWrist(dt);
  }
  rotateRig(a) {
    // rotate the rig about the head position
    const hp = this.head.clone();
    this.rig.rotation.y += a; this.rig.updateMatrixWorld(true);
    const np = this.camera.getWorldPosition(new THREE.Vector3());
    this.rig.position.x += hp.x - np.x; this.rig.position.z += hp.z - np.z;
    this.rig.updateMatrixWorld(true);
  }
  updateHandPose(h, dt, input) {
    if (input.desktop) { input.handPose(this, h); }
    else if (h.grip && h.connected) { h.grip.updateMatrixWorld(true); h.grip.matrixWorld.decompose(h.pos, h.quat, _v); }
    h.glove.group.visible = (h.connected || input.desktop) && this.alive;
    h.track.update(h.pos, dt);
  }
  // off-hand pressed on a bulkhead / handrail, or blaster frame against a wall
  updateBracing() {
    const W = this.game.world;
    for (const h of Object.values(this.hands)) {
      const palm = _v.set(h.side === 'right' ? 0.03 : -0.03, 0.05, 0).applyQuaternion(h.quat).add(h.pos);
      h.touching = W.surfaceDist(palm, 0.2) < 0.055;
      h.braced = h.touching || !!h.rail;
    }
  }
  other(h) { return h === this.hands.left ? this.hands.right : this.hands.left; }
  handInteract(h, dt) {
    const G = this.game; if (!this.alive) return;
    const o = this.other(h);
    // ----- grip pressed -----
    if (h.pressed('grip') && !h.held && !h.spider && !h.leg && !h.legGrab) {
      let done = false;
      // 1. two-hand support on the other hand's blaster
      if (o.held && o.held.type === 'blaster' && h.pos.distanceTo(o.held.obj.position) < 0.17) { h.support = true; done = true; Audio.play('grab', h.pos, { vol: .5 }); h.pulse(.3, 30); }
      // 2. holstered items
      if (!done) for (const type of ['knife', 'blaster']) {
        const it = this.holster[type]; if (!it) continue;
        if (h.pos.distanceTo(it.obj.position) < 0.19) { this.holster[type] = null; this.take(h, it); done = true; Audio.play('holster', h.pos); break; }
      }
      // 3. items in the world
      if (!done) {
        let best = null, bd = 0.17;
        for (const it of G.items) { if (it.state !== 'world') continue; const d = h.pos.distanceTo(it.obj.position); if (d < bd) { bd = d; best = it; } }
        if (best) { this.take(h, best); done = true; Audio.play('pickup', h.pos); }
      }
      // 4. spider on someone's face / spider in flight / spider in the other hand's leg
      if (!done) {
        if (o.spider && o.spider.alive) {
          let bestL = null, bd = 0.14;
          for (const L of o.spider.legs) { if (L.ripped) continue; const tip = o.spider.legTip(L, _v); const mid = L.bones[Math.min(2, L.bones.length - 1)].getWorldPosition(_v2); const d = Math.min(tip.distanceTo(h.pos), mid.distanceTo(h.pos)); if (d < bd) { bd = d; bestL = L; } }
          if (bestL) { h.legGrab = { spider: o.spider, leg: bestL, start: h.pos.distanceTo(o.pos) }; done = true; Audio.play('grab', h.pos, { vol: .6 }); Audio.play('screech', h.pos, { vol: .5 }); h.pulse(.4, 40); }
        }
        if (!done) { const sp = this.findGrabbableSpider(h.pos, 0.3); if (sp) { this.holdSpider(h, sp); done = true; } }
      }
      // 5. handrail
      if (!done) { const r = G.world.nearestRail(h.pos, 0.12); if (r) { h.rail = r; Audio.play('grab', h.pos, { vol: .4 }); } }
    }
    // mid-air catch while the grip is held
    if (h.gripV > 0.6 && !h.held && !h.spider && !h.legGrab && !h.support && !h.leg) {
      const sp = this.findGrabbableSpider(h.pos, 0.2, true); if (sp) this.holdSpider(h, sp);
    }
    // ----- grip released -----
    if (h.released('grip')) {
      if (h.support) h.support = false;
      if (h.rail) h.rail = null;
      if (h.held) this.release(h);
      if (h.spider) this.throwSpider(h);
      if (h.leg) { G.fx.addDebris(h.leg, h.track.vel.clone(), new THREE.Vector3(rand(-6, 6), rand(-6, 6), rand(-6, 6)), { radius: 0.03, bounce: 0.25, life: 30 }); h.leg = null; }
      h.legGrab = null;
    }
    if (h.rail) { const r = G.world.nearestRail(h.pos, 0.3); if (!r) h.rail = null; else h.rail = r; }
    if (h.support && (!o.held || o.held.type !== 'blaster' || h.pos.distanceTo(o.held.obj.position) > 0.3)) h.support = false;
    // ----- leg ripping -----
    if (h.legGrab) {
      const lg = h.legGrab;
      if (!lg.spider.alive && !o.spider) { h.legGrab = null; }
      else if (o.spider !== lg.spider) h.legGrab = null;
      else {
        const stretch = h.pos.distanceTo(o.pos) - lg.start;
        if (stretch > 0.02) h.pulse(Math.min(1, stretch * 6), 20);
        if (stretch > 0.075) this.ripLeg(h, o, lg.spider, lg.leg);
      }
    }
    // ----- buttons -----
    if (h.held && h.held.type === 'knife' && h.pressed('a')) h.held.flip();
    if (h.held && h.held.type === 'blaster' && h.pressed('b')) h.held.vent();
    if (h.held && h.held.type === 'blaster' && h.pressed('trig')) this.fire(h);
  }
  findGrabbableSpider(p, r, airOnly = false) {
    const G = this.game; let best = null, bd = r;
    for (const e of G.enemies.list) {
      if (e.type !== 'spider' || !e.alive || e.state === 'held') continue;
      const air = e.state === 'leap' || e.state === 'fall' || e.state === 'thrown';
      if (airOnly && !air) continue;
      if (!airOnly && !air && e.state !== 'latched') continue;
      const d = e.worldCenter(_v).distanceTo(p); if (d < bd) { bd = d; best = e; }
    }
    return best;
  }
  holdSpider(h, sp) {
    const G = this.game;
    const victim = sp.latchTarget ? G.playerById(sp.latchTarget) : null; if (victim) victim.latchedBy = null;
    sp.state = 'held'; sp.owner = this.id; sp.latchTarget = null; sp.heldPose = { p: sp.obj.position.clone(), q: sp.obj.quaternion.clone() };
    h.spider = sp; G.net.event({ e: 'hold', id: sp.id, by: this.id });
    Audio.play('grab', h.pos); Audio.play('screech', h.pos, { vol: .9 }); h.pulse(.7, 80);
  }
  throwSpider(h) {
    const sp = h.spider; h.spider = null; if (!sp.alive) return;
    const v = h.track.vel.clone().multiplyScalar(1.25);
    sp.state = 'thrown'; sp.t = 0; sp.vel.copy(v); sp.owner = null;
    this.game.net.event({ e: 'throw', id: sp.id, p: sp.obj.position.toArray(), q: sp.obj.quaternion.toArray(), v: v.toArray() });
    if (v.length() > 2) Audio.play('whoosh', h.pos);
  }
  ripLeg(h, o, sp, L) {
    const G = this.game;
    h.legGrab = null;
    sp.obj.updateMatrixWorld(true);
    const leg = sp.buildLeg(L); G.scene.add(leg);
    sp.hideLeg(L); sp.ripCount++;
    h.leg = leg;
    // remember leg pose relative to the hand
    h.legRel = { p: leg.position.clone().sub(h.pos).applyQuaternion(h.quat.clone().invert()), q: h.quat.clone().invert().multiply(leg.quaternion) };
    const sockFn = () => sp.socket(L, new THREE.Vector3());
    for (let i = 0; i < 5; i++) {
      const off = new THREE.Vector3(rand(-.012, .012), rand(-.012, .012), rand(-.012, .012));
      G.fx.strand(() => sockFn().add(off), () => leg.localToWorld(new THREE.Vector3().copy(off)), { radius: rand(0.003, 0.0065), breakAt: 0.25 + rand(0, 0.25), n: 8 });
    }
    G.fx.bloodBurst(sockFn(), 35, _v.subVectors(h.pos, o.pos).normalize(), 1.8);
    Audio.play('rip', h.pos, { vol: 1.2 }); Audio.play('screech', o.pos, { vol: 1 }); Audio.play('stretch', h.pos);
    h.pulse(1, 120); o.pulse(.8, 90);
    G.net.event({ e: 'rip', id: sp.id, leg: L.ci });
    if (sp.ripCount >= 4) {
      o.spider = null;
      G.enemies.kill(sp, 'rip', { d: [0, -0.3, 0] });
    }
  }
  take(h, it) {
    const o = this.other(h);
    if (o.held === it) { o.held = null; }
    it.state = 'held'; it.holder = this.id; it.side = h.side; it.hasSmooth = false; h.held = it;
    this.game.net.event({ e: 'item', id: it.id, st: 'held', by: this.id, side: h.side });
    h.pulse(.4, 40);
  }
  release(h) {
    const it = h.held; h.held = null; const o = this.other(h); if (o.support) o.support = false;
    // holster if close to the matching chest slot
    slotPose(it.type, this.head, this.bodyYaw, _v, _q);
    if (h.pos.distanceTo(_v) < 0.24 && !this.holster[it.type]) {
      this.holster[it.type] = it; it.state = 'holster'; it.holder = this.id; Audio.play('holster', h.pos); h.pulse(.3, 30);
      this.game.net.event({ e: 'item', id: it.id, st: 'holster', by: this.id }); return;
    }
    const v = h.track.vel.clone();
    it.drop(v, new THREE.Vector3(rand(-3, 3), rand(-3, 3), rand(-3, 3)));
    this.game.net.event({ e: 'item', id: it.id, st: 'world', p: it.obj.position.toArray(), q: it.obj.quaternion.toArray(), v: v.toArray() });
  }
  // ------------------------------------------------------------
  updateHeld(h, dt) {
    const G = this.game, W = G.world, gl = h.glove;
    if (h.spider && (!h.spider.alive || h.spider.state !== 'held')) h.spider = null;
    if (h.legGrab && (!h.legGrab.spider.alive || h.legGrab.spider.state !== 'held')) h.legGrab = null;
    const it = h.held;
    if (h.support) return; // posed by the main hand below
    if (it) {
      const holdQ = it.holdQuat(_q.clone());
      // target pose from the controller
      const tp = h.pos.clone(), tq = h.quat.clone().multiply(holdQ);
      // world collision: push item probes and the hand out of walls
      let off = new THREE.Vector3(), braced = false;
      for (let iter = 0; iter < 2; iter++) {
        const probes = it.probes().concat([{ p: null, r: 0.045 }]);
        let best = new THREE.Vector3();
        for (const pr of probes) {
          const wp = pr.p ? pr.p.clone().applyQuaternion(tq).add(tp).add(off) : tp.clone().add(off);
          const before = wp.clone();
          if (W.pushSphere(wp, pr.r)) { const d = wp.sub(before); if (d.lengthSq() > best.lengthSq()) best.copy(d); if (pr.p) braced = true; }
        }
        off.add(best); if (best.lengthSq() < 1e-8) break;
      }
      tp.add(off);
      it.frameBraced = braced;
      const o = this.other(h), two = o.support;
      // inertia: forward-heavy blaster lags & droops, knife is dense and tight
      const isB = it.type === 'blaster';
      if (!it.hasSmooth) { it.smoothPos.copy(tp); it.smoothQuat.copy(tq); it.hasSmooth = true; }
      const kp = isB ? (two ? 40 : 26) : 50, kq = isB ? (two ? 30 : 13) : 42;
      it.smoothPos.lerp(tp, 1 - Math.exp(-kp * dt));
      it.smoothQuat.slerp(tq, 1 - Math.exp(-kq * dt));
      const q = it.smoothQuat.clone(), p = it.smoothPos.clone();
      if (isB) {
        const raised = h.pos.y > this.head.y - 0.45;
        const stable = two || braced || h.braced;
        if (!two && raised) this.fatigue = Math.min(1, this.fatigue + dt / 28); else this.fatigue = Math.max(0, this.fatigue - dt / (two ? 5 : 9));
        const droop = two ? 0 : (0.045 + this.fatigue * 0.1) * (stable ? 0.3 : 1);
        const t = G.time;
        const trem = (two || stable ? 0.0012 : 0.0035) * (1 + this.fatigue * 4);
        q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-droop + noise1(t * 7.3) * trem, noise1(t * 6.1 + 9) * trem, 0)));
        // recoil kick
        q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), it.kick * (two ? 0.18 : 0.38)));
        p.add(new THREE.Vector3(0, 0, it.kick * (two ? 0.02 : 0.045)).applyQuaternion(q));
      }
      it.obj.position.copy(p); it.obj.quaternion.copy(q); it.obj.updateMatrixWorld(true);
      it.update(dt);
      // glove wraps the handle (follows the weapon so the hand carries the weight)
      gl.group.position.copy(p); gl.group.quaternion.copy(q).multiply(holdQ.clone().invert());
      if (it.type === 'blaster') {
        // trigger discipline: index finger rests straight along the frame until the trigger is touched
        const idx = h.trigTouch ? 0.3 + h.trig * 0.32 : 0.03;
        const pose = POSES.pistol.slice(); pose[1] = idx; gl.setTarget(pose);
        if (o.support) {
          const og = o.glove; const side = o.side === 'left' ? -1 : 1;
          og.group.position.copy(new THREE.Vector3(side * 0.03, -0.045, 0.012).applyQuaternion(q).add(p));
          og.group.quaternion.copy(q).multiply(holdQ.clone().invert());
          og.setTarget(POSES.support); og.update(dt);
        }
      } else gl.setTarget(POSES.knife);
      // knife hits
      if (it.type === 'knife') this.knifeHits(h, it, dt);
    } else if (h.spider) {
      const sp = h.spider;
      // hold the spider by its back: dorsal side against the palm, fangs pointing forward
      const palm = new THREE.Vector3(h.side === 'right' ? -1 : 1, 0, 0);
      const yImg = palm.clone().negate().applyQuaternion(h.quat), zImg = new THREE.Vector3(0, -1, 0).applyQuaternion(h.quat), xImg = new THREE.Vector3().crossVectors(yImg, zImg);
      const q = basisQuat(xImg, yImg, zImg);
      const target = palm.clone().multiplyScalar(0.07).add(new THREE.Vector3(0, -0.01, 0)).applyQuaternion(h.quat).add(h.pos);
      const p = target.sub(sp.center.clone().applyQuaternion(q));
      sp.heldPose = { p, q }; sp.obj.position.copy(p); sp.obj.quaternion.copy(q);
      gl.group.position.copy(h.pos); gl.group.quaternion.copy(h.quat);
      gl.setTarget(POSES.spider);
      if (Math.random() < dt * 2) h.pulse(0.25, 30);
    } else {
      // empty hand: collide with walls, grab rail
      const p = h.pos.clone(); W.pushSphere(p, 0.04);
      if (h.rail) { p.lerp(h.rail.point, 0.6); }
      gl.group.position.copy(p); gl.group.quaternion.copy(h.quat);
      if (h.leg) gl.setTarget(POSES.fist);
      else if (h.legGrab) gl.setTarget(POSES.fist);
      else if (h.rail) gl.setTarget(POSES.rail);
      else {
        const g = h.gripV, tr = h.trig;
        gl.setTarget([0.1 + g * 0.75, 0.05 + tr * 0.85, 0.06 + g * 0.88, 0.08 + g * 0.88, 0.1 + g * 0.86]);
      }
      if (h.leg && h.legRel) { h.leg.position.copy(h.legRel.p).applyQuaternion(h.quat).add(h.pos); h.leg.quaternion.copy(h.quat).multiply(h.legRel.q); }
    }
    gl.update(dt);
  }
  knifeHits(h, it, dt) {
    const G = this.game; const a = new THREE.Vector3(), b = new THREE.Vector3();
    it.bladeSegment(a, b);
    if (it.hasPrev) it.tipVel.subVectors(b, it.tipPrev).divideScalar(Math.max(dt, 1e-3));
    it.tipPrev.copy(b); it.hasPrev = true;
    const sp = it.tipVel.length();
    if (sp < 1.3) return;
    const now = G.time;
    for (const e of G.enemies.list) {
      if (!e.alive) continue;
      if ((it.lastHit.get(e.id) || 0) > now - 0.4) continue;
      if (e.type === 'spider') {
        const c = e.worldCenter(_v);
        if (segPointDist(a, b, c) < 0.12) {
          const bladeDir = b.clone().sub(a).normalize();
          let n = new THREE.Vector3().crossVectors(bladeDir, it.tipVel).normalize(); if (n.lengthSq() < 0.5) n.set(1, 0, 0);
          it.lastHit.set(e.id, now);
          for (const hh of Object.values(this.hands)) if (hh.spider === e) hh.spider = null;
          G.enemies.kill(e, 'cut', { n: n.toArray(), p: c.toArray(), d: it.tipVel.clone().normalize().toArray() });
          h.pulse(1, 70);
        }
      } else {
        for (const [s0, s1, r] of e.hitSegments()) {
          if (segSegDist(a, b, s0, s1) < r) {
            it.lastHit.set(e.id, now);
            const d = it.tipVel.clone().normalize();
            G.damageEnemy(e, 25, d, false);
            G.fx.sparkBurst(b, 12, d, new THREE.Color(1, .95, .8), 2);
            for (let i = 0; i < 8; i++) G.fx.smoke.emit(b, new THREE.Vector3(rand(-1, 1), rand(0, 1), rand(-1, 1)), new THREE.Color(.8, .75, .6), .5, .03, 1);
            Audio.play('boneRattle', b); Audio.play('stab', b, { vol: .6 }); h.pulse(1, 60);
            break;
          }
        }
      }
    }
  }
  fire(h) {
    const G = this.game, it = h.held;
    if (!it.canFire()) { Audio.play('dryFire', it.obj.position); h.pulse(.2, 20); return; }
    const p = new THREE.Vector3(), d = new THREE.Vector3();
    it.muzzleWorld(p, d);
    G.fireBolt(p, d, true, this.id, it.id);
    it.fired();
    const o = this.other(h), two = o.support;
    h.pulse(1, 90); if (two) o.pulse(.7, 70);
    // Newton's third law: shove the player back and spin them unless braced
    const braced = (o.braced && !o.held) || it.frameBraced || (o.support && o.braced);
    if (!braced) {
      const imp = d.clone().setY(0).normalize().multiplyScalar(-(two ? 0.55 : 0.95));
      this.vel.add(imp);
      const r = _v.subVectors(it.obj.position, this.head).setY(0);
      const torque = r.x * imp.z - r.z * imp.x; // y component of r x F
      this.spin += torque * (two ? 2.5 : 4.5) + rand(-0.15, 0.15);
    }
  }
  updateHolsters() {
    for (const type of ['knife', 'blaster']) {
      const it = this.holster[type]; if (!it) continue;
      slotPose(type, this.head, this.bodyYaw, it.obj.position, it.obj.quaternion); it.obj.updateMatrixWorld(true);
      if (it.update) it.update(1 / 72);
    }
    const { chest } = chestFrame(this.head, this.bodyYaw);
    this.chestRig.position.copy(chest); this.chestRig.rotation.set(0, this.bodyYaw, 0);
    this.chestRig.visible = this.alive;
  }
  // ------------------------------------------------------------
  damage(n, dir) {
    if (!this.alive) return;
    this.hp -= n; this.hurtFlash = 1; Audio.play('hurt', null); Audio.play('hit', null, { vol: .6 });
    for (const h of Object.values(this.hands)) h.pulse(1, 150);
    if (dir) this.vel.addScaledVector(dir, 1.6);
    if (this.hp <= 0) this.die();
  }
  die() {
    this.hp = 0; this.alive = false; this.downT = 0;
    for (const h of Object.values(this.hands)) { if (h.held) this.release(h); if (h.spider) this.throwSpider(h); h.support = false; h.legGrab = null; h.rail = null; }
    this.message('SUIT BREACH', 'Vital signs lost', 6, '#ff3a2a');
    this.game.onLocalDown();
  }
  updateStatus(dt) {
    const G = this.game;
    // spider latched on my face
    if (this.latchedBy && this.alive) {
      if (!this.latchedBy.alive || this.latchedBy.state !== 'latched') this.latchedBy = null;
      else {
        this.hp -= 9 * dt; this.flash = Math.min(1, this.flash + dt * 3);
        this.muffT = (this.muffT || 0) - dt; if (this.muffT <= 0) { this.muffT = 1.1; Audio.play('muffled', null); Audio.play('heartbeat', null, { vol: .9 }); for (const h of Object.values(this.hands)) h.pulse(.6, 120); }
        if (this.hp <= 0) this.die();
      }
    } else this.flash = Math.max(0, this.flash - dt * 2);
    this.hurtFlash = Math.max(0, this.hurtFlash - dt * 2.2);
    const vm = this.vignette.material;
    if (this.flash > 0.01) { vm.color.setRGB(0.15, 0.4, 0.05); vm.opacity = 0.55 + 0.4 * this.flash; }
    else { vm.color.setRGB(1, 0.1, 0.05); vm.opacity = Math.max(this.hurtFlash * 0.8, this.alive ? Math.max(0, (35 - this.hp) / 35) * 0.45 : 0.7); }
    if (this.alive && this.hp < 35) { this.hbT = (this.hbT || 0) - dt; if (this.hbT <= 0) { this.hbT = 0.9; Audio.play('heartbeat', null, { vol: .6 }); } }
    if (this.msgT > 0) { this.msgT -= dt; this.msgMesh.material.opacity = Math.min(1, this.msgT * 2); } else this.msgMesh.material.opacity = 0;
    if (!this.alive) this.downT += dt;
  }
  updateWrist(dt) {
    this.wristT -= dt; if (this.wristT > 0) return; this.wristT = 0.25;
    const G = this.game, { ctx, tex } = this.wrist;
    ctx.fillStyle = '#061012'; ctx.fillRect(0, 0, 256, 160);
    ctx.strokeStyle = '#2bd6c3'; ctx.lineWidth = 2; ctx.strokeRect(3, 3, 250, 154);
    ctx.fillStyle = '#2bd6c3'; ctx.font = 'bold 16px monospace'; ctx.fillText('SUIT INTEGRITY', 12, 24);
    ctx.fillStyle = '#10302c'; ctx.fillRect(12, 32, 232, 14);
    ctx.fillStyle = this.hp > 35 ? '#2bd6c3' : '#ff3a2a'; ctx.fillRect(12, 32, 232 * Math.max(0, this.hp) / 100, 14);
    ctx.fillStyle = '#ff9a3a'; ctx.font = 'bold 18px monospace';
    ctx.fillText('HOSTILES ' + (G.enemies ? G.enemies.aliveCount : 0) + (G.mission ? ' / LEFT ' + G.mission.remaining() : ''), 12, 72);
    let bl = null; for (const h of Object.values(this.hands)) if (h.held && h.held.type === 'blaster') bl = h.held; if (!bl && this.holster.blaster) bl = this.holster.blaster;
    ctx.font = '15px monospace';
    if (bl) {
      ctx.fillStyle = bl.cool > 0 ? '#ff3a2a' : '#ffb070';
      ctx.fillText(bl.cool > 0 ? 'COOLDOWN ' + bl.cool.toFixed(1) + 's' : 'PLASMA ' + (bl.maxShots - bl.shots) + '/5', 12, 100);
      for (let i = 0; i < 5; i++) { ctx.fillStyle = i < bl.maxShots - bl.shots && bl.cool <= 0 ? '#ff8a2a' : '#301408'; ctx.fillRect(150 + i * 19, 88, 15, 14); }
    } else { ctx.fillStyle = '#6f9e98'; ctx.fillText('NO SIDEARM', 12, 100); }
    ctx.fillStyle = this.fatigue > 0.5 ? '#ffcc55' : '#6f9e98';
    ctx.fillText(G.objectiveText ? G.objectiveText() : '', 12, 128);
    ctx.fillStyle = '#4f7470'; ctx.fillText(this.robotSide ? 'CYBER ARM: ' + this.robotSide.toUpperCase() : 'EVA GLOVES', 12, 150);
    tex.needsUpdate = true;
  }
}

// ---------------- desktop fallback input (keyboard + mouse) ----------------
export class DesktopInput {
  constructor(dom) {
    this.desktop = true; this.keys = {}; this.yaw = 0; this.pitch = 0; this.mouse = false; this.turn = 0; this.sprintKey = false;
    this.gripR = false; this.gripL = false; this.stab = 0;
    addEventListener('keydown', e => { this.keys[e.code] = true; if (e.code === 'KeyE') this.gripR = !this.gripR; if (e.code === 'KeyQ') this.gripL = !this.gripL; });
    addEventListener('keyup', e => { this.keys[e.code] = false; });
    dom.addEventListener('mousedown', e => { if (document.pointerLockElement !== dom) { dom.requestPointerLock(); return; } if (e.button === 0) this.mouse = true; if (e.button === 2) this.gripL = !this.gripL; });
    addEventListener('mouseup', e => { if (e.button === 0) this.mouse = false; });
    dom.addEventListener('contextmenu', e => e.preventDefault());
    addEventListener('mousemove', e => { if (document.pointerLockElement === dom) { this.yaw -= e.movementX * 0.0025; this.pitch = clamp(this.pitch - e.movementY * 0.0025, -1.3, 1.3); } });
  }
  read(pl) {
    const k = this.keys, L = pl.hands.left, R = pl.hands.right;
    for (const h of [L, R]) { h.prev.grip = h.gripV; h.prev.trig = h.trig; h.prev.a = h.a; h.prev.b = h.b; h.prev.stick = h.stick; h.connected = true; }
    L.ax[0] = (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0); L.ax[1] = (k.KeyS ? 1 : 0) - (k.KeyW ? 1 : 0);
    this.sprintKey = !!k.ShiftLeft;
    R.gripV = this.gripR ? 1 : 0; L.gripV = this.gripL ? 1 : 0;
    const rightHasBlaster = R.held && R.held.type === 'blaster';
    R.trig = this.mouse && rightHasBlaster ? 1 : 0; R.trigTouch = this.mouse;
    R.a = !!k.KeyR; R.b = !!k.KeyV; L.a = false; L.b = false;
    if (this.mouse && R.held && R.held.type === 'knife') this.stab = Math.min(1, this.stab + 0.25); else this.stab = Math.max(0, this.stab - 0.12);
    this.yaw += pl.rig.rotation.y; // recoil spin / turns applied to the rig
    pl.camera.position.set(0, 1.65, 0);
    pl.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    pl.rig.rotation.set(0, 0, 0);
    this.turn = 0;
  }
  handPose(pl, h) {
    const cam = pl.camera; cam.updateMatrixWorld(true);
    const cq = cam.getWorldQuaternion(new THREE.Quaternion()), cp = cam.getWorldPosition(new THREE.Vector3());
    const s = h.side === 'right' ? 1 : -1;
    const stab = h.side === 'right' ? this.stab : 0;
    const R = pl.hands.right;
    const supportPose = h.side === 'left' && this.gripL && R.held && R.held.type === 'blaster';
    const off = new THREE.Vector3(s * 0.2, -0.24 + stab * 0.08, -0.42 - stab * 0.25 + Math.sin(this.stab * Math.PI) * 0.05);
    if (supportPose) off.set(0.16, -0.27, -0.43);
    h.pos.copy(off.applyQuaternion(cq).add(cp));
    // fist pointing forward: grip -Y = camera forward, grip -Z = camera up
    h.quat.copy(cq).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2 - 0.52));
    if (stab > 0) h.quat.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -stab * 0.9));
  }
}
export class XRInput {
  constructor() { this.desktop = false; this.turn = 0; this.sprintKey = false; }
  read(pl) { for (const h of Object.values(pl.hands)) h.readGamepad(); }
}
