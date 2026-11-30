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
  const files = ['scifienv.fbx', 'biomech_spider.fbx', 'skeleton.fbx', 'quadblaster.fbx', 'scifi_dagger.obj', 'astronaut.glb', 'robot_arm.glb', 'hangar.obj', 'plasma_gun.obj'];
  // approximate sizes so the bar moves even when the server doesn't send Content-Length
  const SIZE = { 'hangar.obj': 5.6e6, 'scifienv.fbx': 7.5e6, 'biomech_spider.fbx': 0.8e6, 'skeleton.fbx': 2.6e6, 'quadblaster.fbx': 1.2e6, 'scifi_dagger.obj': 0.8e6, 'astronaut.glb': 2.5e6, 'robot_arm.glb': 1.2e6, 'plasma_gun.obj': 0.93e6 };
  const TOTAL = Object.values(SIZE).reduce((a, b) => a + b, 0);
  const got = {}; let current = '';
  const report = () => { const v = files.reduce((s, f) => s + Math.min(got[f] || 0, SIZE[f]), 0) / TOTAL; onProgress && onProgress(Math.min(0.99, v), current); };
  const load = (Loader, f) => new Promise((res, rej) => new Loader(manager).load('./' + f, res,
    e => { got[f] = e.total ? (e.loaded / e.total) * SIZE[f] : e.loaded; current = f; report(); },
    err => rej(new Error('Could not load ' + f + ' — make sure this file (exact name) is uploaded next to index.html' + (err && err.message ? ' [' + err.message + ']' : '')))))
    .then(r => { got[f] = SIZE[f]; report(); return r; });
  const [env, spider, skel, qb, dagger, astro, arm, hangar, pgun] = await Promise.all([
    load(FBXLoader, files[0]), load(FBXLoader, files[1]), load(FBXLoader, files[2]), load(FBXLoader, files[3]),
    load(OBJLoader, files[4]), load(GLTFLoader, files[5]), load(GLTFLoader, files[6]), load(OBJLoader, files[7]), load(OBJLoader, files[8]),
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
  A.hangar = step('Corridor.obj', () => prepHangar(hangar));
  A.plasmaGun = step('plasma_gun.obj', () => prepPlasmaGun(pgun));
  onProgress && onProgress(1, 'done');
  return A;
}

// ---------- shader enhancements (world-space anti-tiling grime, close-up detail normals, wet fresnel rim) ----------
export function enhance(mat, { grime = false, detail = 0, rim = null } = {}) {
  const key = `enh${grime ? 'g' : ''}${detail}${rim ? 'r' : ''}`;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev(sh, r);
    if (grime) {
      sh.vertexShader = 'varying vec3 vWPos;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vWPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
      sh.fragmentShader = `varying vec3 vWPos;
float h3(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vn(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y), mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z); }
` + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
  { float n = vn(vWPos * 0.35) * 0.65 + vn(vWPos * 1.7) * 0.35;
    diffuseColor.rgb *= 0.78 + 0.42 * n;
    diffuseColor.rgb *= mix(0.5, 1.0, smoothstep(0.0, 0.5, vWPos.y)); }`).replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = clamp(roughnessFactor * (0.85 + 0.3 * vn(vWPos * 0.9)), 0.04, 1.0);`);
    }
    if (detail) {
      sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  #if defined( USE_NORMALMAP_TANGENTSPACE )
  { vec3 dN = texture2D( normalMap, vNormalMapUv * ${detail.toFixed(1)} ).xyz * 2.0 - 1.0; normal = normalize( normal + tbn * vec3( dN.xy * 0.35, 0.0 ) ); }
  #endif`);
    }
    if (rim) {
      sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  { float fr = pow( 1.0 - abs( dot( normalize( vNormal ), normalize( vViewPosition ) ) ), 3.0 ); totalEmissiveRadiance += vec3(${rim.map(v => v.toFixed(2)).join(',')}) * fr; }`);
    }
  };
  mat.customProgramCacheKey = () => key + (prev ? 'p' : '');
  return mat;
}

// ---------- shared materials ----------
export const MAT = {};
function makeMaterials() {
  if (MAT.hull) return;
  const hull = T.hullPanel(), floor = T.floorGrate();
  const hs = { map: hull.map, normalMap: hull.normal, roughnessMap: hull.rough, side: THREE.DoubleSide };
  MAT.hull = new THREE.MeshStandardMaterial({ ...hs, metalness: .72, roughness: .85, color: 0xb2bcbf, envMapIntensity: .9 });
  MAT.hullDark = new THREE.MeshStandardMaterial({ ...hs, metalness: .75, roughness: .8, color: 0x666e72, envMapIntensity: .9 });
  MAT.hullRust = new THREE.MeshStandardMaterial({ ...hs, metalness: .45, roughness: .95, color: 0x9a7a62, envMapIntensity: .6 });
  MAT.floor = new THREE.MeshStandardMaterial({ map: floor.map, normalMap: floor.normal, roughnessMap: floor.rough, metalness: .6, roughness: .75, color: 0xb8c0c4, side: THREE.DoubleSide, envMapIntensity: 1.3 });
  MAT.darkMetal = new THREE.MeshStandardMaterial({ color: 0x24292c, normalMap: hull.normal, metalness: .9, roughness: .38, side: THREE.DoubleSide, envMapIntensity: 1.2 });
  MAT.rubber = new THREE.MeshStandardMaterial({ color: 0x0c0d0e, metalness: .1, roughness: .9, side: THREE.DoubleSide });
  MAT.crate = new THREE.MeshStandardMaterial({ ...hs, metalness: .55, roughness: .8, color: 0x7a845e, envMapIntensity: .8 });
  MAT.crateOrange = new THREE.MeshStandardMaterial({ ...hs, metalness: .55, roughness: .8, color: 0xb86c34, envMapIntensity: .8 });
  MAT.tank = new THREE.MeshStandardMaterial({ map: hull.map, normalMap: hull.normal, metalness: .85, roughness: .32, color: 0x8c979c, side: THREE.DoubleSide, envMapIntensity: 1.4 });
  ['hull', 'hullDark', 'hullRust', 'floor', 'crate', 'crateOrange', 'darkMetal', 'tank'].forEach(k => enhance(MAT[k], { grime: true, detail: k === 'floor' ? 5 : 4 }));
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
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
function measureCorridor(c) {
  // The kit's corridor sections are closed boxes. Measure the interior, then cut a doorway
  // through both end walls (along X) so consecutive sections form one continuous tunnel.
  const rc = new THREE.Raycaster(); const g = c.group; g.updateMatrixWorld(true);
  const hit = (o, d) => { rc.set(o, d); rc.far = 10; const h = rc.intersectObject(g, true); return h.length ? h[0].distance : null; };
  const mid = new THREE.Vector3(0, c.size.y * 0.5, 0);
  const down = hit(mid, new THREE.Vector3(0, -1, 0)), up = hit(mid, new THREE.Vector3(0, 1, 0));
  const floorTop = down != null ? mid.y - down : c.size.y * 0.05;
  const ceil = up != null ? mid.y + up : c.size.y * 0.95;
  const chest = new THREE.Vector3(0, floorTop + Math.min(1.0, (ceil - floorTop) * 0.5), 0);
  const zp = hit(chest, new THREE.Vector3(0, 0, 1)), zn = hit(chest, new THREE.Vector3(0, 0, -1));
  let hw = Math.min(zp ?? c.size.z / 2, zn ?? c.size.z / 2);
  if (!isFinite(hw) || hw < 0.3) hw = c.size.z * 0.4;
  const halfLen = c.size.x / 2, endDepth = 0.32, zCut = hw - 0.04, yLo = floorTop + 0.015, yHi = ceil - 0.015;
  g.children.forEach(mesh => {
    let geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
    const pos = geo.attributes.position, names = Object.keys(geo.attributes);
    const groups = geo.groups.length ? geo.groups : [{ start: 0, count: pos.count, materialIndex: 0 }];
    const keep = []; const newGroups = [];
    for (const gr of groups) {
      const s0 = keep.length;
      for (let t = gr.start; t < gr.start + gr.count; t += 3) {
        let inEnd = true, cx = 0, cy = 0, cz = 0;
        for (let k = 0; k < 3; k++) {
          const x = pos.getX(t + k), y = pos.getY(t + k), z = pos.getZ(t + k); cx += x / 3; cy += y / 3; cz += z / 3;
          if (!(Math.abs(x) > halfLen - endDepth && Math.abs(z) < zCut && y > yLo && y < yHi)) inEnd = false;
        }
        // big end-wall faces: facing along X, centred in the end zone
        if (!inEnd && Math.abs(cx) > halfLen - endDepth && Math.abs(cz) < hw * 1.05 && cy > yLo && cy < yHi + 0.2) {
          _a.fromBufferAttribute(pos, t); _b.fromBufferAttribute(pos, t + 1); _c.fromBufferAttribute(pos, t + 2);
          const n = _b.sub(_a).cross(_c.sub(_a)); const L = n.length();
          if (L > 1e-9 && Math.abs(n.x / L) > 0.7) inEnd = true;
        }
        if (!inEnd) keep.push(t);
      }
      if (keep.length > s0) newGroups.push({ start: s0 * 3, count: (keep.length - s0) * 3, materialIndex: gr.materialIndex });
    }
    const out = new THREE.BufferGeometry();
    for (const n of names) {
      const a = geo.attributes[n], it = a.itemSize, arr = new a.array.constructor(keep.length * 3 * it);
      keep.forEach((t, i) => { for (let k = 0; k < 3; k++) for (let j = 0; j < it; j++) arr[(i * 3 + k) * it + j] = a.array[(t + k) * it + j]; });
      out.setAttribute(n, new THREE.BufferAttribute(arr, it));
    }
    newGroups.forEach(gr => out.addGroup(gr.start, gr.count, gr.materialIndex));
    mesh.geometry = out;
  });
  c.halfWidth = hw; c.floorTop = floorTop; c.clearance = Math.max(0.8, ceil - floorTop); c.length = c.size.x;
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
  const mat = new THREE.MeshPhysicalMaterial({ map: skin.map, normalMap: skin.normal, normalScale: new THREE.Vector2(1.2, 1.2), emissiveMap: skin.emissive, emissive: 0x6dff3a, emissiveIntensity: 1.0, metalness: .25, roughness: .42, clearcoat: .8, clearcoatRoughness: .25, color: 0xa4a898, envMapIntensity: 1.1, specularIntensity: .45, sheen: .5, sheenColor: new THREE.Color(0x40ffb0), sheenRoughness: .4 });
  enhance(mat, { detail: 6, rim: [0.06, 0.4, 0.28] });
  fbx.traverse(o => { if (o.isMesh) { o.material = Array.isArray(o.material) ? o.material.map(() => mat) : mat; o.frustumCulled = false; o.castShadow = true; } });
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
  const mBone = enhance(new THREE.MeshStandardMaterial({ map: bone.map, normalMap: bone.normal, color: 0xd8c9a4, roughness: .6, metalness: .0, envMapIntensity: .45 }), { detail: 5 });
  const rs = T.rustySteel();
  const mMech = new THREE.MeshStandardMaterial({ map: rs.map, roughnessMap: rs.rough, normalMap: rs.normal, color: 0xffffff, metalness: .92, roughness: .45, envMapIntensity: 1.6 });
  const mMech2 = new THREE.MeshStandardMaterial({ map: rs.map, roughnessMap: rs.rough, normalMap: rs.normal, color: 0xb08870, metalness: .8, roughness: .55, envMapIntensity: 1.3 });
  const mGlow = new THREE.MeshStandardMaterial({ color: 0x9effc8, emissive: 0x52ffb0, emissiveIntensity: 3 });
  const pick = n => /emiss/i.test(n) ? mGlow : /mechanism_2/i.test(n) ? mMech2 : /mechanism/i.test(n) ? mMech : mBone;
  fbx.traverse(o => { if (o.isMesh) { o.material = Array.isArray(o.material) ? o.material.map(m => pick(m.name || '')) : pick(o.material.name || ''); o.frustumCulled = false; o.castShadow = true; } });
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
  const mBody = enhance(new THREE.MeshStandardMaterial({ map: black.map, roughnessMap: black.rough, normalMap: black.normal, color: 0xffffff, metalness: .78, roughness: .6, envMapIntensity: 1.3 }), { detail: 6 });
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
  // split into grip / guard / blade material groups
  geo.computeVertexNormals();
  if (!geo.attributes.uv) boxUV(geo, 8);
  const H = bb.max.y - bb.min.y, tri = pos.count / 3, order = [[], [], []];
  for (let t = 0; t < tri; t++) {
    const yc = (pos.getY(t * 3) + pos.getY(t * 3 + 1) + pos.getY(t * 3 + 2)) / 3, f = (yc - bb.min.y) / H;
    order[f < 0.3 ? 0 : f < 0.4 ? 1 : 2].push(t);
  }
  const ng = new THREE.BufferGeometry();
  for (const n of Object.keys(geo.attributes)) {
    const at = geo.attributes[n], it = at.itemSize, arr = new Float32Array(pos.count * it); let w = 0;
    for (const lst of order) for (const t of lst) for (let k = 0; k < 3; k++) for (let j = 0; j < it; j++) arr[w++] = at.array[(t * 3 + k) * it + j];
    ng.setAttribute(n, new THREE.BufferAttribute(arr, it));
  }
  let st = 0; order.forEach((l, i) => { ng.addGroup(st * 3, l.length * 3, i); st += l.length; });
  const kt = T.knifeTextures();
  const mGrip = new THREE.MeshStandardMaterial({ map: kt.grip, normalMap: kt.gripN, color: 0xffffff, metalness: .35, roughness: .7, envMapIntensity: .6 });
  const mGuard = new THREE.MeshStandardMaterial({ map: kt.guard, color: 0xffffff, metalness: .9, roughness: .3, envMapIntensity: 1.2 });
  const bladeMat = new THREE.MeshStandardMaterial({ map: kt.blade, emissiveMap: kt.bladeE, emissive: 0x39ff6a, emissiveIntensity: 2.2, color: 0x9fffb8, metalness: .6, roughness: .18, envMapIntensity: 1.4 });
  const mesh = new THREE.Mesh(ng, [mGrip, mGuard, bladeMat]); mesh.castShadow = true;
  const g = new THREE.Group(); g.add(mesh);
  g.userData.bladeMat = bladeMat;
  return { template: g, bladeMat, tipY: bb.max.y, buttY: bb.min.y, bladeStart: bb.min.y + (bb.max.y - bb.min.y) * 0.4 };
}

// ---------- Astronaut (rigged offline by our tool) ----------
function prepAstronaut(scene) {
  scene.traverse(o => { if (o.isMesh) { o.frustumCulled = false; o.castShadow = true; if (o.material) { o.material.side = THREE.FrontSide; o.material.envMapIntensity = .7; } } });
  return { template: scene };
}

// ---------- Hangar corridor (Corridor.obj): the spawn hall ----------
function prepHangar(obj) {
  makeMaterials();
  const pick = n => /light/i.test(n) ? MAT.lightPanel : /^material$/i.test(n) ? MAT.lightAmber : /paving/i.test(n) ? MAT.floor : /metal2|plates/i.test(n) ? MAT.hullDark : /metall3/i.test(n) ? MAT.hullRust : MAT.hull;
  const g = new THREE.Group();
  obj.updateMatrixWorld(true);
  obj.traverse(o => {
    if (!o.isMesh) return;
    const geo = o.geometry.clone().applyMatrix4(o.matrixWorld);
    if (!geo.attributes.normal) geo.computeVertexNormals();
    boxUV(geo, 0.45);
    const mats = Array.isArray(o.material) ? o.material.map(m => pick(m.name || '')) : pick(o.material.name || '');
    const m = new THREE.Mesh(geo, mats); m.receiveShadow = true; g.add(m);
  });
  const box = new THREE.Box3().setFromObject(g);
  return { group: g, box };
}

// ---------- Robot arm (from the .blend) ----------
function prepArm(scene) {
  const rm = T.robotMetal();
  const mArm = enhance(new THREE.MeshStandardMaterial({ map: rm.map, normalMap: rm.normal, metalness: .85, roughness: .34, color: 0xd5d8dc, envMapIntensity: 1.3 }), { detail: 6 });
  const mJoint = new THREE.MeshStandardMaterial({ color: 0x2c2f33, metalness: .9, roughness: .3, envMapIntensity: 1.2 });
  scene.traverse(o => {
    if (o.isMesh) {
      o.material = o.material && o.material.name === 'Robo_Hands' ? mJoint : mArm; o.castShadow = true;
      if (o.geometry && !o.geometry.attributes.uv) boxUV(o.geometry, 6);
    }
  });
  return { template: scene, full: scene, mArm, mJoint };
}

// Plasma_Gun.obj: barrel along -X, grip at +X, up +Y (Blender units). Bake into the weapon frame:
// barrel -Z, up +Y, origin at the pistol-grip fist centre, ~0.53 m long.
export function prepPlasmaGun(obj) {
  const S = 0.058, fist = new THREE.Vector3(3.8, 0.5, 0);
  const out = {};
  obj.traverse(o => {
    if (!o.isMesh) return;
    const g = o.geometry.clone();
    g.translate(-fist.x, -fist.y, -fist.z); g.rotateY(-Math.PI / 2); g.scale(S, S, S);
    if (!g.attributes.normal) g.computeVertexNormals();
    g.computeBoundingBox(); g.computeBoundingSphere();
    const n = o.name || '';
    if (n.includes('000')) out.drum = g; else if (n.includes('002')) out.trigger = g; else out.body = g;
  });
  if (!out.body) throw new Error('gun body mesh missing');
  return out;
}
