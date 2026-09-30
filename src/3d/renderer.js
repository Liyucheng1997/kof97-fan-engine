// renderer.js —— 3D 渲染管线：场景 / 灯光 / 后期 / 导演镜头 / 特效发射
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GROUND_Y, clamp, lerp, toWorld } from '../core.js';
import { Character3D } from './character.js';
import { Stage3D } from './stage3d.js';
import { FX3D, SHAPE } from './fx3d.js';
import { HUD3D } from './hud3d.js';

const FIRE = {
  kyo:   ['#ff4a0a', '#ffd84a'],
  iori:  ['#7a1ee0', '#f0b8ff'],
  terry: ['#ff7a10', '#ffe890'],
};
const damp = (a, b, rate, dt) => lerp(a, b, 1 - Math.exp(-rate * dt));

export class Renderer3D {
  constructor(container, game) {
    this.game = game;
    this.container = container;
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.0;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.domElement.className = 'gl';
    container.prepend(r.domElement);
    this.hudCanvas = container.querySelector('#screen');
    this.hud = new HUD3D(this.hudCanvas);

    const scene = this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, 16 / 9, 4, 14000);
    const pm = new THREE.PMREMGenerator(r);
    scene.environment = pm.fromScene(new RoomEnvironment(), .04).texture;

    this.hemi = new THREE.HemisphereLight('#ffffff', '#222222', .7);
    this.key = new THREE.DirectionalLight('#ffffff', 2);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    Object.assign(this.key.shadow.camera, { left: -260, right: 260, top: 260, bottom: -60, near: 10, far: 1600 });
    this.key.shadow.bias = -.0004; this.key.shadow.normalBias = .6;
    this.rim = new THREE.DirectionalLight('#ffffff', 2);
    this.rim2 = new THREE.DirectionalLight('#ffffff', 1);
    scene.add(this.hemi, this.key, this.key.target, this.rim, this.rim.target, this.rim2, this.rim2.target);
    this.dyn = [];
    for (let i = 0; i < 4; i++) { const l = new THREE.PointLight('#ffffff', 0, 360, 2); scene.add(l); this.dyn.push(l); }

    // 超必杀时压暗背景的幕布（在角色身后）
    this.veil = new THREE.Mesh(new THREE.PlaneGeometry(6000, 3000), new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0, depthWrite: false, fog: false }));
    this.veil.position.set(590, 600, -34); this.veil.renderOrder = 5;
    scene.add(this.veil);

    this.fx = new FX3D(scene);

    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(r, rt);
    this.composer.addPass(new RenderPass(scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), .55, .45, .92);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.chars = [null, null];
    this.charKey = ['', ''];
    this.stage = null; this.stageKind = -1;
    this.prev = [{ x: 0, z: 0 }, { x: 0, z: 0 }];
    this.cam = { pos: new THREE.Vector3(590, 90, 400), look: new THREE.Vector3(590, 55, 0), fov: 30 };
    this.shot = { kind: 'base', t: 0, who: null };
    this.dim = 0; this.time = 0; this.excite = 0;
    this.lightReq = [];
    this.texts = [];
    this.hookGame(game);
    this.resize();
  }

  // 在游戏事件上挂镜头与特效
  hookGame(g) {
    const wrap = (name, fn) => { const o = g[name].bind(g); g[name] = (...a) => { const r = o(...a); fn(...a); return r; }; };
    wrap('onSuperFreeze', (f) => {
      this.shot = { kind: 'super', t: 0, who: f };
      const c = this.chars[f.side], P = c ? c.P : { aura: '#ffffff', aura2: '#ffffff' };
      const ch = c ? c.jw.chest : new THREE.Vector3(f.x, 50, 0);
      this.fx.ring(ch.x, ch.y, -8, P.aura2, 8, 90, 26);
      this.fx.ring(ch.x, ch.y, -8, P.aura, 4, 60, 34);
      this.fx.sparks(ch.x, ch.y, 8, P.aura2, 40, 5, 30);
      this.flashLight(ch.x, ch.y, 30, P.aura, 6e3, 30);
      this.excite = 1;
    });
    wrap('onHit', (def, atk, h) => {
      const px = def.x * .62 + atk.x * .38;
      const py = def.z + clamp(h.box.y + h.box.h * .5, 20, 90);
      const pw = h.power || 0;
      this.fx.sparks(px, py, 12, pw >= 2 ? '#ffd070' : '#fff0c0', 8 + pw * 8, 3 + pw * 1.5, 14 + pw * 4);
      if (pw >= 2) { this.fx.ring(px, py, 14, '#ffffff', 6, 60, 16); this.cam.kick = 1; }
      const col = FIRE[atk.charId] && h.fx && h.fx.startsWith('flame') ? FIRE[atk.charId][0] : h.fx === 'geyser' ? '#3fa0ff' : '#ffc070';
      this.flashLight(px, py, 30, col, (1 + pw) * 1.2e3, 10);
      this.excite = Math.min(1, this.excite + .25 + pw * .15);
    });
    wrap('onKO', (loser, winner) => {
      if (g.phase !== 'ko') return;
      this.shot = { kind: 'ko', t: 0, who: loser, win: winner };
      this.excite = 1;
      const c = this.chars[loser.side];
      const p = c ? c.jw.chest : new THREE.Vector3(loser.x, 50, 0);
      this.fx.ring(p.x, p.y, 10, '#ffffff', 10, 140, 30);
      this.fx.sparks(p.x, p.y, 10, '#ffe0a0', 50, 6, 30);
    });
  }

  flashLight(x, y, z, col, intensity, life) { this.lightReq.push({ x, y, z, col, i: intensity, life, t: 0, persist: true }); }

  resize() {
    const box = this.container.getBoundingClientRect();
    const w = Math.max(320, box.width | 0), h = Math.max(180, box.height | 0);
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.composer.setPixelRatio?.(this.renderer.getPixelRatio());
    this.bloom.resolution.set(w / 2, h / 2);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.hud.resize(w, h, Math.min(window.devicePixelRatio || 1, 2));
    this.size = [w, h];
  }

  // 同步角色 / 场景
  sync() {
    const g = this.game;
    if (g.stageChoice !== this.stageKind) {
      this.stage?.dispose();
      this.stage = new Stage3D(g.stageChoice);
      this.stageKind = g.stageChoice;
      this.scene.add(this.stage.group);
      const e = this.stage.env;
      this.scene.fog = new THREE.FogExp2(e.fog[0], e.fog[1]);
      this.hemi.color.set(e.hemi[0]); this.hemi.groundColor.set(e.hemi[1]); this.hemi.intensity = e.hemi[2];
      this.key.color.set(e.key[0]); this.key.intensity = e.key[1]; this.keyDir = e.key[2].clone().normalize();
      this.rim.color.set(e.rim[0]); this.rim.intensity = e.rim[1]; this.rimDir = e.rim[2].clone().normalize();
      this.rim2.color.set(e.rim2[0]); this.rim2.intensity = e.rim2[1]; this.rim2Dir = e.rim2[2].clone().normalize();
      this.renderer.toneMappingExposure = e.exposure;
      this.scene.environmentIntensity = e.env;
      this.base = { hemi: e.hemi[2], key: e.key[1], rim: e.rim[1], rim2: e.rim2[1] };
    }
    for (let i = 0; i < 2; i++) {
      const f = g.fighters[i];
      const k = f ? `${f.charId}:${f.paletteName}` : '';
      if (k === this.charKey[i]) continue;
      this.chars[i]?.dispose();
      this.chars[i] = f ? new Character3D(f.charId, f.paletteName) : null;
      if (this.chars[i]) this.scene.add(this.chars[i].root, this.chars[i].world);
      this.charKey[i] = k;
      if (f) this.prev[i] = { x: f.x, z: f.z };
    }
  }

  beforeStep() {
    const fs = this.game.fighters;
    for (let i = 0; i < fs.length; i++) this.prev[i] = { x: fs[i].x, z: fs[i].z };
  }

  render(dt, alpha) {
    const g = this.game;
    dt = Math.min(dt, .05);
    this.time += dt;
    this.sync();
    if (!g.fighters.length) return;
    const frozenAll = g.paused || g.freeze > 0;
    const a = frozenAll ? 1 : alpha;

    // 角色
    for (let i = 0; i < 2; i++) {
      const f = g.fighters[i], c = this.chars[i];
      let pv = this.prev[i];
      if (Math.abs(pv.x - f.x) > 40) pv = { x: f.x, z: f.z };
      const rx = lerp(pv.x, f.x, a), ry = lerp(pv.z, f.z, a);
      c.update(f, rx, ry, g.paused ? 0 : dt, frozenAll ? 0 : alpha, this.time, { victory: g.phase === 'matchover', frozen: g.paused });
    }

    this.excite = Math.max(0, this.excite - dt * .35);
    if (!g.paused) {
      this.stage.update(this.time, dt, this.excite);
      this.emit(dt);
      this.fx.update(g.freeze > 0 ? dt * .25 : g.slowmo > 0 ? dt * .4 : dt);
    }
    this.fx.render(g.fx, this.camera);
    this.updateLights(dt);
    this.updateCamera(dt);
    this.composer.render(dt);
    this.drawHud();
  }

  // ───────── 特效发射 ─────────
  emit(dt) {
    const g = this.game, fx = this.fx, k = dt * 60;
    const n = x => { const v = x * k; return Math.floor(v) + (Math.random() < v % 1 ? 1 : 0); };
    for (let i = 0; i < 2; i++) {
      const f = g.fighters[i], c = this.chars[i], J = c.jw, P = c.P;
      const [fc, fc2] = FIRE[f.charId] || FIRE.kyo;
      const m = f.move;
      if (m && (m.type === 'special' || m.type === 'dm')) {
        const fire = m.hits.some(h => h.fx && (h.fx.startsWith('flame') || h.fx === 'geyser'));
        const active = f.mframe >= m.startup && f.mframe < m.startup + m.active;
        const warm = f.mframe < m.startup + m.active + 4;
        if (fire && warm) {
          fx.flame(J.handF.x, J.handF.y, J.handF.z, fc, fc2, n(active ? 2.2 : 1.2), 3, 1, active ? 7 : 5, 16);
          if (m.type === 'dm' || f.charId === 'iori') fx.flame(J.handB.x, J.handB.y, J.handB.z, fc, fc2, n(1), 3, 1, 5, 14);
          this.lightReq.push({ x: J.handF.x, y: J.handF.y, z: 20, col: fc, i: 1.2e3 });
        }
        if (m.type === 'dm' && active) {
          for (const { box } of f.activeHits().length ? f.activeHits() : m.hits.filter(h => f.mframe >= h.f[0] && f.mframe <= h.f[1]).map(h => ({ box: f.wb(h.box) }))) {
            let x0 = box.x, x1 = box.x + box.w;
            const y0 = GROUND_Y - box.y - box.h, y1 = GROUND_Y - box.y;
            const geyser = f.moveId === 'powerGeyser';
            // 大蛇薙 / 喷泉：火焰从身前向外推进，像一道波
            const prog = clamp((f.mframe - m.startup + 2) / Math.max(4, m.active * .55), .15, 1);
            if (f.facing > 0) x1 = lerp(x0, x1, prog); else x0 = lerp(x1, x0, prog);
            const cnt = n(geyser ? 10 : 9);
            for (let j = 0; j < cnt; j++) {
              const x = lerp(x0, x1, Math.random()), y = geyser ? y0 + Math.random() * 12 : lerp(y0, y1, Math.random() * .55);
              if (geyser) fx.spawn({ x, y, z: (Math.random() - .5) * 30, vy: 5 + Math.random() * 4, vx: (Math.random() - .5), drag: .97, life: 26, s0: 16, s1: 6, stretch: 2.6,
                                       c0: [1.2, 2.2, 4], c1: [.2, .6, 2.4], a0: .9, a1: 0, shape: SHAPE.flame });
              else fx.flame(x, y, (Math.random() - .5) * 26, fc, fc2, 1, 4, 2.4, 17, 28);
            }
            this.lightReq.push({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: 30, col: f.moveId === 'powerGeyser' ? '#5ab0ff' : fc, i: 6e3 });
          }
          if (f.moveId === 'yaotome' || f.moveId === 'mushiki' || f.moveId === 'busterWolf')
            fx.flame(J.chest.x, J.chest.y, J.chest.z, fc, fc2, n(2), 10, .6, 10, 14);
        }
        if (f.moveId === 'oniyaki' && active) for (let j = 0; j < n(3); j++) {
          const a = this.time * 18 + j * 2;
          fx.flame(J.chest.x + Math.cos(a) * 12, J.chest.y - 16 + Math.random() * 40, Math.sin(a) * 12, fc, fc2, 1, 2, 2, 9, 18);
        }
        if (f.moveId === 'risingTackle' && active) fx.sparks(J.hip.x, J.hip.y, 0, '#fff4c0', n(2), 2.5, 10);
      }
      // 乱舞中持续火焰
      if (f.rushSeq) fx.flame(f.rushSeq.target.x + (Math.random() - .5) * 20, 30 + Math.random() * 50, 10, fc, fc2, n(1.5), 6, 1.2, 12, 18);
      // MAX 气焰
      if (f.maxMode > 0) {
        for (const p of [J.hip, J.chest, J.footF, J.footB]) fx.flame(p.x, p.y - 4, p.z - 6, P.aura, P.aura, n(.3), 10, 1.8, 8, 20);
        if (Math.random() < .3 * k) fx.spawn({ x: J.hip.x + (Math.random() - .5) * 30, y: 5, z: (Math.random() - .5) * 20, vy: 2 + Math.random() * 2, life: 30, s0: 2.4, s1: 1, shape: SHAPE.star, c0: [3, 3, 2.4] });
        this.lightReq.push({ x: J.chest.x, y: J.chest.y, z: 30, col: P.aura, i: 1e3 });
      }
      // 眩晕星星
      if (f.dizzy > 0) for (let s = 0; s < 3; s++) {
        const a = this.time * 5 + s * 2.094;
        fx.spawn({ x: J.head.x + Math.cos(a) * 11, y: J.head.y + 9, z: Math.sin(a) * 11, life: 1.5, s0: 5, s1: 5, shape: SHAPE.star, c0: [3, 2.6, .8] });
      }
      // 奔跑扬尘
      if (f.state === 'run' && Math.random() < .25 * k) fx.smoke(J.footB.x, 2, 0, 1, '#8a8278', 8, 26);
    }
    // 飞行道具
    for (const p of g.projectiles) {
      const c = this.chars[p.owner.side];
      const [fc, fc2] = FIRE[p.owner.charId] || FIRE.kyo;
      const x = p.x, y = GROUND_Y - p.y + (p.spec.ground ? 10 : 0);
      if (p.owner.charId === 'terry') {
        for (let j = 0; j < n(3); j++) fx.spawn({ x: x + (Math.random() - .5) * 10, y: 2, z: (Math.random() - .5) * 16, vy: 2.6 + Math.random() * 2, vx: -p.facing * .3, drag: .95, life: 20, s0: 12, s1: 4, stretch: 2.8,
          c0: [1.5, 1.05, .35], c1: [1.2, .4, .05], a0: .75, a1: 0, shape: SHAPE.flame });
      } else {
        fx.flame(x, y - 10, 0, fc, fc, n(2), 10, 1.8, 13, 20); fx.flame(x, y - 8, 2, fc2, fc, n(1), 5, 1.4, 8, 14);
      }
      fx.spawn({ x, y, z: 6, life: 1.4, s0: 34, s1: 34, shape: SHAPE.glow, c0: new THREE.Color(fc).toArray().map(v => v * 1.1), a0: .8 });
      fx.spawn({ x, y, z: 7, life: 1.4, s0: 12, s1: 12, shape: SHAPE.glow, c0: new THREE.Color(fc2).toArray(), a0: .9 });
      this.lightReq.push({ x, y, z: 25, col: fc, i: 3e3 });
      void c;
    }
  }

  updateLights(dt) {
    const req = this.lightReq;
    for (let i = req.length - 1; i >= 0; i--) {
      const r = req[i];
      if (r.persist) { r.t += dt * 60; r.cur = r.i * Math.max(0, 1 - r.t / r.life); if (r.t >= r.life) { req.splice(i, 1); } }
      else r.cur = r.i;
    }
    const sorted = req.filter(r => r.cur > 0).sort((a, b) => b.cur - a.cur);
    for (let i = 0; i < this.dyn.length; i++) {
      const l = this.dyn[i], r = sorted[i];
      if (r) { l.position.set(r.x, r.y, r.z); l.color.set(r.col); l.intensity = r.cur; }
      else l.intensity = 0;
    }
    for (let i = req.length - 1; i >= 0; i--) if (!req[i].persist) req.splice(i, 1);

    const g = this.game;
    this.dim = damp(this.dim, g.freeze > 0 ? 1 : 0, g.freeze > 0 ? 14 : 5, dt);
    this.veil.material.opacity = this.dim * .72;
    const b = this.base;
    this.hemi.intensity = b.hemi * (1 - this.dim * .6);
    this.key.intensity = b.key * (1 - this.dim * .25);
    this.rim.intensity = b.rim * (1 - this.dim * .5);
    this.rim2.intensity = b.rim2 * (1 - this.dim * .5);
    for (const l of this.stage.lights) l.visible = this.dim < .5;
  }

  // ───────── 导演镜头 ─────────
  updateCamera(dt) {
    const g = this.game, cam = this.cam, [A, B] = this.chars;
    const fa = g.fighters[0], fb = g.fighters[1];
    const ax = A.root.position.x, bx = B.root.position.x, ay = A.root.position.y, by = B.root.position.y;
    const mid = (ax + bx) / 2, sep = Math.abs(ax - bx), top = Math.max(ay, by);
    const dist = clamp(190 + sep * .72, 250, 420) + top * .55;
    const want = { pos: new THREE.Vector3(mid, 66 + top * .6 + dist * .06, dist), look: new THREE.Vector3(mid, 50 + top * .7, 0), fov: 30, rate: 5 };

    const shot = this.shot;
    shot.t += dt;
    if (g.phase === 'roundstart' && g.phaseT < 64) {
      const k = clamp(g.phaseT / 64, 0, 1), e = 1 - (1 - k) ** 3;
      want.pos.set(mid + lerp(-260, 0, e), lerp(170, want.pos.y, e), lerp(520, dist, e));
      want.rate = 9;
      if (g.phaseT < 2) { cam.pos.copy(want.pos); cam.look.copy(want.look); }
    }
    if (shot.kind === 'super' && g.freeze > 0 && shot.who) {
      const f = shot.who, c = this.chars[f.side], ch = c.jw.chest;
      want.pos.set(ch.x + f.facing * 105, ch.y + 8, 175);
      want.look.set(ch.x + f.facing * 8, ch.y - 6, 0);
      want.fov = 28; want.rate = 10;
    } else if (shot.kind === 'super' && g.freeze <= 0) shot.kind = 'base';
    if (shot.kind === 'ko' && (g.phase === 'ko' || g.phase === 'timeover') && g.phaseT < 96) {
      const c = this.chars[shot.who.side], p = c.jw.hip;
      const th = .55 - shot.t * .12;
      want.look.set(p.x, Math.max(26, p.y + 6), 0);
      want.pos.set(p.x + Math.sin(th) * 170 * -shot.who.facing, 46 + p.y * .4, Math.cos(th) * 170);
      want.fov = 28; want.rate = 4;
    }
    if (g.phase === 'matchover') {
      const w = g.fighters[g.wins[0] >= 2 || (g.mode === 'team' && g.teamIdx && g.teamIdx[1] >= 3) ? 0 : 1];
      const c = this.chars[w.side], p = c.jw.chest;
      const th = .35 + Math.sin(this.time * .4) * .18;
      want.look.set(p.x, p.y + 2, 0);
      want.pos.set(p.x + Math.sin(th) * 150 * w.facing, p.y + 16, Math.cos(th) * 150);
      want.fov = 27; want.rate = 2.5;
    }
    cam.pos.x = damp(cam.pos.x, want.pos.x, want.rate, dt); cam.pos.y = damp(cam.pos.y, want.pos.y, want.rate, dt); cam.pos.z = damp(cam.pos.z, want.pos.z, want.rate, dt);
    cam.look.x = damp(cam.look.x, want.look.x, want.rate * 1.3, dt); cam.look.y = damp(cam.look.y, want.look.y, want.rate * 1.3, dt); cam.look.z = damp(cam.look.z, want.look.z, want.rate, dt);
    cam.kick = Math.max(0, (cam.kick || 0) - dt * 6);
    cam.fov = damp(cam.fov, want.fov - (cam.kick || 0) * 1.6, 8, dt);

    const C = this.camera;
    C.position.copy(cam.pos); C.lookAt(cam.look);
    if (g.shakeT > 0) {
      const amp = g.shakeAmp * (g.shakeT / 26) * .9;
      C.position.x += (Math.random() - .5) * amp * 2; C.position.y += (Math.random() - .5) * amp * 1.2;
    }
    if (Math.abs(C.fov - cam.fov) > .01) { C.fov = cam.fov; C.updateProjectionMatrix(); }
    C.updateMatrixWorld();

    // 光源跟随
    const L = this.key;
    L.target.position.set(mid, 40, 0); L.position.copy(L.target.position).addScaledVector(this.keyDir, 700);
    this.rim.target.position.set(mid, 60, 0); this.rim.position.copy(this.rim.target.position).addScaledVector(this.rimDir, 500);
    this.rim2.target.position.set(mid, 60, 0); this.rim2.position.copy(this.rim2.target.position).addScaledVector(this.rim2Dir, 500);
    this.veil.position.x = mid;
    void fa; void fb; void bx; void by;
  }

  project(x, y, z) {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    return { x: (v.x * .5 + .5) * this.size[0], y: (-v.y * .5 + .5) * this.size[1], z: v.z };
  }

  drawHud() {
    const g = this.game;
    const texts = [];
    for (const p of g.fx.list) if (p.kind === 'text') {
      const k = p.t / p.life, s = this.project(p.x, GROUND_Y - p.y, 20);
      texts.push({ x: s.x, y: s.y, str: p.str, col: p.col, a: k > .75 ? (1 - k) * 4 : 1, scale: 1 + Math.max(0, .3 - k) * 2 });
    }
    this.hud.draw(g, { texts, superFlash: g.superFlash, hitFlash: g.hitFlash, dim: this.dim });
    if (g.showBoxes) {
      const list = [];
      const q = (b, col, fill) => list.push({ col, fill, p: [this.project(b.x, GROUND_Y - b.y, 0), this.project(b.x + b.w, GROUND_Y - b.y, 0), this.project(b.x + b.w, GROUND_Y - b.y - b.h, 0), this.project(b.x, GROUND_Y - b.y - b.h, 0)] });
      for (const f of g.fighters) {
        for (const hb of f.hurtboxes()) q(hb, 'rgba(60,200,255,.9)');
        q(f.pushbox(), 'rgba(255,255,255,.35)');
        for (const { box } of f.activeHits()) q(box, 'rgba(255,60,60,.95)', 'rgba(255,40,40,.2)');
      }
      for (const p of g.projectiles) q(toWorld(p.spec.box, p.x, p.y, p.facing), 'rgba(255,140,40,.9)');
      this.hud.boxes(list);
    }
  }
}
