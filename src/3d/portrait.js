// portrait.js —— 选人页的 3D 角色卡片与场景缩略图（共用一个离屏 WebGL 上下文）
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ANIM } from '../pose.js';
import { Character3D } from './character.js';
import { Stage3D } from './stage3d.js';

export class Portraits {
  constructor() {
    const r = this.r = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    r.setPixelRatio(1);
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.shadowMap.enabled = true;
    this.scene = new THREE.Scene();
    this.scene.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), .04).texture;
    this.scene.environmentIntensity = .6;
    const key = new THREE.DirectionalLight('#fff1e0', 2.6); key.position.set(90, 150, 170);
    const rim = new THREE.DirectionalLight('#8fb8ff', 3.2); rim.position.set(-110, 100, -130);
    const rim2 = new THREE.DirectionalLight('#ff9a60', 1.6); rim2.position.set(140, 40, -90);
    this.scene.add(key, rim, rim2, new THREE.HemisphereLight('#c8d0ff', '#302420', .8));
    this.cam = new THREE.PerspectiveCamera(24, 1, 5, 2000);
    this.chars = {};
    this.t0 = performance.now();
    this.fake = {};
  }

  char(id) {
    if (!this.chars[id]) {
      const c = new Character3D(id, id);
      this.scene.add(c.root, c.world);
      this.chars[id] = c;
      this.fake[id] = { charId: id, state: 'idle', move: null, moveId: null, anim: ANIM.idle, aframe: 0, hitstop: 0, freeze: 0, flash: 0, facing: 1, maxMode: 0, pose: null, x: 0, z: 0, opp: null, pad: null, grounded: true };
    }
    return this.chars[id];
  }

  draw(id, ctx, tick, selected, view = {}) {
    const w = ctx.canvas.width, h = ctx.canvas.height;
    if (this.r.domElement.width !== w || this.r.domElement.height !== h) this.r.setSize(w, h, false);
    const t = (performance.now() - this.t0) / 1000;
    for (const k in this.chars) { this.chars[k].root.visible = this.chars[k].world.visible = k === id; }
    const c = this.char(id), f = this.fake[id];
    f.aframe = t * 60;
    c.update(f, 0, 0, 1 / 60, 0, t);
    const yaw = view.yaw ?? .62 + Math.sin(t * .5) * .14, d = view.dist ?? 250;
    this.cam.aspect = w / h; this.cam.updateProjectionMatrix();
    this.cam.position.set(Math.sin(yaw) * d, view.camY ?? 62, Math.cos(yaw) * d);
    this.cam.lookAt(0, view.lookY ?? 48, 0);
    this.r.render(this.scene, this.cam);
    ctx.drawImage(this.r.domElement, 0, 0, w, h);
  }

  // 场景缩略图：临时搭一次场景，渲染一帧后释放
  stage(i, ctx) {
    const w = ctx.canvas.width, h = ctx.canvas.height;
    this.r.setSize(w, h, false);
    const scene = new THREE.Scene();
    scene.environment = this.scene.environment;
    const st = new Stage3D(i), e = st.env;
    scene.add(st.group);
    scene.fog = new THREE.FogExp2(e.fog[0], e.fog[1]);
    scene.add(new THREE.HemisphereLight(e.hemi[0], e.hemi[1], e.hemi[2]));
    const key = new THREE.DirectionalLight(e.key[0], e.key[1]); key.position.copy(e.key[2]).multiplyScalar(500).add(new THREE.Vector3(590, 0, 0)); key.target.position.set(590, 0, 0);
    scene.add(key, key.target);
    st.update(1, 0, 0);
    const cam = new THREE.PerspectiveCamera(40, w / h, 4, 14000);
    cam.position.set(590, 90, 420); cam.lookAt(590, 110, -200);
    this.r.toneMappingExposure = e.exposure;
    this.r.render(scene, cam);
    ctx.drawImage(this.r.domElement, 0, 0, w, h);
    this.r.toneMappingExposure = 1;
    st.dispose();
  }
}
