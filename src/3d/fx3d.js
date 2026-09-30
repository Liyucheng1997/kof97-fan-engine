// fx3d.js —— 3D 特效：GPU 实例化公告板粒子
// 两类来源：
//   1) 游戏逻辑里的 2D FX 列表（火花 / 火焰 / 尘土 / 冲击环），坐标换算到 z≈0 平面
//   2) 3D 端自己的发射器：拳上火焰、飞行道具拖尾、超必杀火柱、MAX 气焰、眩晕星星
import * as THREE from 'three';
import { GROUND_Y } from '../core.js';

const SHAPE = { glow: 0, flame: 1, streak: 2, smoke: 3, ring: 4, star: 5 };
const MAX = 4000;

function makeLayer(additive) {
  const base = new THREE.PlaneGeometry(1, 1);
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index;
  g.setAttribute('position', base.attributes.position);
  g.setAttribute('uv', base.attributes.uv);
  const pos = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const col = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const siz = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('iPos', pos); g.setAttribute('iCol', col); g.setAttribute('iSize', siz);
  g.instanceCount = 0;
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: { time: { value: 0 } },
    vertexShader: `
      attribute vec3 iPos; attribute vec4 iCol; attribute vec4 iSize;
      varying vec2 vUv; varying vec4 vCol; varying float vShape; varying float vSeed;
      void main(){
        vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
        float c = cos(iSize.z), s = sin(iSize.z);
        vec2 p = position.xy * iSize.xy;
        mv.xy += vec2(p.x*c - p.y*s, p.x*s + p.y*c);
        gl_Position = projectionMatrix * mv;
        vUv = uv; vCol = iCol; vShape = floor(iSize.w); vSeed = fract(iSize.w) * 10.0 + float(gl_InstanceID) * .137;
      }`,
    fragmentShader: `
      uniform float time;
      varying vec2 vUv; varying vec4 vCol; varying float vShape; varying float vSeed;
      void main(){
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p), a = 0.0, core = 0.0;
        if (vShape < 0.5) { a = pow(max(0.0, 1.0 - r), 2.0); core = pow(max(0.0, 1.0 - r*1.8), 3.0); }
        else if (vShape < 1.5) {
          // 火舌：底部圆润、顶部细长摆动；颜色由「热度」决定：白热核心 → 本色 → 暗红边缘
          float y = vUv.y;
          float sway = sin(y * 6.0 + time * 13.0 + vSeed) * 0.16 * y + sin(y * 13.0 - time * 21.0 + vSeed * 2.0) * 0.05 * y;
          float x = p.x + sway;
          float w = mix(0.98, 0.06, pow(y, 1.25)) * (1.0 + 0.08 * sin(time * 17.0 + vSeed * 5.0));
          float body = smoothstep(w, w * 0.15, abs(x)) * smoothstep(0.0, 0.2, y) * (1.0 - smoothstep(0.55, 1.0, y) * 0.8);
          float heat = body * (1.0 - y * 0.75) * (1.0 - abs(x) / max(w, 0.01) * 0.6);
          vec3 edge = vCol.rgb * vec3(1.0, 0.5, 0.4) * 0.7;
          vec3 mid = vCol.rgb;
          vec3 hot = mix(vCol.rgb, vec3(1.2, 1.05, 0.8), 0.6);
          vec3 fc = mix(edge, mid, smoothstep(0.1, 0.5, heat));
          fc = mix(fc, hot, smoothstep(0.62, 0.95, heat));
          a = body * vCol.a;
          if (a < 0.003) discard;
          gl_FragColor = vec4(fc * a, a);
          return;
        }
        else if (vShape < 2.5) { a = pow(max(0.0, 1.0 - abs(p.y)), 2.5) * pow(max(0.0, 1.0 - abs(p.x)), 0.6) * mix(0.35, 1.0, vUv.x); core = a * a; }
        else if (vShape < 3.5) { float n = sin(p.x*5.0+vSeed*3.0)*sin(p.y*4.0+vSeed)*0.15; a = smoothstep(1.0, 0.1, r + n) * 0.7; }
        else if (vShape < 4.5) { a = smoothstep(0.16, 0.0, abs(r - 0.82)) * step(r, 1.0); core = a * a * 0.5; }
        else { float st = max(pow(max(0.0,1.0-abs(p.x)*6.0),2.0)*(1.0-abs(p.y)), pow(max(0.0,1.0-abs(p.y)*6.0),2.0)*(1.0-abs(p.x))); a = max(st, pow(max(0.0,1.0-r),4.0)); core = a*a; }
        a *= vCol.a;
        if (a < 0.003) discard;
        vec3 col = vCol.rgb + vec3(1.0, 0.95, 0.85) * core * 1.6;
        ${additive ? 'gl_FragColor = vec4(col * a, a);' : 'gl_FragColor = vec4(col, a);'}
      }`,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = additive ? 20 : 10;
  return { mesh, pos: pos.array, col: col.array, siz: siz.array, attrs: [pos, col, siz], n: 0, geo: g, mat: m };
}

const C = (hex, k = 1) => { const c = new THREE.Color(hex); return [c.r * k, c.g * k, c.b * k]; };

export class FX3D {
  constructor(scene) {
    this.add = makeLayer(true);
    this.alpha = makeLayer(false);
    scene.add(this.alpha.mesh, this.add.mesh);
    this.list = [];
    this.time = 0;
  }

  clear() { this.list.length = 0; }

  // 3D 粒子：位置 / 速度（单位/帧，按 60fps 计）/ 寿命（帧）
  spawn(o) {
    if (this.list.length > 2400) return;
    this.list.push(Object.assign({ t: 0, life: 20, vx: 0, vy: 0, vz: 0, g: 0, drag: 1, s0: 6, s1: 6, a0: 1, a1: 0,
                                   c0: [1, 1, 1], c1: null, shape: SHAPE.glow, add: true, rot: 0, vr: 0, stretch: 1 }, o));
  }

  flame(x, y, z, col, col2, n = 1, spread = 4, up = 1.4, size = 7, life = 22) {
    for (let i = 0; i < n; i++) {
      const s = size * (.75 + Math.random() * .6);
      this.spawn({ x: x + (Math.random() - .5) * spread, y: y + (Math.random() - .5) * spread * .6, z: z + (Math.random() - .5) * spread * .6,
                   vx: (Math.random() - .5) * .4, vy: up * (.5 + Math.random() * .7), vz: (Math.random() - .5) * .3, g: -.02, drag: .96,
                   life: life * (.7 + Math.random() * .5), s0: s * 1.25, s1: s * .45, stretch: 1.55,
                   c0: C(col2, 1.35), c1: C(col, 1.15), a0: .8, a1: 0, shape: SHAPE.flame, rot: (Math.random() - .5) * .25 });
      if (Math.random() < .18) this.spawn({ x: x + (Math.random() - .5) * spread, y: y + s * .5, z, vx: (Math.random() - .5) * 1.2, vy: up * (1.2 + Math.random()), vz: (Math.random() - .5),
                   g: -.03, drag: .97, life: life * 1.4, s0: .9, s1: .5, shape: SHAPE.streak, stretch: 4, c0: C(col2, 2.4), c1: C(col, 1.6), a0: 1, a1: 0 });
      if (Math.random() < .07) this.spawn({ x, y: y + s * 1.2, z: z - 4, vx: (Math.random() - .5) * .5, vy: up * .8, drag: .97, life: life * 2.2, s0: s * .9, s1: s * 2.4,
                   a0: .22, a1: 0, c0: [.09, .07, .07], shape: SHAPE.smoke, add: false, rot: Math.random() * 6, vr: (Math.random() - .5) * .04 });
    }
  }

  sparks(x, y, z, col, n = 10, speed = 3, life = 16) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, b = (Math.random() - .5) * 2;
      const sp = speed * (.4 + Math.random() * .8);
      this.spawn({ x, y, z, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, vz: b * sp * .5, g: .12, drag: .95, life: life * (.6 + Math.random() * .6),
                   s0: 1.6, s1: 1, shape: SHAPE.streak, c0: C(col, 3), c1: C(col, 1.2), a0: 1, a1: 0, stretch: 6 });
    }
  }

  smoke(x, y, z, n = 4, col = '#8a8078', size = 12, life = 40) {
    for (let i = 0; i < n; i++) {
      this.spawn({ x: x + (Math.random() - .5) * 10, y, z: z + (Math.random() - .5) * 20, vx: (Math.random() - .5) * .8, vy: .3 + Math.random() * .5, vz: (Math.random() - .5) * .5,
                   drag: .97, life: life * (.7 + Math.random() * .6), s0: size * .6, s1: size * 1.8, a0: .35, a1: 0, c0: C(col), shape: SHAPE.smoke, add: false,
                   rot: Math.random() * 6, vr: (Math.random() - .5) * .05 });
    }
  }

  ring(x, y, z, col, r0, r1, life = 18) {
    this.spawn({ x, y, z, life, s0: r0 * 2, s1: r1 * 2, a0: 1, a1: 0, c0: C(col, 2.2), shape: SHAPE.ring });
  }

  glow(x, y, z, col, size, life = 10, k = 2) {
    this.spawn({ x, y, z, life, s0: size, s1: size * 1.4, a0: 1, a1: 0, c0: C(col, k), shape: SHAPE.glow });
  }

  update(dt) {
    const k = dt * 60;
    this.time += dt;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      p.t += k;
      if (p.t >= p.life) { this.list.splice(i, 1); continue; }
      const d = Math.pow(p.drag, k);
      p.vx *= d; p.vy *= d; p.vz *= d;
      p.vy -= p.g * k;
      p.x += p.vx * k; p.y += p.vy * k; p.z += p.vz * k;
      p.rot += p.vr * k;
    }
  }

  push(layer, x, y, z, r, g, b, a, w, h, rot, shape) {
    if (layer.n >= MAX) return;
    const i = layer.n++;
    layer.pos[i * 3] = x; layer.pos[i * 3 + 1] = y; layer.pos[i * 3 + 2] = z;
    layer.col[i * 4] = r; layer.col[i * 4 + 1] = g; layer.col[i * 4 + 2] = b; layer.col[i * 4 + 3] = a;
    layer.siz[i * 4] = w; layer.siz[i * 4 + 1] = h; layer.siz[i * 4 + 2] = rot; layer.siz[i * 4 + 3] = shape + (i % 97) / 100;
  }

  // 把逻辑层 2D 特效 + 3D 粒子写入实例缓冲
  render(gameFx, camera) {
    this.add.n = 0; this.alpha.n = 0;
    this.add.mat.uniforms.time.value = this.time;
    const Z = 14;
    for (const p of gameFx.list) {
      const k = p.t / p.life, inv = 1 - k;
      const x = p.x, y = GROUND_Y - p.y;
      switch (p.kind) {
        case 'flash': {
          const r = p.r * (.35 + k * 1.15);
          this.push(this.add, x, y, Z + 4, 1.5, 1.2, .7, inv * .8, r * 2.2, r * 2.2, 0, SHAPE.glow);
          this.push(this.add, x, y, Z + 5, 2.0, 1.8, 1.4, inv, r * 4.4, r * .32, .2, SHAPE.streak);
          this.push(this.add, x, y, Z + 5, 2.0, 1.8, 1.4, inv, r * 3.2, r * .3, 1.77, SHAPE.streak);
          this.push(this.add, x, y, Z + 3, 1.6, .9, .3, inv * .55, r * (1.6 + k * 3), r * (1.6 + k * 3), 0, SHAPE.ring);
          break;
        }
        case 'guard':
          this.push(this.add, x, y, Z, .7, 1.3, 2.4, inv, 16 + k * 26, 16 + k * 26, 0, SHAPE.ring);
          this.push(this.add, x, y, Z, .5, .9, 1.8, inv * .6, 18, 18, 0, SHAPE.glow);
          break;
        case 'streak': {
          const c = new THREE.Color(p.col);
          this.push(this.add, x, y, Z + 2, c.r * 2.6, c.g * 2.6, c.b * 2.6, inv, p.len * 2.2, 1.3, Math.atan2(p.vy, p.vx), SHAPE.streak);
          break;
        }
        case 'dot': { const c = new THREE.Color(p.col); this.push(this.add, x, y, Z, c.r * 2.4, c.g * 2.4, c.b * 2.4, inv, 3, 3, 0, SHAPE.glow); break; }
        case 'dust': { const c = new THREE.Color(p.col); this.push(this.alpha, x, y + 2, 4, c.r * .8, c.g * .8, c.b * .8, inv * .55, p.r * (1 + k * 2.2) * 3, p.r * (1 + k * 2.2) * 2.4, p.x * .1, SHAPE.smoke); break; }
        case 'ring': {
          const c = new THREE.Color(p.col), r = p.r0 + (p.r1 - p.r0) * k;
          this.push(this.add, x, y, Z, c.r * 2, c.g * 2, c.b * 2, inv * .9, r * 2.2, r * 2.2, 0, SHAPE.ring);
          break;
        }
        case 'flame': {
          const c = new THREE.Color(p.col), c2 = new THREE.Color(p.col2 || '#ffd24a');
          const r = p.r * (1 - k * .45);
          const m = Math.min(1, k * 1.6);
          this.push(this.add, x, y + r * .8, Z, (c2.r + (c.r - c2.r) * m) * 1.15, (c2.g + (c.g - c2.g) * m) * 1.15, (c2.b + (c.b - c2.b) * m) * 1.15, inv * .8, r * 3.4, r * 5.2, 0, SHAPE.flame);
          break;
        }
      }
    }
    for (const p of this.list) {
      const k = p.t / p.life;
      const s = p.s0 + (p.s1 - p.s0) * k, a = p.a0 + (p.a1 - p.a0) * k;
      const c = p.c1 ? [p.c0[0] + (p.c1[0] - p.c0[0]) * k, p.c0[1] + (p.c1[1] - p.c0[1]) * k, p.c0[2] + (p.c1[2] - p.c0[2]) * k] : p.c0;
      let rot = p.rot, w = s, h = s;
      if (p.shape === SHAPE.streak) {
        // 速度方向投影到屏幕
        const v = new THREE.Vector3(p.vx, p.vy, p.vz).transformDirection(camera.matrixWorldInverse);
        rot = Math.atan2(v.y, v.x); w = s * p.stretch * (.5 + Math.hypot(p.vx, p.vy, p.vz) * .4); h = s;
      } else if (p.shape === SHAPE.flame) { w = s; h = s * p.stretch; }
      this.push(p.add ? this.add : this.alpha, p.x, p.y, p.z, c[0], c[1], c[2], a, w, h, rot, p.shape);
    }
    for (const L of [this.add, this.alpha]) {
      L.geo.instanceCount = L.n;
      for (const at of L.attrs) { at.needsUpdate = true; at.clearUpdateRanges?.(); at.addUpdateRange?.(0, L.n * at.itemSize); }
    }
  }
}

export { SHAPE };
