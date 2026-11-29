// ECHOES OF THE HULL — game bootstrap, state machine, mission director, network glue
import * as THREE from 'three';
import { loadAssets } from './assets.js';
import { buildLevel } from './level.js';
import { FX } from './fx.js';
import { Audio } from './audio.js';
import { LocalPlayer, DesktopInput, XRInput, slotPose } from './player.js';
import { Knife, Blaster, Bolt } from './weapons.js';
import { EnemyManager } from './enemies.js';
import { RemotePlayer } from './avatar.js';
import { Net } from './net.js';
import { Lobby } from './lobby.js';
import { rand, clamp, segPointDist, segSegDist } from './util.js';

const $ = id => document.getElementById(id);
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3();

class Mission {
  constructor(G) {
    this.G = G; const L = G.level;
    this.enc = L.rooms.filter(r => r.type !== 'airlock').map(r => ({ room: r, triggered: false }));
    this.queue = []; this.ambushT = rand(35, 55); this.done = false; this.started = 0; this.spawnT = 0;
  }
  remaining() { return this.enc.filter(e => !e.triggered).length + this.queue.length + this.G.enemies.aliveCount; }
  trigger(enc) {
    const G = this.G, r = enc.room, n = G.roster.length; enc.triggered = true;
    const idx = r.idx, core = r.type === 'core', nest = r.type === 'nest', armory = r.type === 'armory';
    let spiders = 2 + Math.floor(idx * 0.45) + (n - 1) * 2 + (core ? 4 : 0) + (nest ? 3 : 0) - (armory ? 1 : 0);
    let skels = idx >= 2 && !nest ? (Math.random() < 0.5 ? 1 : 0) : 0;
    if (core) skels += 1 + (n > 1 ? 1 : 0); if (idx >= 6 && Math.random() < 0.4) skels++;
    const list = [];
    for (let i = 0; i < spiders; i++) list.push('spider'); for (let i = 0; i < skels; i++) list.push('skel');
    list.sort(() => Math.random() - 0.5);
    let delay = rand(0.3, 1.0);
    for (const type of list) {
      const vents = r.vents.filter(v => type === 'skel' ? !v.ceiling : true);
      const v = vents[Math.floor(Math.random() * vents.length)] || r.vents[0];
      this.queue.push({ type, vent: v, room: r, at: G.time + delay }); delay += rand(0.4, 1.3);
    }
    Audio.play('alarm', r.center.clone().setY(2), { vol: 0.5 });
  }
  hostUpdate(dt) {
    const G = this.G, L = G.level;
    if (this.done) return;
    const segs = G.players.filter(p => p.alive).map(p => L.segmentAt(p.head.x, p.head.z)).filter(Boolean);
    for (const e of this.enc) {
      if (e.triggered) continue;
      const r = e.room, entry = r.corr ? r.corr[r.from] : null;
      if (segs.some(s => s === r.seg || s === entry || (r.type === 'nest' && s === r.parent.seg))) this.trigger(e);
    }
    // spawn queue (cap simultaneous hostiles)
    for (let i = 0; i < this.queue.length; i++) {
      const q = this.queue[i];
      if (q.at > G.time || G.enemies.aliveCount >= 12) continue;
      this.queue.splice(i--, 1);
      const p = q.vent.pos.clone();
      if (q.type === 'spider') G.enemies.spawn('spider', p, { state: 'emerge', ceiling: q.vent.ceiling, yaw: rand(0, 6.28) });
      else G.enemies.spawn('skel', p.setY(0), { state: 'rise', yaw: Math.atan2(q.room.center.x - p.x, q.room.center.z - p.z) });
    }
    // random ambushes while the hull is not yet fully triggered
    const allTriggered = this.enc.every(e => e.triggered);
    if (!allTriggered && this.enc.some(e => e.triggered)) {
      this.ambushT -= dt;
      if (this.ambushT <= 0) {
        this.ambushT = rand(30, 55);
        const p = G.players.filter(p => p.alive)[0];
        const seg = p && L.segmentAt(p.head.x, p.head.z);
        const room = seg && (seg.kind === 'room' ? seg.room : (Math.random() < .5 ? seg.a : seg.b));
        if (room && room.type !== 'airlock') for (let i = 0; i < 1 + Math.floor(Math.random() * 2); i++) { const v = room.vents[Math.floor(Math.random() * room.vents.length)]; this.queue.push({ type: 'spider', vent: v, room, at: G.time + i * 0.8 }); }
      }
    }
    if (allTriggered && !this.queue.length && G.enemies.aliveCount === 0) { this.done = true; G.broadcastEnd(true); }
  }
}

class Game {
  constructor() {
    const R = this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    R.setPixelRatio(Math.min(devicePixelRatio, 1.5)); R.setSize(innerWidth, innerHeight);
    R.outputColorSpace = THREE.SRGBColorSpace; R.toneMapping = THREE.ACESFilmicToneMapping; R.toneMappingExposure = 1.15;
    R.localClippingEnabled = true; R.xr.enabled = true; R.xr.setReferenceSpaceType('local-floor');
    $('game').appendChild(R.domElement);
    this.scene = new THREE.Scene(); this.scene.background = new THREE.Color(0x020405); this.scene.fog = new THREE.FogExp2(0x04080a, 0.06);
    this.camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.03, 120);
    addEventListener('resize', () => { this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix(); R.setSize(innerWidth, innerHeight); });
    this.scene.add(new THREE.HemisphereLight(0x5b7a86, 0x15100c, 0.55));
    // helmet flashlight
    this.flash = new THREE.SpotLight(0xe8f4ff, 38, 18, 0.5, 0.55, 1.4); this.flash.position.set(0.05, 0.08, 0);
    this.flash.target.position.set(0, -0.15, -1); this.camera.add(this.flash); this.camera.add(this.flash.target);
    this.roomLights = [0, 1, 2].map(() => { const l = new THREE.PointLight(0xbfe6ff, 0, 9, 1.5); this.scene.add(l); return l; });
    this.boltLight = new THREE.PointLight(0xff7a20, 0, 7, 1.5); this.scene.add(this.boltLight);
    this.state = 'loading'; this.time = 0; this.localId = 1; this.players = []; this.remotes = new Map(); this.items = []; this.bolts = [];
    this.roster = [1]; this.audio = Audio; this.net = new Net(this); this.xr = false; this.clock = new THREE.Clock(); this.poseT = 0;
  }
  async boot() {
    try {
      window.__gameStarted = true;
      $('status').textContent = 'Contacting hull…';
      this.assets = await loadAssets((v, f) => { $('bar').firstElementChild.style.width = (v * 100).toFixed(0) + '%'; $('status').textContent = 'Loading hull assets… ' + (v * 100).toFixed(0) + '%' + (f ? '  (' + f + ')' : ''); });
    } catch (e) { console.error(e); (window.__showError || (m => $('status').textContent = m))(e.message || String(e)); return; }
    try { await this.finishBoot(); } catch (e) { console.error(e); (window.__showError || (m => $('status').textContent = m))('Startup failed: ' + (e.message || e)); }
  }
  async finishBoot() {
    this.fx = new FX(this.scene, null);
    this.player = new LocalPlayer(this); this.scene.add(this.player.rig); this.players = [this.player];
    this.enemies = new EnemyManager(this);
    this.lobby = new Lobby(this); this.scene.add(this.lobby.group);
    this.setupControllers();
    const xrOK = navigator.xr && await navigator.xr.isSessionSupported('immersive-vr').catch(() => false);
    this.xrSupported = !!xrOK;
    $('status').textContent = xrOK ? 'Headset detected. Ready to breach.' : 'No VR headset detected — desktop preview mode.';
    $('enter').disabled = false;
    $('enter').onclick = () => this.enter();
    this.renderer.setAnimationLoop((t, f) => this.loop(t, f));
  }
  setupControllers() {
    const R = this.renderer, P = this.player;
    for (let i = 0; i < 2; i++) {
      const grip = R.xr.getControllerGrip(i), ray = R.xr.getController(i);
      P.rig.add(grip); P.rig.add(ray);
      grip.addEventListener('connected', e => { const side = e.data.handedness === 'left' ? 'left' : 'right'; const h = P.hands[side]; h.grip = grip; h.ray = ray; h.source = e.data; h.connected = true; });
      grip.addEventListener('disconnected', () => { for (const h of Object.values(P.hands)) if (h.grip === grip) h.connected = false; });
    }
  }
  async enter() {
    Audio.init();
    $('ui').style.display = 'none'; $('help').style.display = 'none'; $('bg').style.display = 'none'; $('vignette').style.display = 'none'; $('scan').style.display = 'none';
    $('game').style.display = 'block';
    if (this.xrSupported) {
      try {
        const s = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking', 'layers'] });
        await this.renderer.xr.setSession(s); this.xr = true; this.input = new XRInput();
        try { this.renderer.xr.setFoveation(1); } catch (e) { }
        s.addEventListener('end', () => { this.xr = false; this.input = new DesktopInput(this.renderer.domElement); $('crosshair').style.display = 'block'; });
        this.fx.setScale(900);
      } catch (e) { console.warn(e); this.xr = false; }
    }
    if (!this.xr) { this.input = new DesktopInput(this.renderer.domElement); $('crosshair').style.display = 'block'; this.fx.setScale(innerHeight / 2); }
    Audio.startAmbience();
    this.toLobby();
  }
  // ---------------- lobby ----------------
  toLobby() {
    this.cleanupMission();
    this.state = 'lobby'; this.world = this.lobby.world; this.fx.world = this.world;
    this.lobby.group.visible = true;
    this.players.forEach(p => p.ready = false);
    this.player.setRobot(null);
    this.player.spawnAt(this.lobby.spawn, new THREE.Vector3(0, 0, -1));
    this.player.alive = true; this.player.hp = 100;
    this.lobby.dirty();
    this.player.message('CREW TERMINAL', 'Solo: press READY · Crew: HOST or enter a code + JOIN', 6, '#2bd6c3');
  }
  leaveCrew() { this.net.reset(); this.remotes.forEach(r => r.dispose()); this.remotes.clear(); this.localId = 1; this.player.id = 1; this.players = [this.player]; this.lobby.code = ''; this.lobby.dirty(); }
  onPeerJoin(pid) { const r = new RemotePlayer(this, pid); this.remotes.set(pid, r); this.players.push(r); this.sendLobby(); Audio.play('ready'); this.lobby.dirty(); }
  onPeerLeave(pid) { const r = this.remotes.get(pid); if (r) { r.dispose(); this.remotes.delete(pid); this.players = this.players.filter(p => p !== r); } this.sendLobby(); this.lobby.dirty(); }
  onJoined(id) { this.player.id = id; this.localId = id; this.lobby.dirty(); }
  onHostLost() { this.leaveCrew(); if (this.state === 'mission') { this.player.message('LINK LOST', 'Returning to the airlock', 4); setTimeout(() => this.toLobby(), 3000); } }
  sendLobby() { if (this.net.isHost && this.net.peers) this.net.send({ t: 'lobby', roster: this.players.map(p => ({ id: p.id, ready: !!p.ready })) }); }
  syncRoster(list) {
    for (const e of list) {
      if (e.id === this.localId) { this.player.ready = e.ready; continue; }
      if (!this.remotes.has(e.id)) { const r = new RemotePlayer(this, e.id); this.remotes.set(e.id, r); this.players.push(r); }
      this.remotes.get(e.id).ready = e.ready;
    }
    for (const [id, r] of this.remotes) if (!list.some(e => e.id === id)) { r.dispose(); this.remotes.delete(id); this.players = this.players.filter(p => p !== r); }
    this.players.sort((a, b) => a.id - b.id);
    this.lobby.dirty();
  }
  toggleReady() {
    const me = this.player; me.ready = !me.ready;
    if (this.net.isHost) { this.sendLobby(); this.checkLaunch(); }
    else this.net.send({ t: 'ready', id: this.localId, ready: me.ready });
    this.lobby.dirty();
  }
  checkLaunch() {
    if (!this.net.isHost || this.state !== 'lobby') return;
    if (this.players.length >= 1 && this.players.length <= 3 && this.players.every(p => p.ready)) {
      const seed = Math.floor(Math.random() * 1e9), roster = this.players.map(p => p.id).sort((a, b) => a - b);
      this.net.send({ t: 'start', seed, roster });
      this.lobby.dirty(); this.player.message('LAUNCHING', 'Crew of ' + roster.length + ' — cycling airlock', 3);
      setTimeout(() => this.startMission(seed, roster), 900);
    }
  }
  // ---------------- mission ----------------
  startMission(seed, roster) {
    this.cleanupMission();
    this.state = 'mission'; this.roster = roster; this.seed = seed;
    this.lobby.group.visible = false;
    this.level = buildLevel(this.assets.kit, seed, roster.length);
    this.scene.add(this.level.root); this.world = this.level.world; this.fx.world = this.world;
    this.enemies.clear(); this.enemies.nextId = 1;
    this.mission = new Mission(this);
    const air = this.level.rooms[0], arm = this.level.rooms.find(r => r.type === 'armory');
    // one sci-fi dagger per player, laid out in front of each crew member
    this.items = [];
    roster.forEach((pid, i) => {
      const k = new Knife(this.assets, 'knife' + i); k.obj.position.copy(air.knifeSpots[i]); k.layFlat(); k.obj.position.y = air.knifeSpots[i].y + 0.012;
      k.obj.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(air.forward.x, air.forward.z)));
      this.scene.add(k.obj); this.items.push(k);
      const b = new Blaster(this.assets, 'blaster' + i); const sp = arm.blasterSpots[i];
      b.obj.position.copy(sp); b.obj.rotation.set(0, Math.random() * 6.28, Math.PI / 2, 'YXZ'); b.obj.position.y = sp.y - 0.05;
      this.scene.add(b.obj); this.items.push(b);
    });
    const idx = Math.max(0, roster.indexOf(this.localId));
    this.player.spawnAt(air.playerSpawns[idx], air.forward);
    this.player.holster = { knife: null, blaster: null };
    this.players.forEach(p => { p.alive = true; p.hp = 100; p.latchedBy = null; });
    // 50% chance of spawning with the cybernetic arm
    this.player.setRobot(Math.random() < 0.5 ? (Math.random() < 0.5 ? 'left' : 'right') : null);
    Audio.play('airlock', null);
    this.player.message('ECHOES OF THE HULL', this.player.robotSide ? 'Cybernetic arm online · Purge every alien' : 'Take your dagger · Purge every alien', 6);
    this.foundBlaster = false; this.endT = 0;
  }
  cleanupMission() {
    if (this.level) { this.scene.remove(this.level.root); this.level = null; }
    this.items.forEach(i => this.scene.remove(i.obj)); this.items = [];
    this.bolts.forEach(b => b.kill()); this.bolts = [];
    if (this.enemies) this.enemies.clear();
    if (this.fx) this.fx.clear && this.fx.clear();
    if (this.player) this.player.holster = { knife: null, blaster: null };
    if (this.player) for (const h of Object.values(this.player.hands)) { h.held = null; h.spider = null; h.leg = null; h.legGrab = null; h.support = false; h.rail = null; }
    this.mission = null;
  }
  broadcastEnd(win) { this.net.event({ e: win ? 'win' : 'lose' }); this.endMission(win); }
  endMission(win) {
    if (this.state !== 'mission' || this.endT) return;
    this.endT = this.time;
    if (win) { this.player.message('HULL CLEARED', 'Every hostile eliminated · returning to the airlock', 9, '#2bd6c3'); Audio.play('win'); }
    else { this.player.message('MISSION FAILED', 'The hull belongs to them now', 9, '#ff3a2a'); Audio.play('lose'); }
    setTimeout(() => { if (this.state === 'mission') this.toLobby(); }, 9000);
  }
  onLocalDown() { this.net.event({ e: 'down' }); this.checkWipe(); }
  checkWipe() { if (this.net.isHost && this.state === 'mission' && !this.players.some(p => p.alive)) setTimeout(() => { if (!this.players.some(p => p.alive)) this.broadcastEnd(false); }, 2500); }
  objectiveText() {
    if (this.state !== 'mission') return 'AWAITING CREW';
    const hasB = this.items.some(i => i.type === 'blaster' && i.holder === this.localId);
    return hasB ? 'PURGE THE HULL' : 'FIND THE QUADBLASTER';
  }
  // ---------------- players ----------------
  playerById(id) { return this.players.find(p => p.id === id) || null; }
  nearestPlayer(pos) { let best = null, bd = 1e9; for (const p of this.players) { if (!p.alive || (p.local ? false : !p.has)) continue; const d = (p.head.x - pos.x) ** 2 + (p.head.z - pos.z) ** 2; if (d < bd) { bd = d; best = p; } } return best; }
  // a skeleton swing reached its strike frame: block or take the hit (each client checks its own player)
  resolveStrike(sk) {
    const me = this.player; if (!me.alive || this.state !== 'mission') return;
    const hand = sk.strikeHand(new THREE.Vector3());
    const fb = sk.b.faR || sk.b.hR; const fore = fb ? fb.getWorldPosition(new THREE.Vector3()) : hand.clone();
    if (hand.distanceTo(me.head) > 2.6) return;
    // block with the knife blade or the blaster frame
    for (const h of Object.values(me.hands)) {
      const it = h.held; if (!it) continue;
      let blocked = false;
      if (it.type === 'knife') { const a = new THREE.Vector3(), b = new THREE.Vector3(); it.bladeSegment(a, b); a.lerp(b, -0.6); blocked = segSegDist(a, b, fore, hand) < 0.2; }
      else { const p = it.obj.position; blocked = segPointDist(fore, hand, p) < 0.2 || segPointDist(fore, hand, _v.copy(it.muzzle).applyMatrix4(it.obj.matrixWorld)) < 0.18; }
      if (blocked) { this.blockFX(sk, hand); this.net.event({ e: 'block', id: sk.id, p: hand.toArray() }); if (this.net.isHost) this.applyBlock(sk); h.pulse(1, 140); return; }
    }
    // hit if the player is in front and in reach
    const to = _v.subVectors(me.head, sk.obj.position).setY(0); const d = to.length(); to.normalize();
    const fwd = _v2.set(Math.sin(sk.yaw), 0, Math.cos(sk.yaw));
    if (d < 1.8 && fwd.dot(to) > 0.25) me.damage(20, to.clone());
  }
  blockFX(sk, p) {
    this.fx.sparkBurst(p, 70, null, new THREE.Color(1, 0.8, 0.35), 5);
    Audio.play('clang', p, { vol: 1.2 }); Audio.play('spark', p);
  }
  applyBlock(sk) { sk.setState('blocked'); sk.vel.set(-Math.sin(sk.yaw), 0, -Math.cos(sk.yaw)).multiplyScalar(2.2); }
  damageEnemy(e, dmg, d, stun) {
    if (!this.net.isHost) { this.net.event({ e: 'hit', id: e.id, dmg, d: d.toArray(), stun }); return; }
    if (!e.alive) return;
    e.hp -= dmg;
    if (e.hp <= 0) this.enemies.kill(e, 'bones', { d: d.toArray() });
    else if (stun) { e.stun(d, 3.4); Audio.play('growl', e.obj.position, { vol: .8 }); }
  }
  onKill(e) { }
  // ---------------- plasma ----------------
  fireBolt(p, d, local, owner) {
    this.bolts.push(new Bolt(this.scene, p, d, local, owner));
    Audio.play('plasma', p);
    this.fx.glow.emit(p, new THREE.Vector3(), new THREE.Color(1, .55, .15), 1, 0.12, 0.08);
    for (let i = 0; i < 8; i++) this.fx.sparks.emit(p, d.clone().multiplyScalar(rand(1, 3)).add(new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1))), new THREE.Color(1, .6, .2), 1, 0.008, 0.15);
    if (local) this.net.event({ e: 'bolt', p: p.toArray(), d: d.toArray() });
    this.boltFlash = 1; this.boltFlashPos = p.clone();
  }
  updateBolts(dt) {
    const H = this.level ? this.level.H : 3;
    for (const b of this.bolts) {
      if (b.dead) continue;
      b.life -= dt; if (b.life <= 0) { b.kill(); continue; }
      const step = b.speed * dt, prev = b.pos.clone(), next = b.pos.clone().addScaledVector(b.dir, step);
      // enemies
      let hitE = null, hitD = step;
      for (const e of this.enemies.list) {
        if (!e.alive) continue;
        if (e.type === 'spider') { const c = e.worldCenter(_v); if (segPointDist(prev, next, c) < 0.17) { const t = c.distanceTo(prev); if (t < hitD) { hitD = t; hitE = e; } } }
        else for (const [s0, s1, r] of e.hitSegments()) if (segSegDist(prev, next, s0, s1) < r + 0.03) { const t = s0.distanceTo(prev); if (t < hitD + 1) { hitD = Math.min(hitD, t); hitE = e; } break; }
      }
      const wall = this.world.raycast(prev, b.dir, step);
      if (wall && (!hitE || wall.dist < hitD)) { this.fx.plasmaSplash(wall.point, wall.normal); Audio.play('plasmaHit', wall.point); b.kill(); continue; }
      if (hitE) {
        const at = prev.clone().addScaledVector(b.dir, Math.min(hitD, step));
        this.fx.plasmaSplash(at, null); Audio.play('plasmaHit', at);
        if (b.local) {
          if (hitE.type === 'spider') this.enemies.kill(hitE, 'plasma', { d: b.dir.toArray() });
          else { this.damageEnemy(hitE, 26, b.dir.clone(), true); this.fx.sparkBurst(at, 20, b.dir.clone().negate(), new THREE.Color(.9, 1, .8), 3); Audio.play('boneRattle', at); }
        }
        b.kill(); continue;
      }
      b.pos.copy(next); b.mesh.position.copy(next);
      if (next.y < 0.01 || next.y > H) { this.fx.plasmaSplash(next, new THREE.Vector3(0, next.y < 1 ? 1 : -1, 0)); Audio.play('plasmaHit', next); b.kill(); }
    }
    this.bolts = this.bolts.filter(b => !b.dead);
  }
  // ---------------- items (remote holders / physics) ----------------
  updateItems(dt) {
    for (const it of this.items) {
      if (it.state === 'world') it.physics(dt, this.world);
      else if (it.holder !== this.localId) {
        const r = this.remotes.get(it.holder); if (!r) continue;
        const entry = (r.items || []).find(e => e[0] === it.id);
        if (!entry) continue;
        if (entry[1] === 'hk' || entry[1] === 'hb') { slotPose(it.type, r.head, r.bodyYaw, it.obj.position, it.obj.quaternion); }
        else {
          const h = r.hands[entry[1]]; if (!h) continue;
          if (it.type === 'knife') { it.grip = entry[2] || 'fwd'; it.flipT = 1; }
          it.obj.position.copy(h.pos); it.obj.quaternion.copy(h.quat).multiply(it.holdQuat(new THREE.Quaternion()));
        }
        it.obj.updateMatrixWorld(true);
        if (it.update) it.update(dt);
      }
      if (it.type === 'blaster' && it.state === 'world') it.update(dt);
      if (it.type === 'blaster' && it.holder === this.localId && !this.foundBlaster) { this.foundBlaster = true; this.player.message('QUADBLASTER ACQUIRED', 'Trigger: plasma · 5 shots then 10s cooldown · B/Y: vent', 6); }
    }
  }
  // ---------------- networking ----------------
  sendPose(dt) {
    this.poseT -= dt; if (this.poseT > 0 || !this.net.peers) return; this.poseT = 1 / 15;
    const P = this.player, q = P.headQuat, h = P.head;
    const hp = s => { const x = P.hands[s]; const g = x.glove.group; return [g.position.x, g.position.y, g.position.z, g.quaternion.x, g.quaternion.y, g.quaternion.z, g.quaternion.w, ...x.glove.cur].map(n => +n.toFixed(3)); };
    const it = [];
    for (const s of ['left', 'right']) { const x = P.hands[s]; if (x.held) it.push([x.held.id, s, x.held.grip || '']); }
    if (P.holster.knife) it.push([P.holster.knife.id, 'hk']); if (P.holster.blaster) it.push([P.holster.blaster.id, 'hb']);
    const sp = []; for (const s of ['left', 'right']) { const x = P.hands[s]; if (x.spider) sp.push([x.spider.id, ...x.spider.obj.position.toArray(), ...x.spider.obj.quaternion.toArray()].map((n, i) => i ? +n.toFixed(3) : n)); }
    this.net.send({ t: 'pose', id: this.localId, h: [h.x, h.y, h.z, q.x, q.y, q.z, q.w].map(n => +n.toFixed(3)), l: hp('left'), r: hp('right'), by: +P.bodyYaw.toFixed(3), hp: Math.round(P.hp), al: P.alive ? 1 : 0, it, sp, rb: P.robotSide || '' });
  }
  onNet(m, from) {
    switch (m.t) {
      case 'lobby': if (!this.net.isHost) this.syncRoster(m.roster); break;
      case 'ready': if (this.net.isHost) { const r = this.remotes.get(m.id); if (r) r.ready = m.ready; this.sendLobby(); this.lobby.dirty(); this.checkLaunch(); } break;
      case 'start': if (!this.net.isHost) { this.player.message('LAUNCHING', 'Cycling airlock', 2); setTimeout(() => this.startMission(m.seed, m.roster), 900); } break;
      case 'pose': {
        if (m.id === this.localId) break;
        let r = this.remotes.get(m.id);
        if (!r && this.net.isHost === false && m.id) { r = new RemotePlayer(this, m.id); this.remotes.set(m.id, r); this.players.push(r); }
        if (!r) break;
        const was = r.alive; r.applyPose(m); r.setRobot(m.rb || null);
        if (was && !r.alive) this.checkWipe();
        for (const s of m.sp || []) { const e = this.enemies.byId.get(s[0]); if (e && e.alive) { e.state = 'held'; e.owner = m.id; e.heldPose = { p: new THREE.Vector3(s[1], s[2], s[3]), q: new THREE.Quaternion(s[4], s[5], s[6], s[7]) }; } }
        break;
      }
      case 'snap': if (!this.net.isHost && this.state === 'mission') this.enemies.applySnap(m.l); break;
      case 'ev': this.onEvent(m); break;
    }
  }
  onEvent(m) {
    if (this.state !== 'mission') return;
    const E = this.enemies, e = m.id != null ? E.byId.get(m.id) : null;
    switch (m.e) {
      case 'spawn': if (!this.net.isHost) E.spawn(m.type, new THREE.Vector3().fromArray(m.p), m.o || {}, m.id); break;
      case 'kill': if (e) E.kill(e, m.mode, m.prm || {}, true); break;
      case 'latch': if (e) { e.state = 'latched'; e.latchTarget = m.pid; const p = this.playerById(m.pid); if (p) p.latchedBy = e; } break;
      case 'hold': if (e) { const v = e.latchTarget ? this.playerById(e.latchTarget) : null; if (v) v.latchedBy = null; e.latchTarget = null; e.state = 'held'; e.owner = m.by; } break;
      case 'throw': if (e) { e.state = 'thrown'; e.t = 0; e.owner = null; e.obj.position.fromArray(m.p); e.obj.quaternion.fromArray(m.q); e.vel.fromArray(m.v); e.netPos.copy(e.obj.position); } break;
      case 'rip': if (e) { const L = e.legs.find(l => l.ci === m.leg); if (L && !L.ripped) { e.obj.updateMatrixWorld(true); const leg = e.buildLeg(L); e.hideLeg(L); e.ripCount++; this.fx.addDebris(leg, new THREE.Vector3(rand(-1, 1), 1, rand(-1, 1)), new THREE.Vector3(rand(-5, 5), rand(-5, 5), rand(-5, 5)), { radius: .03, life: 30 }); this.fx.bloodBurst(leg.position, 30, null, 1.5); Audio.play('rip', leg.position); } } break;
      case 'hit': if (this.net.isHost && e) this.damageEnemy(e, m.dmg, new THREE.Vector3().fromArray(m.d), m.stun); break;
      case 'block': if (e) { this.blockFX(e, new THREE.Vector3().fromArray(m.p)); if (this.net.isHost) this.applyBlock(e); } break;
      case 'item': {
        const it = this.items.find(i => i.id === m.id); if (!it) break;
        if (m.st === 'held' || m.st === 'holster') {
          // someone else grabbed it: make sure we let go
          for (const h of Object.values(this.player.hands)) if (h.held === it) h.held = null;
          for (const k of ['knife', 'blaster']) if (this.player.holster[k] === it) this.player.holster[k] = null;
          it.state = m.st; it.holder = m.by; it.side = m.side;
        } else { it.obj.position.fromArray(m.p); it.obj.quaternion.fromArray(m.q); it.drop(new THREE.Vector3().fromArray(m.v)); }
        break;
      }
      case 'bolt': this.fireBolt(new THREE.Vector3().fromArray(m.p), new THREE.Vector3().fromArray(m.d), false, m.from); break;
      case 'down': { const p = this.playerById(m.from); if (p) p.alive = false; this.checkWipe(); break; }
      case 'up': { const p = this.playerById(m.from); if (p) p.alive = true; break; }
      case 'win': this.endMission(true); break;
      case 'lose': this.endMission(false); break;
    }
  }
  // ---------------- per-frame ----------------
  cull() {
    const L = this.level, h = this.player.head;
    const seg = L.segmentAt(h.x, h.z) || this.lastSeg; if (!seg) return; this.lastSeg = seg;
    if (seg === this.cullSeg) return; this.cullSeg = seg;
    L.segments.forEach(s => s.visible = false);
    const q = [[seg, 0]]; seg.visible = true;
    while (q.length) { const [s, d] = q.shift(); if (d >= 3) continue; for (const n of s.nbr) if (!n.visible) { n.visible = true; q.push([n, d + 1]); } }
    L.segments.forEach(s => s.group.visible = s.visible);
  }
  updateLights(dt) {
    const h = this.player.head;
    const src = this.state === 'mission' && this.level ? this.level.lights : (this.lobby.lights || []).map(p => ({ pos: p, color: 0xbfe6ff }));
    const sorted = src.slice().sort((a, b) => a.pos.distanceToSquared(h) - b.pos.distanceToSquared(h));
    this.roomLights.forEach((l, i) => {
      const s = sorted[i]; if (!s) { l.intensity = 0; return; }
      l.position.copy(s.pos); l.color.setHex(s.color);
      const id = Math.floor(s.pos.x * 7 + s.pos.z * 13);
      const broken = Math.abs(id) % 5 === 0;
      const flick = broken ? (Math.sin(this.time * 23 + id) > 0.6 || Math.random() < 0.05 ? 0.15 : 1) : 1 - Math.random() * 0.06;
      l.intensity = (s.dim ? 7 : 18) * flick;
    });
    if (this.boltFlash > 0) { this.boltFlash -= dt * 6; this.boltLight.position.copy(this.boltFlashPos); }
    const nb = this.bolts[this.bolts.length - 1];
    if (nb) { this.boltLight.position.copy(nb.pos); this.boltLight.intensity = 14; } else this.boltLight.intensity = Math.max(0, this.boltFlash || 0) * 20;
  }
  loop(t, frame) {
    const dt = Math.min(0.05, this.clock.getDelta()); this.time += dt;
    if (this.state === 'loading' || !this.input) return;
    const P = this.player;
    P.update(dt, this.input);
    if (this.state === 'lobby') this.lobby.update(dt, P, this.input);
    if (this.state === 'mission' && this.level) {
      if (this.net.isHost && this.mission) this.mission.hostUpdate(dt);
      this.enemies.update(dt);
      this.updateBolts(dt); this.updateItems(dt); this.cull();
      // respawn downed player next to a living teammate
      if (!P.alive && P.downT > 12 && this.players.some(p => p.alive && !p.local) && !this.endT) {
        const mate = this.players.find(p => p.alive && !p.local);
        P.spawnAt(mate.head.clone().add(new THREE.Vector3(0.6, 0, 0.6)).setY(0), mate.headFwd.clone().setY(0).normalize());
        this.world.pushSphere(P.rig.position.setY(0.5), 0.3); P.rig.position.y = 0;
        this.net.event({ e: 'up' }); P.message('SUIT RESEALED', 'Back in the fight', 3, '#2bd6c3');
      }
      if (!P.alive && this.roster.length === 1 && P.downT > 3 && !this.endT) this.broadcastEnd(false);
    }
    for (const r of this.remotes.values()) r.update(dt);
    this.fx.update(dt); this.fx.updateDust(dt, P.head, this.time);
    this.updateLights(dt);
    this.sendPose(dt);
    Audio.updateListener(this.camera);
    this.renderer.render(this.scene, this.camera);
  }
}

const game = new Game();
window.__game = game;
game.boot();
