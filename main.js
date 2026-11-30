// ECHOES OF THE HULL — game bootstrap, state machine, mission director, network glue
import * as THREE from 'three';
import { loadAssets } from './assets.js';
import { buildLevel } from './level.js';
import { FX } from './fx.js';
import { Audio } from './audio.js';
import { LocalPlayer, DesktopInput, XRInput, slotPose } from './player.js';
import { Knife, Blaster, Bolt, SMG, SmgBolt, Canister, setWeaponContext } from './weapons.js';
import { EnemyManager } from './enemies.js';
import { RemotePlayer } from './avatar.js';
import { SLOTS } from './player.js';

// ---- gritty, desaturated sci-fi horror grade (teal shadows / amber highlights), applied in every material ----
THREE.ShaderChunk.tonemapping_fragment = THREE.ShaderChunk.tonemapping_fragment + `
#if defined( TONE_MAPPING )
{ vec3 c = gl_FragColor.rgb; float l = dot( c, vec3( 0.299, 0.587, 0.114 ) );
  c = mix( vec3( l ), c, 0.74 );
  c += vec3( -0.012, 0.004, 0.018 ) * ( 1.0 - l ) + vec3( 0.03, 0.012, -0.02 ) * l;
  c = ( c - 0.5 ) * 1.06 + 0.5;
  gl_FragColor.rgb = max( c, 0.0 ); }
#endif
`;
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
    // the spawn hangar: a spider swarm pours in shortly after the crew arrives
    if (L.hangar) {
      const hg = L.hangar, n = G.roster.length;
      const cnt = 6 + 3 * (n - 1);
      // the swarm is held back until someone arms a DXF SMG from the crate by the door (or 35 s pass)
      this.hangarWave = [];
      for (let i = 0; i < cnt; i++) { const v = hg.vents[i % hg.vents.length]; const q = { type: 'spider', vent: v, room: hg, at: G.time + 35 + i * 0.55, i }; this.queue.push(q); this.hangarWave.push(q); }
      this.waveArmed = false;
      setTimeout(() => { if (G.mission === this && !this.waveArmed) G.player.message('WEAPONS CRATE', 'DXF plasma SMGs by the airlock door · hangar defence only', 6, '#60ffd8'); }, 4500);
    }
  }
  armWave() {
    if (this.waveArmed || !this.hangarWave) return; this.waveArmed = true;
    const G = this.G, hg = G.level.hangar;
    for (const q of this.hangarWave) q.at = Math.min(q.at, G.time + 3.5 + q.i * 0.55);
    setTimeout(() => { if (G.mission === this) { Audio.play('alarm', hg.center.clone().setY(2.5)); G.player.message('MOVEMENT DETECTED', 'Vents breached — hold the hangar', 4, '#ff3a2a'); } }, 1500);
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
    R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFSoftShadowMap;
    $('game').appendChild(R.domElement);
    this.scene = new THREE.Scene(); this.scene.background = new THREE.Color(0x020405); this.scene.fog = new THREE.FogExp2(0x04080a, 0.06);
    this.camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.03, 120);
    addEventListener('resize', () => { this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix(); R.setSize(innerWidth, innerHeight); });
    this.scene.add(new THREE.HemisphereLight(0x4d6a76, 0x120d0a, 0.6));
    this.scene.environment = this.makeEnvironment();
    // helmet flashlight
    this.flash = new THREE.SpotLight(0xe8f4ff, 55, 18, 0.5, 0.55, 1.4); this.flash.position.set(0.05, 0.08, 0);
    this.flash.target.position.set(0, -0.15, -1); this.camera.add(this.flash); this.camera.add(this.flash.target);
    this.flash.castShadow = true; this.flash.shadow.mapSize.set(1024, 1024); this.flash.shadow.camera.near = 0.2; this.flash.shadow.camera.far = 14; this.flash.shadow.bias = -0.0008; this.flash.shadow.normalBias = 0.02;
    this.knifeLight = new THREE.PointLight(0x40ff70, 0, 2.2, 1.6); this.scene.add(this.knifeLight);
    this.roomLights = [0, 1, 2].map(() => { const l = new THREE.PointLight(0xbfe6ff, 0, 9, 1.5); this.scene.add(l); return l; });
    this.boltLights = [0, 1, 2].map(() => { const l = new THREE.PointLight(0xff7a20, 0, 6, 1.5); this.scene.add(l); return l; });
    this.muzzleLight = new THREE.PointLight(0xffa040, 0, 5, 1.5); this.scene.add(this.muzzleLight);
    this.hitStopT = 0;
    this.state = 'loading'; this.time = 0; this.localId = 1; this.players = []; this.remotes = new Map(); this.items = []; this.bolts = [];
    this.roster = [1]; this.audio = Audio; this.net = new Net(this); this.xr = false; this.clock = new THREE.Clock(); this.poseT = 0;
  }
  // dark industrial reflection environment: black hull with a few cold strip lights and warm emergency lamps
  makeEnvironment() {
    const env = new THREE.Scene();
    const room = new THREE.Mesh(new THREE.BoxGeometry(12, 6, 12), new THREE.MeshBasicMaterial({ color: 0x07090a, side: THREE.BackSide })); env.add(room);
    const strip = (x, y, z, w, h, d, c, i) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i) })); m.position.set(x, y, z); env.add(m); };
    strip(0, 2.9, 0, 3, .1, .6, 0xbfe6ff, 2.2); strip(-3, 2.9, 3, 2, .1, .4, 0xbfe6ff, 1.6); strip(3, 2.9, -3, 2, .1, .4, 0xbfe6ff, 1.6);
    strip(5.9, 1.5, 0, .1, .3, 3, 0xff8a2a, 1.4); strip(-5.9, 1.2, -2, .1, .2, 2, 0xff3020, 1.0); strip(0, -2.9, 0, 8, .1, 8, 0x1a2024, 1);
    const pm = new THREE.PMREMGenerator(this.renderer);
    const rt = pm.fromScene(env, 0.03); pm.dispose();
    return rt.texture;
  }
  // surface-aware footsteps (+ bloody footprints after stepping through gore)
  playStep(pos, vol, who) {
    const L = this.level; let kind = 'stepGrate';
    if (pos.y > 0.1) kind = 'stepCrate';
    else if (L) { const seg = L.segmentAt(pos.x, pos.z); if (seg && (seg.kind === 'corridor' || seg.kind === 'hangar')) kind = 'stepHollow'; }
    if (this.fx.bloodNear(pos.x, pos.z)) { kind = 'stepWet'; who.bloodySteps = 8; }
    Audio.play(kind, pos.clone().setY(Math.max(0.02, pos.y)), { vol });
    if (who.bloodySteps > 0) { who.bloodySteps--; who.stepSide = -(who.stepSide || 1); const yaw = who.bodyYaw ?? 0; const off = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar(0.1 * who.stepSide); this.fx.footprint(pos.clone().add(off), yaw); }
  }
  // how long a player has stayed within ~0.6 m (used by flanking AI)
  playerStill(p) { return p._stillT || 0; }
  trackStillness(dt) { for (const p of this.players) { if (!p._anchor) p._anchor = p.head.clone(); if (Math.hypot(p.head.x - p._anchor.x, p.head.z - p._anchor.z) > 0.6) { p._anchor.copy(p.head); p._stillT = 0; } else p._stillT = (p._stillT || 0) + dt; } }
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
    this.fx.onGibLand = p => Audio.play('gibLand', p, { vol: .5 });
    this.fx.onSizzle = p => Audio.play('sizzle', p, { vol: .3 });
    setWeaponContext(this);
    Audio.occlude = pos => { if (!this.world || !this.player) return 0; const h = this.player.head, d = new THREE.Vector3().subVectors(pos, h); const L = d.length(); if (L < 0.5) return 0; d.divideScalar(L); const hit = this.world.raycast(h, d, L - 0.3); return hit ? 1 : 0; };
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
    this.level = buildLevel(this.assets.kit, seed, roster.length, this.assets.hangar);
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
    // DXF plasma SMGs + spare canisters on the weapons crate by the hangar's airlock door
    const hg = this.level.hangar;
    if (hg) {
      roster.forEach((pid, i) => { const g = new SMG(this.assets, 'smg' + i); g.home = hg.smgSpots[i].clone(); this.placeHome(g); this.scene.add(g.obj); this.items.push(g); });
      const nc = Math.min(hg.canSpots.length, 2 + roster.length * 2);
      for (let i = 0; i < nc; i++) { const c = this.spawnCanister('can' + i, hg.canSpots[i], null, 1); c.home = hg.canSpots[i].clone(); this.placeHome(c); }
    }
    const idx = Math.max(0, roster.indexOf(this.localId));
    this.player.spawnAt(air.playerSpawns[idx], air.forward);
    SLOTS.forEach(sl => this.player.holster[sl] = null);
    this.players.forEach(p => { p.alive = true; p.hp = 100; p.latchedBy = null; });
    // 50% chance of spawning with the cybernetic arm
    this.player.setRobot(Math.random() < 0.5 ? (Math.random() < 0.5 ? 'left' : 'right') : null);
    Audio.play('airlock', null);
    this.player.message('ECHOES OF THE HULL', this.player.robotSide ? 'Cybernetic arm online · Purge every alien' : 'Take your dagger · Purge every alien', 6);
    this.foundBlaster = false; this.foundSMG = false; this.endT = 0;
  }
  spawnCanister(id, p, q, level) {
    const c = new Canister(id); c.level = level; c.obj.position.copy(p); if (q) c.obj.quaternion.copy(q);
    this.scene.add(c.obj); this.items.push(c); c.born = this.time; return c;
  }
  removeItem(it) { this.scene.remove(it.obj); this.items = this.items.filter(i => i !== it); if (it.hum) { it.hum.stop(); it.hum = null; } }
  placeHome(it) {
    it.obj.position.copy(it.home); it.vel.set(0, 0, 0); it.ang.set(0, 0, 0); it.resting = true; it.state = 'world'; it.holder = null; it.hasSmooth = false;
    if (it.type === 'smg') { it.obj.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2); it.layFlat(); it.obj.position.y += 0.03; }
    else { it.obj.quaternion.identity(); it.obj.position.y += 0.058; }
    it.obj.updateMatrixWorld(true);
  }
  inHangar(p, margin = 0) {
    const hg = this.level && this.level.hangar; if (!hg) return true;
    const r = hg.seg.rect; return p.x > r.x0 - margin && p.x < r.x1 + 0.25 + margin && p.z > r.z0 - margin && p.z < r.z1 + margin;
  }
  // the DXF is biometrically bound to the hangar: carried out, it is recalled to its crate
  recallSMG(it) {
    for (const h of Object.values(this.player.hands)) { if (h.held === it) { h.held = null; const o = this.player.other(h); o.support = false; o.rackGrab = null; } }
    for (const k of SLOTS) if (this.player.holster[k] === it) this.player.holster[k] = null;
    this.placeHome(it); it.firing = false;
    this.fx.sparkBurst(it.obj.position, 20, null, new THREE.Color(.4, 1, .9), 1.5); Audio.play('vent', it.obj.position);
    this.net.event({ e: 'item', id: it.id, st: 'world', p: it.obj.position.toArray(), q: it.obj.quaternion.toArray(), v: [0, 0, 0] });
  }
  cleanupMission() {
    if (this.level) { this.scene.remove(this.level.root); this.level = null; }
    this.items.forEach(i => this.scene.remove(i.obj)); this.items = [];
    this.bolts.forEach(b => b.kill()); this.bolts = [];
    if (this.enemies) this.enemies.clear();
    if (this.fx) this.fx.clear && this.fx.clear();
    if (this.player) SLOTS.forEach(sl => this.player.holster[sl] = null);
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
    if (this.level && this.level.hangar && this.inHangar(this.player.head)) {
      const hasS = this.items.some(i => i.type === 'smg' && i.holder === this.localId);
      if (this.mission && !this.mission.waveArmed) return 'ARM UP AT THE CRATE';
      if (hasS && this.mission && this.enemies.aliveCount + this.mission.queue.length > 0) return 'HOLD THE HANGAR';
    }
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
  damageEnemy(e, dmg, d, stun, part) {
    if (!this.net.isHost) { this.net.event({ e: 'hit', id: e.id, dmg, d: d.toArray(), stun, part }); return; }
    if (!e.alive) return;
    e.hp -= dmg;
    if (e.hp <= 0) this.enemies.kill(e, 'bones', { d: d.toArray() });
    else if (part === 'organ') { e.stun(d, 2.6); e.state = 'blocked'; e.t = 0; Audio.play('roar', e.obj.position, { vol: .9 }); }
    else if (stun) { e.stun(d, 3.4); Audio.play('growl', e.obj.position, { vol: .8 }); }
  }
  // weak point: stabbing / shooting the exposed organs
  organHit(e, p, d, kind) {
    Audio.play('squelch', p, { vol2: 1.4, vary: .3 }); Audio.play('stab', p);
    for (let i = 0; i < 40; i++) this.fx.blood.emit(p, new THREE.Vector3(rand(-1, 1), rand(-.2, 1.2), rand(-1, 1)).normalize().multiplyScalar(rand(.5, 2.5)).addScaledVector(d, 1.2), new THREE.Color(.22, .02, .03), .95, rand(.008, .022), rand(.6, 1.4), Math.random() < .3 ? 2 : 0);
    e.organHurt = 1.5;
    if (kind === 'plasma' || kind === 'knife') {
      // cauterised: sizzling steam and a glowing seared wound
      for (let i = 0; i < 30; i++) this.fx.smoke.emit(p, new THREE.Vector3(rand(-.3, .3), rand(.4, 1), rand(-.3, .3)), new THREE.Color(.8, .78, .75), .3, rand(.03, .08), rand(1, 2.2));
      for (let i = 0; i < 16; i++) this.fx.glow.emit(p, new THREE.Vector3(rand(-.5, .5), rand(0, .6), rand(-.5, .5)), kind === 'plasma' ? new THREE.Color(1, .5, .1) : new THREE.Color(.4, 1, .5), .9, .008, .8);
      Audio.play('cauterize', p);
    }
  }
  hitStop(t) { this.hitStopT = Math.max(this.hitStopT, t); }
  onKill(e) { }
  // ---------------- plasma ----------------
  fireBolt(p, d, local, owner, kind) {
    if (kind === 'smg') {
      this.smgN = (this.smgN || 0) + 1;
      const b = new SmgBolt(this.scene, p, d, local, owner, this.smgN % 3 === 0); this.bolts.push(b);
      Audio.play('smgZip', p, { vary: .1 });
      this.fx.glow.emit(p, new THREE.Vector3(), new THREE.Color(.5, 1, .95), 1, 0.08, 0.05);
      for (let i = 0; i < 4; i++) this.fx.sparks.emit(p, d.clone().multiplyScalar(rand(1, 4)).add(new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1))), new THREE.Color(.6, 1, .9), 1, 0.006, 0.1);
      if (local) this.net.event({ e: 'bolt', p: p.toArray(), d: d.toArray(), k: 'smg' });
      this.boltFlash = 0.75 + Math.random() * 0.25; this.boltFlashPos = p.clone(); this.muzzleLight.color.setHex(Math.random() < .5 ? 0x9ffff0 : 0x50ffd0);
      return;
    }
    this.muzzleLight.color.setHex(0xffa040);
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
      if (b.kind === 'smg') { this.updateSmgBolt(b, dt); continue; }
      b.animate(dt);
      b.life -= dt; if (b.life <= 0) { b.kill(); continue; }
      const step = b.speed * dt, prev = b.pos.clone(), next = b.pos.clone().addScaledVector(b.dir, step);
      // enemies
      let hitE = null, hitD = step;
      for (const e of this.enemies.list) {
        if (!e.alive) continue;
        if (e.type === 'spider') { const c = e.worldCenter(_v); if (segPointDist(prev, next, c) < 0.17) { const t = c.distanceTo(prev); if (t < hitD) { hitD = t; hitE = e; } } }
        else { const oc = e.hitOrgan && e.hitOrgan(prev, next, 0.12); if (oc) { const t = oc.distanceTo(prev); if (t < hitD + 1) { hitD = Math.min(hitD, t); hitE = e; b.organ = oc; } continue; }
          for (const [s0, s1, r] of e.hitSegments()) if (segSegDist(prev, next, s0, s1) < r + 0.03) { const t = s0.distanceTo(prev); if (t < hitD + 1) { hitD = Math.min(hitD, t); hitE = e; } break; } }
      }
      const wall = this.world.raycast(prev, b.dir, step);
      if (wall && (!hitE || wall.dist < hitD)) { this.fx.plasmaSplash(wall.point, wall.normal); this.blastPush(wall.point); Audio.play('plasmaHit', wall.point); Audio.play('crackle', wall.point); b.kill(); continue; }
      if (hitE) {
        const at = prev.clone().addScaledVector(b.dir, Math.min(hitD, step));
        this.fx.plasmaSplash(at, null); this.blastPush(at); Audio.play('plasmaHit', at);
        if (b.local) {
          if (hitE.type === 'spider') this.enemies.kill(hitE, 'plasma', { d: b.dir.toArray() });
          else if (b.organ) { this.damageEnemy(hitE, 52, b.dir.clone(), true, 'organ'); this.organHit(hitE, b.organ, b.dir.clone(), 'plasma'); }
          else { this.damageEnemy(hitE, 26, b.dir.clone(), true); this.fx.sparkBurst(at, 20, b.dir.clone().negate(), new THREE.Color(.9, 1, .8), 3); this.fx.molt(at, b.dir.clone().negate(), false, 0.05); Audio.play('boneRattle', at); Audio.play('crackle', at); }
        }
        b.kill(); continue;
      }
      b.pos.copy(next); b.mesh.position.copy(next);
      if (this.net.isHost) for (const e of this.enemies.list) { if (e.type !== 'spider' || !e.alive || !e.dodge) continue; const c = e.worldCenter(_v); const ahead = c.clone().sub(next); if (ahead.dot(b.dir) > 0 && ahead.length() < 4 && segPointDist(next, next.clone().addScaledVector(b.dir, 4), c) < 0.9 && Math.random() < 0.035) e.dodge(new THREE.Vector3().crossVectors(b.dir, new THREE.Vector3(0, 1, 0)).multiplyScalar(Math.random() < .5 ? 1 : -1)); }
      if (next.y < 0.01 || next.y > H) { this.fx.plasmaSplash(next, new THREE.Vector3(0, next.y < 1 ? 1 : -1, 0)); Audio.play('plasmaHit', next); b.kill(); }
    }
    this.bolts = this.bolts.filter(b => !b.dead);
  }
  // comet bolts from the DXF: rake molten pockmarks, splash ichor, ricochet off the skeleton's steel arm
  updateSmgBolt(b, dt) {
    b.animate(dt);
    b.life -= dt; if (b.life <= 0) { b.kill(); return; }
    const H = this.level ? this.level.H : 3;
    const step = b.speed * dt, prev = b.pos.clone(), next = b.pos.clone().addScaledVector(b.dir, step);
    b.ignoreT = (b.ignoreT || 0) - dt;
    let hitE = null, hitD = step, organ = null, metal = null;
    for (const e of this.enemies.list) {
      if (!e.alive || (b.ignore === e && b.ignoreT > 0)) continue;
      if (e.type === 'spider') { const c = e.worldCenter(_v); if (segPointDist(prev, next, c) < 0.15) { const t = c.distanceTo(prev); if (t < hitD + 0.15) { hitD = Math.min(t, step); hitE = e; organ = null; metal = null; } } }
      else {
        const oc = e.hitOrgan && e.hitOrgan(prev, next, 0.09); if (oc) { const t = oc.distanceTo(prev); if (t < hitD + 0.5) { hitD = Math.min(hitD, t); hitE = e; organ = oc; metal = null; } continue; }
        const segs = e.hitSegments();
        for (let k = 0; k < segs.length; k++) { const [s0, s1, r] = segs[k]; if (segSegDist(prev, next, s0, s1) < r + 0.02) { const t = Math.min(step, s0.distanceTo(prev)); if (t < hitD + 0.5) { hitD = Math.min(hitD, t); hitE = e; organ = null; metal = k === 2 ? [s0, s1] : null; } break; } }
      }
    }
    // supersonic snap as it passes close to walls, enemies or a teammate's head
    if (!b.snapped && b.t > 0.03) {
      let near = this.world.surfaceDist(next, 0.6) < 0.35;
      if (!near) for (const e of this.enemies.list) if (e.alive && segPointDist(prev, next, e.type === 'spider' ? e.worldCenter(_v) : _v.copy(e.obj.position).setY(1.2)) < 0.7) { near = true; break; }
      if (!near && !b.local && segPointDist(prev, next, this.player.head) < 0.8) near = true;
      if (near) { Audio.play('snap', next, { vary: .15 }); b.snapped = true; }
    }
    const wall = this.world.raycast(prev, b.dir, step);
    if (wall && (!hitE || wall.dist < hitD)) {
      this.fx.molt(wall.point, wall.normal, false, 0.028 + Math.random() * 0.02);
      const refl = b.dir.clone().reflect(wall.normal);
      this.fx.sparkBurst(wall.point, 12, refl, new THREE.Color(1, .75, .35), 3.2);
      this.fx.glow.emit(wall.point, new THREE.Vector3(), new THREE.Color(.5, 1, .9), .8, .1, .08);
      Audio.play('plasmaHit', wall.point, { vol: .35, vary: .2 }); if (Math.random() < .4) Audio.play('crackle', wall.point, { vol: .5 });
      b.kill(); return;
    }
    if (hitE) {
      const at = prev.clone().addScaledVector(b.dir, hitD);
      if (metal) {
        // steel arm: grazing hits (30%) glance off; molten scoring + sparks either way
        const ax = metal[1].clone().sub(metal[0]).normalize();
        const rel = at.clone().sub(metal[0]); const n = rel.sub(ax.clone().multiplyScalar(rel.dot(ax))).normalize();
        if (n.dot(b.dir) > 0) n.negate();
        const graze = Math.abs(n.dot(b.dir)) < 0.55;
        this.fx.sparkBurst(at, 22, b.dir.clone().reflect(n), new THREE.Color(1, .8, .4), 4);
        for (let i = 0; i < 6; i++) this.fx.glow.emit(at, new THREE.Vector3(rand(-.4, .4), rand(-.2, .4), rand(-.4, .4)), new THREE.Color(1, .5, .1), .9, .006, .9);
        if (graze && Math.random() < 0.3) {
          b.dir.reflect(n).normalize(); b.pos.copy(at).addScaledVector(n, 0.05); b.ignore = hitE; b.ignoreT = 0.15; b.life = Math.min(b.life, 0.6);
          b.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), b.dir); b.side.crossVectors(b.dir, new THREE.Vector3(0, 1, 0)).normalize(); b.up.crossVectors(b.side, b.dir).normalize();
          Audio.play('ricochet', at, { vary: .2 }); Audio.play('clank', at, { vol: .5 });
          if (b.local) this.damageEnemy(hitE, 2, b.dir.clone(), false);
          return;
        }
        Audio.play('clank', at, { vol: .7 }); Audio.play('sizzle', at, { vol: .5 });
        if (b.local) this.damageEnemy(hitE, 5, b.dir.clone(), false);
        b.kill(); return;
      }
      // direct hit: ichor splash droplets
      this.fx.droplets(at, b.dir.clone(), 6 + (Math.random() * 5 | 0));
      this.fx.glow.emit(at, new THREE.Vector3(), new THREE.Color(.5, 1, .9), .9, .12, .08);
      Audio.play('plasmaHit', at, { vol: .5, vary: .2 });
      if (b.local) {
        if (hitE.type === 'spider') { hitE.smgHits = (hitE.smgHits || 0) + 1; if (hitE.smgHits >= 2) this.enemies.kill(hitE, 'plasma', { d: b.dir.toArray() }); else { Audio.play('screech', at, { vol: .6 }); if (this.net.isHost && hitE.dodge) hitE.dodge(new THREE.Vector3().crossVectors(b.dir, new THREE.Vector3(0, 1, 0))); } }
        else if (organ) { this.damageEnemy(hitE, 20, b.dir.clone(), Math.random() < .35, 'organ'); this.organHit(hitE, organ, b.dir.clone(), 'plasma'); }
        else { this.damageEnemy(hitE, 8, b.dir.clone(), Math.random() < .15); this.fx.sparkBurst(at, 8, b.dir.clone().negate(), new THREE.Color(.9, 1, .8), 2); Audio.play('boneRattle', at, { vol: .6 }); }
      }
      b.kill(); return;
    }
    b.pos.copy(next);
    if (next.y < 0.01 || next.y > H) { const n = new THREE.Vector3(0, next.y < 1 ? 1 : -1, 0); this.fx.molt(next.clone().setY(next.y < 1 ? 0.005 : H), n, false, 0.035); this.fx.sparkBurst(next, 10, b.dir.clone().reflect(n), new THREE.Color(1, .75, .35), 3); Audio.play('plasmaHit', next, { vol: .3 }); b.kill(); }
  }
  blastPush(p) {
    for (const it of this.items) { if (it.state !== 'world') continue; const off = it.obj.position.clone().sub(p); const d = off.length(); if (d < 1.3) { it.resting = false; it.vel.addScaledVector(off.normalize(), 3 * (1 - d / 1.3)).add(new THREE.Vector3(0, 1.2, 0)); it.ang.set(rand(-6, 6), rand(-6, 6), rand(-6, 6)); } }
    for (const e of this.enemies.list) { if (e.alive || !e.body) continue; const off = e.obj.position.clone().sub(p); const d = off.length(); if (d < 1.5) { e.body.vel.addScaledVector(off.normalize(), 3.5 * (1 - d / 1.5)).add(new THREE.Vector3(0, 1.5, 0)); e.body.ang.add(new THREE.Vector3(rand(-6, 6), rand(-6, 6), rand(-6, 6))); } }
  }
  // ---------------- items (remote holders / physics) ----------------
  updateItems(dt) {
    for (const it of this.items) {
      if (it.state === 'world') {
        it.physics(dt, this.world);
        const sp = it.vel.length();
        if (!it.resting && sp > 3) for (const e of this.enemies.list) { if (e.type === 'spider' && e.alive && e.state !== 'held' && e.worldCenter(_v).distanceTo(it.obj.position) < 0.18) { this.enemies.kill(e, 'crush', { d: it.vel.clone().normalize().toArray(), f: sp * 1.2 }); it.vel.multiplyScalar(0.4); } }
      }
      else if (it.holder !== this.localId) {
        const r = this.remotes.get(it.holder); if (!r) continue;
        const entry = (r.items || []).find(e => e[0] === it.id);
        if (!entry) continue;
        if (String(entry[1]).startsWith('s:')) { slotPose(entry[1].slice(2), it.type, r.head, r.bodyYaw, it.obj.position, it.obj.quaternion); }
        else {
          const h = r.hands[entry[1]]; if (!h) continue;
          if (it.type === 'knife') { it.grip = entry[2] || 'fwd'; it.flipT = 1; }
          it.obj.position.copy(h.pos); it.obj.quaternion.copy(h.quat).multiply(it.holdQuat(new THREE.Quaternion()));
        }
        it.obj.updateMatrixWorld(true);
        if (it.update) it.update(dt);
      }
      if ((it.type === 'blaster' || it.type === 'smg' || it.type === 'canister') && it.state === 'world') it.update(dt);
      if (it.type === 'smg' && it.state === 'held' && this.mission && !this.mission.waveArmed) this.mission.armWave();
      if (it.type === 'smg' && it.holder === this.localId && !this.foundSMG) { this.foundSMG = true; this.player.message('DXF PLASMA SMG', 'Off-hand on foregrip: −70% recoil · A/X: burst/auto · B/Y: drop canister · rack handle to clear', 7, '#60ffd8'); }
      if (it.type === 'blaster' && it.holder === this.localId && !this.foundBlaster) { this.foundBlaster = true; this.player.message('QUADBLASTER ACQUIRED', 'Trigger: plasma · 5 shots then 10s cooldown · B/Y: vent', 6); }
    }
  }
  // DXF housekeeping: weapons left outside the hangar return to the crate, spent canisters fade out
  hangarItems() {
    if (!this.level || !this.level.hangar) return;
    for (const it of this.items.slice()) {
      if (it.type === 'smg') {
        if (it.state === 'world' && it.resting && !this.inHangar(it.obj.position) && it.home) this.placeHome(it);
        else if (it.holder === this.localId && it.state !== 'world' && !this.inHangar(this.player.head, 0.6)) { this.recallSMG(it); this.player.message('DXF RECALLED', 'Biometric lock: the SMG stays in the hangar', 3, '#ff6a3a'); }
      } else if (it.type === 'canister' && !it.home && it.state === 'world' && it.level < 0.05 && this.time - it.born > 25) this.removeItem(it);
    }
  }
  // ---------------- networking ----------------
  sendPose(dt) {
    this.poseT -= dt; if (this.poseT > 0 || !this.net.peers) return; this.poseT = 1 / 15;
    const P = this.player, q = P.headQuat, h = P.head;
    const hp = s => { const x = P.hands[s]; const g = x.glove.group; return [g.position.x, g.position.y, g.position.z, g.quaternion.x, g.quaternion.y, g.quaternion.z, g.quaternion.w, ...x.glove.cur].map(n => +n.toFixed(3)); };
    const it = [];
    for (const s of ['left', 'right']) { const x = P.hands[s]; if (x.held) it.push([x.held.id, s, x.held.grip || '']); }
    for (const sl of SLOTS) if (P.holster[sl]) it.push([P.holster[sl].id, 's:' + sl]);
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
          for (const k of SLOTS) if (this.player.holster[k] === it) this.player.holster[k] = null;
          it.state = m.st; it.holder = m.by; it.side = m.side;
        } else { it.obj.position.fromArray(m.p); it.obj.quaternion.fromArray(m.q); it.drop(new THREE.Vector3().fromArray(m.v)); }
        break;
      }
      case 'bolt': this.fireBolt(new THREE.Vector3().fromArray(m.p), new THREE.Vector3().fromArray(m.d), false, m.from, m.k); break;
      case 'can': { if (this.items.some(i => i.id === m.id)) break; const c = this.spawnCanister(m.id, new THREE.Vector3().fromArray(m.p), new THREE.Quaternion().fromArray(m.q), m.l); c.hot = 1; c.drop(new THREE.Vector3().fromArray(m.v)); break; }
      case 'canGone': { const c = this.items.find(i => i.id === m.id); if (c) this.removeItem(c); break; }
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
      l.intensity = (s.dim ? 9 : 26) * flick;
    });
    // the knife blades glow radiant green and light their surroundings (one shared light: nearest knife)
    let kb = null, kd = 1e9;
    for (const it of this.items) { if (it.type !== 'knife') continue; const d = it.obj.position.distanceToSquared(h); if (d < kd) { kd = d; kb = it; } }
    if (kb && kd < 64) { const tip = new THREE.Vector3(0, (kb.tipY + kb.bladeStartY) / 2, 0).applyMatrix4(kb.obj.matrixWorld); this.knifeLight.position.copy(tip); this.knifeLight.intensity = (2.6 + Math.sin(this.time * 47) * 0.35 + (Math.random() - .5) * 0.6) * (1 - kb.stain * 0.5); } else this.knifeLight.intensity = 0;
    // 0.1 s muzzle flash + a moving light on each of the newest plasma bolts
    if (this.boltFlash > 0) { this.boltFlash -= dt * 10; this.muzzleLight.position.copy(this.boltFlashPos); }
    this.muzzleLight.intensity = Math.max(0, this.boltFlash || 0) * 30;
    if (this.boltFlash > 0 && this.muzzleLight.color.g > .9) this.muzzleLight.intensity *= 0.35 + Math.random() * 0.4; // flickering SMG muzzle
    const litBolts = this.bolts.filter(b => b.lit !== false);
    this.boltLights.forEach((l, i) => { const b = litBolts[litBolts.length - 1 - i]; if (b) { l.color.setHex(b.kind === 'smg' ? 0x40ffd0 : 0xff7a20); l.position.copy(b.pos); l.intensity = 12 + Math.random() * 4; } else l.intensity = 0; });
  }
  loop(t, frame) {
    const dt = Math.min(0.05, this.clock.getDelta()); this.time += dt;
    if (this.state === 'loading' || !this.input) return;
    const P = this.player;
    P.update(dt, this.input);
    if (this.state === 'lobby') { this.lobby.update(dt, P, this.input); Audio.setSpace('room'); }
    if (this.state === 'mission' && this.level) {
      // hit-stop: freeze the world for a few frames on melee impact (head & hands keep tracking)
      const wdt = this.hitStopT > 0 ? 0 : dt; this.hitStopT = Math.max(0, this.hitStopT - dt);
      if (this.net.isHost && this.mission && wdt) this.mission.hostUpdate(wdt);
      if (wdt) { this.enemies.update(wdt); this.updateBolts(wdt); }
      this.updateItems(dt); this.hangarItems(); this.cull(); this.trackStillness(dt);
      const seg = this.level.segmentAt(P.head.x, P.head.z); if (seg) Audio.setSpace(seg.kind === 'corridor' ? 'corridor' : 'room');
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
    if (this.hitStopT <= 0) this.fx.update(dt); this.fx.updateDust(dt, P.head, this.time);
    this.updateLights(dt);
    this.sendPose(dt);
    Audio.updateListener(this.camera);
    this.renderer.render(this.scene, this.camera);
  }
}

const game = new Game();
window.__game = game;
game.boot();
