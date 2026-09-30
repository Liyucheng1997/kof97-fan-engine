// main3d.js —— 3D 版入口：逻辑仍是 60fps 定帧，渲染按显示器刷新率插值
import { DT } from './core.js';
import { Game } from './game.js';
import { setupShell } from './shell.js';
import { endFrameGlobal } from './input.js';
import { Renderer3D } from './3d/renderer.js';
import { Portraits } from './3d/portrait.js';

const $ = id => document.getElementById(id);
const game = new Game(null);
game.modeCount = 5;
const r3d = new Renderer3D($('wrap'), game);
const portraits = new Portraits();

window.addEventListener('keydown', () => { game.audio.init(); game.audio.resume(); }, { once: true });

function resize() {
  const wrap = $('wrap');
  const availW = wrap.parentElement.clientWidth || window.innerWidth - 32;
  const availH = Math.max(300, window.innerHeight - 250);
  let w = availW, h = w * 9 / 16;
  if (h > availH) { h = availH; w = h * 16 / 9; }
  wrap.style.width = Math.floor(w) + 'px'; wrap.style.height = Math.floor(h) + 'px';
  r3d.resize();
}
window.addEventListener('resize', resize);
document.addEventListener('fullscreenchange', resize);
const updateShell = setupShell(game, resize, {
  portrait: (id, ctx, tick, selected) => portraits.draw(id, ctx, tick, selected),
  stageThumb: (i, ctx) => portraits.stage(i, ctx),
});
window.addEventListener('keydown', e => {
  if (e.code === 'F2') { e.preventDefault(); if (!document.fullscreenElement) $('wrap').requestFullscreen?.().catch(() => {}); else document.exitFullscreen?.(); }
  if (e.code === 'F3') { e.preventDefault(); game.audio.bgmOn = !game.audio.bgmOn; }
});

await game.ready;
let acc = 0, last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(100, now - last); last = now;
  if (game.paused || $('guide').open) { acc = 0; endFrameGlobal(); }
  else {
    acc += dt; let steps = 0;
    while (acc >= DT && steps++ < 5) { r3d.beforeStep(); game.update(); acc -= DT; }
    if (steps >= 5) acc = 0;
  }
  if (game.phase !== 'select') r3d.render(dt / 1000, Math.min(1, acc / DT));
  updateShell();
}
updateShell(); resize(); requestAnimationFrame(frame);
window.game = game; window.r3d = r3d; window.portraits = portraits;
// 调试：手动推进 n 个逻辑帧并渲染（后台标签页里 rAF 会被暂停）
window.step = n => { for (let i = 0; i < n; i++) { r3d.beforeStep(); game.update(); r3d.render(1 / 60, 0); } return game.frame; };
