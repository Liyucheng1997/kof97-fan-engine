// character.js —— 程序化 3D 格斗家：建模 + 骨骼解算
//
// 动画数据仍然来自 2D 引擎的 11 关节姿势库（pose.js），所以 3D 模型的出拳位置与判定框严格对齐。
// 3D 端在这之上做了：
//   · 固定骨长的两骨 IK（手臂 / 腿），脚掌落地、手按姿势到达
//   · 躯干扭转：出拳时肩膀带动胸廓旋转，骨盆跟随一半
//   · 惯性混合：状态切换时的姿势跳变在 ~5 帧内平滑吸收，连续动作零延迟
//   · 受击后仰弹簧、呼吸、头部看向对手
//   · 次级运动：京的头带尾、特瑞的马尾用 Verlet 链模拟
import * as THREE from 'three';
import { PALETTES } from '../render.js';
import { ANIM, POSE } from '../pose.js';
import { newPose, copyPose, sampleEased, JOINTS } from './anim.js';
import { lathe, blob, capsule, merge, placeGeo, orientSeg, orientFrame, ik2, normalTex, canvasTex, V3, clamp } from './util.js';

const bump = (t, c, w) => Math.exp(-(((t - c) / w) ** 2));

const STYLE = {
  kyo:   { build: 1.0, leg: 1.0, yaw: .5, top: 'gakuran', legs: 'slacks', shoe: 'loafer', glove: 'fingerless', hair: 'kyo', headband: true, eye: '#3a2214', brow: .22 },
  iori:  { build: .93, leg: 1.03, yaw: .4, top: 'iori', legs: 'iori', shoe: 'boot', glove: null, hair: 'iori', strap: true, eye: '#5a1418', brow: .34 },
  terry: { build: 1.13, leg: 1.0, yaw: .56, top: 'vest', legs: 'jeans', shoe: 'sneaker', glove: 'fingerless', hair: 'terry', cap: true, ponytail: true, eye: '#2c4f7c', brow: .12 },
};

// 各角色待机架势（覆盖动画里的手脚；drop = 降低重心）
const STANCE = {
  kyo:   { eF: [15, 62], hF: [22, 73], eB: [-12, 55], hB: [-3, 61], ftF: [19, 0], ftB: [-17, 0], drop: 3.5 },
  iori:  { hip: [-2, 42], chest: [7, 62], head: [13, 78], eF: [20, 50], hF: [27, 37], eB: [-12, 50], hB: [-18, 39], ftF: [21, 0], ftB: [-19, 0], drop: 1 },
  terry: { eF: [15, 61], hF: [19, 75], eB: [-10, 57], hB: [-2, 69], ftF: [18, 0], ftB: [-18, 0], drop: 4 },
};

const LOOPS = new Set(['idle', 'walkf', 'walkb', 'run']);

// ───────────── 头部雕刻 ─────────────
function sculptHead(x, y, z) {
  let s = 1;
  if (y < 0) s = 1 - .3 * Math.pow(-y, 1.35);               // 下颌收窄
  z *= s;
  if (y < -.1 && x < 0) x *= 1 - .45 * Math.min(1, -y);     // 后颈内收
  if (y < -.55 && x > 0) x += .1 * (-y - .55);              // 下巴前突
  if (x < 0 && y > -.25) x *= 1.1;                           // 后脑勺
  if (x > .55) x = .55 + (x - .55) * .55;                    // 脸部平面
  if (x > .35 && y > .08 && y < .32) x += .04;               // 眉弓
  if (Math.abs(z) > .6 && y < .1 && y > -.5 && x > 0) z *= 1.04; // 颧骨
  return [x, y, z];
}
const HEAD_R = [5.15, 6.1, 4.55];

function headGeo() {
  const g = new THREE.SphereGeometry(1, 40, 30);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = sculptHead(p.getX(i), p.getY(i), p.getZ(i));
    p.setXYZ(i, x * HEAD_R[0], y * HEAD_R[1], z * HEAD_R[2]);
  }
  return g;
}

function rng(seed) {
  return () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
}

// 头皮上的点：theta 为离头顶的极角，phi 为方位角（0=正前）
function scalp(theta, phi, k = 1.04, tilt = 0) {
  let x = Math.sin(theta) * Math.cos(phi), y = Math.cos(theta), z = Math.sin(theta) * Math.sin(phi);
  const c = Math.cos(tilt), s = Math.sin(tilt);
  [x, y] = [x * c - y * s, x * s + y * c];
  [x, y, z] = sculptHead(x, y, z);
  return V3(x * HEAD_R[0] * k, y * HEAD_R[1] * k, z * HEAD_R[2] * k);
}

function spike(at, dir, len, r, bendDir = null) {
  const g = new THREE.ConeGeometry(r, len, 7, 3);
  g.translate(0, len / 2, 0);
  if (bendDir) {        // 发梢弯曲
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const t = p.getY(i) / len;
      p.setX(i, p.getX(i) + bendDir * t * t * len * .35);
    }
  }
  g.computeVertexNormals();
  return placeGeo(g, at, dir);
}

// ───────────── 次级运动链 ─────────────
class Chain {
  constructor(n, len, makeMesh, parent) {
    this.n = n; this.len = len;
    this.p = []; this.q = [];
    for (let i = 0; i <= n; i++) { this.p.push(V3()); this.q.push(V3()); }
    this.meshes = [];
    for (let i = 0; i < n; i++) { const m = makeMesh(i); parent.add(m); this.meshes.push(m); }
    this.ready = false;
  }
  update(anchor, rest, dt, o = {}) {
    const { grav = .22, stiff = .12, damp = .86, wind = 0, t = 0, side = V3(0, 0, 1) } = o;
    if (!this.ready || this.p[0].distanceTo(anchor) > 40) {
      for (let i = 0; i <= this.n; i++) { this.p[i].copy(anchor).addScaledVector(rest, this.len * i); this.q[i].copy(this.p[i]); }
      this.ready = true;
    }
    const steps = clamp(Math.round(dt * 60), 1, 4);
    const tmp = V3(), tgt = V3();
    for (let s = 0; s < steps; s++) {
      this.p[0].copy(anchor); this.q[0].copy(anchor);
      for (let i = 1; i <= this.n; i++) {
        const p = this.p[i], q = this.q[i];
        tmp.subVectors(p, q).multiplyScalar(damp);
        q.copy(p);
        p.add(tmp); p.y -= grav;
        if (wind) p.z += Math.sin(t * 9 + i * 1.3) * wind * i / this.n;
        tgt.copy(this.p[i - 1]).addScaledVector(rest, this.len);
        p.lerp(tgt, stiff);
      }
      for (let it = 0; it < 2; it++) for (let i = 1; i <= this.n; i++) {
        tmp.subVectors(this.p[i], this.p[i - 1]);
        const l = tmp.length() || 1e-4;
        this.p[i].copy(this.p[i - 1]).addScaledVector(tmp, this.len / l);
      }
    }
    for (let i = 0; i < this.n; i++) orientSeg(this.meshes[i], this.p[i], this.p[i + 1], side);
  }
  dispose() { for (const m of this.meshes) m.removeFromParent(); }
}

// ═══════════════════════════ 角色 ═══════════════════════════
export class Character3D {
  constructor(charId, paletteName) {
    this.id = charId;
    this.S = STYLE[charId] || STYLE.kyo;
    this.P = PALETTES[paletteName] || PALETTES[charId] || PALETTES.kyo;
    this.alt = paletteName !== charId;
    this.root = new THREE.Group();     // 骨骼空间（+X 朝向对手，+Z 朝向镜头），scale.x = facing
    this.world = new THREE.Group();    // 世界空间的次级运动
    this.mats = [];
    this.parts = {};
    this.chains = [];
    this.pose = newPose(); this.tgt = newPose(); this.prev = null; this.off = newPose();
    this.recoil = 0; this.recoilV = 0; this.lastFlash = 0;
    this.jw = {}; for (const k of ['handF', 'handB', 'footF', 'footB', 'head', 'chest', 'hip']) this.jw[k] = V3();
    this.build();
    this.root.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    this.world.traverse(o => { if (o.isMesh) { o.castShadow = true; } });
  }

  // ───────── 材质 ─────────
  mat(type, color, o = {}) {
    const c = new THREE.Color(color);
    let m;
    const ns = (k, v) => new THREE.Vector2(v, v);
    switch (type) {
      case 'skin':
        m = new THREE.MeshPhysicalMaterial({ color: c, roughness: .5, sheen: .4, sheenRoughness: .5,
          sheenColor: c.clone().lerp(new THREE.Color('#ff8f70'), .55), normalMap: normalTex('skin', 3, 3), normalScale: ns(0, .12),
          emissive: new THREE.Color(color).multiplyScalar(.035) });
        break;
      case 'hair':
        m = new THREE.MeshPhysicalMaterial({ color: c, roughness: .42, sheen: .6, sheenRoughness: .35, sheenColor: c.clone().lerp(new THREE.Color('#ffffff'), .35),
          normalMap: normalTex('hair', 6, 2), normalScale: ns(0, .9) });
        break;
      case 'cloth':
        m = new THREE.MeshStandardMaterial({ color: c, roughness: o.rough ?? .86,
          normalMap: normalTex(o.pattern || 'weave', o.rep || 6, o.rep || 6), normalScale: ns(0, o.ns ?? .45) });
        break;
      case 'leather':
        m = new THREE.MeshStandardMaterial({ color: c, roughness: o.rough ?? .34, normalMap: normalTex('leather', 3, 3), normalScale: ns(0, .35) });
        break;
      case 'metal': m = new THREE.MeshStandardMaterial({ color: c, roughness: .25, metalness: 1 }); break;
      case 'gloss': m = new THREE.MeshStandardMaterial({ color: c, roughness: .08 }); break;
      default: m = new THREE.MeshStandardMaterial({ color: c, roughness: o.rough ?? .6 });
    }
    if (o.side) m.side = THREE.DoubleSide;
    if (o.map) { m.map = o.map; m.transparent = !!o.transparent; m.alphaTest = o.alphaTest || 0; }
    m.userData.base = m.emissive.clone();
    this.mats.push(m);
    return m;
  }

  add(parent, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
    parent.add(m);
    return m;
  }

  group(name) { const g = new THREE.Group(); g.name = name; this.root.add(g); this.parts[name] = g; return g; }

  // ───────── 建模 ─────────
  build() {
    const S = this.S, P = this.P, b = S.build, sb = Math.sqrt(b);
    const D = this.D = { SW: 9.3 * sb, HW: 4.9 * sb, UA: 14, FA: 12.4, TH: 23.6 * S.leg, SH: 22.2 * S.leg, ANK: 2.6, TORSO: 21, NECK: 8.2 };
    const M = this.M = {
      skin: this.mat('skin', P.skin),
      hair: this.mat('hair', P.hair),
      shirt: this.mat('cloth', P.shirt, { rough: .9, ns: .35 }),
      coat: this.mat('cloth', P.coat, { rough: S.top === 'vest' ? .82 : .7, ns: .5, rep: 8, side: true }),
      pants: S.legs === 'jeans' ? this.mat('cloth', P.pants, { pattern: 'twill', rep: 10, ns: .8, rough: .92 }) : this.mat('cloth', P.pants, { rough: .8, rep: 8 }),
      shoe: S.shoe === 'sneaker' ? this.mat('cloth', P.shoe, { rough: .7, ns: .3 }) : this.mat('leather', P.shoe),
      sole: this.mat('flat', S.shoe === 'sneaker' ? '#e9e6de' : '#17130f', { rough: .8 }),
      glove: this.mat('leather', S.glove ? (this.id === 'terry' ? (this.alt ? '#2a2f3a' : '#3a2620') : P.glove) : P.skin, { rough: .42 }),
      belt: this.mat('leather', this.id === 'terry' ? '#5a3a22' : '#141318', { rough: .3 }),
      trim: this.mat('cloth', P.trim, { rough: .7 }),
      eyeW: this.mat('gloss', '#f3efe8'),
      iris: this.mat('gloss', S.eye),
      brow: this.mat('hair', P.hair),
      lip: this.mat('skin', new THREE.Color(P.skinD).lerp(new THREE.Color('#9a4a44'), .35).getStyle()),
      metal: this.mat('metal', '#d8b060'),
    };

    // —— 骨盆（原点 = 胯部中心）——
    const pelvis = this.group('pelvis');
    this.add(pelvis, lathe([[0, 2.4], [.12, 5.3], [.42, 7.1 * b], [.72, 6.8 * b], [1, 6.4 * b]],
      { len: 17, y0: -9, sx: .74, offX: (t, x, z) => x < 0 ? -1.3 * b * bump(t, .4, .18) * Math.exp(-(((Math.abs(z) - 2.8) / 2.6) ** 2)) : 0 }), M.pants);
    this.add(pelvis, lathe([[0, 6.75 * b], [1, 6.75 * b]], { len: 2.2, y0: 4.6, sx: .77, n: 4 }), M.belt);
    this.add(pelvis, blob(.5, 1.1, 1.5, .5), M.metal, 5.05 * b * .77, 5.7, 0);   // 皮带扣

    // —— 躯干（原点 = 腰）——
    const torso = this.group('torso');
    const TL = D.TORSO + D.NECK - 5;
    this.TL = TL;
    const tctrl = [[0, 6.2 * b], [.3, 7.1 * b], [.6, 8.4 * b], [.8, 9.1 * b], [.92, 7.7 * b], [1, 3.4]];
    const pecs = (t, x, z) => x > 0 ? .9 * b * bump(t, .66, .15) * Math.exp(-(((Math.abs(z) - 3.8) / 3) ** 2)) : -.5 * bump(t, .74, .16);
    this.add(torso, lathe(tctrl, { len: TL, sx: .64, offX: pecs }), S.top === 'iori' || S.top === 'gakuran' || S.top === 'vest' ? M.shirt : M.skin);

    if (S.top === 'gakuran') this.buildGakuran(torso, pelvis, b, TL);
    if (S.top === 'iori') this.buildIoriJacket(torso, pelvis, b, TL);
    if (S.top === 'vest') this.buildVest(torso, pelvis, b, TL);

    // —— 脖子 ——
    const neck = this.group('neck');
    this.add(neck, lathe([[-.1, 2.6], [.4, 2.6 * sb], [1.1, 2.9]], { len: 7.5, n: 8 }), M.skin);
    this.neckRest = 7.5;

    // —— 头 ——
    const head = this.group('head');
    this.buildHead(head);

    // —— 四肢 ——
    const sleeve = S.top === 'gakuran' || S.top === 'iori';
    const uaSkin = lathe([[-.24, 0], [-.14, 3.3 * b], [0, 4.0 * b], [.28, 3.7 * b], [.55, 3.5 * b], [.85, 2.9 * b], [1, 2.7 * b], [1.12, 1.8], [1.18, 0]],
      { len: D.UA, sx: .92, offX: (t, x) => x > 0 ? .6 * b * bump(t, .45, .2) : -.35 * b * bump(t, .35, .2) });
    const uaSleeve = lathe([[-.24, 0], [-.14, 4.0 * b], [0, 4.7 * b], [.4, 4.3 * b], [.8, 3.8 * b], [1, 3.6 * b], [1.12, 2.4], [1.18, 0]], { len: D.UA });
    const faSkin = lathe([[-.16, 0], [-.08, 2.7 * b], [0, 3.05 * b], [.22, 3.3 * b], [.6, 2.6 * b], [.92, 2.0 * b], [1, 1.95 * b], [1.08, 0]],
      { len: D.FA, sx: .88, offX: (t, x) => x > 0 ? .3 * bump(t, .25, .2) : 0 });
    const faSleeve = lathe([[-.16, 0], [-.08, 3.5 * b], [0, 3.85 * b], [.45, 3.6 * b], [.85, 3.25 * b], [.96, 3.3 * b], [1, 3.25 * b], [1.03, 2.2]], { len: D.FA });
    const thGeo = S.legs === 'jeans'
      ? lathe([[-.16, 0], [-.1, 4.5 * b], [0, 5.6 * b], [.35, 5.1 * b], [.75, 4.1 * b], [1, 3.6 * b], [1.1, 2.4], [1.16, 0]], { len: D.TH, sx: .95 })
      : lathe([[-.16, 0], [-.1, 4.9 * b], [0, 6.1 * b], [.35, 5.6 * b], [.75, 4.8 * b], [1, 4.3 * b], [1.1, 2.9], [1.16, 0]], { len: D.TH, sx: .95 });
    const shGeo = S.legs === 'jeans'
      ? lathe([[-.12, 0], [-.06, 3.3 * b], [0, 3.8 * b], [.4, 3.8 * b], [.8, 3.6 * b], [1, 3.7 * b], [1.05, 3.5], [1.08, 0]], { len: D.SH })
      : lathe([[-.12, 0], [-.06, 3.9 * b], [0, 4.4 * b], [.4, 4.2 * b], [.8, 4.0 * b], [1, 4.2 * b], [1.04, 4.0], [1.06, 0]], { len: D.SH });

    for (const s of ['F', 'B']) {
      const ua = this.group('ua' + s), fa = this.group('fa' + s), hand = this.group('hand' + s);
      const th = this.group('th' + s), sh = this.group('sh' + s), foot = this.group('foot' + s);
      if (sleeve) {
        this.add(ua, uaSleeve, M.coat);
        this.add(fa, faSleeve, M.coat);
        this.add(fa, lathe([[0, 3.4 * b], [1, 3.3 * b]], { len: 1.4, y0: D.FA - 1.6, n: 4 }), S.top === 'iori' ? M.coat : M.trim);
      } else {
        this.add(ua, uaSkin, M.skin);
        this.add(fa, faSkin, M.skin);
        if (S.top === 'vest')   // T 恤短袖
          this.add(ua, lathe([[-.24, .5], [-.16, 4.1 * b], [0, 4.7 * b], [.3, 4.5 * b], [.46, 4.4 * b]], { len: D.UA, n: 12 }), this.mat('cloth', P.shirt, { rough: .9, side: true, ns: .35 }));
      }
      this.buildHand(hand, s);
      this.add(th, thGeo, M.pants);
      this.add(sh, shGeo, M.pants);
      if (S.legs === 'jeans') this.add(sh, lathe([[0, 4.1 * b], [.5, 4.3 * b], [1, 4.1 * b]], { len: 2.4, y0: D.SH - 3.2, n: 6 }), M.pants);
      this.buildShoe(foot);
    }

    if (S.strap) {         // 八神裤腿间的绑带
      this.strap = [];
      const sg = new THREE.CylinderGeometry(.55, .55, 1, 6, 1);
      sg.translate(0, .5, 0);
      for (let i = 0; i < 8; i++) { const m = this.add(this.root, sg, M.trim); this.strap.push(m); }
    }
    if (S.ponytail) {
      const mk = i => { const r0 = 1.45 - i * .16, r1 = r0 - .16; return new THREE.Mesh(capsule(r0, r1, 3.3, 10), M.hair); };
      this.chains.push({ kind: 'pony', c: new Chain(6, 3.3, mk, this.world) });
    }
    if (S.headband) {
      const mk = () => { const g = new THREE.BoxGeometry(.25, 2.8, 1.5); g.translate(0, 1.4, 0); return new THREE.Mesh(g, this.bandMat); };
      this.chains.push({ kind: 'bandA', c: new Chain(5, 2.8, mk, this.world) });
      this.chains.push({ kind: 'bandB', c: new Chain(5, 2.6, mk, this.world) });
    }
  }

  // 学生制服（京）：敞开的立领长外套 + 白 T 恤
  buildGakuran(torso, pelvis, b, TL) {
    const M = this.M;
    const gap = .95;
    const ctrl = [[0, 7.3 * b], [.22, 7.4 * b], [.45, 8.0 * b], [.68, 9.5 * b], [.86, 10.0 * b], [.95, 8.4 * b], [1, 5.2]];
    const L = TL + 9;
    this.add(torso, lathe(ctrl, { len: L, y0: -9, sx: .7, segs: 26, phiStart: Math.PI / 2 + gap / 2, phiLength: Math.PI * 2 - gap }), M.coat);
    // 立领
    this.add(torso, lathe([[0, 4.6], [1, 4.2]], { len: 3, y0: TL - 1.4, sx: .95, n: 4, phiStart: Math.PI / 2 + .5, phiLength: Math.PI * 2 - 1 }), M.coat);
    // 金扣
    for (let i = 0; i < 5; i++) {
      const t = .28 + i * .13, y = -9 + t * L, r = (7.4 + (t > .45 ? (t - .45) * 7 : 0)) * b;
      const ph = Math.PI / 2 + gap / 2 + .05;
      this.add(torso, new THREE.SphereGeometry(.6, 8, 6), M.metal, Math.sin(ph) * r * .7 + .3, y, Math.cos(ph) * r + .2);
    }
    // 背后火纹
    this.backDecal(torso, ctrl, L, -9, .7, 1.015, .5, .8, 1.1, 'kyoSun', (g, w) => {
      g.translate(w / 2, w / 2);
      for (let i = 0; i < 12; i++) {
        g.rotate(Math.PI / 6);
        g.fillStyle = i % 2 ? '#ff8a1a' : '#e23a12';
        g.beginPath(); g.moveTo(0, -w * .12); g.quadraticCurveTo(w * .06, -w * .3, 0, -w * .46); g.quadraticCurveTo(-w * .02, -w * .3, -w * .07, -w * .14); g.fill();
      }
      g.fillStyle = '#d42a10'; g.beginPath(); g.arc(0, 0, w * .17, 0, 7); g.fill();
      g.strokeStyle = '#ffd24a'; g.lineWidth = w * .02; g.beginPath(); g.arc(0, 0, w * .2, 0, 7); g.stroke();
    });
  }

  // 八神：短款立领夹克 + 白衬衫下摆
  buildIoriJacket(torso, pelvis, b, TL) {
    const M = this.M;
    const gap = .8;
    const ctrl = [[0, 7.9 * b], [.3, 8.4 * b], [.6, 9.8 * b], [.8, 10.0 * b], [.93, 8.6 * b], [1, 5.4]];
    const y0 = 7, L = TL - y0 + .6;
    this.add(torso, lathe(ctrl, { len: L, y0, sx: .72, segs: 26, phiStart: Math.PI / 2 + gap / 2, phiLength: Math.PI * 2 - gap }), M.coat);
    this.add(torso, lathe([[0, 5.0], [.6, 4.8], [1, 5.4]], { len: 4.6, y0: TL - 1.8, sx: .95, n: 6, phiStart: Math.PI / 2 + .55, phiLength: Math.PI * 2 - 1.1 }), M.coat);
    this.add(pelvis, lathe([[0, 8.0 * b], [.5, 7.5 * b], [1, 7.0 * b]], { len: 11, y0: -4, sx: .78, n: 8 }), this.mat('cloth', this.P.shirt, { rough: .9, side: true, ns: .3 }));
    this.backDecal(torso, ctrl, L, y0, .72, 1.015, .42, .82, 1.2, 'ioriMoon', (g, w) => {
      g.fillStyle = '#f4f0e6'; g.beginPath(); g.arc(w / 2, w / 2, w * .36, 0, 7); g.fill();
      g.globalCompositeOperation = 'destination-out'; g.beginPath(); g.arc(w * .62, w * .42, w * .32, 0, 7); g.fill();
    });
  }

  // 特瑞：红色无袖马甲 + 白 T 恤
  buildVest(torso, pelvis, b, TL) {
    const M = this.M;
    const gap = .85;
    const ctrl = [[0, 7.0 * b], [.3, 7.8 * b], [.6, 9.0 * b], [.8, 9.6 * b], [.93, 8.0 * b], [1, 4.6]];
    const y0 = -4, L = TL + 4;
    this.add(torso, lathe(ctrl, { len: L, y0, sx: .69, segs: 26, phiStart: Math.PI / 2 + gap / 2, phiLength: Math.PI * 2 - gap }), M.coat);
    this.backDecal(torso, ctrl, L, y0, .69, 1.02, .45, .8, 1.1, 'terryStar', (g, w) => {
      g.translate(w / 2, w / 2); g.fillStyle = '#f4efe2'; g.beginPath();
      for (let i = 0; i < 10; i++) { const r = i % 2 ? w * .16 : w * .4, a = i * Math.PI / 5 - Math.PI / 2; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
      g.fill();
    });
  }

  // 贴在衣服背后的图案：取同一条轮廓做一小片车削面，天然贴合曲面
  backDecal(parent, ctrl, L, y0, sx, k, t0, t1, width, key, draw) {
    const tex = canvasTex(key, 256, 256, draw);
    const sub = [];
    for (let i = 0; i <= 6; i++) {
      const t = t0 + (t1 - t0) * i / 6;
      let r = ctrl[0][1];
      for (let j = 0; j < ctrl.length - 1; j++) if (t >= ctrl[j][0] && t <= ctrl[j + 1][0]) r = ctrl[j][1] + (ctrl[j + 1][1] - ctrl[j][1]) * (t - ctrl[j][0]) / (ctrl[j + 1][0] - ctrl[j][0]);
      sub.push([i / 6, r * k]);
    }
    const g = lathe(sub, { len: (t1 - t0) * L, y0: y0 + t0 * L, sx, segs: 12, n: 10, phiStart: Math.PI * 1.5 - width / 2, phiLength: width });
    const m = this.mat('flat', '#ffffff', { map: tex, transparent: true, alphaTest: .3, rough: .7 });
    m.polygonOffset = true; m.polygonOffsetFactor = -2;
    this.add(parent, g, m);
  }

  buildHead(head) {
    const M = this.M, S = this.S;
    this.add(head, headGeo(), M.skin);
    // 五官
    for (const s of [1, -1]) {
      this.add(head, blob(.55, .6, .8, .9, 12, 10), M.eyeW, 3.6, .55, 1.62 * s);
      this.add(head, blob(.2, .42, .42, .9, 10, 8), M.iris, 4.12, .52, 1.62 * s);
      this.add(head, blob(.36, .26, 1.25, .6, 10, 6), M.brow, 4.05, 1.65, 1.7 * s, -S.brow * s, 0, 0);
      this.add(head, blob(.32, .16, .92, .7, 10, 6), M.brow, 3.98, 1.02, 1.62 * s, -.12 * s, 0, 0);     // 上睫线
      this.add(head, blob(.5, .5, .95, .9, 10, 6), M.skin, 3.55, 1.25, 1.62 * s);                        // 上眼睑
      this.add(head, blob(.55, 1.5, 1.05, .8, 10, 8), M.skin, -.3, .1, 4.3 * s, 0, .25 * s, 0);
    }
    this.add(head, blob(.95, 1.35, .62, .7, 10, 8, (x, y, z) => [x * (1 + Math.max(0, -y) * .35), y, z * (1 + Math.max(0, -y) * .5)]), M.skin, 4.1, -.45, 0);
    this.add(head, blob(.22, .2, 1.15, .7, 8, 6), M.lip, 3.92, -2.5, 0);

    const r = rng(this.id.length * 77 + 13);
    const hair = [];
    const cap = (tilt, thetaLen, k) => {
      const g = new THREE.SphereGeometry(1, 34, 18, 0, Math.PI * 2, 0, thetaLen);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const c = Math.cos(tilt), s = Math.sin(tilt);
        [x, y] = [x * c - y * s, x * s + y * c];
        [x, y, z] = sculptHead(x, y, z);
        p.setXYZ(i, x * HEAD_R[0] * k, y * HEAD_R[1] * k, z * HEAD_R[2] * k);
      }
      g.computeVertexNormals();
      return g;
    };

    // 发束：从头皮沿「法线 + 梳理方向」长出，细而多，发梢带弯曲
    const tuft = (n, th0, th1, ph0, ph1, tilt, flow, len0, len1, r0, r1, curl) => {
      for (let i = 0; i < n; i++) {
        const th = th0 + r() * (th1 - th0), ph = ph0 + r() * (ph1 - ph0);
        const at = scalp(th, ph, 1.0, tilt);
        const dir = at.clone().normalize().multiplyScalar(.55).add(flow(th, ph)).normalize();
        hair.push(spike(at, dir, len0 + r() * (len1 - len0), r0 + r() * (r1 - r0), curl * (r() * .6 + .7)));
      }
    };
    if (S.hair === 'kyo') {
      hair.push(cap(.62, 1.75, 1.08));
      tuft(46, .3, 1.85, Math.PI * .4, Math.PI * 1.6, .55, () => V3(-1.1, -.6 - r() * .5, (r() - .5) * .5), 3.2, 6.2, .8, 1.35, -.5);
      tuft(14, .15, .7, -1.2, 1.2, .55, () => V3(-.7, .5, (r() - .5) * .6), 2.4, 4, .8, 1.2, -.4);
      tuft(13, .72, .92, -1.15, 1.15, .55, (th, ph) => V3(.6, -1, Math.sin(ph) * .5), 3, 5, .7, 1.0, .6);
    } else if (S.hair === 'iori') {
      hair.push(cap(.42, 1.8, 1.09));
      tuft(44, .2, 1.7, Math.PI * .42, Math.PI * 1.58, .4, () => V3(-1.2, .3 + r() * .35, (r() - .5) * .4), 4, 7.5, .95, 1.45, .6);
      tuft(10, .1, .5, -1, 1, .4, () => V3(-.4, 1, (r() - .5) * .4), 3, 5.5, .9, 1.3, .5);
      // 长刘海：垂在镜头一侧的半边脸
      tuft(5, .55, .7, .45, 1.05, .4, () => V3(.38, -1, .12), 7, 9.5, .75, .95, .9);
      tuft(4, .6, .75, -.9, -.2, .4, () => V3(.5, -1, -.3), 3.5, 5.5, .75, .9, .7);
    } else {   // terry
      hair.push(cap(.5, 1.7, 1.06));
      tuft(12, .95, 1.1, -.95, .95, .1, (th, ph) => V3(.7 + r() * .3, -1.1, Math.sin(ph) * .8), 2.4, 4.6, .7, .95, .5);
      tuft(10, 1.25, 1.6, 1.25, 1.9, .1, () => V3(-.3, -1, .45), 3, 5.5, .8, 1.05, -.3);
      tuft(10, 1.25, 1.6, -1.9, -1.25, .1, () => V3(-.3, -1, -.45), 3, 5.5, .8, 1.05, -.3);
    }
    this.add(head, merge(hair), M.hair);

    if (S.headband) {
      this.bandMat = this.mat('cloth', '#f4f1ea', { rough: .9, side: true, ns: .3 });
      const g = new THREE.CylinderGeometry(1, 1, 1.9, 30, 1, true);
      g.scale(HEAD_R[0] * 1.07, 1, HEAD_R[2] * 1.12);
      this.add(head, g, this.bandMat, -.2, 2.3, 0, 0, 0, .24);
      this.add(head, blob(1.1, 1.2, 1.4, .7), this.bandMat, -5.4, 1.2, 0);
    }
    if (S.cap) {
      const red = this.mat('cloth', this.P.coat, { rough: .8, ns: .5 }), white = this.mat('cloth', this.alt ? '#d9e6ee' : '#f2efe6', { rough: .85 });
      const crown = new THREE.SphereGeometry(1, 30, 14, 0, Math.PI * 2, 0, 1.5);
      crown.scale(5.6, 5.3, 5.05);
      this.add(head, crown, red, -.35, 1.6, 0, 0, 0, .12);
      const front = new THREE.SphereGeometry(1.015, 16, 10, Math.PI - .85, 1.7, .3, 1.15);
      front.scale(5.6, 5.3, 5.05);
      this.add(head, front, white, -.35, 1.6, 0, 0, 0, .12);
      const brim = new THREE.CylinderGeometry(1, 1, .45, 24, 1, false, 0, Math.PI);
      brim.scale(6.2, 1, 5.0);
      this.add(head, brim, red, 2.4, 1.9, 0, 0, 0, -.12);
      this.add(head, new THREE.SphereGeometry(.7, 8, 6), red, -.8, 6.8, 0);
    }
  }

  buildHand(hand, s) {
    const M = this.M, S = this.S;
    const finger = S.glove === 'fingerless' ? M.skin : M.glove;
    const fist = new THREE.Group(), open = new THREE.Group(), claw = new THREE.Group();
    hand.add(fist, open, claw);
    // 拳
    this.add(fist, blob(1.75, 2.3, 2.15, .55), M.glove, 0, 2.3, 0);
    this.add(fist, blob(1.5, 1.35, 2.3, .65), finger, .55, 4.35, 0);
    this.add(fist, blob(.75, 1.55, .8, .8), finger, 1.35, 3.1, 1.55 * (s === 'F' ? 1 : -1), 0, 0, .4);
    this.add(fist, lathe([[0, 2.2], [1, 2.1]], { len: 1.2, y0: -.3, n: 3, sx: .85 }), M.glove);
    // 张开 / 爪
    for (const [grp, curl] of [[open, .1], [claw, .9]]) {
      this.add(grp, blob(1.0, 2.3, 2.15, .55), M.glove, 0, 2.3, 0);
      this.add(grp, lathe([[0, 2.2], [1, 2.1]], { len: 1.2, y0: -.3, n: 3, sx: .85 }), M.glove);
      const fg = [];
      for (let i = 0; i < 4; i++) {
        const z = -1.55 + i * 1.03, L = 3.5 - Math.abs(i - 1.5) * .45;
        const g = capsule(.55, .45, L, 8);
        const bend = new THREE.Vector3(curl * .9, 1, (i - 1.5) * .1).normalize();
        fg.push(placeGeo(g, V3(.1, 4.3, z), bend));
      }
      fg.push(placeGeo(capsule(.6, .5, 2.6, 8), V3(.6, 2.6, 2.0 * (s === 'F' ? 1 : -1)), V3(.4 + curl * .3, .7, .7 * (s === 'F' ? 1 : -1))));
      this.add(grp, merge(fg), finger);
    }
    hand.userData = { fist, open, claw };
  }

  buildShoe(foot) {
    const M = this.M, S = this.S;
    const toe = (x, y, z) => [x, y - (x > 0 ? x * x * .35 * Math.max(0, y) : 0), z * (x > .2 ? 1 - (x - .2) * .25 : 1)];
    if (S.shoe === 'sneaker') {
      this.add(foot, blob(5.5, 2.4, 2.55, .6, 18, 12, toe), M.shoe, 2.6, -.4, 0);
      this.add(foot, blob(5.8, .75, 2.75, .45), M.sole, 2.6, -2.2, 0);
      this.add(foot, blob(1.2, 1.0, 2.6, .6), this.M.trim, -.9, .2, 0);
    } else if (S.shoe === 'boot') {
      this.add(foot, blob(5.4, 2.3, 2.45, .6, 18, 12, toe), M.shoe, 2.7, -.5, 0);
      this.add(foot, lathe([[0, 2.8], [1, 2.6]], { len: 4, y0: -1, n: 4 }), M.shoe);
      this.add(foot, blob(5.6, .55, 2.6, .45), M.sole, 2.7, -2.4, 0);
    } else {
      this.add(foot, blob(5.3, 2.15, 2.4, .62, 18, 12, toe), M.shoe, 2.8, -.6, 0);
      this.add(foot, blob(5.5, .5, 2.55, .45), M.sole, 2.8, -2.4, 0);
    }
  }

  // ═════════════════════ 每帧 ═════════════════════
  // f: Fighter；rx/ry: 插值后的根位置；alpha: 逻辑帧内插值；opts.victory: 胜利动作期间不套架势
  update(f, rx, ry, dt, alpha, time, opts = {}) {
    const T = this.tgt;
    const frozen = f.hitstop > 0 || f.freeze > 0 || opts.frozen;
    const a = frozen ? 0 : alpha;
    if (f.move) sampleEased(f.move.anim || ANIM.idle, f.mframe + a, T);
    else if (LOOPS.has(f.state) && f.anim && f.anim.loop && !this.proxGuard(f)) sampleEased(f.anim, f.aframe + a, T);
    else { copyPose(T, f.pose || POSE.idle); T.handF = T.handB = (f.state === 'down' || f.state === 'ko' || f.state === 'thrown') ? 'open' : 'fist'; }

    if (f.state === 'idle' && !f.moveId && !opts.victory) {
      const st = STANCE[this.id];
      if (st) {
        const bob = Math.sin((f.aframe + a) * .08) * .65;
        for (const k of JOINTS) if (st[k]) { T[k][0] = st[k][0]; T[k][1] = st[k][1]; }
        if (this.id === 'iori') T.head[1] += bob;
        for (const k of ['hip', 'chest', 'head', 'eF', 'hF', 'eB', 'hB', 'kF', 'kB']) T[k][1] -= st.drop * (k === 'hip' || k[0] === 'k' ? 1 : .85);
      }
    }
    if (f.state === 'dizzy') { const w = Math.sin(time * 3.2); T.head[0] += w * 2.5; T.chest[0] += w * 1.2; }

    // 惯性混合：检测姿势跳变
    if (!this.prev) { this.prev = newPose(); copyPose(this.prev, T); copyPose(this.pose, T); }
    let jump = 0;
    for (const k of JOINTS) jump = Math.max(jump, Math.abs(T[k][0] - this.prev[k][0]), Math.abs(T[k][1] - this.prev[k][1]));
    const O = this.off;
    if (jump > 4.5) for (const k of JOINTS) { O[k][0] = this.pose[k][0] - T[k][0]; O[k][1] = this.pose[k][1] - T[k][1]; }
    const decay = Math.exp(-dt * (f.move ? 20 : 14));
    for (const k of JOINTS) {
      O[k][0] *= decay; O[k][1] *= decay;
      this.pose[k][0] = T[k][0] + O[k][0]; this.pose[k][1] = T[k][1] + O[k][1];
      this.prev[k][0] = T[k][0]; this.prev[k][1] = T[k][1];
    }
    this.pose.handF = T.handF; this.pose.handB = T.handB;

    // 受击后仰弹簧
    if (f.flash > .9 && this.lastFlash < .9) this.recoilV -= (f.hitstop || 8) * .45;
    this.lastFlash = f.flash;
    const k = Math.min(dt, 1 / 30);
    this.recoilV += (-this.recoil * 220 - this.recoilV * 18) * k;
    this.recoil += this.recoilV * k;

    this.root.position.set(rx, ry, 0);
    this.root.scale.set(f.facing, 1, 1);
    this.solve(this.pose, f);
    this.root.updateMatrixWorld(true);

    // 次级运动
    for (const ch of this.chains) {
      const head = this.parts.head;
      let anchor, rest;
      if (ch.kind === 'pony') { anchor = head.localToWorld(V3(-5.2, -.5, 0)); rest = V3(-.55 * f.facing, -1, 0).normalize(); }
      else { anchor = head.localToWorld(V3(-6, 1.1, ch.kind === 'bandA' ? .8 : -.8)); rest = V3(-f.facing, -.35, ch.kind === 'bandA' ? .25 : -.25).normalize(); }
      ch.c.update(anchor, rest, dt, { grav: ch.kind === 'pony' ? .25 : .08, stiff: ch.kind === 'pony' ? .1 : .05, wind: ch.kind === 'pony' ? 0 : .35, t: time });
    }

    // 受击发白 / MAX 气焰
    const fl = clamp(f.flash || 0, 0, 1) * .12;
    const glow = f.maxMode > 0 ? .05 + .035 * Math.sin(time * 10) : 0;
    const aura = this.auraCol || (this.auraCol = new THREE.Color(this.P.aura));
    for (const m of this.mats) {
      const bs = m.userData.base;
      m.emissive.setRGB(bs.r + fl + aura.r * glow, bs.g + fl * .92 + aura.g * glow, bs.b + fl * .85 + aura.b * glow);
    }
  }

  proxGuard(f) {
    const o = f.opp;
    return !!(o && o.move && o.move.hits.length && f.grounded && Math.abs(o.x - f.x) < 84 && f.pad && (f.pad.dir === 4 || f.pad.dir === 1));
  }

  // ───────── 骨骼解算（骨骼空间）─────────
  solve(P, f) {
    const D = this.D, S = this.S, pt = this.parts;
    const v = (p, z = 0) => V3(p[0], p[1], z);

    const hip = v(P.hip);
    const u = V3(P.chest[0] - P.hip[0], P.chest[1] - P.hip[1], 0).normalize();
    if (this.recoil) { u.x += this.recoil * .04; u.normalize(); }
    const f0 = V3(u.y, -u.x, 0), l0 = V3(0, 0, 1);

    // 胸廓扭转：前手打出越远，前肩越往前送
    const reachF = clamp((P.hF[0] - P.chest[0] - 12) / 18, 0, 1);
    const reachB = clamp((P.hB[0] - P.chest[0] - 6) / 18, 0, 1);
    const gc = S.yaw - reachF * .8 + reachB * .35;
    const gp = S.yaw * .6 + (gc - S.yaw) * .45;
    const nC = f0.clone().multiplyScalar(Math.cos(gc)).addScaledVector(l0, Math.sin(gc));
    const latC = l0.clone().multiplyScalar(Math.cos(gc)).addScaledVector(f0, -Math.sin(gc));

    const uP = u.clone().multiplyScalar(.6).add(V3(0, .4 * Math.max(0, u.y), 0)).normalize();
    const fP0 = V3(uP.y, -uP.x, 0);
    const nP = fP0.clone().multiplyScalar(Math.cos(gp)).addScaledVector(l0, Math.sin(gp));
    const latP = l0.clone().multiplyScalar(Math.cos(gp)).addScaledVector(fP0, -Math.sin(gp));

    orientFrame(pt.pelvis, hip, uP, nP);
    const waist = hip.clone().addScaledVector(u, 5);
    orientFrame(pt.torso, waist, u, nC);
    const chest = hip.clone().addScaledVector(u, D.TORSO);
    const neckBase = chest.clone().addScaledVector(u, D.NECK - 1.2);

    // 头
    const hd = V3(P.head[0] - P.chest[0], P.head[1] - P.chest[1], 0).normalize();
    const hUp = hd.multiplyScalar(.6).addScaledVector(u, .4).normalize();
    if (this.recoil) { hUp.x += this.recoil * .06; hUp.normalize(); }
    const headC = neckBase.clone().addScaledVector(hUp, 8.3);
    const hF0 = V3(hUp.y, -hUp.x, 0);
    const hYaw = .28 + (gc - S.yaw) * .25;
    orientFrame(pt.head, headC, hUp, hF0.multiplyScalar(Math.cos(hYaw)).addScaledVector(l0, Math.sin(hYaw)).add(V3(0, -.08, 0)));
    orientSeg(pt.neck, neckBase.clone().addScaledVector(u, -2.5), headC.clone().addScaledVector(hUp, -2.2), nC, this.neckRest);

    // 手臂
    const bend = V3(), mid = V3(), end = V3();
    for (const s of ['F', 'B']) {
      const sg = s === 'F' ? 1 : -1;
      const sh = chest.clone().addScaledVector(u, 4.6).addScaledVector(latC, sg * D.SW).addScaledVector(nC, -.8);
      const H = v(P['h' + s], sh.z * .45 + sg * .8);
      const W = H.clone().sub(sh); W.normalize();
      const wrist = H.clone().addScaledVector(W, -3.2);
      const pole = v(P['e' + s], sh.z + sg * 7); pole.x -= 3; pole.y -= 4;
      ik2(sh, wrist, D.UA, D.FA, pole, mid, end, bend);
      const back = bend.clone().negate();
      orientSeg(pt['ua' + s], sh, mid, back);
      orientSeg(pt['fa' + s], mid, end, back);
      const fd = end.clone().sub(mid).normalize();
      orientSeg(pt['hand' + s], end, end.clone().add(fd), back);
      const hs = pt['hand' + s].userData, shape = P['hand' + s];
      hs.fist.visible = shape === 'fist'; hs.open.visible = shape === 'open'; hs.claw.visible = shape === 'claw';
      this.local('hand' + s, end.clone().addScaledVector(fd, 3), f);
    }

    // 腿
    const knees = {};
    for (const s of ['F', 'B']) {
      const sg = s === 'F' ? 1 : -1;
      const hj = hip.clone().addScaledVector(latP, sg * D.HW).addScaledVector(uP, -1.2);
      const ft = P['ft' + s];
      const ank = V3(ft[0], ft[1] + D.ANK, sg * 5.2);
      const pole = v(P['k' + s], sg * 9); pole.x += 9;
      ik2(hj, ank, D.TH, D.SH, pole, mid, end, bend);
      orientSeg(pt['th' + s], hj, mid, bend);
      orientSeg(pt['sh' + s], mid, end, bend);
      knees[s] = [hj.clone(), mid.clone()];
      // 脚：贴地时放平，离地时顺着小腿绷脚尖
      const shin = end.clone().sub(mid).normalize();
      const w = clamp((end.y - D.ANK - .6) / 5, 0, 1);
      const yaw = s === 'F' ? .12 : -.5;
      const flat = V3(Math.cos(yaw), 0, Math.sin(yaw));
      const air = bend.clone().multiplyScalar(.75).addScaledVector(shin, .9).normalize();
      const up = V3(0, 1, 0).lerp(shin.clone().negate().addScaledVector(bend, .3).normalize(), w);
      orientFrame(pt['foot' + s], end, up, flat.lerp(air, w));
      this.local('foot' + s, end, f);
    }
    this.local('head', headC, f); this.local('chest', chest, f); this.local('hip', hip, f);

    if (this.strap) {
      const a = knees.F[0].clone().lerp(knees.F[1], .72), c = knees.B[0].clone().lerp(knees.B[1], .72);
      a.z -= 3; c.z += 3;
      const sag = Math.max(1.5, 11 - a.distanceTo(c) * .3);
      const m = a.clone().add(c).multiplyScalar(.5); m.y -= sag;
      const pts = [];
      for (let i = 0; i <= 8; i++) { const t = i / 8; pts.push(a.clone().multiplyScalar((1 - t) ** 2).addScaledVector(m, 2 * t * (1 - t)).addScaledVector(c, t * t)); }
      for (let i = 0; i < 8; i++) orientSeg(this.strap[i], pts[i], pts[i + 1], V3(0, 0, 1), 1);
    }
  }

  // 记录关节世界坐标给特效用
  local(name, p, f) {
    const r = this.root.position;
    this.jw[name].set(r.x + p.x * f.facing, r.y + p.y, p.z);
  }

  dispose() {
    for (const ch of this.chains) ch.c.dispose();
    this.root.removeFromParent(); this.world.removeFromParent();
    const geos = new Set();
    this.root.traverse(o => { if (o.isMesh) geos.add(o.geometry); });
    this.world.traverse(o => { if (o.isMesh) geos.add(o.geometry); });
    for (const g of geos) g.dispose();
    for (const m of this.mats) m.dispose();
  }
}
