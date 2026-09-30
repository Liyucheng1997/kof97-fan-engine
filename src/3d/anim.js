// anim.js —— 3D 端的动画采样：
//  · 循环动作（待机 / 走 / 跑）用 Catmull-Rom 样条，速度连续，不再有关键帧拐点
//  · 招式动作按目标姿势挑缓动：出拳/出腿用 easeOutCubic（快出慢收），其它用正弦缓入缓出
//  · 支持小数帧，配合渲染插值在高刷新率下依然顺滑
import { POSE } from '../pose.js';

export const JOINTS = ['hip', 'chest', 'head', 'eB', 'hB', 'eF', 'hF', 'kB', 'ftB', 'kF', 'ftF'];

export function newPose() {
  const o = { handF: 'fist', handB: 'fist' };
  for (const k of JOINTS) o[k] = [0, 0];
  return o;
}

export function copyPose(dst, src) {
  for (const k of JOINTS) { dst[k][0] = src[k][0]; dst[k][1] = src[k][1]; }
  dst.handF = src.handF || 'fist'; dst.handB = src.handB || 'fist';
  return dst;
}

// 击打帧（缓出）
const STRIKE = new Set(['jabHit', 'strongHit', 'uppercut', 'lowJab', 'lowStrong', 'kickLow', 'kickHigh', 'roundhouse',
  'sweep', 'airPunch', 'airKick', 'airDown', 'blowback', 'fireCast', 'dpRise', 'clawSwipe', 'dmBurst', 'slide']);
// 手型
const HANDS = {
  fireCast: ['open', 'fist'], clawSwipe: ['claw', 'claw'], clawWind: ['claw', 'claw'], grabWind: ['open', 'open'],
  dmBurst: ['open', 'open'], taunt: ['open', 'fist'], dmCharge: ['fist', 'fist'], getup: ['open', 'open'], down: ['open', 'open'],
  roll2: ['open', 'open'], hitair: ['open', 'open'], blowaway: ['open', 'open'],
};

const easeOut = t => 1 - (1 - t) * (1 - t) * (1 - t);
const easeIO = t => .5 - .5 * Math.cos(Math.PI * t);

function setHands(out, name) {
  const h = HANDS[name];
  out.handF = h ? h[0] : 'fist'; out.handB = h ? h[1] : 'fist';
}

function lerpPose(out, a, b, t) {
  for (const k of JOINTS) {
    out[k][0] = a[k][0] + (b[k][0] - a[k][0]) * t;
    out[k][1] = a[k][1] + (b[k][1] - a[k][1]) * t;
  }
}

function catmull(out, p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  for (const k of JOINTS) for (let c = 0; c < 2; c++) {
    const a = p0[k][c], b = p1[k][c], d = p2[k][c], e = p3[k][c];
    out[k][c] = .5 * (2 * b + (-a + d) * t + (2 * a - 5 * b + 4 * d - e) * t2 + (-a + 3 * b - 3 * d + e) * t3);
  }
}

export function sampleEased(anim, f, out) {
  const ks = anim.keys;
  const last = ks[ks.length - 1][0];
  let t = f;
  if (anim.loop && last > 0) t = ((f % last) + last) % last;
  if (t <= ks[0][0] || ks.length === 1) { copyPose(out, POSE[ks[0][1]]); setHands(out, ks[0][1]); return out; }
  for (let i = 0; i < ks.length - 1; i++) {
    const [f0, n0] = ks[i], [f1, n1] = ks[i + 1];
    if (t < f0 || t > f1) continue;
    const span = f1 - f0;
    const k = span <= 0 ? 1 : (t - f0) / span;
    if (anim.loop) {
      // 首尾关键帧相同：去掉最后一个构成环
      const n = ks.length - 1;
      const at = j => POSE[ks[((j % n) + n) % n][1]];
      catmull(out, at(i - 1), at(i), at(i + 1), at(i + 2), k);
      setHands(out, k < .5 ? n0 : n1);
    } else {
      const e = STRIKE.has(n1) ? easeOut(k) : easeIO(k);
      lerpPose(out, POSE[n0], POSE[n1], e);
      setHands(out, e < .35 ? n0 : n1);
    }
    return out;
  }
  const lastName = ks[ks.length - 1][1];
  copyPose(out, POSE[lastName]); setHands(out, lastName);
  return out;
}
