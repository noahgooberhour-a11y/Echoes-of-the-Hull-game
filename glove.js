// Hand anchor in WebXR grip space (the visible hand is the astronaut model's own hand, driven by avatar.js).
// Grip space: origin = centre of the curled fist, -Z toward the thumb, -Y = knuckles, +X = back of the right hand.
import * as THREE from 'three';

export const POSES = {
  open: [0.12, 0.06, 0.06, 0.08, 0.1],
  fist: [0.9, 0.92, 0.95, 0.95, 0.95],
  knife: [0.8, 0.82, 0.86, 0.88, 0.9],
  pistol: [0.72, 0.05, 0.86, 0.88, 0.9],
  support: [0.6, 0.72, 0.78, 0.82, 0.86],
  spider: [0.55, 0.5, 0.55, 0.6, 0.65],
  rail: [0.78, 0.82, 0.85, 0.88, 0.9],
  point: [0.75, 0.0, 0.9, 0.92, 0.95],
};

export class Glove {
  constructor(side) {
    this.side = side;
    this.group = new THREE.Group();
    this.inner = new THREE.Group(); this.group.add(this.inner);
    if (side === 'left') this.inner.scale.x = -1;
    this.indexTip = new THREE.Object3D(); this.indexTip.position.set(0.012, -0.055, -0.028); this.inner.add(this.indexTip);
    // wrist computer sits on the back of the forearm
    this.wristPanel = new THREE.Group(); this.wristPanel.position.set(0.05, 0.17, 0); this.inner.add(this.wristPanel);
    this.cur = POSES.open.slice(); this.target = POSES.open.slice();
  }
  setTarget(c) { for (let i = 0; i < 5; i++) this.target[i] = c[i]; }
  update(dt) { const k = 1 - Math.exp(-22 * dt); for (let i = 0; i < 5; i++) this.cur[i] += (this.target[i] - this.cur[i]) * k; }
  fingertip(out) { this.group.updateMatrixWorld(true); return this.indexTip.getWorldPosition(out); }
}
