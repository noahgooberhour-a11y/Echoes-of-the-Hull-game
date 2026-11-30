// Spawn room with the crew terminal (keypad 1-5, host / join / ready, 1-3 players)
import * as THREE from 'three';
import { World } from './physics.js';
import { buildRoomShell, kitMetrics, addRail } from './level.js';
import { MAT } from './assets.js';
import { makePanel } from './textures.js';
import { mulberry32 } from './util.js';
import { Audio } from './audio.js';

const BTN = [];
(() => {
  for (let i = 0; i < 5; i++) BTN.push({ id: String(i + 1), x: 60 + i * 118, y: 300, w: 100, h: 100, label: String(i + 1) });
  BTN.push({ id: 'CLR', x: 650, y: 300, w: 100, h: 100, label: 'CLR' });
  BTN.push({ id: 'HOST', x: 60, y: 440, w: 220, h: 90, label: 'HOST CREW' });
  BTN.push({ id: 'JOIN', x: 300, y: 440, w: 220, h: 90, label: 'JOIN CREW' });
  BTN.push({ id: 'READY', x: 540, y: 440, w: 210, h: 90, label: 'READY' });
})();

export class Lobby {
  constructor(game) {
    this.game = game; this.world = new World(); this.group = new THREE.Group(); this.code = ''; this.hover = null; this._dirty = true; this.pokeCd = 0;
    const kit = game.assets.kit, M = kitMetrics(kit), rng = mulberry32(4242);
    const R = 6, H = M.H;
    const c = new THREE.Vector3(0, 0, 0);
    this.lights = buildRoomShell(kit, M, this.world, c, R, H, new Set(), rng, this.group, { noPipes: false });
    addRail(kit, this.world, this.group, new THREE.Vector3(-2.9, 1.1, 1.2), new THREE.Vector3(-2.9, 1.1, -1.2));
    // terminal desk + angled screen in front of the spawn point (spawn at z=+0.6 facing -Z)
    const desk = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.95, 0.6), MAT.hullDark); desk.position.set(0, 0.475, -1.1); this.group.add(desk);
    this.world.addBox(0, 0.475, -1.1, 1.5, 0.95, 0.6, 'prop');
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.05, 0.66), MAT.darkMetal); top.position.set(0, 0.97, -1.1); this.group.add(top);
    const stand = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.35, 0.08), MAT.darkMetal); stand.position.set(0, 1.15, -1.25); this.group.add(stand);
    this.panel = makePanel(1024, 640);
    this.screen = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.6875), new THREE.MeshBasicMaterial({ map: this.panel.tex, toneMapped: false }));
    this.screen.position.set(0, 1.42, -1.22); this.screen.rotation.x = -0.32; this.group.add(this.screen);
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.76, 0.04), MAT.darkMetal); bezel.position.copy(this.screen.position); bezel.rotation.copy(this.screen.rotation); bezel.translateZ(-0.025); this.group.add(bezel);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.02, 0.02), MAT.lightAmber); strip.position.set(0, 0.9, -0.79); this.group.add(strip);
    this.spawn = new THREE.Vector3(0, 0, 0.55);
    // laser pointer line for UI
    const lg = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]);
    this.laser = new THREE.Line(lg, new THREE.LineBasicMaterial({ color: 0xff8a2a, transparent: true, opacity: 0.8 })); this.laser.visible = false;
    this.dot = new THREE.Mesh(new THREE.SphereGeometry(0.008, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffb070 })); this.dot.visible = false;
    this.group.add(this.laser); this.group.add(this.dot);
    this.ray = new THREE.Raycaster();
    this.title = 'ECHOES OF THE HULL';
  }
  dirty() { this._dirty = true; }
  draw() {
    const G = this.game, { ctx, tex } = this.panel, net = G.net;
    ctx.fillStyle = '#041012'; ctx.fillRect(0, 0, 1024, 640);
    for (let y = 0; y < 640; y += 4) { ctx.fillStyle = 'rgba(43,214,195,.025)'; ctx.fillRect(0, y, 1024, 1); }
    ctx.strokeStyle = '#2bd6c3'; ctx.lineWidth = 3; ctx.strokeRect(8, 8, 1008, 624);
    ctx.fillStyle = '#ff8a2a'; ctx.font = 'bold 40px Orbitron, monospace'; ctx.fillText('ECHOES OF THE HULL', 40, 66);
    ctx.fillStyle = '#6f9e98'; ctx.font = '22px monospace'; ctx.fillText('CREW TERMINAL // AIRLOCK 7', 40, 100);
    // code readout
    ctx.fillStyle = '#bfe0dc'; ctx.font = '24px monospace'; ctx.fillText('CREW CODE', 60, 160);
    const shown = net.mode === 'host' ? net.code : this.code;
    for (let i = 0; i < 4; i++) {
      ctx.strokeStyle = '#2bd6c3'; ctx.strokeRect(60 + i * 80, 175, 64, 84);
      ctx.fillStyle = '#ffd9b0'; ctx.font = 'bold 60px monospace'; ctx.fillText(shown && shown[i] ? shown[i] : '_', 76 + i * 80, 240);
    }
    ctx.fillStyle = '#ffb070'; ctx.font = '22px monospace'; ctx.fillText(net.status || (net.mode === 'solo' ? 'SOLO: press READY · or HOST / enter code + JOIN' : ''), 400, 215);
    // buttons
    for (const b of BTN) {
      const hov = this.hover === b.id;
      let active = true;
      if (b.id === 'JOIN' && (this.code.length < 4 || net.mode !== 'solo')) active = false;
      if (b.id === 'HOST' && net.mode !== 'solo') active = false;
      if (/^\d$|CLR/.test(b.id) && net.mode !== 'solo') active = false;
      ctx.fillStyle = hov && active ? '#ff8a2a' : active ? '#10302c' : '#0a1414';
      ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.strokeStyle = active ? '#2bd6c3' : '#1c3432'; ctx.lineWidth = 3; ctx.strokeRect(b.x, b.y, b.w, b.h);
      ctx.fillStyle = hov && active ? '#041012' : active ? '#e8f4f2' : '#2a4a46';
      ctx.font = b.label.length > 3 ? 'bold 28px monospace' : 'bold 56px monospace';
      const me = G.players.find(p => p.local);
      let label = b.label; if (b.id === 'READY' && me && me.ready) label = 'UNREADY';
      const tw = ctx.measureText(label).width; ctx.fillText(label, b.x + (b.w - tw) / 2, b.y + b.h / 2 + (b.label.length > 3 ? 10 : 20));
    }
    // crew list
    ctx.fillStyle = '#bfe0dc'; ctx.font = '24px monospace'; ctx.fillText('CREW (1-3)', 790, 160);
    for (let i = 0; i < 3; i++) {
      const p = G.players[i];
      ctx.strokeStyle = '#2bd6c3'; ctx.strokeRect(790, 175 + i * 80, 200, 64);
      if (p) {
        ctx.fillStyle = p.ready ? '#2bd6c3' : '#ff3a2a'; ctx.beginPath(); ctx.arc(815, 207 + i * 80, 10, 0, 7); ctx.fill();
        ctx.fillStyle = '#e8f4f2'; ctx.font = 'bold 26px monospace'; ctx.fillText((p.local ? 'YOU ' : 'CREW ') + p.id, 835, 205 + i * 80);
        ctx.fillStyle = '#6f9e98'; ctx.font = '18px monospace'; ctx.fillText(p.ready ? 'READY' : 'STANDBY', 835, 228 + i * 80);
      } else { ctx.fillStyle = '#2a4a46'; ctx.font = '22px monospace'; ctx.fillText('— empty —', 835, 214 + i * 80); }
    }
    ctx.fillStyle = '#4f7470'; ctx.font = '20px monospace';
    ctx.fillText('Point & pull trigger, or poke the screen. Mission starts when every crew member is READY.', 40, 600);
    tex.needsUpdate = true; this._dirty = false;
  }
  uvToBtn(uv) { const x = uv.x * 1024, y = (1 - uv.y) * 640; for (const b of BTN) if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return b.id; return null; }
  press(id) {
    const G = this.game, net = G.net;
    if (!id) return;
    if (/^\d$/.test(id)) { if (net.mode !== 'solo') return Audio.play('uiDeny'); if (this.code.length < 4) this.code += id; Audio.play('ui'); }
    else if (id === 'CLR') { if (net.mode === 'solo') { this.code = ''; Audio.play('ui'); } else { G.leaveCrew(); Audio.play('uiDeny'); } }
    else if (id === 'HOST') { if (net.mode !== 'solo') return Audio.play('uiDeny'); Audio.play('ui'); net.host(() => { this.dirty(); Audio.play('ready'); }); }
    else if (id === 'JOIN') {
      if (net.mode !== 'solo' || this.code.length < 4) return Audio.play('uiDeny');
      Audio.play('ui'); net.join(this.code, () => { this.dirty(); Audio.play('ready'); }, () => { Audio.play('uiDeny'); this.dirty(); });
    }
    else if (id === 'READY') { G.toggleReady(); Audio.play('ready'); }
    this.dirty();
  }
  update(dt, player, input) {
    if (this._dirty) this.draw();
    this.pokeCd -= dt;
    let hov = null;
    this.laser.visible = false; this.dot.visible = false;
    this.screen.updateMatrixWorld(true);
    if (input.desktop) {
      this.ray.setFromCamera(new THREE.Vector2(0, 0), player.camera);
      const h = this.ray.intersectObject(this.screen)[0];
      if (h) { hov = this.uvToBtn(h.uv); if (input.mouse && !this.wasMouse) this.press(hov); }
      this.wasMouse = input.mouse;
    } else {
      for (const hand of Object.values(player.hands)) {
        if (!hand.ray || !hand.connected) continue;
        hand.ray.updateMatrixWorld(true);
        const o = new THREE.Vector3().setFromMatrixPosition(hand.ray.matrixWorld), d = new THREE.Vector3(0, 0, -1).transformDirection(hand.ray.matrixWorld);
        this.ray.set(o, d);
        const h = this.ray.intersectObject(this.screen)[0];
        if (h && h.distance < 4) {
          const id = this.uvToBtn(h.uv); hov = id || hov;
          this.laser.visible = true; this.laser.position.copy(o); this.laser.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), d); this.laser.scale.set(1, 1, h.distance);
          this.dot.visible = true; this.dot.position.copy(h.point);
          if (hand.pressed('trig')) { this.press(id); hand.pulse(.3, 20); }
        }
        // finger poke
        const tip = hand.glove.fingertip(new THREE.Vector3());
        const local = this.screen.worldToLocal(tip.clone());
        if (Math.abs(local.z) < 0.02 && Math.abs(local.x) < 0.55 && Math.abs(local.y) < 0.34 && this.pokeCd <= 0) {
          const uv = new THREE.Vector2(local.x / 1.1 + 0.5, local.y / 0.6875 + 0.5);
          const id = this.uvToBtn(uv); if (id) { this.press(id); this.pokeCd = 0.45; hand.pulse(.5, 30); }
        }
      }
    }
    if (hov !== this.hover) { this.hover = hov; this.dirty(); }
  }
}
