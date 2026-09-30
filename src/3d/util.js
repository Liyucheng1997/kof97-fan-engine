// util.js —— 3D 几何 / 程序纹理 / 材质工具
// 单位约定：1 世界单位 = 2D 引擎里的 1 像素（≈2cm），角色身高约 90。
import * as THREE from 'three';

export const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const smooth = t => t * t * (3 - 2 * t);

// ─────────────── 几何 ───────────────

// 计算法线并把缝合线 / 极点上重合的顶点法线合并，避免车削体出现接缝
export function smoothNormals(geo) {
  geo.computeVertexNormals();
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  const map = new Map();
  for (let i = 0; i < pos.count; i++) {
    const k = `${Math.round(pos.getX(i) * 500)},${Math.round(pos.getY(i) * 500)},${Math.round(pos.getZ(i) * 500)}`;
    let e = map.get(k);
    if (!e) { e = [0, 0, 0, []]; map.set(k, e); }
    e[0] += nor.getX(i); e[1] += nor.getY(i); e[2] += nor.getZ(i); e[3].push(i);
  }
  for (const e of map.values()) {
    if (e[3].length < 2) continue;
    const l = Math.hypot(e[0], e[1], e[2]) || 1;
    for (const i of e[3]) nor.setXYZ(i, e[0] / l, e[1] / l, e[2] / l);
  }
  nor.needsUpdate = true;
  return geo;
}

// 车削体：ctrl = [[t, r], ...]，t∈[0,1] 沿 +Y，r 为半径。
// sx 缩放前后（+X=前方），sz 缩放左右（+Z=侧向）。offX(t, x, z) 可做肌肉 / 臀部这类非对称隆起。
export function lathe(ctrl, o = {}) {
  const { len = 1, sx = 1, sz = 1, segs = 20, n = 24, offX = null, offZ = null,
          phiStart = 0, phiLength = Math.PI * 2, y0 = 0 } = o;
  const curve = new THREE.SplineCurve(ctrl.map(([t, r]) => new THREE.Vector2(r, t)));
  const pts = curve.getPoints(n).map(p => new THREE.Vector2(Math.max(0.001, p.x), p.y * len + y0));
  const g = new THREE.LatheGeometry(pts, segs, phiStart, phiLength);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i) * sx, y = pos.getY(i), z = pos.getZ(i) * sz;
    const t = (y - y0) / len;
    if (offX) x += offX(t, x, z);
    if (offZ) z += offZ(t, x, z);
    pos.setXYZ(i, x, y, z);
  }
  return smoothNormals(g);
}

// 超椭球（圆角方块 / 鞋 / 拳头）；e 越小越方
export function blob(rx, ry, rz, e = 0.6, ws = 18, hs = 14, warp = null) {
  const g = new THREE.SphereGeometry(1, ws, hs);
  const p = g.attributes.position;
  const f = c => Math.sign(c) * Math.pow(Math.abs(c), e);
  for (let i = 0; i < p.count; i++) {
    let x = f(p.getX(i)), y = f(p.getY(i)), z = f(p.getZ(i));
    if (warp) [x, y, z] = warp(x, y, z);
    p.setXYZ(i, x * rx, y * ry, z * rz);
  }
  return smoothNormals(g);
}

// 胶囊段（沿 +Y，从 0 到 len）
export function capsule(r0, r1, len, segs = 14) {
  return lathe([[-r0 / len, 0], [-r0 / len * .7, r0 * .72], [0, r0], [1, r1], [1 + r1 / len * .7, r1 * .72], [1 + r1 / len, 0]],
               { len, segs, n: 16 });
}

// 合并若干已变换好的几何体（都转为非索引后拼接）
export function merge(list) {
  const geos = list.map(g => g.index ? g.toNonIndexed() : g);
  let count = 0;
  for (const g of geos) count += g.attributes.position.count;
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), uv = new Float32Array(count * 2);
  let o = 0;
  for (const g of geos) {
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

// 把几何体沿 +Y 的轴对准 dir，放到 at
const _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _up = new THREE.Vector3(0, 1, 0);
export function placeGeo(g, at, dir, roll = 0, scale = null) {
  _q.setFromUnitVectors(_up, dir.clone().normalize());
  if (roll) _q.multiply(new THREE.Quaternion().setFromAxisAngle(_up, roll));
  _m.compose(at, _q, scale || new THREE.Vector3(1, 1, 1));
  return g.applyMatrix4(_m);
}

// ─────────────── 骨骼摆放 ───────────────
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _M = new THREE.Matrix4();

// 让 obj 的 +Y 从 A 指向 B，+X 尽量对准 fwd（前方 / 肌肉面）
export function orientSeg(obj, A, B, fwd, rest = 0) {
  _y.subVectors(B, A);
  const L = _y.length() || 1e-4;
  _y.divideScalar(L);
  _x.copy(fwd).addScaledVector(_y, -fwd.dot(_y));
  if (_x.lengthSq() < 1e-8) _x.set(_y.y, -_y.x, 0).addScaledVector(_y, 0);
  _x.normalize();
  _z.crossVectors(_x, _y);
  _M.makeBasis(_x, _y, _z);
  obj.quaternion.setFromRotationMatrix(_M);
  obj.position.copy(A);
  if (rest) obj.scale.set(1, L / rest, 1);
  return L;
}

// +Y = up，+X = fwd（正交化）
export function orientFrame(obj, pos, up, fwd) {
  _y.copy(up).normalize();
  _x.copy(fwd).addScaledVector(_y, -fwd.dot(_y));
  if (_x.lengthSq() < 1e-8) _x.set(_y.y, -_y.x, 0);
  _x.normalize();
  _z.crossVectors(_x, _y);
  _M.makeBasis(_x, _y, _z);
  obj.quaternion.setFromRotationMatrix(_M);
  obj.position.copy(pos);
}

// 两骨 IK：A 为根，T 为目标，pole 决定弯曲方向。结果写入 mid / end，返回弯曲方向 bend
const _d = new THREE.Vector3(), _p = new THREE.Vector3();
export function ik2(A, T, L1, L2, pole, mid, end, bend) {
  _d.subVectors(T, A);
  let dist = _d.length() || 1e-4;
  _d.divideScalar(dist);
  dist = clamp(dist, Math.abs(L1 - L2) + .05, L1 + L2 - .02);
  const ca = clamp((L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist), -1, 1);
  const a = Math.acos(ca);
  _p.subVectors(pole, A);
  bend.copy(_p).addScaledVector(_d, -_p.dot(_d));
  if (bend.lengthSq() < 1e-6) bend.set(_d.y, -_d.x, 0);
  bend.normalize();
  mid.copy(A).addScaledVector(_d, Math.cos(a) * L1).addScaledVector(bend, Math.sin(a) * L1);
  end.copy(A).addScaledVector(_d, dist);
  return bend;
}

// ─────────────── 程序纹理 ───────────────
function rng(seed) {
  return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

// 可平铺值噪声
function tileNoise(N, cells, r) {
  const g = Array.from({ length: cells * cells }, r);
  const at = (x, y) => g[((y + cells) % cells) * cells + ((x + cells) % cells)];
  const out = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const fx = x / N * cells, fy = y / N * cells;
    const ix = Math.floor(fx), iy = Math.floor(fy);
    const tx = smooth(fx - ix), ty = smooth(fy - iy);
    const a = at(ix, iy), b = at(ix + 1, iy), c = at(ix, iy + 1), d = at(ix + 1, iy + 1);
    out[y * N + x] = (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
  }
  return out;
}

const texCache = new Map();

// 高度场 → 法线贴图
export function normalTex(kind, repX = 4, repY = 4) {
  const key = `${kind}:${repX}:${repY}`;
  if (texCache.has(key)) return texCache.get(key);
  const N = 128, r = rng(kind.length * 991 + 7);
  const h = new Float32Array(N * N);
  const n1 = tileNoise(N, 16, r), n2 = tileNoise(N, 32, r), n3 = tileNoise(N, 64, r);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x;
    let v = 0;
    switch (kind) {
      case 'weave': v = .5 * Math.sin(x / N * Math.PI * 64) * Math.sin(y / N * Math.PI * 64) + n2[i] * .6 + n3[i] * .4; break;
      case 'twill': v = Math.sin((x + y) / N * Math.PI * 48) * .7 + Math.sin(y / N * Math.PI * 96) * .2 + n3[i] * .6; break;
      case 'hair': v = n3[((y >> 3) * N + x) % (N * N)] * 1.4 + Math.sin(x / N * Math.PI * 40 + n1[i] * 6) * .6; break;
      case 'leather': v = n1[i] * .5 + n2[i] * .8 + Math.pow(n3[i], 3) * 1.2; break;
      case 'skin': v = n2[i] * .3 + n3[i] * .5; break;
      case 'stone': v = n1[i] * 1.2 + n2[i] * .8 + n3[i] * .4; break;
      case 'wood': v = Math.sin(y / N * Math.PI * 6 + n1[i] * 5) * .6 + n3[i] * .4 + (x % 32 < 1 ? -2 : 0); break;
      default: v = n2[i] + n3[i] * .5;
    }
    h[i] = v;
  }
  const c = document.createElement('canvas'); c.width = c.height = N;
  const ctx = c.getContext('2d'), img = ctx.createImageData(N, N);
  const s = kind === 'hair' ? 2.2 : kind === 'stone' ? 3 : 1.6;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = (h[y * N + (x + 1) % N] - h[y * N + (x - 1 + N) % N]) * s;
    const dy = (h[((y + 1) % N) * N + x] - h[((y - 1 + N) % N) * N + x]) * s;
    const l = Math.hypot(dx, dy, 1);
    const o = (y * N + x) * 4;
    img.data[o] = (-dx / l * .5 + .5) * 255; img.data[o + 1] = (dy / l * .5 + .5) * 255; img.data[o + 2] = (1 / l * .5 + .5) * 255; img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repX, repY);
  t.colorSpace = THREE.NoColorSpace;
  texCache.set(key, t);
  return t;
}

// 画布纹理（带缓存）
export function canvasTex(key, w, h, draw, srgb = true) {
  if (texCache.has(key)) return texCache.get(key);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  texCache.set(key, t);
  return t;
}

// 径向发光贴图（用于灯光光晕）
export function glowTex() {
  return canvasTex('glow', 64, 64, (g, w) => {
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(.25, 'rgba(255,255,255,.55)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, w, w);
  });
}
