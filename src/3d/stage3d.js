// stage3d.js —— 三张 3D 场景：夜市街道 / 月下神社 / 落日港口
// 格斗平面是 z=0，x∈[0,1180]（与 2D 舞台同宽）。镜头在 +z 一侧看向 -z。
import * as THREE from 'three';
import { STAGE_W } from '../core.js';
import { lathe, blob, merge, placeGeo, normalTex, canvasTex, glowTex, V3 } from './util.js';

const CX = STAGE_W / 2;

function rng(seed) {
  return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

function skyMat(top, mid, bot, sunDir, sunCol, sunSize = 900, stars = 0) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color(top) }, mid: { value: new THREE.Color(mid) }, bot: { value: new THREE.Color(bot) },
                sunDir: { value: sunDir.clone().normalize() }, sunCol: { value: new THREE.Color(sunCol) }, sunSize: { value: sunSize }, stars: { value: stars } },
    vertexShader: `varying vec3 vD; void main(){ vec4 w = modelMatrix*vec4(position,1.); vD = w.xyz - cameraPosition; gl_Position = projectionMatrix*viewMatrix*w; gl_Position.z = gl_Position.w; }`,
    fragmentShader: `uniform vec3 top,mid,bot,sunDir,sunCol; uniform float sunSize,stars; varying vec3 vD;
      float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,45.164)))*43758.5453); }
      void main(){ vec3 d = normalize(vD); float y = d.y;
        vec3 c = y > 0. ? mix(mid, top, pow(clamp(y*1.6,0.,1.), .7)) : mix(mid, bot, clamp(-y*6.,0.,1.));
        float s = max(dot(d, sunDir), 0.);
        c += sunCol * (pow(s, sunSize) * 3. + pow(s, 24.) * .22 + pow(s, 4.) * .08);
        if (stars > 0. && y > .05) { vec3 q = floor(d * 420.); float r = h(q); c += vec3(step(.9975, r) * stars * (0.5 + 0.5*h(q+1.))) * smoothstep(.05,.3,y); }
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

// 观众（实例化）：衣服 / 皮肤分两套实例，手臂有放下、举起两种姿态，激动时举手欢呼
function crowd(n, seed, area, cols) {
  const r = rng(seed);
  const cap = (r0, r1, len, at, dir) => placeGeo(lathe([[-.2, 0], [0, r0], [1, r1], [1.2, 0]], { len, segs: 8, n: 8 }), at, dir);
  const torso = lathe([[0, 6.5], [.25, 7.2], [.65, 8.4], [.85, 8.6], [.95, 6], [1, 2.6]], { len: 30, sx: .62, segs: 10, n: 10 });
  torso.translate(0, 44, 0);
  const clothes = merge([torso, cap(3.6, 3.0, 40, V3(0, 45, 3.6), V3(0, -1, .04)), cap(3.6, 3.0, 40, V3(0, 45, -3.6), V3(0, -1, -.04))]);
  const head = blob(4.6, 5.6, 4.2, .9, 12, 10); head.translate(0, 82, 0);
  const neck = new THREE.CylinderGeometry(2.2, 2.4, 6, 8); neck.translate(0, 75, 0);
  const armsDown = merge([head, neck, cap(2.4, 2.0, 30, V3(0, 71, 9), V3(.12, -1, .12)), cap(2.4, 2.0, 30, V3(0, 71, -9), V3(.12, -1, -.12))]);
  const armsUp = merge([head, neck, cap(2.4, 2.0, 30, V3(0, 71, 9), V3(.1, 1, .45)), cap(2.4, 2.0, 30, V3(0, 71, -9), V3(.1, 1, -.45))]);
  const mk = (g, rough) => { const im = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ roughness: rough }), n); im.castShadow = false; im.receiveShadow = true; return im; };
  const grp = new THREE.Group();
  const hairG = blob(4.95, 3.6, 4.55, .8, 12, 8); hairG.translate(-.5, 84.5, 0);
  const cl = mk(clothes, .85), down = mk(armsDown, .6), up = mk(armsUp, .6), hair = mk(hairG, .5);
  grp.add(cl, down, up, hair);
  const hairs = ['#1a1412', '#2a1c14', '#4a3222', '#0e0e10', '#8a6a3a', '#5a5a5a'];
  const skins = ['#e8b894', '#d69c74', '#b07850', '#f0c8a8', '#8a5a3c'];
  const data = [];
  const col = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const d = { x: area.x0 + r() * (area.x1 - area.x0), z: area.z0 + r() * (area.z1 - area.z0), y: area.y || 0,
                s: .88 + r() * .2, ph: r() * 6.28, sp: 4 + r() * 5, ry: (r() - .5) * .6 + (area.ry || 0), hype: r() };
    data.push(d);
    col.set(cols[(r() * cols.length) | 0]).multiplyScalar(.5 + r() * .45); cl.setColorAt(i, col);
    col.set(skins[(r() * skins.length) | 0]); down.setColorAt(i, col); up.setColorAt(i, col);
    col.set(hairs[(r() * hairs.length) | 0]); hair.setColorAt(i, col);
  }
  grp.userData = { data, cl, down, up, hair };
  return grp;
}

const _cm = new THREE.Matrix4(), _cq = new THREE.Quaternion(), _cs = new THREE.Vector3(), _cp = new THREE.Vector3(), _ce = new THREE.Euler(), _zero = new THREE.Matrix4().makeScale(0, 0, 0);
function updateCrowd(grp, t, excite) {
  const { data, cl, down, up, hair } = grp.userData;
  for (let i = 0; i < data.length; i++) {
    const d = data[i];
    const cheer = excite > .15 && d.hype > .3 && Math.sin(t * 1.3 + d.ph * 3) > -.2;
    const hop = Math.max(0, Math.sin(t * d.sp + d.ph)) * (cheer ? 2 + excite * 7 : .6);
    _cp.set(d.x, d.y + hop, d.z);
    _ce.set(0, d.ry + Math.sin(t * .7 + d.ph) * .25, Math.sin(t * d.sp * .5 + d.ph) * .035);
    _cq.setFromEuler(_ce); _cs.setScalar(d.s);
    _cm.compose(_cp, _cq, _cs);
    cl.setMatrixAt(i, _cm); hair.setMatrixAt(i, _cm);
    (cheer ? up : down).setMatrixAt(i, _cm);
    (cheer ? down : up).setMatrixAt(i, _zero);
  }
  cl.instanceMatrix.needsUpdate = down.instanceMatrix.needsUpdate = up.instanceMatrix.needsUpdate = hair.instanceMatrix.needsUpdate = true;
}

function std(color, o = {}) { return new THREE.MeshStandardMaterial({ color, roughness: .8, ...o }); }
function box(w, h, d, mat, x, y, z, parent, ry = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z); m.rotation.y = ry; parent.add(m); return m;
}

function textSign(key, text, fg, bg, vertical = true) {
  return canvasTex(key, vertical ? 96 : 320, vertical ? 320 : 96, (g, w, h) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = fg; g.lineWidth = 5; g.strokeRect(6, 6, w - 12, h - 12);
    g.fillStyle = fg; g.shadowColor = fg; g.shadowBlur = 16;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    if (vertical) { g.font = 'bold 64px "Microsoft YaHei", "Yu Gothic", sans-serif'; [...text].forEach((c, i) => g.fillText(c, w / 2, h / 2 + (i - (text.length - 1) / 2) * 72)); }
    else { g.font = 'bold 60px "Arial Black", "Microsoft YaHei", sans-serif'; g.fillText(text, w / 2, h / 2 + 3); }
  });
}

export class Stage3D {
  constructor(kind) {
    this.kind = kind;
    this.group = new THREE.Group();
    this.anim = [];        // (t, dt, excite) => void
    this.lights = [];
    this.flicker = [];
    [this.buildStreet, this.buildTemple, this.buildHarbor][kind].call(this);
    this.group.traverse(o => { if (o.isMesh && !o.userData.noShadow && !o.isInstancedMesh) o.receiveShadow = true; });
  }

  update(t, dt, excite) { for (const f of this.anim) f(t, dt, excite); }

  groundPlane(mat, w = 3400, d = 2400, z = -500) {
    const g = new THREE.PlaneGeometry(w, d, 1, 1); g.rotateX(-Math.PI / 2);
    const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / 160, uv.getY(i) * d / 160);
    const m = new THREE.Mesh(g, mat); m.position.set(CX, 0, z); this.group.add(m); return m;
  }

  pointLight(col, intensity, x, y, z, dist = 520) {
    const l = new THREE.PointLight(col, intensity, dist, 2);
    l.position.set(x, y, z); this.group.add(l); this.lights.push(l); return l;
  }

  // ═══════════════ 夜市街道 ═══════════════
  buildStreet() {
    const G = this.group, r = rng(11);
    this.env = { fog: ['#261a33', .00055], hemi: ['#8d7ab8', '#2a1620', .75], key: ['#ffd8b8', 2.3, V3(-.35, .8, .6)], rim: ['#ff4f9a', 2.4, V3(.3, .35, -1)], rim2: ['#3ad8ff', 1.6, V3(-.6, .3, -.8)], exposure: 1.05, env: .55 };
    G.add(new THREE.Mesh(new THREE.SphereGeometry(5000, 32, 16), skyMat('#0b0718', '#40203f', '#1a0f18', V3(0, .12, -1), '#ff6a3a', 60, .4)));

    const asphalt = canvasTex('asphalt', 512, 512, (g, w, h) => {
      g.fillStyle = '#2a2830'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 9000; i++) { const v = 30 + Math.random() * 40; g.fillStyle = `rgba(${v},${v},${v + 6},.5)`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
      for (let i = 0; i < 6; i++) { g.fillStyle = 'rgba(10,10,16,.35)'; g.beginPath(); g.ellipse(Math.random() * w, Math.random() * h, 40 + Math.random() * 60, 20 + Math.random() * 30, Math.random() * 3, 0, 7); g.fill(); }
    });
    const rough = canvasTex('asphaltR', 256, 256, (g, w, h) => {
      g.fillStyle = '#c8c8c8'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 7; i++) { const x = Math.random() * w, y = Math.random() * h, rr = 20 + Math.random() * 40; const gr = g.createRadialGradient(x, y, 0, x, y, rr); gr.addColorStop(0, '#101010'); gr.addColorStop(1, 'rgba(200,200,200,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); }
    }, false);
    this.groundPlane(new THREE.MeshStandardMaterial({ map: asphalt, roughnessMap: rough, roughness: 1, metalness: .1, normalMap: normalTex('stone', 1, 1), normalScale: new THREE.Vector2(.25, .25), envMapIntensity: 1.6 }));
    // 路面标线
    const lineMat = std('#d8d0b0', { roughness: .6 });
    for (let x = -600; x < 1800; x += 120) { const m = box(60, .4, 4, lineMat, x, .2, 60, G); m.userData.noShadow = true; }
    // 人行道
    box(3400, 6, 90, std('#4a4550', { normalMap: normalTex('stone', 20, 2), roughness: .7 }), CX, 3, -125, G);
    box(3400, 7, 4, std('#77707a'), CX, 3.5, -80, G);

    // 楼群
    const winTex = (i) => canvasTex('win' + i, 128, 256, (g, w, h) => {
      g.fillStyle = ['#1a1822', '#221a20', '#16202a'][i % 3]; g.fillRect(0, 0, w, h);
      for (let y = 8; y < h - 8; y += 22) for (let x = 8; x < w - 8; x += 20) {
        const lit = Math.random() < .42;
        g.fillStyle = lit ? ['#ffd890', '#ffe8c0', '#9fd8ff', '#ffb070'][(Math.random() * 4) | 0] : '#0c0c12';
        g.globalAlpha = lit ? .6 + Math.random() * .4 : 1; g.fillRect(x, y, 13, 14); g.globalAlpha = 1;
      }
    });
    let x = -700;
    while (x < 1900) {
      const w = 90 + r() * 110, h = 180 + r() * 360, d = 120, z = -230 - r() * 60;
      const tex = winTex((r() * 6) | 0);
      const g = new THREE.BoxGeometry(w, h, d);
      const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / 128, uv.getY(i) * h / 256);
      const mat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: '#ffffff', emissiveIntensity: .5, roughness: .7 });
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      const m = new THREE.Mesh(g, mat); m.position.set(x + w / 2, h / 2, z); G.add(m);
      // 招牌
      if (r() < .8) {
        const words = ['拉麺', '居酒屋', '酒場', '電器', '麻雀', '焼鳥', '餃子', '雀荘', '書店'];
        const cols = ['#ff3d8a', '#33e0ff', '#ffb020', '#8aff5a', '#ff5a3a', '#c070ff'];
        const word = words[(r() * words.length) | 0], c = cols[(r() * cols.length) | 0];
        const sh = 40 + word.length * 34;
        const sm = new THREE.Mesh(new THREE.PlaneGeometry(26, sh), new THREE.MeshBasicMaterial({ map: textSign('s' + word + c, word, c, '#120812'), color: new THREE.Color(2.2, 2.2, 2.2) }));
        sm.position.set(x + w * (.2 + r() * .6), 110 + r() * 120, z + d / 2 + 10); G.add(sm);
        this.flicker.push({ m: sm, ph: r() * 10, base: 2.2 });
      }
      x += w + 6 + r() * 20;
    }
    // 远景天际线
    const sky = [];
    for (let i = 0; i < 40; i++) { const g = new THREE.BoxGeometry(80 + r() * 160, 200 + r() * 700, 80); g.translate(-1400 + i * 110 + r() * 60, 0, -1200 - r() * 300); sky.push(g); }
    const skyline = new THREE.Mesh(merge(sky), new THREE.MeshBasicMaterial({ color: '#1c1428', fog: true }));
    G.add(skyline);

    // 夜市摊位 + 灯笼串
    const awnCols = ['#b02030', '#1f5f9a', '#c07a18', '#2c7a44'];
    for (let i = 0; i < 9; i++) {
      const sx = -180 + i * 190 + r() * 40, z = -168;
      const stall = new THREE.Group(); stall.position.set(sx, 0, z); G.add(stall);
      box(110, 40, 40, std('#5a3a28', { normalMap: normalTex('wood', 2, 1) }), 0, 20, 0, stall);
      box(4, 100, 4, std('#2a2a2a'), -52, 50, 18, stall); box(4, 100, 4, std('#2a2a2a'), 52, 50, 18, stall);
      const aw = new THREE.Mesh(new THREE.CylinderGeometry(40, 40, 124, 16, 1, true, 0, Math.PI), new THREE.MeshStandardMaterial({ color: awnCols[i % 4], roughness: .8, side: THREE.DoubleSide, normalMap: normalTex('weave', 8, 4), normalScale: new THREE.Vector2(.5, .5) }));
      aw.rotation.z = Math.PI / 2; aw.scale.set(1, 1, .5); aw.position.set(0, 98, 0); stall.add(aw);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(4, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 3, 1.6) }));
      bulb.position.set(0, 88, 10); stall.add(bulb);
      if (i % 3 === 1) this.pointLight('#ffb068', 2.2e4, sx, 90, z + 30, 420);
    }
    const lanternMat = new THREE.MeshStandardMaterial({ color: '#c02018', emissive: '#ff4020', emissiveIntensity: 1.8, roughness: .6 });
    const lan = [];
    for (let i = 0; i < 26; i++) {
      const lx = -300 + i * 70, ly = 175 + Math.sin(i * .9) * 8;
      const g = lathe([[0, 1], [.1, 6], [.5, 8.5], [.9, 6], [1, 1]], { len: 16, segs: 12, n: 10 }); g.translate(lx, ly - 8, -95);
      lan.push(g);
    }
    G.add(new THREE.Mesh(merge(lan), lanternMat));
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(.6, .6, 2000, 4), std('#111'));
    cable.rotation.z = Math.PI / 2; cable.position.set(600, 186, -95); G.add(cable);

    // 路灯
    for (const lx of [80, 590, 1100]) {
      const pole = new THREE.Group(); pole.position.set(lx, 0, -95); G.add(pole);
      box(5, 260, 5, std('#2b2d33', { metalness: .6, roughness: .4 }), 0, 130, 0, pole);
      box(40, 4, 6, std('#2b2d33', { metalness: .6, roughness: .4 }), 18, 258, 0, pole);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(5, 10, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 4.2, 3) }));
      lamp.position.set(34, 252, 0); pole.add(lamp);
    }

    this.crowd = crowd(46, 5, { x0: -250, x1: 1430, z0: -128, z1: -102, ry: -Math.PI / 2 }, ['#d05050', '#5070d0', '#e0c050', '#40a080', '#d0d0d0', '#303038', '#b060c0']);
    G.add(this.crowd);
    this.anim.push((t, dt, ex) => {
      updateCrowd(this.crowd, t, ex);
      for (const f of this.flicker) { const k = Math.sin(t * 13 + f.ph) > .96 ? .3 : 1; f.m.material.color.setScalar(f.base * k); }
    });
  }

  // ═══════════════ 月下神社 ═══════════════
  buildTemple() {
    const G = this.group, r = rng(23);
    this.env = { fog: ['#1a2238', .0006], hemi: ['#6d80c0', '#1a1822', .7], key: ['#c8d8ff', 2.0, V3(-.3, .85, .5)], rim: ['#9fb8ff', 3.0, V3(.2, .5, -1)], rim2: ['#ffa060', 1.2, V3(-.7, .2, -.6)], exposure: 1.1, env: .5 };
    const moonDir = V3(.25, .32, -1);
    G.add(new THREE.Mesh(new THREE.SphereGeometry(5000, 32, 16), skyMat('#050a1c', '#233052', '#0e1220', moonDir, '#9fb6ff', 900, 1)));
    const moon = new THREE.Mesh(new THREE.SphereGeometry(110, 32, 20), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 3.1, 2.8), fog: false }));
    moon.position.copy(moonDir.clone().normalize().multiplyScalar(3600)).add(V3(CX, 0, 0)); G.add(moon);

    const tiles = canvasTex('tiles', 512, 512, (g, w, h) => {
      g.fillStyle = '#4a4a50'; g.fillRect(0, 0, w, h);
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
        const v = 70 + Math.random() * 40; g.fillStyle = `rgb(${v},${v},${v + 8})`;
        g.fillRect(x * 128 + 3, y * 128 + 3, 122, 122);
        for (let i = 0; i < 300; i++) { const c = v - 20 + Math.random() * 40; g.fillStyle = `rgba(${c},${c},${c},.4)`; g.fillRect(x * 128 + Math.random() * 124, y * 128 + Math.random() * 124, 3, 3); }
      }
    });
    this.groundPlane(new THREE.MeshStandardMaterial({ map: tiles, roughness: .82, normalMap: normalTex('stone', 1, 1), normalScale: new THREE.Vector2(.6, .6) }));

    // 鸟居
    const red = new THREE.MeshStandardMaterial({ color: '#c8281e', roughness: .45, envMapIntensity: .8 });
    const blk = std('#141414', { roughness: .5 });
    const torii = new THREE.Group(); torii.position.set(CX, 0, -330); G.add(torii);
    for (const s of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(9, 11, 260, 18), red); post.position.set(s * 110, 130, 0); torii.add(post);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(13, 13, 18, 18), blk); base.position.set(s * 110, 9, 0); torii.add(base);
    }
    const kasagi = new THREE.Mesh(new THREE.BoxGeometry(330, 14, 20), blk); kasagi.position.y = 272; torii.add(kasagi);
    const shimaki = new THREE.Mesh(new THREE.BoxGeometry(300, 12, 18), red); shimaki.position.y = 258; torii.add(shimaki);
    for (const s of [-1, 1]) { const tip = new THREE.Mesh(new THREE.BoxGeometry(30, 12, 20), blk); tip.position.set(s * 170, 278, 0); tip.rotation.z = s * .18; torii.add(tip); }
    const nuki = new THREE.Mesh(new THREE.BoxGeometry(280, 10, 12), red); nuki.position.y = 215; torii.add(nuki);
    const plaque = new THREE.Mesh(new THREE.BoxGeometry(34, 40, 4), blk); plaque.position.set(0, 236, 8); torii.add(plaque);

    // 拜殿
    const hall = new THREE.Group(); hall.position.set(CX, 0, -620); G.add(hall);
    box(420, 30, 160, std('#6a6258'), 0, 15, 0, hall);
    box(360, 120, 120, std('#8a5a38', { normalMap: normalTex('wood', 4, 2) }), 0, 90, 0, hall);
    for (let i = 0; i < 9; i++) box(8, 120, 8, red, -160 + i * 40, 90, 64, hall);
    const roofShape = new THREE.Shape(); roofShape.moveTo(-270, 0); roofShape.quadraticCurveTo(-150, 20, -60, 90); roofShape.lineTo(60, 90); roofShape.quadraticCurveTo(150, 20, 270, 0); roofShape.lineTo(-270, 0);
    const roof = new THREE.Mesh(new THREE.ExtrudeGeometry(roofShape, { depth: 220, bevelEnabled: false }), std('#2b3038', { roughness: .6 }));
    roof.position.set(0, 148, -110); hall.add(roof);
    const hallLight = new THREE.Mesh(new THREE.PlaneGeometry(300, 90), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.3, .6) }));
    hallLight.position.set(0, 88, 61); hall.add(hallLight);

    // 石灯笼
    const stone = std('#8a8a86', { normalMap: normalTex('stone', 2, 2), roughness: .9 });
    const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 2.4, 1) });
    for (const lx of [-120, 170, 420, 760, 1010, 1300]) {
      const t = new THREE.Group(); t.position.set(lx, 0, -110); G.add(t);
      box(34, 8, 34, stone, 0, 4, 0, t);
      const col = new THREE.Mesh(new THREE.CylinderGeometry(6, 8, 60, 10), stone); col.position.y = 38; t.add(col);
      box(30, 6, 30, stone, 0, 71, 0, t);
      box(20, 18, 20, glow, 0, 83, 0, t);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(26, 20, 6), stone); cap.position.y = 102; t.add(cap);
      if (lx === 170 || lx === 1010) this.pointLight('#ffa860', 1.8e4, lx, 85, -90, 380);
    }

    // 樱花树
    const bark = std('#3a2a24', { normalMap: normalTex('wood', 1, 3), roughness: .95 });
    const petalCols = ['#ffb7cf', '#ffc8da', '#f7a0bf', '#ffd6e4'];
    const blobs = [];
    for (const [tx, tz, sc] of [[-60, -230, 1.1], [330, -280, .9], [860, -260, 1], [1240, -220, 1.15], [120, -480, 1.3], [1050, -500, 1.2]]) {
      const tr = new THREE.Group(); tr.position.set(tx, 0, tz); tr.scale.setScalar(sc); G.add(tr);
      const trunk = new THREE.Mesh(lathe([[0, 16], [.3, 11], [1, 7]], { len: 150, segs: 10, n: 8, offX: t => Math.sin(t * 4) * 6 }), bark); tr.add(trunk);
      for (let i = 0; i < 5; i++) {
        const a = i * 1.3 + r(), br = new THREE.Mesh(new THREE.CylinderGeometry(3, 6, 90, 6), bark);
        br.position.set(Math.cos(a) * 26, 160, Math.sin(a) * 20); br.rotation.set(Math.sin(a) * .7, 0, -Math.cos(a) * .9); tr.add(br);
      }
      for (let i = 0; i < 26; i++) {
        const a = r() * 6.28, rr = r() * 90;
        blobs.push({ x: tx + Math.cos(a) * rr * sc, y: (170 + r() * 80 - rr * .3) * sc, z: tz + Math.sin(a) * rr * .6 * sc, s: (26 + r() * 22) * sc, c: petalCols[(r() * 4) | 0] });
      }
    }
    const bg = new THREE.IcosahedronGeometry(1, 2);
    const bp = bg.attributes.position; for (let i = 0; i < bp.count; i++) { const k = .85 + Math.random() * .3; bp.setXYZ(i, bp.getX(i) * k, bp.getY(i) * k * .8, bp.getZ(i) * k); }
    bg.computeVertexNormals();
    const canopy = new THREE.InstancedMesh(bg, new THREE.MeshStandardMaterial({ roughness: .9, emissive: '#301020', flatShading: true }), blobs.length);
    const mm = new THREE.Matrix4(), cc = new THREE.Color();
    blobs.forEach((b, i) => { canopy.setMatrixAt(i, mm.compose(V3(b.x, b.y, b.z), new THREE.Quaternion(), V3(b.s, b.s, b.s))); canopy.setColorAt(i, cc.set(b.c)); });
    canopy.castShadow = true; G.add(canopy);

    // 飘落花瓣
    const pg = new THREE.PlaneGeometry(3.2, 2.2);
    const petals = new THREE.InstancedMesh(pg, new THREE.MeshStandardMaterial({ color: '#ffc0d6', side: THREE.DoubleSide, roughness: .8, emissive: '#402030' }), 260);
    const pd = []; for (let i = 0; i < 260; i++) pd.push({ x: -300 + r() * 1800, y: r() * 320, z: -320 + r() * 440, s: .6 + r() * .8, ph: r() * 6, v: .4 + r() * .5 });
    G.add(petals);
    this.anim.push((t, dt) => {
      const q = new THREE.Quaternion(), e = new THREE.Euler();
      pd.forEach((p, i) => {
        p.y -= p.v * dt * 40; p.x += Math.sin(t * .8 + p.ph) * dt * 30 + dt * 10;
        if (p.y < 0) { p.y = 320; p.x = -300 + Math.random() * 1800; }
        e.set(t * 2 + p.ph, t * 1.3 + p.ph, t + p.ph); q.setFromEuler(e);
        petals.setMatrixAt(i, mm.compose(V3(p.x, p.y, p.z), q, V3(p.s, p.s, p.s)));
      });
      petals.instanceMatrix.needsUpdate = true;
      updateCrowd(this.crowd, t, 0);
    });

    // 远山
    const mts = [];
    for (let i = 0; i < 9; i++) { const g = new THREE.ConeGeometry(500 + r() * 400, 400 + r() * 500, 7); g.translate(-1800 + i * 560, 180, -2200 - r() * 400); mts.push(g); }
    G.add(new THREE.Mesh(merge(mts), new THREE.MeshBasicMaterial({ color: '#141a2c' })));
    this.crowd = crowd(18, 9, { x0: -150, x1: 1330, z0: -190, z1: -150, ry: -Math.PI / 2 }, ['#e8e4dc', '#8a2020', '#303040', '#c0a070']);
    G.add(this.crowd);
  }

  // ═══════════════ 落日港口 ═══════════════
  buildHarbor() {
    const G = this.group, r = rng(37);
    const sunDir = V3(-.62, .08, -1).normalize();
    this.env = { fog: ['#b86a5c', .00028], hemi: ['#ffc0a0', '#2a2030', .55], key: ['#ffd0a0', 1.9, V3(-.25, .75, .65)], rim: ['#ff8a3a', 3.6, V3(-.4, .25, -1)], rim2: ['#8aa8ff', 1.0, V3(.8, .3, -.4)], exposure: .88, env: .45 };
    G.add(new THREE.Mesh(new THREE.SphereGeometry(5000, 32, 16), skyMat('#2a3a78', '#ff9a5a', '#5a3040', sunDir, '#ffb060', 2600, 0)));
    const sun = new THREE.Mesh(new THREE.SphereGeometry(150, 24, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 1.9, .9), fog: false }));
    sun.position.copy(sunDir.clone().multiplyScalar(4000)).add(V3(CX, 0, 0)); G.add(sun);

    // 码头木板
    const planks = canvasTex('planks', 512, 512, (g, w, h) => {
      for (let y = 0; y < h; y += 32) {
        const v = 90 + Math.random() * 40; g.fillStyle = `rgb(${v + 30},${v},${v - 30})`; g.fillRect(0, y, w, 30);
        for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(40,25,15,${Math.random() * .3})`; g.fillRect(Math.random() * w, y + Math.random() * 30, 60 + Math.random() * 100, 1); }
        g.fillStyle = '#2a1a10'; g.fillRect(0, y + 30, w, 2);
        const off = Math.random() * w; g.fillRect(off, y, 2, 30);
        g.fillStyle = '#555'; g.fillRect(off + 8, y + 12, 3, 3); g.fillRect(off - 10, y + 12, 3, 3);
      }
    });
    const dockMat = new THREE.MeshStandardMaterial({ map: planks, roughness: .85, normalMap: normalTex('wood', 1, 1), normalScale: new THREE.Vector2(.5, .5) });
    const dock = new THREE.PlaneGeometry(3400, 520); dock.rotateX(-Math.PI / 2);
    const uv = dock.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 3400 / 240, uv.getY(i) * 520 / 240);
    const dm = new THREE.Mesh(dock, dockMat); dm.position.set(CX, 0, 20); G.add(dm);
    box(3400, 30, 14, std('#3a2a20', { normalMap: normalTex('wood', 20, 1) }), CX, -15, -240, G);
    for (let x = -1000; x < 2200; x += 90) { const p = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 80, 10), std('#3a2a20')); p.position.set(x, -30, -246); G.add(p); }

    // 海面
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(9000, 5000, 200, 100), new THREE.ShaderMaterial({
      uniforms: { t: { value: 0 }, sunDir: { value: sunDir }, deep: { value: new THREE.Color('#0c2240') }, sky: { value: new THREE.Color('#e8784a') }, sunCol: { value: new THREE.Color('#ffc070') } },
      vertexShader: `uniform float t; varying vec3 vW; varying vec3 vN;
        void main(){ vec3 p = position; vec4 w = modelMatrix*vec4(p,1.);
          float a = sin(w.x*.012 + t*1.2)*3. + sin(w.z*.02 + t*1.7)*2.2 + sin((w.x+w.z)*.03 + t*2.3)*1.2;
          w.y += a;
          float dx = cos(w.x*.012 + t*1.2)*.036 + cos((w.x+w.z)*.03+t*2.3)*.036, dz = cos(w.z*.02 + t*1.7)*.044 + cos((w.x+w.z)*.03+t*2.3)*.036;
          vN = normalize(vec3(-dx, 1., -dz)); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`,
      fragmentShader: `uniform vec3 sunDir, deep, sky, sunCol; uniform float t; varying vec3 vW; varying vec3 vN;
        void main(){ vec3 v = normalize(cameraPosition - vW); vec3 n = normalize(vN + vec3(sin(vW.x*.2+t*3.)*.04, 0., sin(vW.z*.25+t*2.)*.05));
          float fr = pow(1. - max(dot(n, v), 0.), 4.);
          vec3 rf = reflect(-v, n); float s = pow(max(dot(rf, sunDir), 0.), 280.) * 14. + pow(max(dot(rf, sunDir), 0.), 18.) * .6;
          vec3 c = mix(deep, sky, .12 + fr * .8) + sunCol * s;
          float d = length(vW.xz - cameraPosition.xz); c = mix(c, vec3(.95,.55,.42), smoothstep(2200., 6000., d));
          gl_FragColor = vec4(c, 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    sea.rotation.x = -Math.PI / 2; sea.position.set(CX, -26, -2700); G.add(sea);
    this.anim.push(t => { sea.material.uniforms.t.value = t; });

    // 集装箱
    const cCols = ['#b8402a', '#2a6a9a', '#d8a030', '#3a7a4a', '#8a8a90'];
    const corr = normalTex('twill', 1, 1);
    const cont = (x, y, z, c, ry = 0) => {
      const g = new THREE.BoxGeometry(240, 104, 96);
      const m = new THREE.MeshStandardMaterial({ color: c, roughness: .55, metalness: .45, normalMap: normalTex('weave', 12, 3), normalScale: new THREE.Vector2(.8, .2) });
      const b = new THREE.Mesh(g, m); b.position.set(x, y + 52, z); b.rotation.y = ry; G.add(b); return b;
    };
    cont(-320, 0, -170, cCols[0], .1); cont(-300, 104, -175, cCols[1], .05); cont(-90, 0, -200, cCols[2], -.05);
    cont(1350, 0, -170, cCols[3], -.1); cont(1330, 104, -165, cCols[4]); cont(1560, 0, -200, cCols[1], .2);
    void corr;
    // 系缆桩 + 缆绳
    const iron = std('#2a2c30', { metalness: .7, roughness: .45 });
    for (const bx of [120, 480, 760, 1060]) {
      const b = new THREE.Mesh(lathe([[0, 9], [.4, 7], [.8, 9], [1, 10]], { len: 26, segs: 12, n: 8 }), iron); b.position.set(bx, 0, -205); G.add(b);
    }
    // 起重机
    const craneMat = std('#d8a020', { metalness: .5, roughness: .5 });
    for (const [cx, cz, s] of [[-500, -700, 1], [1700, -800, 1.2]]) {
      const c = new THREE.Group(); c.position.set(cx, 0, cz); c.scale.setScalar(s); G.add(c);
      for (const [lx, lz] of [[-40, -40], [40, -40], [-40, 40], [40, 40]]) box(10, 380, 10, craneMat, lx, 190, lz, c);
      box(100, 20, 100, craneMat, 0, 380, 0, c);
      const arm = box(560, 18, 18, craneMat, 120, 420, 0, c); arm.rotation.z = .06;
      box(6, 200, 2, std('#222'), 330, 330, 0, c);
    }
    // 船
    const hullMat = std('#e8e4dc', { roughness: .5 }), hullRed = std('#a02a24');
    const boats = [];
    for (const [bx, bz, s] of [[200, -900, 1], [900, -1300, 1.4], [-200, -1600, 2]]) {
      const bt = new THREE.Group(); bt.position.set(bx, -20, bz); bt.scale.setScalar(s); G.add(bt);
      const hull = new THREE.Mesh(blob(130, 22, 36, .45, 20, 10, (x, y, z) => [x, y < 0 ? y : y * .3, z * (1 - Math.max(0, x) * .5)]), hullMat); bt.add(hull);
      const stripe = new THREE.Mesh(blob(131, 5, 37, .45, 20, 6, (x, y, z) => [x, y, z * (1 - Math.max(0, x) * .5)]), hullRed); stripe.position.y = -8; bt.add(stripe);
      box(60, 40, 46, hullMat, -30, 30, 0, bt);
      box(8, 70, 8, std('#444'), -20, 80, 0, bt);
      boats.push({ bt, ph: r() * 6 });
    }
    // 海鸥
    const gullG = new THREE.BufferGeometry();
    gullG.setAttribute('position', new THREE.Float32BufferAttribute([-10, 3, 0, 0, 0, 0, 0, 0, 0, 10, 3, 0, 0, 0, 0, 0, -.5, 3], 3));
    gullG.computeVertexNormals();
    const gulls = [];
    for (let i = 0; i < 7; i++) {
      const gm = new THREE.Mesh(gullG, new THREE.MeshBasicMaterial({ color: '#2a2020', side: THREE.DoubleSide }));
      G.add(gm); gulls.push({ gm, ph: r() * 6, rad: 200 + r() * 300, h: 300 + r() * 150, cx: r() * 1400 - 100, cz: -500 - r() * 400 });
    }
    this.anim.push((t, dt, ex) => {
      for (const b of boats) { b.bt.position.y = -20 + Math.sin(t * .9 + b.ph) * 4; b.bt.rotation.z = Math.sin(t * .7 + b.ph) * .03; b.bt.rotation.x = Math.sin(t * .6 + b.ph * 2) * .02; }
      for (const g of gulls) {
        const a = t * .25 + g.ph;
        g.gm.position.set(g.cx + Math.cos(a) * g.rad, g.h + Math.sin(t * 1.3 + g.ph) * 20, g.cz + Math.sin(a) * g.rad * .5);
        g.gm.rotation.y = -a; g.gm.scale.set(1, 1 + Math.sin(t * 8 + g.ph) * .8, 1);
      }
      updateCrowd(this.crowd, t, ex);
    });
    this.crowd = crowd(46, 17, { x0: -200, x1: 1380, z0: -200, z1: -150, ry: -Math.PI / 2 }, ['#f0f0f0', '#2a5a9a', '#d04030', '#e0b040', '#40404a', '#6ab0c0']);
    G.add(this.crowd);
    this.pointLight('#ff9040', 1.2e4, 590, 120, -120, 600);
  }

  dispose() {
    this.group.removeFromParent();
    this.group.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose());
    });
  }
}
