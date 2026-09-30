// hud3d.js —— 高分辨率 HUD（叠在 WebGL 画面上的 2D 画布）
import { MAX_HP, MAX_POWER, MAX_STOCK, clamp, lerp } from '../core.js';

const FONT = '"Arial Black", "Segoe UI", "Microsoft YaHei", sans-serif';

export class HUD3D {
  constructor(canvas) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 1; this.h = 1; this.s = 1;
    this.shake = [0, 0];
  }

  resize(w, h, dpr) {
    this.c.width = Math.round(w * dpr); this.c.height = Math.round(h * dpr);
    this.w = w; this.h = h; this.dpr = dpr;
    this.s = w / 1280;                // 以 1280 宽为设计基准
  }

  // 平行四边形
  para(x, y, w, h, skew, fill) {
    const c = this.ctx;
    c.beginPath(); c.moveTo(x + skew, y); c.lineTo(x + w + skew, y); c.lineTo(x + w, y + h); c.lineTo(x, y + h); c.closePath();
    if (fill) { c.fillStyle = fill; c.fill(); }
  }

  text(str, x, y, size, fill, align = 'left', stroke = 0, font = FONT) {
    const c = this.ctx;
    c.font = `${size}px ${font}`; c.textAlign = align;
    if (stroke) { c.lineWidth = stroke; c.strokeStyle = 'rgba(0,0,0,.85)'; c.lineJoin = 'round'; c.strokeText(str, x, y); }
    c.fillStyle = fill; c.fillText(str, x, y);
  }

  draw(g, extra) {
    const c = this.ctx, s = this.s;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    if (extra.superFlash > 0) { c.fillStyle = `rgba(255,255,255,${clamp(extra.superFlash / 16, 0, 1) * .35})`; c.fillRect(0, 0, this.w, this.h); }
    if (extra.hitFlash > 0) { c.fillStyle = 'rgba(255,255,255,.12)'; c.fillRect(0, 0, this.w, this.h); }
    // 暗角
    const vg = c.createRadialGradient(this.w / 2, this.h / 2, this.h * .35, this.w / 2, this.h / 2, this.h * .95);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, `rgba(0,0,0,${.35 + extra.dim * .4})`);
    c.fillStyle = vg; c.fillRect(0, 0, this.w, this.h);

    c.save();
    c.scale(s, s);
    const W = 1280, H = this.h / s;
    c.textBaseline = 'alphabetic';
    for (let i = 0; i < 2; i++) this.drawSide(g, i, W, H, extra);
    this.drawTimer(g, W);
    c.restore();

    for (const t of extra.texts) this.floatText(t);
    if (g.banner) this.banner(g.banner, W, H);
    if (g.mode === 'training') this.training(g, W, H);
  }

  drawSide(g, i, W, H, extra) {
    const c = this.ctx, f = g.fighters[i], hud = g.hud;
    const right = i === 1, dir = right ? -1 : 1;
    const BW = 470, BH = 26, top = 30;
    const x0 = right ? W - 60 - BW : 60;
    const skew = right ? -14 : 14;
    // 头像
    const px = right ? W - 44 : 44, py = 50;
    c.save();
    c.beginPath(); c.arc(px, py, 34, 0, 7);
    const pg = c.createLinearGradient(px, py - 34, px, py + 34);
    pg.addColorStop(0, f.char.color); pg.addColorStop(1, '#16181e');
    c.fillStyle = pg; c.fill();
    c.lineWidth = 3; c.strokeStyle = '#f2f2ea'; c.stroke();
    c.clip();
    this.text(f.char.name.slice(0, 2), px, py + 12, 30, 'rgba(255,255,255,.92)', 'center', 0);
    c.restore();

    // 血条底
    this.para(x0 - 6, top - 6, BW + 12, BH + 12, skew, 'rgba(8,9,12,.82)');
    this.para(x0, top, BW, BH, skew, '#1a1d25');
    const hpk = clamp(f.hp / MAX_HP, 0, 1), shk = clamp(hud.hpShown[i] / MAX_HP, 0, 1);
    // 残影
    const rw = BW * shk;
    this.para(right ? x0 + BW - rw : x0, top, rw, BH, skew, '#d0302a');
    const hw = BW * hpk;
    const low = hpk < .3;
    const gr = c.createLinearGradient(0, top, 0, top + BH);
    if (low) { gr.addColorStop(0, '#fff2a0'); gr.addColorStop(.45, '#ffb020'); gr.addColorStop(1, '#c05400'); }
    else { gr.addColorStop(0, '#f6ffb0'); gr.addColorStop(.45, '#b8f040'); gr.addColorStop(1, '#4f9a18'); }
    this.para(right ? x0 + BW - hw : x0, top, hw, BH, skew, gr);
    this.para(right ? x0 + BW - hw : x0, top + 3, hw, 5, skew, 'rgba(255,255,255,.35)');
    if (low && (g.frame >> 3) % 2 === 0) { c.lineWidth = 2; c.strokeStyle = '#ff5040'; this.para(x0 - 6, top - 6, BW + 12, BH + 12, skew); c.stroke(); }
    // 名字
    this.text(f.char.name, right ? x0 + BW - 8 : x0 + 8, top + BH + 32, 26, f.char.color, right ? 'right' : 'left', 5);
    this.text(f.char.cn, right ? x0 + BW - 8 - c.measureText(f.char.name).width - 14 : x0 + 8 + c.measureText(f.char.name).width + 14, top + BH + 30, 16, '#dfe3ea', right ? 'right' : 'left', 4, '"Microsoft YaHei", sans-serif');

    // 回合 / 队伍
    if (g.mode === 'team' && g.teams) {
      const team = g.teams[i];
      for (let k = 0; k < team.length; k++) {
        const bx = right ? x0 + 40 + k * 36 : x0 + BW - 40 - k * 36, by = top + BH + 22;
        const dead = k < g.teamIdx[i], cur = k === g.teamIdx[i];
        c.beginPath(); c.arc(bx, by, 13, 0, 7);
        c.fillStyle = dead ? '#2a2a2e' : cur ? '#ffd24a' : '#5a6070'; c.fill();
        c.lineWidth = 2; c.strokeStyle = '#000'; c.stroke();
        this.text(team[k].slice(0, 1).toUpperCase(), bx, by + 6, 15, dead ? '#666' : '#111', 'center');
        if (dead) { c.strokeStyle = '#e03020'; c.lineWidth = 3; c.beginPath(); c.moveTo(bx - 9, by - 9); c.lineTo(bx + 9, by + 9); c.stroke(); }
      }
    } else {
      for (let r = 0; r < 2; r++) {
        const bx = right ? x0 + 24 + r * 30 : x0 + BW - 24 - r * 30, by = top + BH + 22;
        c.save(); c.translate(bx, by); c.rotate(Math.PI / 4);
        c.fillStyle = g.wins[i] > r ? '#ffd24a' : 'rgba(255,255,255,.15)'; c.fillRect(-8, -8, 16, 16);
        c.strokeStyle = '#000'; c.lineWidth = 2; c.strokeRect(-8, -8, 16, 16); c.restore();
      }
    }

    // 能量槽
    const GW = 330, GH = 18, gy = H - 58;
    const gx = right ? W - 60 - GW : 60;
    const inMax = f.maxMode > 0;
    this.para(gx - 5, gy - 5, GW + 10, GH + 10, -skew, 'rgba(8,9,12,.8)');
    for (let s = 0; s < MAX_STOCK; s++) {
      const sw = GW / MAX_STOCK;
      const sx = right ? gx + GW - (s + 1) * sw : gx + s * sw;
      this.para(sx + 2, gy, sw - 4, GH, -skew * .3, '#141822');
      let fill = f.stock > s ? 1 : f.stock === s ? f.power / MAX_POWER : 0;
      if (fill > 0) {
        const w2 = (sw - 4) * fill;
        const gg = c.createLinearGradient(0, gy, 0, gy + GH);
        if (inMax) { gg.addColorStop(0, '#fff'); gg.addColorStop(.5, '#ffd24a'); gg.addColorStop(1, '#ff5a00'); }
        else if (f.stock > s) { gg.addColorStop(0, '#d8f4ff'); gg.addColorStop(.5, '#3aa8ff'); gg.addColorStop(1, '#0a3d8f'); }
        else { gg.addColorStop(0, '#9fd0ff'); gg.addColorStop(1, '#1f5fbf'); }
        this.para(right ? sx + 2 + (sw - 4 - w2) : sx + 2, gy, w2, GH, -skew * .3, gg);
      }
    }
    const lab = inMax ? 'MAX MODE' : 'POWER';
    this.text(lab, right ? gx + GW : gx, gy - 12, 18, inMax && (g.frame >> 2) % 2 === 0 ? '#ffd24a' : '#aab4c8', right ? 'right' : 'left', 4);
    // 气数
    const sxn = right ? gx - 44 : gx + GW + 44;
    c.beginPath(); c.arc(sxn, gy + GH / 2, 22, 0, 7);
    c.fillStyle = f.stock > 0 ? '#1e6adf' : '#20242c'; c.fill(); c.lineWidth = 3; c.strokeStyle = f.stock > 0 ? '#bfe3ff' : '#444'; c.stroke();
    this.text(String(f.stock), sxn, gy + GH / 2 + 10, 28, '#fff', 'center', 4);

    // 连击
    const hudC = g.hud;
    if (hudC.comboTimer[i] > 0 && hudC.comboShown[i] >= 2) {
      const cx = right ? W - 170 : 170, cy = 230;
      const k = clamp((50 - hudC.comboTimer[i]) / 6, 0, 1), sc = lerp(1.7, 1, k);
      c.save(); c.translate(cx, cy); c.scale(sc, sc); c.rotate(-.06 * dir);
      c.globalAlpha = clamp(hudC.comboTimer[i] / 12, 0, 1);
      c.font = `italic 86px ${FONT}`; c.textAlign = 'center';
      c.lineWidth = 12; c.strokeStyle = '#000'; c.strokeText(hudC.comboShown[i], 0, 0);
      const cg = c.createLinearGradient(0, -70, 0, 0); cg.addColorStop(0, '#fff'); cg.addColorStop(.45, '#ffe14a'); cg.addColorStop(1, '#ff6a10');
      c.fillStyle = cg; c.fillText(hudC.comboShown[i], 0, 0);
      this.text('HITS', 0, 34, 30, '#ffd24a', 'center', 7);
      const dmg = g.fighters[1 - i].comboDmg | 0;
      if (dmg) this.text(`${dmg} DMG`, 0, 62, 18, '#ffffff', 'center', 5);
      c.restore();
    }
  }

  drawTimer(g, W) {
    const c = this.ctx;
    const t = g.mode === 'training' ? '∞' : String(Math.max(0, Math.ceil(g.timer / 60))).padStart(2, '0');
    c.save(); c.translate(W / 2, 54);
    c.beginPath(); c.moveTo(-52, -34); c.lineTo(52, -34); c.lineTo(62, 0); c.lineTo(52, 34); c.lineTo(-52, 34); c.lineTo(-62, 0); c.closePath();
    c.fillStyle = 'rgba(8,9,12,.85)'; c.fill(); c.lineWidth = 3; c.strokeStyle = '#d8c070'; c.stroke();
    const low = g.mode !== 'training' && g.timer < 600;
    this.text(t, 0, 20, 54, low ? ((g.frame >> 3) % 2 ? '#ff4a30' : '#ffc0b0') : '#f6f4ea', 'center', 6);
    c.restore();
    if (g.mode !== 'training') this.text(g.mode === 'team' ? 'TEAM BATTLE' : `ROUND ${g.round}`, W / 2, 112, 14, '#c8cdd8', 'center', 4);
  }

  floatText(t) {
    const c = this.ctx;
    c.save(); c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.globalAlpha = t.a;
    this.text(t.str, t.x, t.y, 30 * this.s * t.scale, t.col, 'center', 6 * this.s);
    c.restore();
  }

  banner(b, W, H) {
    const c = this.ctx, s = this.s;
    const k = b.t / b.life;
    const a = k < .1 ? k / .1 : (k > .82 ? (1 - k) / .18 : 1);
    const sc = k < .1 ? 1 + (1 - k / .1) * 1.6 : 1 + (k - .1) * .06;
    c.save();
    c.setTransform(this.dpr * s, 0, 0, this.dpr * s, 0, 0);
    c.globalAlpha = clamp(a, 0, 1);
    const cy = (this.h / s) * .42;
    // 横带
    const bh = 150;
    const band = c.createLinearGradient(0, cy - bh / 2, 0, cy + bh / 2);
    band.addColorStop(0, 'rgba(0,0,0,0)'); band.addColorStop(.5, 'rgba(0,0,0,.55)'); band.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = band; c.fillRect(0, cy - bh / 2, W, bh);
    c.translate(W / 2, cy); c.scale(sc, sc);
    const ko = b.text === 'K.O.';
    c.font = `italic ${ko ? 150 : 110}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.lineWidth = 16; c.strokeStyle = '#000'; c.lineJoin = 'round'; c.strokeText(b.text, 0, 0);
    const g2 = c.createLinearGradient(0, -60, 0, 60);
    if (ko) { g2.addColorStop(0, '#fff'); g2.addColorStop(.4, '#ff6a4a'); g2.addColorStop(1, '#a00a10'); }
    else { g2.addColorStop(0, '#ffffff'); g2.addColorStop(.42, '#ffd85a'); g2.addColorStop(1, '#e0440a'); }
    c.fillStyle = g2; c.fillText(b.text, 0, 0);
    if (b.sub) {
      c.font = `26px "Microsoft YaHei", ${FONT}`;
      c.lineWidth = 7; c.strokeText(b.sub, 0, 90); c.fillStyle = '#e6ecf8'; c.fillText(b.sub, 0, 90);
    }
    c.restore();
  }

  training(g, W, H) {
    const c = this.ctx, s = this.s, f = g.fighters[0], o = g.fighters[1], m = f.move;
    c.save(); c.setTransform(this.dpr * s, 0, 0, this.dpr * s, 0, 0);
    const y = H - 200;
    c.fillStyle = 'rgba(0,0,0,.55)'; c.fillRect(40, y, 300, 104);
    c.font = '16px Consolas, monospace'; c.textAlign = 'left'; c.fillStyle = '#9fe8ff';
    c.fillText(`STATE ${f.state}`, 54, y + 26);
    c.fillText(`MOVE  ${f.moveId || '-'} ${m ? f.mframe + '/' + m.total : ''}`, 54, y + 48);
    c.fillText(`COMBO ${o.comboHits}  DMG ${o.comboDmg | 0}`, 54, y + 70);
    c.fillText(`DIR ${g.pads[0].dir}  BTN ${g.pads[0].btn}`, 54, y + 92);
    c.restore();
  }

  // 判定框（投影到屏幕）
  boxes(list) {
    const c = this.ctx;
    c.save(); c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    for (const b of list) {
      c.strokeStyle = b.col; c.lineWidth = 1.5; c.fillStyle = b.fill || 'transparent';
      c.beginPath(); c.moveTo(b.p[0].x, b.p[0].y); for (let i = 1; i < 4; i++) c.lineTo(b.p[i].x, b.p[i].y); c.closePath();
      if (b.fill) c.fill(); c.stroke();
    }
    c.restore();
  }
}
