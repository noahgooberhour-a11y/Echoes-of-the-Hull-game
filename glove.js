// Bulky pressurised EVA glove (or cybernetic hand) built in WebXR grip space.
// Grip space: origin = centre of the curled fist, -Z toward the thumb, -Y = knuckles, +X = back of the right hand.
import * as THREE from 'three';
import * as T from './textures.js';

let mats = null;
function getMats() {
  if (mats) return mats;
  const f = T.gloveFabric();
  mats = {
    fabric: new THREE.MeshStandardMaterial({ map: f.map, color: 0xf2f2ea, roughness: .85, metalness: 0 }),
    ring: new THREE.MeshStandardMaterial({ color: 0x3b4148, metalness: .85, roughness: .35 }),
    pad: new THREE.MeshStandardMaterial({ color: 0x5a5d60, roughness: .9 }),
    accent: new THREE.MeshStandardMaterial({ color: 0xff7a1a, emissive: 0x7a2a00, emissiveIntensity: .5, roughness: .6 }),
    robo: new THREE.MeshStandardMaterial({ color: 0x9aa0a8, metalness: .9, roughness: .3 }),
    roboJoint: new THREE.MeshStandardMaterial({ color: 0x24272b, metalness: .9, roughness: .35 }),
    roboEye: new THREE.MeshStandardMaterial({ color: 0xff6a00, emissive: 0xff5a00, emissiveIntensity: 2 }),
  };
  return mats;
}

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

const FINGERS = [ // z position, length scale
  { z: -0.03, s: 1.0 }, { z: -0.0095, s: 1.07 }, { z: 0.0105, s: 1.0 }, { z: 0.029, s: 0.82 },
];

export class Glove {
  constructor(side, robotic = false, armTemplate = null) {
    const M = getMats();
    this.side = side; this.robotic = robotic;
    this.group = new THREE.Group();
    this.inner = new THREE.Group(); this.group.add(this.inner);
    if (side === 'left') this.inner.scale.x = -1;
    const fm = robotic ? M.robo : M.fabric;
    const r = robotic ? 0.0085 : 0.0115;
    // palm
    if (!robotic || !armTemplate) {
      const palm = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.105, 0.088, 2, 2, 2), fm);
      roundBox(palm.geometry, 0.012);
      palm.position.set(0.032, 0.03, 0.0); this.inner.add(palm);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.06, 0.06), M.ring); back.position.set(0.052, 0.035, 0); this.inner.add(back);
    }
    if (!robotic) {
      // cuff, wrist ring and sleeve
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.026, 18), M.ring); ring.position.set(0.028, 0.118, 0); this.inner.add(ring);
      const ringAccent = new THREE.Mesh(new THREE.CylinderGeometry(0.0505, 0.0505, 0.006, 18), M.accent); ringAccent.position.set(0.028, 0.107, 0); this.inner.add(ringAccent);
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.04, 0.05, 16), fm); cuff.position.set(0.03, 0.092, 0); this.inner.add(cuff);
      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.05, 0.22, 16), fm); sleeve.position.set(0.028, 0.237, 0); this.inner.add(sleeve);
      this.wristPanel = new THREE.Group(); this.wristPanel.position.set(0.062, 0.2, 0); this.inner.add(this.wristPanel);
    } else if (armTemplate) {
      const arm = armTemplate.clone(true);
      arm.scale.x = -1; // authored for the left hand; our inner group is right-handed
      this.inner.add(arm);
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.006, 8, 6), M.roboEye); eye.position.set(0.06, 0.06, 0); this.inner.add(eye);
      this.wristPanel = new THREE.Group(); this.wristPanel.position.set(0.075, 0.2, 0); this.inner.add(this.wristPanel);
    }
    // fingers
    this.fingers = [];
    const seg = [0.042, 0.03, 0.025];
    FINGERS.forEach((f, fi) => {
      const joints = [];
      let parent = this.inner;
      const base = new THREE.Group(); base.position.set(0.026, -0.022, f.z); parent.add(base); parent = base;
      for (let k = 0; k < 3; k++) {
        const j = new THREE.Group(); parent.add(j);
        const L = seg[k] * f.s;
        const g = new THREE.CapsuleGeometry(r * (1 - k * 0.08), L - r * 1.2, 3, 8); g.translate(0, -L / 2, 0);
        const m = new THREE.Mesh(g, k === 2 && !robotic ? M.pad : fm); j.add(m);
        if (robotic) { const kn = new THREE.Mesh(new THREE.SphereGeometry(r * 1.15, 8, 6), M.roboJoint); j.add(kn); }
        const next = new THREE.Group(); next.position.set(0, -L, 0); j.add(next);
        joints.push(j); parent = next;
      }
      this.fingers.push(joints);
      if (fi === 0) this.indexTip = parent;
    });
    // thumb
    this.thumbBase = new THREE.Group(); this.thumbBase.position.set(0.02, 0.045, -0.042); this.inner.add(this.thumbBase);
    this.thumbJoints = [];
    let tp = this.thumbBase;
    [0.036, 0.03].forEach((L, k) => {
      const j = new THREE.Group(); tp.add(j);
      const g = new THREE.CapsuleGeometry(r * 1.1, L - r, 3, 8); g.translate(0, -L / 2, 0);
      j.add(new THREE.Mesh(g, k === 1 && !robotic ? M.pad : fm));
      const next = new THREE.Group(); next.position.set(0, -L, 0); j.add(next);
      this.thumbJoints.push(j); tp = next;
    });
    this.qThumbOpen = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), new THREE.Vector3(-0.1, -0.6, -0.8).normalize());
    this.qThumbClosed = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), new THREE.Vector3(-0.6, -0.72, -0.3).normalize());
    this.cur = POSES.open.slice(); this.target = POSES.open.slice();
    this.group.traverse(o => { if (o.isMesh) o.frustumCulled = false; });
    this.apply();
  }
  setTarget(c) { for (let i = 0; i < 5; i++) this.target[i] = c[i]; }
  update(dt) {
    const k = 1 - Math.exp(-22 * dt);
    for (let i = 0; i < 5; i++) this.cur[i] += (this.target[i] - this.cur[i]) * k;
    this.apply();
  }
  apply() {
    const c = this.cur;
    this.thumbBase.quaternion.slerpQuaternions(this.qThumbOpen, this.qThumbClosed, c[0]);
    this.thumbJoints[1].rotation.z = -c[0] * 0.7;
    for (let f = 0; f < 4; f++) {
      const v = c[f + 1], j = this.fingers[f];
      j[0].rotation.z = -v * 1.45; j[1].rotation.z = -v * 1.65; j[2].rotation.z = -v * 1.15;
      j[0].rotation.x = (f - 1.5) * 0.06 * (1 - v); // slight splay when open
    }
  }
  fingertip(out) { return this.indexTip.getWorldPosition(out); }
}

function roundBox(geo, r) {
  // soften box corners for a padded look
  const p = geo.attributes.position; geo.computeBoundingBox(); const b = geo.boundingBox; const c = b.getCenter(new THREE.Vector3()); const h = b.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).sub(c);
    const inner = new THREE.Vector3(Math.max(-h.x + r, Math.min(h.x - r, v.x)), Math.max(-h.y + r, Math.min(h.y - r, v.y)), Math.max(-h.z + r, Math.min(h.z - r, v.z)));
    const d = v.clone().sub(inner); if (d.lengthSq() > 0) d.setLength(r);
    v.copy(inner).add(d).add(c); p.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
}
