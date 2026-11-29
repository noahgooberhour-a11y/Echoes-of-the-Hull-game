// Loads and prepares every model the player supplied
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import * as T from './textures.js';

const BLANK = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAMAAWgmWQ0AAAAASUVORK5CYII=';

export async function loadAssets(onProgress) {
  const manager = new THREE.LoadingManager();
  // the FBX files reference texture PNGs that were not shipped — swap them for a blank pixel
  manager.setURLModifier(url => /\.(png|jpe?g|tga|tif|bmp|dds)$/i.test(url) && !url.startsWith('data:') && true ? BLANK : url);
  const files = ['scifienv.fbx', 'biomech_spider.fbx', 'skeleton.fbx', 'quadblaster.fbx', 'scifi_dagger.obj', 'astronaut.glb', 'robot_arm.glb'];
  // approximate sizes so the bar moves even when the server doesn't send Content-Length
  const SIZE = { 'scifienv.fbx': 7.5e6, 'biomech_spider.fbx': 0.8e6, 'skeleton.fbx': 2.6e6, 'quadblaster.fbx': 1.2e6, 'scifi_dagger.obj': 0.8e6, 'astronaut.glb': 2.5e6, 'robot_arm.glb': 1.2e6 };
  const TOTAL = Object.values(SIZE).reduce((a, b) => a + b, 0);
  const got = {}; let current = '';
  const report = () => { const v = files.reduce((s, f) => s + Math.min(got[f] || 0, SIZE[f]), 0) / TOTAL; onProgress && onProgress(Math.min(0.99, v), current); };
  const load = (Loader, f) => new Promise((res, rej) => new Loader(manager).load('./' + f, res,
    e => { got[f] = e.total ? (e.loaded / e.total) * SIZE[f] : e.loaded; current = f; report(); },
    err => rej(new Error('Could not load ' + f + ' — make sure this file (exact name) is uploaded next to index.html' + (err && err.message ? ' [' + err.message + ']' : '')))))
    .then(r => { got[f] = SIZE[f]; report(); return r; });
  const [env, spider, skel, qb, dagger, astro, arm] = await Promise.all([
    load(FBXLoader, files[0]), load(FBXLoader, files[1]), load(FBXLoader, files[2]), load(FBXLoader, files[3]),
    load(OBJLoader, files[4]), load(GLTFLoader, files[5]), load(GLTFLoader, files[6]),
  ]);
  const A = {};
  const step = (name, fn) => { try { return fn(); } catch (e) { console.error(e); throw new Error('Preparing ' + name + ' failed: ' + (e.message || e)); } };
  onProgress && onProgress(0.99, 'preparing models');
  A.kit = step('scifienv.fbx', () => prepKit(env));
  A.spider = step('biomech_spider.fbx', () => prepSpider(spider));
  A.skeleton = step('skeleton.fbx', () => prepSkeleton(skel));
  A.blaster = step('quadblaster.fbx', () => prepBlaster(qb));
  A.knife = step('scifi_dagger.obj', () => prepKnife(dagger));
  A.astronaut = step('astronaut.glb', () => prepAstronaut(astro.scene));
  A.robotArm = step('robot_arm.glb', () => prepArm(arm.scene));
  onProgress && onProgress(1, 'done');
  return A;
}

// ---------- shared materials ----------
export const MAT = {};
function makeMaterials() {
  if (MAT.hull) return;
  const hull = T.hullPanel(), floor = T.floorGrate();
  MAT.hull = new THREE.MeshStandardMaterial({ map: hull.map, bumpMap: hull.bump, bumpScale: 2.5, metalness: .55, roughness: .62, color: 0xb9c4c7, side: THREE.DoubleSide });
  MAT.hullDark = new THREE.MeshStandardMaterial({ map: hull.map, bumpMap: hull.bump, bumpScale: 2, metalness: .6, roughness: .55, color: 0x6c7478, side: THREE.DoubleSide });
  MAT.hullRust = new THREE.MeshStandardMaterial({ map: hull.map, bumpMap: hull.bump, bumpScale: 2, metalness: .4, roughness: .8, color: 0xa08470, side: THREE.DoubleSide });
  MAT.floor = new THREE.MeshStandardMaterial({ map: floor.map, metalness: .6, roughness: .55, color: 0xc0c8cc, side: THREE.DoubleSide });
  MAT.darkMetal = new THREE.MeshStandardMaterial({ color: 0x24292c, metalness: .8, roughness: .45, side: THREE.DoubleSide });
  MAT.rubber = new THREE.MeshStandardMaterial({ color: 0x0c0d0e, metalness: .1, roughness: .9, side: THREE.DoubleSide });
  MAT.crate = new THREE.MeshStandardMaterial({ map: hull.map, bumpMap: hull.bump, bumpScale: 2, metalness: .45, roughness: .6, color: 0x7f8a62, side: THREE.DoubleSide });
  MAT.crateOrange = new THREE.MeshStandardMaterial({ map: hull.map, bumpMap: hull.bump, bumpScale: 2, metalness: .45, roughness: .6, color: 0xc0743a, side: THREE.DoubleSide });
  MAT.tank = new THREE.MeshStandardMaterial({ map: hull.map, metalness: .75, roughness: .4, color: 0x8c979c, side: THREE.DoubleSide });
  MAT.lightPanel = new THREE.MeshStandardMaterial({ color: 0xdff6ff, emissive: 0xbfeaff, emissiveIntensity: 2.2, roughness: .4 });
  MAT.lightRed = new THREE.MeshStandardMaterial({ color: 0xff3020, emissive: 0xff2010, emissiveIntensity: 2.5 });
  MAT.lightAmber = new THREE.MeshStandardMaterial({ color: 0xffa040, emissive: 0xff8a20, emissiveIntensity: 2.5 });
}

// project UVs in world space (meters) so the procedural textures tile consistently
function boxUV(geo, scale = 0.5) {
  const p = geo.attributes.position, n = geo.attributes.normal;
  if (!n) geo.computeVertexNormals();
  const nn = geo.attributes.normal, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(nn.getX(i)), ay = Math.abs(nn.getY(i)), az = Math.abs(nn.getZ(i));
    let u, v;
    if (ay >= ax && ay >= az) { u = p.getX(i); v = p.getZ(i); } else if (ax >= az) { u = p.getZ(i); v = p.getY(i); } else { u = p.getX(i); v = p.getY(i); }
    uv[i * 2] = u * scale; uv[i * 2 + 1] = v * scale;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

// ---------- environment kit (scifienv.fbx) ----------
const KIT = {
  corridors: [['Cube', 'Cube.002'], ['Cube.006', 'Cylinder.003'], ['Cube.010', 'Cube.009'], ['Cube.012', 'Cube.011'], ['Cube.017', 'Cube.016']],
  floors: ['Cube.050', 'Cube.044', 'Cube.038', 'Cube.034', 'Cube.047', 'Cube.039'],
  crates: [['Cube.028', 'Cube.027'], ['Cube.025', 'Cube.015'], ['Cube.024', 'Cube.023'], ['Cube.022', 'Cube.021'], ['Cube.020', 'Cube.018']],
  tanks: ['Cylinder.025', 'Cylinder.019', 'Cylinder.031', 'Cylinder.033', 'Cylinder.034'],
  rail: ['Cube.053'],
};
function prepKit(root) {
  makeMaterials();
  root.updateMatrixWorld(true);
  const byName = {};
  const key = n => String(n).replace(/[^A-Za-z0-9_]/g, '');
  root.traverse(o => { if (o.isMesh) byName[key(o.name)] = o; });
  const allMeshes = Object.values(byName);
  const matFor = (kind, srcMat) => {
    const name = (srcMat && srcMat.name) || '';
    if (kind === 'floor') return MAT.floor;
    if (kind === 'crate') return Math.random() < .5 ? MAT.crate : MAT.crateOrange;
    if (kind === 'tank') return MAT.tank;
    if (kind === 'rail') return MAT.darkMetal;
    if (/067|069/.test(name)) return MAT.rubber;
    if (srcMat && srcMat.color && srcMat.color.r < 0.1) return MAT.hullDark;
    return MAT.hull;
  };
  const build = (names, kind) => {
    const g = new THREE.Group(); let found = 0;
    names.forEach(n => {
      const m = byName[key(n)]; if (!m) return; found++;
      const geo = m.geometry.clone();
      geo.applyMatrix4(m.matrixWorld);
      geo.scale(0.01, 0.01, 0.01);
      if (!geo.attributes.normal) geo.computeVertexNormals();
      boxUV(geo, kind === 'floor' ? 0.45 : 0.5);
      const mats = Array.isArray(m.material) ? m.material.map(mm => matFor(kind, mm)) : matFor(kind, m.material);
      g.add(new THREE.Mesh(geo, mats));
    });
    if (!found) return null;
    const box = new THREE.Box3().setFromObject(g);
    const c = box.getCenter(new THREE.Vector3());
    g.children.forEach(ch => ch.geometry.translate(-c.x, -box.min.y, -c.z));
    const size = box.getSize(new THREE.Vector3());
    return { group: g, size };
  };
  const kit = { corridors: [], floors: [], crates: [], tanks: [], rail: null };
  KIT.corridors.forEach(p => { const b = build(p, 'corridor'); if (b) kit.corridors.push(b); });
  KIT.floors.forEach(p => { const b = build([p], 'floor'); if (b) kit.floors.push(b); });
  KIT.crates.forEach(p => { const b = build(p, 'crate'); if (b) kit.crates.push(b); });
  KIT.tanks.forEach(p => { const b = build([p], 'tank'); if (b) kit.tanks.push(b); });
  const r = build(KIT.rail, 'rail'); if (r) kit.rail = r;
  // if names changed, fall back to size-classifying every mesh
  if (!kit.corridors.length) {
    allMeshes.forEach(m => {
      const b = build([m.name], 'corridor'); if (!b) return;
      if (b.size.y > 1.6 && Math.min(b.size.x, b.size.z) > 1.5) kit.corridors.push(b);
      else if (b.size.y < 0.2 && b.size.x > 1.5) kit.floors.push(b);
      else if (b.size.y < 1.2) kit.crates.push(b);
    });
  }
  // measure corridor modules with rays: floor height, clearance, inner half width, run axis
  kit.corridors.forEach(c => measureCorridor(c));
  return kit;
}
function measureCorridor(c) {
  const rc = new THREE.Raycaster(); const g = c.group; g.updateMatrixWorld(true);
  const hit = (o, d) => { rc.set(o, d); rc.far = 10; const h = rc.intersectObject(g, true); return h.length ? h[0].distance : null; };
  const mid = new THREE.Vector3(0, c.size.y * 0.5, 0);
  let down = hit(mid, new THREE.Vector3(0, -1, 0)); let up = hit(mid, new THREE.Vector3(0, 1, 0));
  // sample a few points along the length to avoid hitting a single beam
  const floorTop = down != null ? mid.y - down : c.size.y * 0.05;
  const ceil = up != null ? mid.y + up : c.size.y * 0.95;
  const chest = new THREE.Vector3(0, floorTop + Math.min(1.0, (ceil - floorTop) * 0.55), 0);
  const fx = [hit(chest, new THREE.Vector3(1, 0, 0)), hit(chest, new THREE.Vector3(-1, 0, 0))];
  const fz = [hit(chest, new THREE.Vector3(0, 0, 1)), hit(chest, new THREE.Vector3(0, 0, -1))];
  const freeX = Math.min(fx[0] ?? 99, fx[1] ?? 99), freeZ = Math.min(fz[0] ?? 99, fz[1] ?? 99);
  if (freeZ > freeX) {
    // runs along Z: rotate so it runs along X
    g.children.forEach(ch => ch.geometry.rotateY(Math.PI / 2));
    const s = c.size.clone(); c.size.set(s.z, s.y, s.x);
    c.halfWidth = freeX;
  } else c.halfWidth = freeZ;
  if (!isFinite(c.halfWidth) || c.halfWidth > c.size.z * 0.5 || c.halfWidth < 0.3) c.halfWidth = c.size.z * 0.38;
  c.floorTop = floorTop; c.clearance = Math.max(0.8, ceil - floorTop);
  c.length = c.size.x;
}

// ---------- helpers for skinned models ----------
function skinnedBounds(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3(), v = new THREE.Vector3();
  root.traverse(o => {
    if (o.isMesh) {
      const pos = o.geometry.attributes.position, step = Math.max(1, Math.floor(pos.count / 3000));
      for (let i = 0; i < pos.count; i += step) { o.getVertexPosition(i, v); v.applyMatrix4(o.matrixWorld); box.expandByPoint(v); }
    }
  });
  return box;
}
function findBone(root, re) { let b = null; root.traverse(o => { if (!b && o.isBone && re.test(o.name)) b = o; }); return b; }
// wrap the fbx so it faces +Z, stands on y=0 and has a given size
function normalizeCharacter(fbx, forwardFn, targetSize, sizeAxis) {
  fbx.traverse(o => { if (o.isLight || o.isCamera) o.visible = false; });
  const holder = new THREE.Group(); holder.add(fbx);
  holder.updateMatrixWorld(true);
  const fwd = forwardFn(fbx);
  if (fwd) { fwd.y = 0; if (fwd.lengthSq() > 1e-8) { fwd.normalize(); fbx.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.atan2(fwd.x, fwd.z))); } }
  holder.updateMatrixWorld(true);
  let box = skinnedBounds(holder);
  const size = box.getSize(new THREE.Vector3());
  const dim = sizeAxis === 'y' ? size.y : Math.max(size.x, size.z);
  const s = targetSize / Math.max(1e-6, dim);
  fbx.scale.multiplyScalar(s);
  holder.updateMatrixWorld(true);
  box = skinnedBounds(holder);
  const c = box.getCenter(new THREE.Vector3());
  fbx.position.x -= c.x; fbx.position.z -= c.z; fbx.position.y -= box.min.y;
  holder.updateMatrixWorld(true);
  return holder;
}
// precompute bind-space mesh pieces grouped by dominant bone (for limbs / bone explosions)
function splitByBone(mesh, boneFilter) {
  const g = mesh.geometry, pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv;
  const si = g.attributes.skinIndex, sw = g.attributes.skinWeight; if (!si) return [];
  const index = g.index;
  const triCount = index ? index.count / 3 : pos.count / 3;
  const dom = new Int16Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    let bi = 0, bw = -1; for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (w > bw) { bw = w; bi = si.getComponent(i, k); } }
    dom[i] = bi;
  }
  const groups = g.groups.length ? g.groups : [{ start: 0, count: index ? index.count : pos.count, materialIndex: 0 }];
  const buckets = new Map();
  for (const gr of groups) {
    for (let t = gr.start / 3; t < (gr.start + gr.count) / 3; t++) {
      const a = index ? index.getX(t * 3) : t * 3;
      const bone = boneFilter ? boneFilter(dom[a]) : dom[a]; if (bone < 0) continue;
      const key = bone + ':' + gr.materialIndex;
      if (!buckets.has(key)) buckets.set(key, { bone, mat: gr.materialIndex, verts: [] });
      const bk = buckets.get(key);
      for (let k = 0; k < 3; k++) bk.verts.push(index ? index.getX(t * 3 + k) : t * 3 + k);
    }
  }
  const out = [];
  buckets.forEach(b => {
    if (b.verts.length < 9) return;
    const n = b.verts.length, P = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2);
    b.verts.forEach((vi, k) => {
      P[k * 3] = pos.getX(vi); P[k * 3 + 1] = pos.getY(vi); P[k * 3 + 2] = pos.getZ(vi);
      if (nor) { N[k * 3] = nor.getX(vi); N[k * 3 + 1] = nor.getY(vi); N[k * 3 + 2] = nor.getZ(vi); }
      if (uv) { U[k * 2] = uv.getX(vi); U[k * 2 + 1] = uv.getY(vi); }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(N, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(U, 2));
    geo.computeBoundingBox(); const c = geo.boundingBox.getCenter(new THREE.Vector3()); geo.translate(-c.x, -c.y, -c.z);
    out.push({ bone: b.bone, mat: b.mat, geo, center: c });
  });
  return out;
}
// world matrix that places a bind-space piece where its bone currently is
export function pieceMatrix(mesh, boneIndex, center, out = new THREE.Matrix4()) {
  const bone = mesh.skeleton.bones[boneIndex];
  out.copy(mesh.matrixWorld).multiply(mesh.bindMatrixInverse).multiply(bone.matrixWorld).multiply(mesh.skeleton.boneInverses[boneIndex]).multiply(mesh.bindMatrix);
  return out.multiply(new THREE.Matrix4().makeTranslation(center.x, center.y, center.z));
}

// ---------- BioMech spider ----------
function prepSpider(fbx) {
  const skin = T.alienSkin();
  const mat = new THREE.MeshStandardMaterial({ map: skin.map, emissiveMap: skin.emissive, emissive: 0x6dff3a, emissiveIntensity: 0.9, metalness: .35, roughness: .55, color: 0x9a9a90 });
  fbx.traverse(o => { if (o.isMesh) { o.material = Array.isArray(o.material) ? o.material.map(() => mat) : mat; o.frustumCulled = false; o.castShadow = false; } });
  const holder = normalizeCharacter(fbx, root => {
    const fl = findBone(root, /fang.*l/i), fr = findBone(root, /fang.*r/i);
    if (!fl && !fr) return null;
    const p = new THREE.Vector3(); let n = 0;
    [fl, fr].forEach(b => { if (b) { p.add(b.getWorldPosition(new THREE.Vector3())); n++; } });
    p.divideScalar(n);
    const c = skinnedBounds(root).getCenter(new THREE.Vector3());
    return p.sub(c);
  }, 0.62, 'xz');
  // find leg chains
  let main = null; holder.traverse(o => { if (o.isSkinnedMesh && (!main || o.geometry.attributes.position.count > main.geometry.attributes.position.count)) main = o; });
  const chains = [];
  if (main) {
    const bones = main.skeleton.bones;
    const isChain = b => { let n = 0, c = b; while (c) { const kids = c.children.filter(k => k.isBone); if (kids.length > 1) return 0; n++; c = kids[0]; } return n; };
    bones.forEach(b => {
      const parent = b.parent; if (!parent || !parent.isBone) return;
      const sib = parent.children.filter(k => k.isBone).length;
      const len = isChain(b);
      if (sib >= 2 && len >= 4 && !/cont|fang/i.test(b.name)) {
        const names = []; let c = b; while (c) { names.push(c.name); c = c.children.find(k => k.isBone); }
        chains.push({ root: b.name, names });
      }
    });
  }
  // bind-space pieces per chain (for ripped-off legs)
  const legPieces = [];
  if (main) {
    const bones = main.skeleton.bones;
    const boneToChain = new Map(); chains.forEach((ch, ci) => ch.names.forEach(n => { const i = bones.findIndex(b => b.name === n); if (i >= 0) boneToChain.set(i, ci); }));
    const pieces = splitByBone(main, bi => boneToChain.has(bi) ? bi : -1);
    chains.forEach((ch, ci) => { ch.pieces = pieces.filter(p => boneToChain.get(p.bone) === ci); });
  }
  holder.userData = { mainName: main ? main.name : null, chains, mat };
  const center = skinnedBounds(holder).getCenter(new THREE.Vector3());
  return { template: holder, chains, mat, center };
}

// ---------- Skeleton ----------
function prepSkeleton(fbx) {
  const bone = T.boneTex();
  const mBone = new THREE.MeshStandardMaterial({ map: bone.map, color: 0xd8ccb0, roughness: .75, metalness: .05 });
  const mMech = new THREE.MeshStandardMaterial({ color: 0x3a3f44, metalness: .85, roughness: .4 });
  const mMech2 = new THREE.MeshStandardMaterial({ color: 0x5b3a26, metalness: .7, roughness: .5 });
  const mGlow = new THREE.MeshStandardMaterial({ color: 0x9effc8, emissive: 0x52ffb0, emissiveIntensity: 3 });
  const pick = n => /emiss/i.test(n) ? mGlow : /mechanism_2/i.test(n) ? mMech2 : /mechanism/i.test(n) ? mMech : mBone;
  fbx.traverse(o => { if (o.isMesh) { o.material = Array.isArray(o.material) ? o.material.map(m => pick(m.name || '')) : pick(o.material.name || ''); o.frustumCulled = false; } });
  const holder = normalizeCharacter(fbx, root => {
    const foot = findBone(root, /^foot\.?l/i) || findBone(root, /foot/i), toe = findBone(root, /^toe\.?l/i) || findBone(root, /toe/i);
    if (foot && toe) return toe.getWorldPosition(new THREE.Vector3()).sub(foot.getWorldPosition(new THREE.Vector3()));
    return null;
  }, 1.9, 'y');
  let main = null; holder.traverse(o => { if (o.isSkinnedMesh) main = o; });
  const pieces = main ? splitByBone(main, null) : [];
  return { template: holder, pieces, mats: { mBone, mMech, mMech2, mGlow } };
}

// ---------- QuadBlaster (black, scuffed, bright orange coils) ----------
function prepBlaster(fbx) {
  const black = T.scuffedBlack();
  const mBody = new THREE.MeshStandardMaterial({ map: black.map, roughnessMap: black.rough, color: 0xffffff, metalness: .72, roughness: .62 });
  const mCoil = new THREE.MeshStandardMaterial({ color: 0xff8a2a, emissive: 0xff6a00, emissiveIntensity: 2.6, metalness: .3, roughness: .35 });
  const mMuzzle = new THREE.MeshStandardMaterial({ color: 0x2a1a10, emissive: 0xff5a00, emissiveIntensity: 1.2, metalness: .6, roughness: .4 });
  fbx.updateMatrixWorld(true);
  const g = new THREE.Group(); let muzzleC = null;
  fbx.traverse(o => {
    if (!o.isMesh) return;
    const geo = o.geometry.clone().applyMatrix4(o.matrixWorld);
    const srcs = Array.isArray(o.material) ? o.material : [o.material];
    const mats = srcs.map(m => { const n = (m && m.name) || ''; if (/gold|stile/i.test(n)) return mCoil; if (/fire/i.test(n)) return mMuzzle; return mBody; });
    if (srcs.some(m => /fire/i.test((m && m.name) || ''))) { geo.computeBoundingBox(); muzzleC = geo.boundingBox.getCenter(new THREE.Vector3()); }
    g.add(new THREE.Mesh(geo, mats.length === 1 ? mats[0] : mats));
  });
  let box = new THREE.Box3().setFromObject(g);
  const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  const longX = size.x >= size.z;
  // rotate so the muzzle points to -Z
  let rotY = 0;
  if (longX) rotY = (muzzleC ? muzzleC.x < c.x : true) ? -Math.PI / 2 : Math.PI / 2;
  else rotY = (muzzleC ? muzzleC.z < c.z : true) ? 0 : Math.PI;
  const L = longX ? size.x : size.z, s = 0.34 / L;
  const M = new THREE.Matrix4().makeRotationY(rotY).multiply(new THREE.Matrix4().makeScale(s, s, s)).multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z));
  g.children.forEach(m => m.geometry.applyMatrix4(M));
  box = new THREE.Box3().setFromObject(g);
  const H = box.max.y - box.min.y, Lz = box.max.z - box.min.z;
  const grip = new THREE.Vector3(0, box.min.y + 0.45 * H, box.max.z - 0.035 * Lz);
  g.children.forEach(m => m.geometry.translate(-grip.x, -grip.y, -grip.z));
  box.translate(grip.clone().negate());
  let muzzle = new THREE.Vector3(0, muzzleC ? 0 : box.max.y - 0.25 * H, box.min.z);
  if (muzzleC) { const mc = muzzleC.clone().applyMatrix4(M).sub(grip); muzzle.set(mc.x, mc.y, box.min.z); }
  const trigger = new THREE.Vector3(0, box.min.y + 0.69 * H, box.max.z - 0.157 * Lz);
  return { template: g, mats: { mBody, mCoil, mMuzzle }, muzzle, trigger, box, length: Lz, height: H };
}

// ---------- SciFi dagger ----------
function prepKnife(obj) {
  const kt = T.knifeTex();
  const geos = []; obj.updateMatrixWorld(true);
  obj.traverse(o => { if (o.isMesh) geos.push(o.geometry.clone().applyMatrix4(o.matrixWorld)); });
  const geo = geos[0];
  geo.computeBoundingBox();
  let bb = geo.boundingBox, size = bb.getSize(new THREE.Vector3());
  const axis = size.x > size.y && size.x > size.z ? 'x' : size.y > size.z ? 'y' : 'z';
  if (axis === 'x') geo.rotateZ(Math.PI / 2); if (axis === 'z') geo.rotateX(-Math.PI / 2);
  geo.computeBoundingBox(); bb = geo.boundingBox; size = bb.getSize(new THREE.Vector3());
  const pos = geo.attributes.position;
  const width = (lo, hi) => { let mn = 1e9, mx = -1e9; for (let i = 0; i < pos.count; i++) { const t = (pos.getY(i) - bb.min.y) / size.y; if (t >= lo && t < hi) { const z = pos.getZ(i); mn = Math.min(mn, z); mx = Math.max(mx, z); } } return mx - mn; };
  // tip is the thinner end -> make the blade point to +Y
  if (width(0.85, 1.0) > width(0.0, 0.15)) geo.rotateZ(Math.PI);
  geo.computeBoundingBox(); bb = geo.boundingBox; size = bb.getSize(new THREE.Vector3());
  const s = 0.34 / size.y; geo.scale(s, s, s);
  geo.computeBoundingBox(); bb = geo.boundingBox; size = bb.getSize(new THREE.Vector3());
  // handle centre (bottom 25%)
  const hc = new THREE.Vector3(); let n = 0;
  for (let i = 0; i < pos.count; i++) { const t = (pos.getY(i) - bb.min.y) / size.y; if (t > 0.03 && t < 0.25) { hc.x += pos.getX(i); hc.z += pos.getZ(i); n++; } }
  hc.divideScalar(Math.max(1, n)); hc.y = bb.min.y + size.y * 0.14;
  geo.translate(-hc.x, -hc.y, -hc.z);
  geo.computeBoundingBox(); bb = geo.boundingBox;
  // colours: rubber grip, gunmetal guard, steel blade with hazard ring
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) - bb.min.y) / (bb.max.y - bb.min.y);
    let r, g2, b;
    if (t < 0.3) { r = .1; g2 = .105; b = .11; if (t > 0.26) { r = .9; g2 = .42; b = .1; } }
    else if (t < 0.4) { r = .3; g2 = .32; b = .34; }
    else { r = .85; g2 = .88; b = .9; }
    col[i * 3] = r; col[i * 3 + 1] = g2; col[i * 3 + 2] = b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (!geo.attributes.normal) geo.computeVertexNormals();
  if (!geo.attributes.uv) boxUV(geo, 8);
  const mat = new THREE.MeshStandardMaterial({ map: kt.map, vertexColors: true, metalness: .8, roughness: .32 });
  const mesh = new THREE.Mesh(geo, mat);
  const g = new THREE.Group(); g.add(mesh);
  return { template: g, tipY: bb.max.y, buttY: bb.min.y, bladeStart: bb.min.y + (bb.max.y - bb.min.y) * 0.4 };
}

// ---------- Astronaut (rigged offline by our tool) ----------
function prepAstronaut(scene) {
  scene.traverse(o => { if (o.isMesh) { o.frustumCulled = false; if (o.material) { o.material.side = THREE.FrontSide; } } });
  return { template: scene };
}

// ---------- Robot arm (from the .blend) ----------
function prepArm(scene) {
  const rm = T.robotMetal();
  const mArm = new THREE.MeshStandardMaterial({ map: rm.map, metalness: .85, roughness: .38, color: 0xd5d8dc });
  const mJoint = new THREE.MeshStandardMaterial({ color: 0x2c2f33, metalness: .9, roughness: .3 });
  scene.traverse(o => {
    if (o.isMesh) {
      o.material = o.material && o.material.name === 'Robo_Hands' ? mJoint : mArm;
      if (o.geometry && !o.geometry.attributes.uv) boxUV(o.geometry, 6);
    }
  });
  return { template: scene, mArm, mJoint };
}
