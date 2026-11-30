// Local player: XR input, weighty locomotion, stamina, climbing/pushing, zero-G recoil, body holsters,
// spring-tracked weapons with wall collision + haptics, spider wrangling, first-person IK body.
import * as THREE from 'three';
import { Glove, POSES } from './glove.js';
import { Avatar } from './avatar.js';
import { Audio } from './audio.js';
import { VelTracker, noise1, clamp, rand, segPointDist, segSegDist, basisQuat } from './util.js';
import { makePanel } from './textures.js';
import { HOLD } from './weapons.js';
const HOLD_INV = HOLD.pistol.clone().invert();
const isGun = it => it && (it.type === 'blaster' || it.type === 'smg');

const UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _q = new THREE.Quaternion();

// ---------- body-mounted holster slots (follow the headset's yaw) ----------
export const SLOTS = ['chestL', 'chestR', 'hipL', 'hipR'];
export function bodyFrame(head, yaw) {
  const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)), right = new THREE.Vector3().crossVectors(fwd, UP).normalize();
  const chest = head.clone().add(new THREE.Vector3(0, -0.42, 0)).addScaledVector(fwd, -0.03);
  const hips = head.clone().setY(Math.max(0.6, head.y - 0.74)).addScaledVector(fwd, -0.1);
  return { chest, hips, fwd, right };
}
export function slotPose(slot, type, head, yaw, outP, outQ) {
  const { chest, hips, fwd, right } = bodyFrame(head, yaw);
  const sx = slot.endsWith('L') ? -1 : 1;
  if (slot.startsWith('chest')) outP.copy(chest).addScaledVector(right, sx * 0.12).addScaledVector(fwd, 0.08);
  else outP.copy(hips).addScaledVector(right, sx * 0.21).addScaledVector(fwd, 0.02);
  if (type === 'knife') { const y = new THREE.Vector3(0, -1, 0), z = fwd.clone().negate(), x = new THREE.Vector3().crossVectors(y, z); outQ.copy(basisQuat(x, y, z)); }
  else { const z = new THREE.Vector3(0, 1, 0), y = slot.startsWith('hip') ? right.clone().multiplyScalar(sx) : fwd.clone(), x = new THREE.Vector3().crossVectors(y, z); outQ.copy(basisQuat(x, y, z)); }
}

class Hand {
  constructor(side, player) {
    this.side = side; this.player = player;
    this.grip = null; this.ray = null; this.source = null; this.connected = false;
    this.pos = new THREE.Vector3(); this.quat = new THREE.Quaternion();
    this.track = new VelTracker();
    this.held = null; this.spider = null; this.leg = null; this.legGrab = null; this.rail = null; this.support = false; this.anchor = null;
    this.gripV = 0; this.trig = 0; this.trigTouch = false; this.a = false; this.b = false; this.stick = false; this.ax = [0, 0];
    this.prev = { grip: 0, trig: 0, a: false, b: false, stick: false };
    this.braced = false; this.touching = false; this.contact = false; this.hover = null; this.scrapeT = 0;
  }
  pressed(k) { return k === 'grip' ? this.gripV > 0.6 && this.prev.grip <= 0.6 : k === 'trig' ? this.trig > 0.7 && this.prev.trig <= 0.7 : this[k] && !this.prev[k]; }
  released(k) { return k === 'grip' ? this.gripV < 0.35 && this.prev.grip >= 0.35 : false; }
  pulse(v, ms) { try { const h = this.source && this.source.gamepad && this.source.gamepad.hapticActuators; if (h && h[0]) h[0].pulse(clamp(v, 0, 1), ms); } catch (e) { } }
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
    this.bodyYaw = 0; this.vel = new THREE.Vector3(); this.move = new THREE.Vector3(); this.spin = 0; this.turnVel = 0; this.hp = 100; this.alive = true; this.fatigue = 0;
    this.stamina = 100; this.staminaCd = 0; this.vy = 0; this.shake = new THREE.Vector3(); this.shakeOff = new THREE.Vector3();
    this.hands = { left: new Hand('left', this), right: new Hand('right', this) };
    this.holster = {}; SLOTS.forEach(s => this.holster[s] = null);
    this.robotSide = null; this.latchedBy = null; this.sprint = false; this.stepDist = 0; this.downT = 0; this.flash = 0; this.hurtFlash = 0; this.bloodySteps = 0;
    for (const s of ['left', 'right']) { this.hands[s].glove = new Glove(s); game.scene.add(this.hands[s].glove.group); }
    this.avatar = new Avatar(game, true);
    this.makeWrist(); this.makeChestRig(); this.makeOverlays();
  }
  makeWrist() {
    const panel = makePanel(256, 192); this.wrist = panel;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.08, 0.06), new THREE.MeshBasicMaterial({ map: panel.tex, transparent: true, toneMapped: false }));
    m.rotation.set(0, Math.PI / 2, Math.PI / 2); m.scale.x = -1;
    this.hands.left.glove.wristPanel.add(m); this.wristMesh = m; this.wristT = 0;
  }
  setRobot(side) {
    this.robotSide = side; this.avatar.setRobot(side);
    // keep the wrist computer on the human arm
    const host = side === 'left' ? this.hands.right.glove : this.hands.left.glove;
    host.wristPanel.add(this.wristMesh); this.wristMesh.scale.x = host.side === 'left' ? -1 : 1;
  }
  makeChestRig() {
    const g = new THREE.Group(); this.chestRig = g; this.pouches = {};
    const pouch = new THREE.MeshStandardMaterial({ color: 0x34362f, roughness: .85, metalness: .1 });
    const clip = new THREE.MeshStandardMaterial({ color: 0xff7a1a, emissive: 0x3a1400, metalness: .6, roughness: .35 });
    for (const s of SLOTS) {
      const p = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.13, 0.04), pouch); p.add(body);
      const c = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.012, 0.045), clip); c.position.y = 0.06; p.add(c);
      this.game.scene.add(p); this.pouches[s] = p;
    }
  }
  makeOverlays() {
    const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
    const gr = x.createRadialGradient(128, 128, 40, 128, 128, 128); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(255,255,255,1)'); x.fillStyle = gr; x.fillRect(0, 0, 256, 256);
    const t = new THREE.CanvasTexture(c);
    this.vignette = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: 0, color: 0xff2010, depthTest: false, depthWrite: false, toneMapped: false }));
    this.vignette.position.z = -0.12; this.vignette.renderOrder = 999; this.camera.add(this.vignette);
    const p = makePanel(1024, 256); this.msg = p;
    this.msgMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.3), new THREE.MeshBasicMaterial({ map: p.tex, transparent: true, opacity: 0, depthTest: false, toneMapped: false }));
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
    this.rig.position.set(p.x, p.y || 0, p.z); this.rig.rotation.set(0, 0, 0);
    this.rig.rotation.y = Math.atan2(-facing.x, -facing.z);
    this.vel.set(0, 0, 0); this.move.set(0, 0, 0); this.spin = 0; this.turnVel = 0; this.vy = 0; this.hp = 100; this.alive = true; this.latchedBy = null; this.fatigue = 0; this.stamina = 100;
    this.bodyYaw = Math.atan2(facing.x, facing.z);
    const inp = this.game.input;
    if (inp && inp.desktop) { inp.yaw = this.rig.rotation.y; inp.pitch = 0; this.rig.rotation.y = 0; }
  }
  groundAt(x, z, maxTop) {
    let g = 0;
    for (const id of this.game.world.near(_v.set(x, 0, z), 0.4)) { const b = this.game.world.boxes[id]; if (b.tag !== 'prop') continue; if (x > b.min.x - 0.15 && x < b.max.x + 0.15 && z > b.min.z - 0.15 && z < b.max.z + 0.15 && b.max.y <= maxTop) g = Math.max(g, b.max.y); }
    return g;
  }
  // ------------------------------------------------------------
  update(dt, input) {
    const G = this.game, W = G.world;
    const L = this.hands.left, R = this.hands.right;
    this.rig.position.sub(this.shakeOff); this.shakeOff.set(0, 0, 0);
    this.rig.updateMatrixWorld(true);
    this.camera.getWorldPosition(this.head); this.camera.getWorldQuaternion(this.headQuat);
    this.headFwd.set(0, 0, -1).applyQuaternion(this.headQuat); this.headUp.set(0, 1, 0).applyQuaternion(this.headQuat);
    const hyaw = Math.atan2(this.headFwd.x, this.headFwd.z);
    let dy = hyaw - this.bodyYaw; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI;
    if (Math.abs(dy) > 0.6) this.bodyYaw += (Math.abs(dy) - 0.6) * Math.sign(dy);
    this.bodyYaw += dy * (1 - Math.exp(-1.5 * dt));
    input.read(this);
    for (const h of [L, R]) this.updateHandPose(h, dt, input);
    // ---- climbing / pushing: a gripped surface is fixed in the world, so the body moves instead ----
    const anchors = [L, R].filter(h => h.anchor);
    if (anchors.length && this.alive) {
      const d = new THREE.Vector3();
      anchors.forEach(h => d.add(_v.subVectors(h.anchor, h.pos)));
      d.divideScalar(anchors.length);
      d.y = clamp(d.y, -0.4, 0.4);
      this.rig.position.add(d); this.vy = 0;
      this.rig.position.y = clamp(this.rig.position.y, 0, 1.3);
      this.move.set(d.x, 0, d.z).divideScalar(Math.max(dt, 1e-3)).clampLength(0, 3);
      this.rig.updateMatrixWorld(true); for (const h of [L, R]) this.updateHandPose(h, 0, input);
    }
    // ---- locomotion with acceleration / deceleration / inertia ----
    let wish = new THREE.Vector3();
    if (this.alive && !anchors.length) {
      const mx = L.ax[0], my = L.ax[1], mag = Math.min(1, Math.hypot(mx, my));
      if (L.pressed('stick')) this.sprint = !this.sprint;
      if (input.sprintKey) this.sprint = true; else if (input.desktop) this.sprint = false;
      if (mag < 0.15) this.sprint = false;
      if (this.stamina < 5) this.sprint = false;
      if (mag > 0.15) {
        const fwd = _v.set(this.headFwd.x, 0, this.headFwd.z).normalize(), right = _v2.crossVectors(fwd, UP).normalize();
        const tired = this.stamina < 20 ? 0.7 : 1;
        const sp = (this.sprint ? 3.2 : 1.7) * mag * tired;
        wish.addScaledVector(fwd, -my).addScaledVector(right, mx).normalize().multiplyScalar(sp);
      }
    }
    if (!anchors.length) {
      const accel = wish.lengthSq() > this.move.lengthSq() ? 6.5 : 9; // heavier speed-up, firmer stop
      const diff = _v3.subVectors(wish, this.move); const maxStep = accel * dt;
      if (diff.length() > maxStep) diff.setLength(maxStep);
      this.move.add(diff);
      this.rig.position.addScaledVector(this.move, dt);
    }
    const spd = this.move.length();
    if (spd > 0.2) { this.stepDist += spd * dt; if (this.stepDist > (this.sprint ? 0.78 : 0.62)) { this.stepDist = 0; G.playStep(this.head.clone().setY(0), this.sprint ? 0.9 : 0.6, this); } }
    // stamina
    if (this.sprint && spd > 1.8) { this.stamina = Math.max(0, this.stamina - 17 * dt); this.staminaCd = 1.1; }
    else { this.staminaCd -= dt; if (this.staminaCd <= 0) this.stamina = Math.min(100, this.stamina + 13 * dt); }
    if (this.stamina < 20 && this.alive) {
      if (!this.breath) this.breath = Audio.loop('heavyBreath', null, 0.9);
      // exhausted camera sway (kept very small in VR for comfort)
      const k = (20 - this.stamina) / 20, t = G.time;
      const amp = input.desktop ? 0.025 : 0.008;
      this.shakeOff.set(Math.sin(t * 2.1) * amp * k, Math.sin(t * 4.2) * amp * 0.6 * k, 0);
      if (input.desktop) input.sway = Math.sin(t * 1.9) * 0.012 * k;
    } else { if (this.breath && this.stamina > 35) { this.breath.stop(); this.breath = null; } if (input.desktop) input.sway = 0; }
    // weighty turning: right stick drives an angular velocity that eases in and out
    if (this.alive) {
      const tx = Math.abs(R.ax[0]) > 0.2 ? R.ax[0] : 0;
      const target = -tx * 1.9;
      this.turnVel += (target - this.turnVel) * (1 - Math.exp(-5 * dt));
      if (Math.abs(this.turnVel) > 0.005) this.rotateRig(this.turnVel * dt);
    }
    // recoil drift & spin (mag boots damp it)
    this.rig.position.addScaledVector(this.vel, dt);
    this.vel.multiplyScalar(Math.exp(-3.2 * dt));
    if (Math.abs(this.spin) > 1e-3) { this.rotateRig(this.spin * dt); this.spin *= Math.exp(-2.6 * dt); }
    // gravity back onto the deck / crate tops
    const gTop = this.groundAt(this.head.x, this.head.z, this.rig.position.y + 0.35);
    if (!anchors.length) {
      if (this.rig.position.y > gTop + 0.001) { this.vy -= 9.8 * dt; this.rig.position.y = Math.max(gTop, this.rig.position.y + this.vy * dt); if (this.rig.position.y <= gTop) { if (this.vy < -2.5) { G.fx.dustPuff(this.head.clone().setY(gTop), 18); Audio.play('thud', this.head.clone().setY(gTop), { vol: .8 }); for (const h of [L, R]) h.pulse(.6, 80); } this.vy = 0; } }
      else { this.rig.position.y = gTop; this.vy = 0; }
    }
    // body collision (two spheres)
    this.rig.updateMatrixWorld(true); this.camera.getWorldPosition(this.head);
    const feet = this.rig.position.y;
    for (const y of [feet + 0.45, feet + 1.25]) {
      const p = _v.set(this.head.x, y, this.head.z); const o = p.clone();
      if (W.pushSphere(p, 0.27)) { const dx = p.x - o.x, dz = p.z - o.z; this.rig.position.x += dx; this.rig.position.z += dz; this.head.x += dx; this.head.z += dz; const n = _v2.set(dx, 0, dz).normalize(); const vn = this.move.dot(n); if (vn < 0) this.move.addScaledVector(n, -vn); }
    }
    // recoil shake
    if (this.shake.lengthSq() > 1e-7) { this.shakeOff.add(_v.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)).multiply(this.shake)); this.shake.multiplyScalar(Math.exp(-14 * dt)); }
    this.rig.position.add(this.shakeOff);
    this.rig.updateMatrixWorld(true);
    this.camera.getWorldPosition(this.head);
    for (const h of [L, R]) this.updateHandPose(h, 0, input);
    this.updateBracing(dt);
    for (const h of [L, R]) this.handInteract(h, dt);
    for (const h of [L, R]) this.updateHeld(h, dt);
    this.updateHolsters();
    this.updateStatus(dt);
    this.updateWrist(dt);
    // first-person body
    this.avatar.setVisible(this.alive);
    this.avatar.drive({ head: this.head, headQuat: this.headQuat, bodyYaw: this.bodyYaw, alive: this.alive, hands: { left: { pos: L.glove.group.position, quat: L.glove.group.quaternion, curls: L.glove.cur }, right: { pos: R.glove.group.position, quat: R.glove.group.quaternion, curls: R.glove.cur } } }, dt);
  }
  rotateRig(a) {
    const hp = this.head.clone();
    this.rig.rotation.y += a; this.rig.updateMatrixWorld(true);
    const np = this.camera.getWorldPosition(new THREE.Vector3());
    this.rig.position.x += hp.x - np.x; this.rig.position.z += hp.z - np.z;
    this.rig.updateMatrixWorld(true);
  }
  updateHandPose(h, dt, input) {
    if (input.desktop) input.handPose(this, h);
    else if (h.grip && h.connected) { h.grip.updateMatrixWorld(true); h.grip.matrixWorld.decompose(h.pos, h.quat, _v); }
    if (dt > 0) h.track.update(h.pos, dt);
  }
  updateBracing() {
    const W = this.game.world;
    for (const h of Object.values(this.hands)) {
      const palm = _v.set(h.side === 'right' ? 0.03 : -0.03, 0.05, 0).applyQuaternion(h.quat).add(h.pos);
      h.touching = W.surfaceDist(palm, 0.2) < 0.055;
      h.braced = h.touching || !!h.rail || !!h.anchor;
    }
  }
  other(h) { return h === this.hands.left ? this.hands.right : this.hands.left; }
  // what would this hand grab right now?
  grabCandidate(h) {
    const G = this.game, o = this.other(h);
    if (o.held && o.held.type === 'blaster' && h.pos.distanceTo(o.held.obj.position) < 0.17) return { kind: 'support' };
    if (o.held && o.held.type === 'smg') {
      const g = o.held;
      if (h.pos.distanceTo(g.world(g.handle, _v)) < 0.075) return { kind: 'rack' };
      if (h.pos.distanceTo(g.world(g.foregrip, _v)) < 0.12) return { kind: 'support' };
    }
    for (const s of SLOTS) { const it = this.holster[s]; if (it && h.pos.distanceTo(it.obj.position) < 0.17) return { kind: 'slot', slot: s, item: it }; }
    let best = null, bd = 0.17;
    for (const it of G.items) { if (it.state !== 'world') continue; const d = h.pos.distanceTo(it.obj.position); if (d < bd) { bd = d; best = it; } }
    if (best) return { kind: 'item', item: best };
    if (o.spider && o.spider.alive) {
      let bestL = null, bd2 = 0.14;
      for (const Lg of o.spider.legs) { if (Lg.ripped) continue; const tip = o.spider.legTip(Lg, _v); const mid = Lg.bones[Math.min(2, Lg.bones.length - 1)].getWorldPosition(_v2); const d = Math.min(tip.distanceTo(h.pos), mid.distanceTo(h.pos)); if (d < bd2) { bd2 = d; bestL = Lg; } }
      if (bestL) return { kind: 'leg', leg: bestL, spider: o.spider };
    }
    const sp = this.findGrabbableSpider(h.pos, 0.3); if (sp) return { kind: 'spider', spider: sp };
    const r = G.world.nearestRail(h.pos, 0.12); if (r) return { kind: 'rail', rail: r };
    if (h.touching) return { kind: 'wall' };
    return null;
  }
  handInteract(h, dt) {
    const G = this.game; if (!this.alive) return;
    const o = this.other(h);
    const busy = h.held || h.spider || h.leg || h.legGrab || h.support || h.anchor || h.rackGrab;
    // hover feedback: tactile click + micro vibration when the hand reaches something grabbable
    const cand = busy ? null : this.grabCandidate(h);
    const key = cand ? cand.kind + (cand.item ? cand.item.id : cand.spider ? cand.spider.id : '') : null;
    if (key && key !== h.hover && cand.kind !== 'wall') { Audio.play('tick', h.pos, { vol: .5 }); h.pulse(0.12, 12); }
    h.hover = key;
    if (h.pressed('grip') && !busy && cand) {
      switch (cand.kind) {
        case 'support': h.support = true; break;
        case 'rack': { const g = o.held; h.rackGrab = { gun: g, z0: g.obj.worldToLocal(h.pos.clone()).z }; Audio.play('clink', h.pos, { vol: .6 }); break; }
        case 'slot': this.holster[cand.slot] = null; this.take(h, cand.item); break;
        case 'item': this.take(h, cand.item); break;
        case 'leg': h.legGrab = { spider: cand.spider, leg: cand.leg, start: h.pos.distanceTo(o.pos) }; Audio.play('screech', h.pos, { vol: .5 }); break;
        case 'spider': this.holdSpider(h, cand.spider); break;
        case 'rail': h.rail = cand.rail; h.anchor = h.pos.clone(); break;
        case 'wall': h.anchor = h.pos.clone(); break;
      }
      Audio.play('gripThud', h.pos, { vol: .8 }); h.pulse(0.55, 45);
    }
    // mid-air catch while the grip is held
    if (h.gripV > 0.6 && !h.held && !h.spider && !h.legGrab && !h.support && !h.leg && !h.anchor) {
      const sp = this.findGrabbableSpider(h.pos, 0.2, true); if (sp) this.holdSpider(h, sp);
    }
    if (h.released('grip')) {
      if (h.support) h.support = false;
      if (h.rackGrab) h.rackGrab = null;
      if (h.rail) h.rail = null;
      if (h.anchor) { h.anchor = null; if (![this.hands.left, this.hands.right].some(x => x.anchor)) { const v = h.track.vel.clone().negate(); this.move.set(v.x, 0, v.z).clampLength(0, 2.5); this.vy = Math.max(0, Math.min(2, -h.track.vel.y)) * 0.5; } }
      if (h.held) this.release(h);
      if (h.spider) this.throwSpider(h);
      if (h.leg) { G.fx.addDebris(h.leg, h.track.vel.clone(), new THREE.Vector3(rand(-6, 6), rand(-6, 6), rand(-6, 6)), { radius: 0.03, bounce: 0.25, life: 30, tag: 'gib' }); h.leg = null; }
      h.legGrab = null;
    }
    if (h.support && (!isGun(o.held) || h.pos.distanceTo(o.held.type === 'smg' ? o.held.world(o.held.foregrip, _v) : o.held.obj.position) > 0.3)) h.support = false;
    // charging handle: grab it with the off-hand and pull back along the receiver to rack it
    if (h.rackGrab) {
      const g = h.rackGrab.gun;
      if (o.held !== g) h.rackGrab = null;
      else {
        const pull = g.obj.worldToLocal(h.pos.clone()).z - h.rackGrab.z0;
        g.parts.handle.position.z = -0.04 + clamp(pull, 0, 0.05);
        if (pull > 0.045) { const cleared = g.rack(); h.pulse(1, 70); o.pulse(.8, 60); if (cleared) this.message('ACTION CLEARED', 'Chamber purged', 1.5, '#60ffd8'); h.rackGrab = null; setTimeout(() => { g.parts.handle.position.z = -0.04; }, 120); }
      }
    }
    // magnetic canister lock-in: bring a canister to the empty port of the gun in the other hand
    if (h.held && h.held.type === 'canister' && o.held && o.held.type === 'smg' && !o.held.hasCan && h.held.obj.position.distanceTo(o.held.world(o.held.port, _v)) < 0.1) this.insertCan(h, o);
    if (h.legGrab) {
      const lg = h.legGrab;
      if (o.spider !== lg.spider || !lg.spider.alive) h.legGrab = null;
      else {
        const stretch = h.pos.distanceTo(o.pos) - lg.start;
        if (stretch > 0.02) h.pulse(Math.min(1, stretch * 6), 20);
        if (stretch > 0.075) this.ripLeg(h, o, lg.spider, lg.leg);
      }
    }
    if (h.held && h.held.type === 'knife' && h.pressed('a')) h.held.flip();
    if (h.held && h.held.type === 'blaster' && h.pressed('b')) h.held.vent();
    if (h.held && h.held.type === 'blaster' && h.pressed('trig')) this.fire(h);
    if (h.held && h.held.type === 'smg') this.smgControl(h, dt);
  }
  // ---------------- DXF plasma SMG ----------------
  smgControl(h, dt) {
    const G = this.game, it = h.held;
    if (h.pressed('a')) { it.toggleMode(); h.pulse(.4, 20); this.message(it.mode === 'auto' ? 'FULL AUTO' : '3-ROUND BURST', '', 1, '#60ffd8'); }
    if (h.pressed('b')) this.ejectCan(h);
    if (G.input && G.input.desktop && G.input.rackReq) { G.input.rackReq = false; it.rack(); }
    it.firing = false; it.fireT -= dt; it.trigV = h.trig;
    if (h.pressed('trig')) {
      if (!it.canFire()) {
        Audio.play('dryFire', it.obj.position); h.pulse(.25, 20);
        this.message(it.jammed ? 'JAMMED' : it.locked ? 'OVERHEAT LOCK' : 'CANISTER EMPTY', it.jammed || it.locked ? 'Rack the charging handle with your off-hand' : 'B / Y: release canister · grab a fresh one', 2, '#ff6a3a');
      } else if (it.mode === 'burst' && it.burst <= 0) it.burst = 3;
    }
    const want = it.mode === 'auto' ? h.trig > 0.7 : it.burst > 0;
    if (!want || !it.canFire()) { it.burst = it.canFire() ? it.burst : 0; if (it.fireT < 0) it.fireT = 0; return; }
    it.firing = true;
    if (it.fireT > 0) return;
    if (!G.inHangar(it.obj.position)) { it.burst = 0; it.fireT = 0.4; Audio.play('uiDeny', it.obj.position); h.pulse(.3, 30); this.message('DXF LOCKED', 'Biometric lock: hangar defence only', 2, '#ff3a2a'); return; }
    for (let n = 0; n < 3 && it.fireT <= 0 && it.canFire() && (it.mode === 'auto' || it.burst > 0); n++) {
      this.fireSMG(h);
      it.fireT += it.mode === 'auto' ? 1 / 11 : 1 / 15;
      if (it.burst > 0) { it.burst--; if (!it.burst) it.fireT = Math.max(it.fireT, 0.22); }
    }
  }
  fireSMG(h) {
    const G = this.game, it = h.held, o = this.other(h), two = o.support;
    const spread = it.shot();
    const q = it.obj.quaternion, p = it.world(it.muzzle, new THREE.Vector3());
    const d = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    const r = Math.tan(spread) * Math.sqrt(Math.random()), a = Math.random() * 6.283;
    d.addScaledVector(new THREE.Vector3(1, 0, 0).applyQuaternion(q), Math.cos(a) * r).addScaledVector(new THREE.Vector3(0, 1, 0).applyQuaternion(q), Math.sin(a) * r).normalize();
    G.fireBolt(p, d, true, this.id, 'smg');
    // escalating recoil: one hand = violent climb and sideways walk; foregrip support soaks 70%
    const k = two ? 0.3 : 1;
    it.kick = Math.min(1.8, (it.kick || 0) + 0.3 * k * (1 + it.bloom * 0.6));
    it.kickYaw = clamp((it.kickYaw || 0) + (rand(-1, 1) * 0.07 + (h.side === 'right' ? 0.025 : -0.025)) * k, -0.35, 0.35);
    if (it.sVel) it.sVel.addScaledVector(d, -0.45 * k).add(new THREE.Vector3(rand(-.25, .25) * k, 0.3 * k, 0));
    // rapid haptic pulses in both controllers
    h.pulse(0.5 + it.heat * 0.45, 26); o.pulse(two ? 0.55 : 0.12, 22);
    const sk = G.input && G.input.desktop ? 0.006 : 0.0015; this.shake.set(sk, sk, sk);
    if (G.input && G.input.desktop) { G.input.pitch += 0.012 * k; G.input.yaw += rand(-0.006, 0.006) * k; }
    if (it.heat > 0.8) h.pulse(0.9, 40);
  }
  ejectCan(h) {
    const G = this.game, it = h.held;
    if (!it.hasCan) { if (G.input && G.input.desktop) { it.insert({ level: 1 }); } return; } // desktop has no off-hand reload
    const e = it.eject(); if (!e) return;
    const c = G.spawnCanister('canE' + this.id + '_' + (this.canN = (this.canN || 0) + 1), e.pos, e.quat, e.level);
    c.hot = 1; const v = new THREE.Vector3(-1.2, -0.6, 0).applyQuaternion(e.quat).add(h.track.vel.clone().multiplyScalar(0.5));
    c.drop(v, new THREE.Vector3(rand(-4, 4), rand(-4, 4), rand(-4, 4)));
    G.net.event({ e: 'can', id: c.id, p: e.pos.toArray(), q: e.quat.toArray(), v: v.toArray(), l: e.level });
    G.fx.sparkBurst(e.pos, 10, null, new THREE.Color(.4, 1, .9), 1.2);
    h.pulse(.6, 40);
  }
  insertCan(h, o) {
    const G = this.game, c = h.held, g = o.held;
    h.held = null; g.insert(c);
    G.removeItem(c); G.net.event({ e: 'canGone', id: c.id });
    G.fx.sparkBurst(g.world(g.port, new THREE.Vector3()), 16, null, new THREE.Color(.4, 1, .9), 1.5);
    h.pulse(1, 60); o.pulse(.9, 60);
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
  ripLeg(h, o, sp, Lg) {
    const G = this.game;
    h.legGrab = null;
    sp.obj.updateMatrixWorld(true);
    const leg = sp.buildLeg(Lg); G.scene.add(leg);
    sp.hideLeg(Lg); sp.ripCount++;
    h.leg = leg;
    h.legRel = { p: leg.position.clone().sub(h.pos).applyQuaternion(h.quat.clone().invert()), q: h.quat.clone().invert().multiply(leg.quaternion) };
    const sockFn = () => sp.socket(Lg, new THREE.Vector3());
    for (let i = 0; i < 7; i++) {
      const off = new THREE.Vector3(rand(-.014, .014), rand(-.014, .014), rand(-.014, .014));
      G.fx.strand(() => sockFn().add(off), () => leg.localToWorld(new THREE.Vector3().copy(off)), { radius: rand(0.0025, 0.007), breakAt: 0.22 + rand(0, 0.3), n: 9 });
    }
    G.fx.goreBurst(sockFn(), _v.subVectors(h.pos, o.pos).normalize(), 0.8);
    G.fx.addBleeder(() => sp.alive ? sockFn() : null, 2.5);
    Audio.play('rip', h.pos, { vol: 1.2 }); Audio.play('screech', o.pos, { vol: 1 }); Audio.play('stretch', h.pos);
    h.pulse(1, 120); o.pulse(.8, 90);
    G.net.event({ e: 'rip', id: sp.id, leg: Lg.ci });
    if (sp.ripCount >= 4) { o.spider = null; G.enemies.kill(sp, 'rip', { d: [0, -0.3, 0] }); }
  }
  take(h, it) {
    const o = this.other(h);
    if (o.held === it) o.held = null;
    for (const s of SLOTS) if (this.holster[s] === it) this.holster[s] = null;
    it.state = 'held'; it.holder = this.id; it.side = h.side; it.hasSmooth = false; h.held = it;
    if (it.type === 'knife' && !it.hum) it.hum = Audio.loop('plasmaHum', it.obj.position, 1);
    this.game.net.event({ e: 'item', id: it.id, st: 'held', by: this.id, side: h.side });
  }
  release(h) {
    const it = h.held; h.held = null; const o = this.other(h); if (o.support) o.support = false;
    if (it.hum) { it.hum.stop(); it.hum = null; }
    // holster into the nearest free chest/hip slot
    let bestS = null, bd = 0.22;
    for (const s of SLOTS) { if (this.holster[s]) continue; slotPose(s, it.type, this.head, this.bodyYaw, _v, _q); const d = h.pos.distanceTo(_v); if (d < bd) { bd = d; bestS = s; } }
    if (bestS) {
      this.holster[bestS] = it; it.state = 'holster'; it.holder = this.id; it.slot = bestS; Audio.play('holster', h.pos); h.pulse(.35, 30);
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
    if (h.support) return;
    if (h.rackGrab) { const g = h.rackGrab.gun; gl.group.position.copy(g.world(g.parts.handle.position, _v)).add(new THREE.Vector3(-0.03, 0, 0).applyQuaternion(g.obj.quaternion)); gl.group.quaternion.copy(g.obj.quaternion).multiply(_q.copy(HOLD_INV)); gl.setTarget(POSES.support); gl.update(dt); return; }
    if (it) {
      const holdQ = it.holdQuat(_q.clone());
      const o = this.other(h), two = o.support, isB = isGun(it);
      // spring-tracked: the weapon is pulled toward the controller and lags behind fast motion
      if (!it.hasSmooth) { it.smoothPos.copy(h.pos); it.smoothQuat.copy(h.quat).multiply(holdQ); it.sVel = new THREE.Vector3(); it.hasSmooth = true; }
      const tq = h.quat.clone().multiply(holdQ);
      const stiff = isB ? (two ? 900 : 260) : 1400, dampK = isB ? (two ? 55 : 24) : 70;
      const acc = _v.subVectors(h.pos, it.smoothPos).multiplyScalar(stiff).addScaledVector(it.sVel, -dampK);
      if (isB && !two) acc.y -= 4.5; // one-handed: the heavy blaster sags
      it.sVel.addScaledVector(acc, dt);
      const next = it.smoothPos.clone().addScaledVector(it.sVel, dt);
      if (next.distanceTo(h.pos) > 0.12) next.sub(h.pos).setLength(0.12).add(h.pos);
      // world collision: probes on the weapon + the hand stop at walls and scrape along them
      let off = new THREE.Vector3(), braced = false;
      for (let iter = 0; iter < 2; iter++) {
        const probes = it.probes().concat([{ p: null, r: 0.045 }]);
        let best = new THREE.Vector3();
        for (const pr of probes) {
          const wp = pr.p ? pr.p.clone().applyQuaternion(tq).add(next).add(off) : next.clone().add(off);
          const before = wp.clone();
          if (W.pushSphere(wp, pr.r)) { const d = wp.sub(before); if (d.lengthSq() > best.lengthSq()) best.copy(d); if (pr.p) braced = true; }
        }
        off.add(best); if (best.lengthSq() < 1e-8) break;
      }
      next.add(off);
      this.surfaceContact(h, off, it, next);
      it.sVel.copy(next).sub(it.smoothPos).divideScalar(Math.max(dt, 1e-3)).clampLength(0, 12);
      it.smoothPos.copy(next);
      it.frameBraced = braced;
      // rotational drag: heavy blaster turns sluggishly one-handed
      const kq = isB ? (two ? 30 : 9) : 40;
      it.smoothQuat.slerp(tq, 1 - Math.exp(-kq * dt));
      const q = it.smoothQuat.clone(), p = it.smoothPos.clone();
      if (isB) {
        const raised = h.pos.y > this.head.y - 0.45;
        const stable = two || braced || h.braced;
        if (!two && raised) this.fatigue = Math.min(1, this.fatigue + dt / 22); else this.fatigue = Math.max(0, this.fatigue - dt / (two ? 4 : 9));
        const droop = two ? 0 : (0.09 + this.fatigue * 0.14) * (stable ? 0.35 : 1);
        const t = G.time, trem = (two || stable ? 0.0012 : 0.004) * (1 + this.fatigue * 4);
        q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-droop + noise1(t * 7.3) * trem, noise1(t * 6.1 + 9) * trem, 0)));
        if (it.type === 'smg') {
          // recoil climb + sideways walk, plus barrel vibration that grows with thermal bloom
          const vib = it.firing ? 0.004 + it.bloom * 0.01 : 0;
          q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(it.kick * 0.17 + (Math.random() - .5) * vib, it.kickYaw + (Math.random() - .5) * vib, (Math.random() - .5) * vib)));
          p.add(new THREE.Vector3(0, 0, it.kick * 0.018).applyQuaternion(q));
        } else {
          q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), it.kick * (two ? 0.2 : 0.42)));
          p.add(new THREE.Vector3(0, 0, it.kick * (two ? 0.025 : 0.05)).applyQuaternion(q));
        }
      }
      it.obj.position.copy(p); it.obj.quaternion.copy(q); it.obj.updateMatrixWorld(true);
      it.update(dt);
      gl.group.position.copy(p); gl.group.quaternion.copy(q).multiply(holdQ.clone().invert());
      if (isB) {
        const idx = h.trigTouch ? 0.3 + h.trig * 0.32 : 0.03; // index rests along the frame until the trigger is touched
        const pose = POSES.pistol.slice(); pose[1] = idx; gl.setTarget(pose);
        if (o.support) {
          const og = o.glove, side = o.side === 'left' ? -1 : 1;
          const soff = it.type === 'smg' ? new THREE.Vector3(0, -0.012, -0.2) : new THREE.Vector3(side * 0.03, -0.045, 0.012);
          og.group.position.copy(soff.applyQuaternion(q).add(p));
          og.group.quaternion.copy(q).multiply(holdQ.clone().invert());
          og.setTarget(it.type === 'smg' ? POSES.pistol : POSES.support); og.update(dt);
        }
      } else gl.setTarget(POSES.knife);
      if (isB && it.type === 'blaster') {
        // wrist-flick heat dump: snap the pistol downward fast
        const md = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
        if (h.prevMuz) { const dy = (md.y - h.prevMuz.y) / Math.max(dt, 1e-3); const ang = md.angleTo(h.prevMuz) / Math.max(dt, 1e-3); if (dy < -6 && ang > 9 && (h.flickCd || 0) <= 0 && it.heat > 0.1) { if (it.ventDump()) { h.pulse(1, 120); h.flickCd = 1; } } }
        h.prevMuz = md; h.flickCd = (h.flickCd || 0) - dt;
        if (it.warnHot) { h.warnT = (h.warnT || 0) - dt; if (h.warnT <= 0) { h.warnT = 0.22; h.pulse(0.5, 25); } }
      }
      if (it.type === 'knife') {
        this.knifeHits(h, it, dt);
        const spd = it.tipVel.length();
        if (it.hum) { const k = Math.min(1, spd / 6); it.hum.setPos(it.obj.position); it.hum.o1.frequency.setTargetAtTime(62 * (1 + k * 0.9), Audio.ctx.currentTime, 0.03); it.hum.o2.frequency.setTargetAtTime(124 * (1 + k * 0.9), Audio.ctx.currentTime, 0.03); it.hum.g.gain.setTargetAtTime(0.035 + k * 0.12, Audio.ctx.currentTime, 0.03); it.hum.flt.frequency.setTargetAtTime(380 + k * 1400, Audio.ctx.currentTime, 0.03); }
        h.idleT = (h.idleT || 0) - dt; if (h.idleT <= 0) { h.idleT = 0.12; h.pulse(0.03, 15); }
        it.updateTrail(spd);
      }
    } else if (h.spider) {
      const sp = h.spider;
      const palm = new THREE.Vector3(h.side === 'right' ? -1 : 1, 0, 0);
      const yImg = palm.clone().negate().applyQuaternion(h.quat), zImg = new THREE.Vector3(0, -1, 0).applyQuaternion(h.quat), xImg = new THREE.Vector3().crossVectors(yImg, zImg);
      const q = basisQuat(xImg, yImg, zImg);
      const target = palm.clone().multiplyScalar(0.07).add(new THREE.Vector3(0, -0.01, 0)).applyQuaternion(h.quat).add(h.pos);
      const p = target.sub(sp.center.clone().applyQuaternion(q));
      sp.heldPose = { p, q }; sp.obj.position.copy(p); sp.obj.quaternion.copy(q);
      gl.group.position.copy(h.pos); gl.group.quaternion.copy(h.quat);
      gl.setTarget(POSES.spider);
      if (Math.random() < dt * 3) h.pulse(0.25, 30);
    } else {
      // bare-hand smash: punching a spider hard crushes it
      if (!h.anchor && !h.leg && !h.legGrab) {
        const v = h.track.vel, spd = v.length();
        if (spd > 2.2) for (const e of G.enemies.list) {
          if (e.type !== 'spider' || !e.alive || e.state === 'held') continue;
          if (e.worldCenter(_v).distanceTo(h.pos) < 0.14) { G.enemies.kill(e, 'crush', { d: v.clone().normalize().toArray(), f: spd * 1.4 }); this.crunch(h); this.stainHand(h); break; }
        }
      }
      const p = h.pos.clone();
      if (h.anchor) p.copy(h.anchor);
      else { const before = p.clone(); W.pushSphere(p, 0.04); this.surfaceContact(h, p.clone().sub(before), null, p); }
      if (h.rail) p.lerp(h.rail.point, 0.6);
      gl.group.position.copy(p); gl.group.quaternion.copy(h.quat);
      if (h.leg || h.legGrab) gl.setTarget(POSES.fist);
      else if (h.rail || h.anchor) gl.setTarget(POSES.rail);
      else { const g = h.gripV, tr = h.trig; gl.setTarget([0.1 + g * 0.75, 0.05 + tr * 0.85, 0.06 + g * 0.88, 0.08 + g * 0.88, 0.1 + g * 0.86]); }
      if (h.leg && h.legRel) { h.leg.position.copy(h.legRel.p).applyQuaternion(h.quat).add(h.pos); h.leg.quaternion.copy(h.quat).multiply(h.legRel.q); }
    }
    gl.update(dt);
    gl.group.updateMatrixWorld(true);
    if (h.stain > 0) {
      h.stain = Math.max(0, h.stain - dt / 15);
      if (h.stainMesh) { h.stainMesh.material.opacity = Math.min(1, h.stain * 1.5); h.stainMesh.material.emissiveIntensity = h.stain * 0.8; h.stainMesh.visible = h.stain > 0.02; }
      h.dripT = (h.dripT || 0) - dt; if (h.dripT <= 0 && h.stain > 0.1) { h.dripT = 0.3 + Math.random() * 0.5; G.fx.drip(gl.group.position.clone().add(new THREE.Vector3(0, -0.03, 0))); }
    }
  }
  // impact + scraping haptics, sparks and scratch marks when hands / weapons meet walls
  surfaceContact(h, off, it, at) {
    const contact = off.lengthSq() > 1e-7;
    const v = h.track.vel;
    if (contact) {
      const n = off.clone().normalize();
      const into = -v.dot(n), tang = v.clone().addScaledVector(n, -v.dot(n)).length();
      if (!h.contact && into > 0.35) {
        h.pulse(clamp(into / 2.5, 0.25, 1), 40 + into * 20);
        Audio.play(it ? (it.type === 'knife' ? 'clink' : 'clank') : 'thud', at, { vol: clamp(into / 2, 0.3, 1) });
        if (it && into > 1.2) this.game.fx.sparkBurst(at, Math.floor(8 + into * 6), n, new THREE.Color(1, .75, .35), 2);
      }
      if (tang > 0.25) {
        h.scrapeT -= 1 / 72;
        if (h.scrapeT <= 0) { h.scrapeT = 0.05; h.pulse(clamp(tang / 3, 0.08, 0.6), 30); if (it) { Audio.play(it.type === 'knife' ? 'crackle' : 'scrape', at, { vol: clamp(tang / 3, .2, .8) }); if (it.type === 'knife') { h.pulse(clamp(0.4 + tang / 4, 0.4, 1), 35); this.game.fx.sparkBurst(at, 4, n, new THREE.Color(.5, 1, .6), 1.5); if (tang > 0.6) this.game.fx.molt(at, n, true, 0.05, v); } } }
      }
    }
    h.contact = contact;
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
          G.enemies.kill(e, 'cut', { n: n.toArray(), p: c.toArray(), d: it.tipVel.clone().normalize().toArray(), f: sp });
          this.crunch(h); it.splatter();
        }
      } else {
        const oc = e.hitOrgan && e.hitOrgan(a, b, 0.1);
        if (oc) { it.lastHit.set(e.id, now); const d = it.tipVel.clone().normalize(); G.damageEnemy(e, 50, d, false, 'organ'); G.organHit(e, oc, d, 'knife'); this.crunch(h); continue; }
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
  // melee impact: 30 ms hit-stop + sharp crunchy haptic
  crunch(h) { this.game.hitStop(0.03); h.pulse(1, 45); setTimeout(() => h.pulse(0.7, 25), 70); }
  stainHand(h) {
    h.stain = 1;
    if (!h.stainMesh) { const m = new THREE.Mesh(this.game.fx.decalGeo, this.game.fx.wallBloodMat.clone()); m.material.emissiveIntensity = .8; m.position.set(0.052, 0.035, 0); m.rotation.y = Math.PI / 2; m.scale.setScalar(0.09); h.glove.inner.add(m); h.stainMesh = m; }
    h.stainMesh.visible = true;
  }
  fire(h) {
    const G = this.game, it = h.held;
    if (!it.canFire()) { Audio.play('dryFire', it.obj.position); h.pulse(.2, 20); return; }
    const p = new THREE.Vector3(), d = new THREE.Vector3();
    it.muzzleWorld(p, d);
    G.fireBolt(p, d, true, this.id);
    it.fired();
    const o = this.other(h), two = o.support;
    h.pulse(1, 90); if (two) o.pulse(.7, 70);
    // heavy-weapon kick: short camera shake (tiny in VR) and spring kick of the weapon
    const sk = G.input && G.input.desktop ? 0.02 : 0.006;
    this.shake.set(sk, sk, sk);
    if (G.input && G.input.desktop) G.input.pitch += two ? 0.02 : 0.045;
    if (it.sVel) it.sVel.addScaledVector(d, -(two ? 0.6 : 1.4)).add(new THREE.Vector3(0, two ? 0.3 : 0.8, 0));
    // Newton's third law: shove the player back and spin them unless braced
    const braced = (o.braced && !o.held) || it.frameBraced || (o.support && o.braced);
    if (!braced) {
      const imp = d.clone().setY(0).normalize().multiplyScalar(-(two ? 0.55 : 0.95));
      this.vel.add(imp);
      const r = _v.subVectors(it.obj.position, this.head).setY(0);
      this.spin += (r.x * imp.z - r.z * imp.x) * (two ? 2.5 : 4.5) + rand(-0.15, 0.15);
    }
  }
  updateHolsters() {
    for (const s of SLOTS) {
      const it = this.holster[s];
      slotPose(s, it ? it.type : 'blaster', this.head, this.bodyYaw, _v, _q);
      const pc = this.pouches[s]; pc.position.copy(_v); pc.quaternion.copy(_q); pc.visible = this.alive && !it;
      if (!it) continue;
      it.obj.position.copy(_v); it.obj.quaternion.copy(_q); it.obj.updateMatrixWorld(true);
      if (it.update) it.update(1 / 72);
    }
  }
  damage(n, dir) {
    if (!this.alive) return;
    this.hp -= n; this.hurtFlash = 1; Audio.play('hurt', null); Audio.play('hit', null, { vol: .6 });
    for (const h of Object.values(this.hands)) h.pulse(1, 150);
    if (dir) this.vel.addScaledVector(dir, 1.6);
    this.shake.set(0.012, 0.012, 0.012);
    if (this.hp <= 0) this.die();
  }
  die() {
    this.hp = 0; this.alive = false; this.downT = 0;
    for (const h of Object.values(this.hands)) { if (h.held) this.release(h); if (h.spider) this.throwSpider(h); h.support = false; h.legGrab = null; h.rail = null; h.anchor = null; }
    if (this.breath) { this.breath.stop(); this.breath = null; }
    this.message('SUIT BREACH', 'Vital signs lost', 6, '#ff3a2a');
    this.game.onLocalDown();
  }
  updateStatus(dt) {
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
    else {
      const ex = this.stamina < 20 ? (20 - this.stamina) / 20 * 0.35 : 0;
      vm.color.setRGB(this.hurtFlash > 0.05 || this.hp < 35 ? 1 : 0.05, 0.1, 0.05);
      vm.opacity = Math.max(this.hurtFlash * 0.8, ex, this.alive ? Math.max(0, (35 - this.hp) / 35) * 0.45 : 0.7);
    }
    if (this.alive && this.hp < 35) { this.hbT = (this.hbT || 0) - dt; if (this.hbT <= 0) { this.hbT = 0.9; Audio.play('heartbeat', null, { vol: .6 }); } }
    if (this.msgT > 0) { this.msgT -= dt; this.msgMesh.material.opacity = Math.min(1, this.msgT * 2); } else this.msgMesh.material.opacity = 0;
    if (!this.alive) this.downT += dt;
  }
  updateWrist(dt) {
    this.wristT -= dt; if (this.wristT > 0) return; this.wristT = 0.2;
    const G = this.game, { ctx, tex } = this.wrist;
    ctx.fillStyle = '#061012'; ctx.fillRect(0, 0, 256, 192);
    ctx.strokeStyle = '#2bd6c3'; ctx.lineWidth = 2; ctx.strokeRect(3, 3, 250, 186);
    const bar = (label, y, v, col) => { ctx.fillStyle = '#7fb3ad'; ctx.font = 'bold 14px monospace'; ctx.fillText(label, 12, y); ctx.fillStyle = '#10302c'; ctx.fillRect(100, y - 12, 144, 13); ctx.fillStyle = col; ctx.fillRect(100, y - 12, 144 * clamp(v, 0, 1), 13); };
    bar('SUIT', 22, this.hp / 100, this.hp > 35 ? '#2bd6c3' : '#ff3a2a');
    bar('STAMINA', 44, this.stamina / 100, this.stamina > 20 ? '#e8d36a' : '#ff6a2a');
    ctx.fillStyle = '#ff9a3a'; ctx.font = 'bold 18px monospace';
    ctx.fillText('HOSTILES ' + (G.enemies ? G.enemies.aliveCount : 0) + (G.mission ? '  LEFT ' + G.mission.remaining() : ''), 12, 76);
    let bl = null; for (const h of Object.values(this.hands)) if (h.held && h.held.type === 'blaster') bl = h.held; if (!bl) for (const s of SLOTS) if (this.holster[s] && this.holster[s].type === 'blaster') bl = this.holster[s];
    let sm = null; for (const h of Object.values(this.hands)) if (h.held && h.held.type === 'smg') sm = h.held;
    ctx.font = '15px monospace';
    if (sm) {
      const st = sm.jammed ? 'JAMMED' : sm.locked ? 'OVERHEAT' : !sm.hasCan ? 'NO CANISTER' : (sm.mode === 'auto' ? 'AUTO ' : 'BURST ') + sm.ammo + '/' + sm.maxAmmo;
      ctx.fillStyle = sm.jammed || sm.locked || !sm.hasCan ? '#ff3a2a' : '#60ffd8'; ctx.fillText('DXF ' + st, 12, 102);
      ctx.fillStyle = '#301408'; ctx.fillRect(170, 90, 74, 14); ctx.fillStyle = sm.heat > .75 ? '#ff3a2a' : sm.heat > .5 ? '#ff9a2a' : '#40ffd0'; ctx.fillRect(170, 90, 74 * sm.heat, 14);
    } else if (bl) {
      ctx.fillStyle = bl.cool > 0 ? '#ff3a2a' : '#ffb070';
      ctx.fillText(bl.cool > 0 ? 'COOLDOWN ' + bl.cool.toFixed(1) + 's' : 'PLASMA ' + (bl.maxShots - bl.shots) + '/' + bl.maxShots, 12, 102);
      ctx.fillStyle = '#301408'; ctx.fillRect(150, 90, 94, 14);
      ctx.fillStyle = bl.cool > 0 ? '#ff3a2a' : '#ff8a2a'; ctx.fillRect(150, 90, 94 * (bl.cool > 0 ? 1 - bl.cool / bl.coolTime : (bl.maxShots - bl.shots) / bl.maxShots), 14);
    } else { ctx.fillStyle = '#6f9e98'; ctx.fillText('NO SIDEARM', 12, 102); }
    ctx.fillStyle = this.fatigue > 0.5 ? '#ffcc55' : '#6f9e98';
    ctx.fillText(G.objectiveText ? G.objectiveText() : '', 12, 130);
    ctx.fillStyle = '#4f7470'; ctx.fillText(this.robotSide ? 'CYBER ARM: ' + this.robotSide.toUpperCase() : 'EVA SUIT', 12, 156);
    if (this.fatigue > 0.5) { ctx.fillStyle = '#ffcc55'; ctx.fillText('WRIST STRAIN — USE 2 HANDS', 12, 180); }
    tex.needsUpdate = true;
  }
}

// ---------------- desktop fallback input (keyboard + mouse) ----------------
export class DesktopInput {
  constructor(dom) {
    this.desktop = true; this.keys = {}; this.yaw = 0; this.pitch = 0; this.mouse = false; this.turn = 0; this.sprintKey = false; this.sway = 0;
    this.gripR = false; this.gripL = false; this.stab = 0;
    addEventListener('keydown', e => { this.keys[e.code] = true; if (e.code === 'KeyE') this.gripR = !this.gripR; if (e.code === 'KeyQ') this.gripL = !this.gripL; if (e.code === 'KeyF') this.rackReq = true; });
    addEventListener('keyup', e => { this.keys[e.code] = false; });
    dom.addEventListener('mousedown', e => { if (document.pointerLockElement !== dom) { dom.requestPointerLock(); return; } if (e.button === 0) this.mouse = true; if (e.button === 2) this.gripL = !this.gripL; });
    addEventListener('mouseup', e => { if (e.button === 0) this.mouse = false; });
    dom.addEventListener('contextmenu', e => e.preventDefault());
    addEventListener('mousemove', e => { if (document.pointerLockElement === dom) { this.yaw -= e.movementX * 0.0025; this.pitch = clamp(this.pitch - e.movementY * 0.0025, -1.3, 1.3); } });
  }
  read(pl) {
    const k = this.keys, L = pl.hands.left, R = pl.hands.right;
    for (const h of [L, R]) { h.prev.grip = h.gripV; h.prev.trig = h.trig; h.prev.a = h.a; h.prev.b = h.b; h.prev.stick = h.stick; h.connected = true; }
    L.ax[0] = (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0); L.ax[1] = (k.KeyS ? 1 : 0) - (k.KeyW ? 1 : 0); R.ax[0] = 0;
    this.sprintKey = !!k.ShiftLeft;
    R.gripV = this.gripR ? 1 : 0; L.gripV = this.gripL ? 1 : 0;
    const rightHasBlaster = isGun(R.held);
    R.trig = this.mouse && rightHasBlaster ? 1 : 0; R.trigTouch = this.mouse;
    R.a = !!k.KeyR; R.b = !!k.KeyV; L.a = false; L.b = false;
    if (this.mouse && R.held && R.held.type === 'knife') this.stab = Math.min(1, this.stab + 0.25); else this.stab = Math.max(0, this.stab - 0.12);
    this.yaw += pl.rig.rotation.y;
    this.pitch = clamp(this.pitch, -1.3, 1.3);
    pl.camera.position.set(0, 1.65, 0);
    pl.camera.rotation.set(this.pitch, this.yaw + (this.sway || 0), (this.sway || 0) * 0.5, 'YXZ');
    pl.rig.rotation.set(0, 0, 0);
    this.turn = 0;
  }
  handPose(pl, h) {
    const cam = pl.camera; cam.updateMatrixWorld(true);
    const cq = cam.getWorldQuaternion(new THREE.Quaternion()), cp = cam.getWorldPosition(new THREE.Vector3());
    const s = h.side === 'right' ? 1 : -1;
    const stab = h.side === 'right' ? this.stab : 0;
    const R = pl.hands.right;
    const supportPose = h.side === 'left' && this.gripL && isGun(R.held);
    const off = new THREE.Vector3(s * 0.2, -0.24 + stab * 0.08, -0.42 - stab * 0.25 + Math.sin(this.stab * Math.PI) * 0.05);
    if (supportPose) off.set(0.16, -0.27, -0.43);
    if (supportPose && R.held.type === 'smg') off.set(0.2, -0.25, -0.62);
    h.pos.copy(off.applyQuaternion(cq).add(cp));
    h.quat.copy(cq).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2 - 0.52));
    if (stab > 0) h.quat.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -stab * 0.9));
  }
}
export class XRInput {
  constructor() { this.desktop = false; this.turn = 0; this.sprintKey = false; }
  read(pl) { for (const h of Object.values(pl.hands)) h.readGamepad(); }
}
