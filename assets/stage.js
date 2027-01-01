/**
 * DrinkStage — 每个游戏页的场景画面：底图自适应 + 可动部件 + 光效
 * 只管画面，不含玩法规则；坐标都用底图自身像素，按屏幕自动缩放。
 */
(function () {
  const BASE = 'assets/';
  const TAU = Math.PI * 2;
  const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // w/h 底图尺寸；f = [x, y, w, h] 任何屏幕上都必须完整露出的区域
  const DEF = {
    blind: { img: 's_blind', w: 898, h: 840, f: [96, 56, 706, 700] },
    dice: { img: 's_dice', w: 852, h: 1099, f: [48, 12, 756, 1062] },
    xj: { img: 's_xj2', w: 852, h: 1090, f: [84, 66, 700, 984] },
    bomb: { img: 's_bomb', w: 899, h: 1058, f: [120, 76, 700, 920] },
    roul: { img: 's_roul', w: 898, h: 1280, f: [30, 110, 838, 1070] },
    most: { img: 's_most_bg', w: 898, h: 939, f: [70, 90, 760, 845] },
    five: { img: 's_five', w: 852, h: 1080, f: [40, 72, 776, 940] },
    uc: { img: 's_uc_bg', w: 852, h: 1278, f: [30, 26, 792, 1090] },
    croc: { img: 's_croc', w: 852, h: 1250, f: [36, 40, 780, 1090] },
    wheel: { img: 's_wheel', w: 852, h: 1317, f: [22, 84, 808, 1070] },
    cups: { img: 's_cups', w: 852, h: 1115, f: [0, 52, 852, 1012] },
    bottle: { img: 's_bottle', w: 852, h: 1258, f: [0, 60, 852, 1130] },
    never: { img: 's_never_bg', w: 852, h: 860, f: [34, 24, 784, 760] },
    bj: { img: 's_bj_clean', w: 852, h: 1280, f: [40, 56, 772, 990] },
    rps: { img: 's_rps_bg', w: 852, h: 1055, f: [10, 44, 832, 960] },
    led: { img: 's_led', w: 852, h: 900, f: [6, 190, 840, 520] },
    wall: { img: 's_wall', w: 852, h: 962, f: [6, 210, 840, 700] },
    guess: { img: 's_guess', w: 852, h: 1180, f: [0, 184, 852, 950] },
    taboo: { img: 's_taboo', w: 852, h: 838, f: [120, 70, 610, 752] },
  };

  const WIDE = ['blind', 'xj', 'bomb', 'most', 'five', 'uc', 'croc', 'wheel', 'never', 'bj', 'rps'];

  const scenes = {};
  let current = null;
  let raf = 0;
  let last = 0;

  // ---------- 小工具 ----------
  const glowCache = {};
  function glow(color) {
    if (glowCache[color]) return glowCache[color];
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(0.18, color);
    r.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
    glowCache[color] = c;
    return c;
  }
  function puff(ctx, x, y, r, color, a) {
    if (a <= 0 || r <= 0) return;
    ctx.globalAlpha = Math.min(1, a);
    ctx.drawImage(glow(color), x - r, y - r, r * 2, r * 2);
    ctx.globalAlpha = 1;
  }
  const rnd = (a, b) => a + Math.random() * (b - a);

  const is3D = (n) => scenes[n].el.classList.contains('real3d');

  // ---------- 粒子 ----------
  function Particles() { this.list = []; }
  Particles.prototype.add = function (p) {
    if (this.list.length < 260) { p.t = 0; this.list.push(p); }
  };
  Particles.prototype.burst = function (x, y, n, opt) {
    const o = opt || {};
    if (calm) n = Math.ceil(n / 3);
    for (let i = 0; i < n; i++) {
      const a = o.dir == null ? Math.random() * TAU : o.dir + rnd(-1, 1) * (o.spread || 0.6);
      const v = rnd(0.25, 1) * (o.speed || 700);
      this.add({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: o.g == null ? 900 : o.g, life: rnd(0.4, 1) * (o.life || 1.1), color: o.color || '#ffb340', size: rnd(0.6, 1.4) * (o.size || 5), kind: o.kind || 'spark', drag: o.drag || 1.6 });
    }
  };
  Particles.prototype.draw = function (ctx, dt) {
    this.list = this.list.filter((p) => (p.t += dt) < p.life);
    for (const p of this.list) {
      const k = 1 - p.t / p.life;
      const d = Math.exp(-p.drag * dt);
      p.vx *= d; p.vy = p.vy * d + p.g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.kind === 'smoke') {
        ctx.globalCompositeOperation = 'source-over';
        puff(ctx, p.x, p.y, p.size * (1 + (1 - k) * 2.4), p.color, k * 0.22 * Math.min(1, p.t * 4));
        ctx.globalCompositeOperation = 'lighter';
      } else if (p.kind === 'drop') {
        ctx.globalAlpha = k;
        ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.arc(p.x - p.size * 0.3, p.y - p.size * 0.3, p.size * 0.32, 0, TAU); ctx.fill();
        ctx.globalAlpha = 1;
      } else {
        ctx.globalAlpha = k;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.size * 0.6;
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 0.032, p.y - p.vy * 0.032); ctx.stroke();
        puff(ctx, p.x, p.y, p.size * 2.6, p.color, k);
      }
    }
    ctx.globalAlpha = 1;
  };

  function dust(st, ctx, t, n, color, box) {
    if (!st.dust) st.dust = Array.from({ length: n }, () => [Math.random(), Math.random(), Math.random()]);
    for (const [a, b, c] of st.dust) {
      const y = 1 - ((b + t * 0.012 * (0.5 + c)) % 1);
      const x = a + Math.sin(t * 0.4 + c * 9) * 0.02;
      puff(ctx, box[0] + x * box[2], box[1] + y * box[3], 5 + c * 9, color, (0.35 + 0.35 * Math.sin(t * 1.3 + c * 20)) * Math.sin(Math.PI * y));
    }
  }

  // 有透视感的霓虹环
  function neonRing(ctx, x, y, r, color, k, flat) {
    const ry = r * (flat || 0.6);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = color;
    ctx.shadowColor = color;
    ctx.globalAlpha = 0.35 * k; ctx.shadowBlur = r * 0.5; ctx.lineWidth = r * 0.12;
    ctx.beginPath(); ctx.ellipse(x, y + r * 0.17, r * 1.03, ry * 1.03, 0, 0, TAU); ctx.stroke();
    ctx.globalAlpha = k; ctx.shadowBlur = r * 0.35; ctx.lineWidth = r * 0.17;
    ctx.beginPath(); ctx.ellipse(x, y, r * 0.9, ry * 0.9, 0, 0, TAU); ctx.stroke();
    ctx.shadowBlur = 0; ctx.strokeStyle = 'rgba(255,255,255,.88)'; ctx.lineWidth = r * 0.055;
    ctx.beginPath(); ctx.ellipse(x, y - r * 0.01, r * 0.9, ry * 0.9, 0, 0, TAU); ctx.stroke();
    ctx.strokeStyle = color; ctx.globalAlpha = 0.8 * k; ctx.lineWidth = r * 0.025;
    ctx.beginPath(); ctx.ellipse(x, y + r * 0.1, r * 0.7, ry * 0.7, 0, 0, TAU); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(x, y + r * 0.19, r * 1.02, ry * 1.02, 0, 0.05 * TAU, 0.45 * TAU); ctx.stroke();
    ctx.restore();
  }
  function laser(ctx, x, y, t) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const w = 1 + Math.sin(t * 40) * 0.12;
    for (const [lw, c] of [[34, 'rgba(255,60,20,.16)'], [16, 'rgba(255,90,30,.45)'], [6, 'rgba(255,214,150,1)']]) {
      ctx.strokeStyle = c; ctx.lineWidth = lw * w;
      ctx.beginPath(); ctx.moveTo(x, -40); ctx.lineTo(x, y); ctx.stroke();
    }
    puff(ctx, x, y, 70 * w, '#ffb040', 1);
    ctx.restore();
  }
  function bolt(ctx, x0, y0, x1, y1, color, a) {
    ctx.save();
    ctx.globalAlpha = a; ctx.strokeStyle = color; ctx.shadowColor = color; ctx.shadowBlur = 16; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(x0, y0);
    for (let i = 1; i < 8; i++) ctx.lineTo(x0 + (x1 - x0) * i / 8 + rnd(-14, 14), y0 + (y1 - y0) * i / 8 + rnd(-14, 14));
    ctx.lineTo(x1, y1); ctx.stroke(); ctx.restore();
  }
  function bulbs(ctx, pts, t, fast) {
    const n = pts.length;
    pts.forEach(([x, y], i) => {
      const ph = fast ? ((i / n * 3 - t * 2.2) % 1 + 1) % 1 : 0.5 + 0.5 * Math.sin(t * 2 + (i % 2) * Math.PI);
      puff(ctx, x, y, fast ? 34 : 26, '#ffc14a', fast ? Math.pow(ph, 3) : 0.12 + 0.4 * ph);
    });
  }

  // ---------- 各场景每帧要画的 ----------
  const WHEEL_BULBS = [[539, 403], [614, 439], [677, 491], [726, 552], [764, 629], [784, 714], [784, 799], [764, 881], [725, 953], [674, 1015], [611, 1066], [531, 1103], [425, 1122], [314, 1104], [234, 1066], [167, 1013], [113, 946], [76, 867], [59, 784], [62, 698], [84, 618], [124, 545], [173, 486], [236, 438], [314, 403]];
  const TABLE_BULBS = [[425, 321], [564, 340], [694, 397], [793, 483], [846, 622], [848, 760], [822, 884], [746, 986], [638, 1064], [472, 1116], [287, 1103], [146, 1037], [51, 941], [4, 760], [3, 584], [60, 483], [158, 397], [283, 343]];
  const GUESS_BULBS = [[103, 486], [177, 485], [254, 485], [324, 488], [527, 488], [599, 485], [674, 485], [749, 486], [800, 524], [810, 595], [810, 668], [810, 741], [801, 812], [749, 851], [674, 851], [599, 851], [515, 851], [426, 851], [339, 851], [254, 851], [177, 851], [103, 851], [51, 812], [41, 741], [41, 668], [41, 595], [51, 524]];
  const CUPS = [[290, 383], [559, 383], [712, 568], [570, 780], [275, 780], [140, 568]];
  const FUSE = [[578, 512], [590, 470], [618, 442], [654, 430], [692, 431]];
  function fusePoint(u) {
    const n = FUSE.length - 1, i = Math.min(n - 1, Math.floor(u * n)), f = u * n - i;
    const p = (k) => FUSE[Math.max(0, Math.min(n, k))];
    const q = [0, 1].map((d) => {
      const a = p(i - 1)[d], b = p(i)[d], c = p(i + 1)[d], e = p(i + 2)[d];
      return 0.5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - e) * f * f + (3 * b - a - 3 * c + e) * f * f * f);
    });
    return q;
  }

  const DRAW = {
    led(ctx, t, dt, st) {
      const c = st.color || '#ff3b9d', k = 0.3 + 0.06 * Math.sin(t * 5);
      puff(ctx, 250, 800, 330, c, k); puff(ctx, 640, 790, 300, c, k); puff(ctx, 430, 760, 200, c, k * 0.8);
      dust(st, ctx, t, 18, '#ffcf8a', [30, 0, 800, 300]);
    },
    wall(ctx, t, dt, st) { puff(ctx, 426, 900, 420, st.color || '#ffbe1a', 0.2); dust(st, ctx, t, 18, '#9db4ff', [30, 0, 800, 420]); },
    guess(ctx, t, dt, st) {
      bulbs(ctx, GUESS_BULBS, t, st.run);
      if (st.run || st.p > 0) {
        const hot = st.p > 0.83, c = hot ? '#ff4a3a' : '#ffc24a';
        ctx.lineCap = 'butt'; ctx.strokeStyle = c; ctx.shadowColor = c; ctx.shadowBlur = 20; ctx.lineWidth = 9;
        ctx.beginPath(); ctx.arc(426, 355, 128, -Math.PI / 2 + st.p * TAU, TAU * 0.75); ctx.stroke(); ctx.shadowBlur = 0;
      }
      dust(st, ctx, t, 20, '#ffcf8a', [30, 0, 800, 420]);
    },
    taboo(ctx, t, dt, st) {
      puff(ctx, 424, 430, 260 + 12 * Math.sin(t * 2), '#ff1c3c', (st.hot ? 0.5 : 0.14) + 0.05 * Math.sin(t * 2));
      dust(st, ctx, t, 20, '#ffc98a', [60, 0, 730, 700]);
    },
    blind(ctx, t, dt, st) {
      const hot = st.mood === 'critical' ? 1 : st.mood === 'warn' ? 0.6 : 0.3;
      const green = st.mood === 'safe';
      ctx.lineCap = 'round';
      for (let i = 0; i < 6; i++) {
        const r = i % 2 ? 372 : 326, a = t * (0.5 + hot * 1.8) * (i % 2 ? -1 : 1) + i * 1.05;
        ctx.strokeStyle = green ? '#38e08a' : '#ff4a4a'; ctx.globalAlpha = 0.3 + hot * 0.5; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(449, 405, r, a, a + 0.55); ctx.stroke();
        puff(ctx, 449 + Math.cos(a + 0.55) * r, 405 + Math.sin(a + 0.55) * r, 18, green ? '#6bffb0' : '#ffb27a', 0.9);
      }
      ctx.globalAlpha = 1;
      puff(ctx, 449, 405, 430 + Math.sin(t * (2 + hot * 8)) * 12, green ? '#0b7a48' : '#8a1010', 0.16 + hot * 0.16);
      dust(st, ctx, t, 26, '#ffcf7a', [40, 0, 820, 840]);
    },
    dice(ctx, t, dt, st) { dust(st, ctx, t, 14, '#ffb657', [0, 0, 852, 420]); },
    xj(ctx, t, dt, st) {
      const f = 0.3 + 0.05 * Math.sin(t * 9) + 0.05 * Math.sin(t * 5.3);
      puff(ctx, 48, 84, 130, '#ff9a3c', f); puff(ctx, 804, 84, 130, '#ff9a3c', f);
      dust(st, ctx, t, 18, '#ffcf8a', [60, 60, 730, 900]);
    },
    bomb(ctx, t, dt, st) {
      st.shown += (st.fuse - st.shown) * Math.min(1, dt * 3.2);
      if (st.boom) {
        const k = st.boomT += dt;
        if (k < 0.5) { ctx.globalAlpha = 1 - k * 2; ctx.fillStyle = '#fff1c9'; ctx.fillRect(-900, -900, 2700, 2900); ctx.globalAlpha = 1; }
        puff(ctx, 448, 720, 260 + Math.min(1, k * 3) * 420, '#ff7a1c', Math.max(0.28 + 0.08 * Math.sin(t * 12), 1.1 - k));
        if (Math.random() < 0.7) st.ps.add({ x: rnd(300, 600), y: rnd(560, 840), vx: rnd(-60, 60), vy: rnd(-420, -160), g: -40, life: rnd(0.6, 1.3), color: '#ff8a2b', size: 5, kind: 'spark', drag: 0.8 });
        if (Math.random() < 0.35) st.ps.add({ x: rnd(340, 560), y: 560, vx: rnd(-30, 30), vy: rnd(-160, -80), g: -10, life: 1.8, color: '#8a7f86', size: 60, kind: 'smoke', drag: 0.4 });
        return;
      }
      const u = Math.max(0.07, st.shown);
      ctx.globalCompositeOperation = 'source-over';
      const pts = [];
      for (let i = 0; i <= 40; i++) pts.push(fusePoint(u * i / 40));
      const line = (w, c, dx, dy) => { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x + dx, y + dy) : ctx.moveTo(x + dx, y + dy))); ctx.stroke(); };
      line(25, '#4a2c14', 1, 2); line(21, '#b98550', 0, 0); line(9, 'rgba(255,226,172,.55)', -3, -5);
      // 麻绳的绞纹
      ctx.strokeStyle = 'rgba(82,44,16,.75)'; ctx.lineWidth = 3;
      const m = Math.max(2, Math.round(u * 19));
      for (let i = 1; i < m; i++) {
        const a = fusePoint(u * i / m), b = fusePoint(Math.min(1, u * i / m + 0.02)), an = Math.atan2(b[1] - a[1], b[0] - a[0]) + 0.95;
        ctx.beginPath(); ctx.moveTo(a[0] - Math.cos(an) * 11, a[1] - Math.sin(an) * 11); ctx.lineTo(a[0] + Math.cos(an) * 11, a[1] + Math.sin(an) * 11); ctx.stroke();
      }
      ctx.globalCompositeOperation = 'lighter';
      const [x, y] = fusePoint(u);
      const hot = st.urgent ? 1.5 : 1;
      puff(ctx, x, y, (120 + rnd(-14, 14)) * hot, '#ff8a1f', 0.75);
      puff(ctx, x, y, 46 * hot, '#ffd27a', 1); puff(ctx, x, y, 26, '#ffffff', 1);
      for (let i = 0; i < 16; i++) {
        const a = Math.random() * TAU, r = rnd(20, 118) * hot;
        ctx.strokeStyle = i % 3 ? '#ffb13d' : '#fff0b8'; ctx.globalAlpha = rnd(0.4, 1); ctx.lineWidth = rnd(1.5, 3.4);
        ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * r * 0.45, y + Math.sin(a) * r * 0.45); ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); ctx.stroke();
      }
      ctx.globalAlpha = 1;
      if (Math.random() < 0.55 * hot) st.ps.burst(x, y, 1, { speed: 460, life: 0.8, size: 4 });
      if (Math.random() < 0.14) st.ps.add({ x, y: y - 16, vx: rnd(-12, 26), vy: rnd(-120, -70), g: 0, life: 2, color: '#9a94a8', size: 26, kind: 'smoke', drag: 0.3 });
      if (st.urgent) puff(ctx, 448, 740, 330, '#ff2a1a', 0.16 + 0.14 * Math.sin(t * 9));
    },
    roul(ctx, t, dt, st) {
      dust(st, ctx, t, 16, '#6aa6ff', [0, 0, 898, 700]);
    },
    most(ctx, t, dt, st) {
      for (const [x, y] of [[335, 336], [560, 336]]) {
        for (let i = 0; i < 9; i++) {
          const k = (t * (0.7 + i * 0.05) + i / 9) % 1;
          puff(ctx, x + Math.sin(t * 3 + i * 2) * 26 * k + rnd(-3, 3), y - k * 190, 58 * (1 - k * 0.75), i % 2 ? '#ff7a12' : '#ffae2e', 0.34 * (1 - k));
        }
      }
      if (Math.random() < 0.4) st.ps.add({ x: rnd(240, 660), y: rnd(250, 330), vx: rnd(-40, 40), vy: rnd(-260, -120), g: -30, life: rnd(0.8, 1.8), color: '#ffa03a', size: 3.4, kind: 'spark', drag: 0.5 });
      puff(ctx, 450, 382, 70 + 8 * Math.sin(t * 2), '#ff2a3c', 0.32 + 0.16 * Math.sin(t * 2));
    },
    five(ctx, t, dt, st) {
      const cx = 428, cy = 612, p = st.p; // p: 0 → 1 走完 5 秒
      const urgent = st.run && p >= 0.6;
      const col = urgent ? '#ff4a3a' : '#22c8ff';
      if (st.run || p > 0) {
        ctx.lineCap = 'butt'; ctx.strokeStyle = col; ctx.shadowColor = col; ctx.shadowBlur = 24;
        ctx.lineWidth = 15; ctx.globalAlpha = 0.9;
        ctx.beginPath(); ctx.arc(cx, cy, 283, -Math.PI / 2, -Math.PI / 2 + p * TAU); ctx.stroke();
        ctx.shadowBlur = 0; ctx.lineWidth = 5; ctx.strokeStyle = '#e9fbff'; ctx.stroke(); ctx.globalAlpha = 1;
      }
      // 指针：下半圈从数字窗口后面穿过
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, 852, 1080); ctx.roundRect(188, 676, 482, 208, 100); ctx.clip('evenodd');
      ctx.globalCompositeOperation = 'source-over';
      ctx.translate(cx, cy); ctx.rotate(p * TAU);
      ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 12; ctx.shadowOffsetX = 5; ctx.shadowOffsetY = 7;
      const g = ctx.createLinearGradient(-12, 0, 12, 0);
      g.addColorStop(0, '#8a6430'); g.addColorStop(0.45, '#fff3d2'); g.addColorStop(1, '#b98a45');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(-9, 46); ctx.lineTo(-6, -190); ctx.lineTo(-17, -196); ctx.lineTo(0, -262); ctx.lineTo(17, -196); ctx.lineTo(6, -190); ctx.lineTo(9, 46); ctx.closePath(); ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.beginPath(); ctx.arc(0, 0, 26, 0, TAU); const h = ctx.createRadialGradient(-8, -8, 2, 0, 0, 27); h.addColorStop(0, '#fff2cf'); h.addColorStop(0.6, '#c8934a'); h.addColorStop(1, '#6d4517'); ctx.fillStyle = h; ctx.fill();
      ctx.restore();
      ctx.globalCompositeOperation = 'lighter';
      const a = -Math.PI / 2 + p * TAU;
      if (st.run) {
        puff(ctx, cx + Math.cos(a) * 270, cy + Math.sin(a) * 270, 64, col, 0.95);
        if (Math.random() < 0.6) st.ps.burst(cx + Math.cos(a) * 290, cy + Math.sin(a) * 290, 1, { color: col, speed: 420, g: 260, life: 0.6, size: 4 });
        if (Math.random() < 0.16) { const b = Math.random() * TAU; bolt(ctx, cx + Math.cos(b) * 340, cy + 20 + Math.sin(b) * 340, cx + Math.cos(b + 0.45) * 352, cy + 20 + Math.sin(b + 0.45) * 352, '#7fd4ff', 0.9); }
      } else if (Math.random() < 0.02) bolt(ctx, 120, 330, 262, 300, '#7fd4ff', 0.8);
      dust(st, ctx, t, 12, '#8a7bff', [0, 60, 852, 900]);
    },
    uc(ctx, t, dt, st) {
      if (Math.random() < 0.09) st.ps.add({ x: rnd(400, 500), y: 440, vx: rnd(-14, 14), vy: rnd(-70, -40), g: 0, life: 3.4, color: '#a89a84', size: 34, kind: 'smoke', drag: 0.1 });
      puff(ctx, 150, 252, 210 + 6 * Math.sin(t * 7), '#ffc46a', 0.22);
      dust(st, ctx, t, 26, '#ffd594', [90, 270, 380, 420]);
    },
    croc(ctx, t, dt, st) {
      puff(ctx, 285, 312, 46, '#ffd21f', 0.16 + 0.14 * Math.sin(t * 2.4)); puff(ctx, 572, 312, 46, '#ffd21f', 0.16 + 0.14 * Math.sin(t * 2.4));
      if (st.bite) { st.biteT += dt; puff(ctx, 426, 760, 620, '#ff1a1a', Math.max(0, 0.75 - st.biteT * 0.6) + 0.1 + 0.08 * Math.sin(t * 8)); }
      dust(st, ctx, t, 12, '#ffb657', [0, 0, 852, 520]);
    },
    wheel(ctx, t, dt, st) {
      bulbs(ctx, WHEEL_BULBS, t, st.spin);
      if (st.spin) for (let i = 0; i < 4; i++) {
        const a = t * 5 + i * TAU / 4; ctx.strokeStyle = i % 2 ? '#ff4fb0' : '#38c8ff'; ctx.lineWidth = 4; ctx.globalAlpha = 0.6;
        ctx.beginPath(); ctx.arc(425, 759, 402 + i * 5, a, a + 0.7); ctx.stroke(); ctx.globalAlpha = 1;
      }
      dust(st, ctx, t, 16, '#d07bff', [0, 60, 852, 900]);
    },
    cups(ctx, t, dt, st) {
      if (is3D('cups')) return;
      const fast = st.spin ? 1 : 0;
      ctx.lineCap = 'round';
      for (let i = 0; i < 4; i++) {
        const a = -t * (0.35 + fast * 6) + i * TAU / 4;
        ctx.strokeStyle = '#ffbf52'; ctx.globalAlpha = 0.16 + fast * 0.55; ctx.lineWidth = 3 + fast * 4;
        ctx.beginPath(); ctx.ellipse(426, 640, 424, 330, 0, a, a + 0.55 + fast * 0.4); ctx.stroke();
      }
      ctx.globalAlpha = 1;
      if (st.hi >= 0) { const [x, y] = CUPS[st.hi]; puff(ctx, x, y + 6, 190, '#ffb02e', 0.62); neonRing(ctx, x, y + 84, 104, '#ffc24a', 0.75); }
      if (st.hit >= 0) {
        const [x, y] = CUPS[st.hit];
        puff(ctx, x, y + 40, 230 + 14 * Math.sin(t * 7), '#ff1830', 0.55);
        if (Math.random() < 0.3) st.ps.add({ x: x + rnd(-40, 40), y: y - 50, vx: rnd(-22, 34), vy: rnd(-130, -70), g: 0, life: 2.4, color: '#d9a7ae', size: 44, kind: 'smoke', drag: 0.2 });
      }
      dust(st, ctx, t, 14, '#ffb657', [0, 0, 852, 420]);
    },
    bottle(ctx, t, dt, st) {
      if (is3D('bottle')) return;
      bulbs(ctx, TABLE_BULBS, t, st.spin);
      if (st.spin || st.vel > 0.4) {
        ctx.strokeStyle = '#ffc862'; ctx.lineCap = 'round';
        for (let i = 0; i < 2; i++) for (let k = 0; k < 3; k++) {
          const a = (st.deg - 49 + 8) * Math.PI / 180 - Math.PI / 2 + 49 * Math.PI / 180 + i * Math.PI;
          ctx.globalAlpha = Math.min(0.6, st.vel / 14) * (1 - k * 0.28); ctx.lineWidth = 6 - k * 1.6;
          ctx.beginPath(); ctx.ellipse(425, 723, 338 - k * 16, 312 - k * 15, 0, a - Math.min(1.5, st.vel / 9), a); ctx.stroke();
        }
        ctx.globalAlpha = 1;
      } else if (st.done) {
        const a = (st.deg - 90) * Math.PI / 180, x = 425 + Math.cos(a) * 392, y = 723 + Math.sin(a) * 366;
        puff(ctx, x, y, 118 + 14 * Math.sin(t * 6), '#ffb52e', 0.95); puff(ctx, x, y, 46, '#ffffff', 0.8);
      }
      dust(st, ctx, t, 14, '#ffb657', [0, 0, 852, 460]);
    },
    never(ctx, t, dt, st) {
      if (Math.random() < 0.5) st.ps.add({ x: Math.random() < 0.5 ? rnd(180, 350) : rnd(500, 640), y: rnd(560, 640), vx: 0, vy: rnd(-120, -60), g: -20, life: rnd(1.2, 2.2), color: 'rgba(255,214,120,.55)', size: rnd(2, 5), kind: 'drop', drag: 0.1 });
      puff(ctx, 425, 300, 170 + 10 * Math.sin(t * 3), '#ffb03a', 0.26);
      dust(st, ctx, t, 18, '#ff6ad5', [0, 0, 852, 800]);
    },
    bj(ctx, t, dt, st) { puff(ctx, 756, 82, 150, '#ffae4a', 0.24 + 0.03 * Math.sin(t * 6)); dust(st, ctx, t, 18, '#ffb657', [0, 40, 852, 760]); },
    rps(ctx, t, dt, st) {
      if (st.clash > 0) { st.clash -= dt; puff(ctx, 426, 540, 460 * (1.2 - st.clash), '#ffd08a', st.clash * 1.5); }
      puff(ctx, 426, 550, 90 + 12 * Math.sin(t * 7), '#ffb24a', st.duel ? 0.55 : 0.28);
      if (st.duel && Math.random() < 0.4) st.ps.burst(426, rnd(500, 620), 1, { speed: 620, life: 0.7, size: 4.5 });
      if (Math.random() < (st.duel ? 0.09 : 0.03)) bolt(ctx, 426, 540, 426 + rnd(-170, 170), 540 + rnd(-230, 220), '#6fc3ff', 0.9);
      dust(st, ctx, t, 12, '#c07bff', [0, 0, 852, 700]);
    },
  };

  // ---------- 布局 ----------
  function mount(el) {
    const name = el.dataset.scene, d = DEF[name];
    if (!d || scenes[name]) return scenes[name];
    const box = el.querySelector('.scene-box');
    const src = BASE + d.img + '.webp';
    const blur = document.createElement('div');
    blur.className = 'scene-blur';
    blur.style.backgroundImage = `url(${src})`;
    el.insertBefore(blur, el.firstChild);
    const pic = document.createElement('div');
    pic.className = 'scene-pic';
    const img = new Image();
    img.src = src; img.alt = ''; img.draggable = false;
    pic.appendChild(img);
    box.insertBefore(pic, box.firstChild);
    // 屏幕比底图宽时（横屏、平板），两侧接上从底图边缘长出来的背景
    const sides = WIDE.includes(name) ? ['l', 'r'].map((k) => {
      const v = document.createElement('div');
      v.className = 'scene-side ' + k;
      box.insertBefore(v, pic);
      return v;
    }) : null;
    const fx = document.createElement('canvas');
    fx.className = 'scene-fx';
    // 光效盖在底图和道具上、文字牌下面
    const mark = box.querySelector('[data-fx-before]');
    box.insertBefore(fx, mark || null);
    box.style.width = d.w + 'px';
    box.style.height = d.h + 'px';
    const s = scenes[name] = {
      name, d, el, box, pic, fx, sides, scale: 1,
      view: el.closest('.view'),
      st: { ps: new Particles(), mood: 'idle', fuse: 1, shown: 1, hi: -1, hit: -1, p: 0, deg: 49, vel: 0, clash: 0 },
    };
    s.focus = s.view.querySelector('.gv-focus');
    if (window.ResizeObserver) {
      const ro = new ResizeObserver(() => layout(s));
      ro.observe(el); if (s.focus) ro.observe(s.focus);
    }
    return s;
  }

  function layout(s) {
    const r = s.el.getBoundingClientRect();
    if (!r.width || !r.height || !s.focus) return;
    const q = s.focus.getBoundingClientRect();
    const { w, h, f } = s.d;
    const ax = q.left - r.left, ay = q.top - r.top, aw = q.width, ah = q.height;
    const k = Math.min(aw / f[2], ah / f[3]);
    let x = ax + aw / 2 - (f[0] + f[2] / 2) * k;
    const lo = ay - f[1] * k, hi = ay + ah - (f[1] + f[3]) * k;
    let y = (lo + hi) / 2;
    if (y > 0) y = Math.min(y, Math.max(0, lo) + h * k * 0.07);
    s.scale = k; s.x = x; s.y = y;
    s.box.style.transform = `translate(${x}px,${y}px) scale(${k})`;
    const wide = x > 1 || x + w * k < r.width - 1;
    if (s.sides && wide && !s.sided) { s.sided = true; s.sides.forEach((v, i) => { v.style.backgroundImage = `url(${BASE}w_${s.name}_${i ? 'r' : 'l'}.webp)`; }); }
    s.pic.classList.toggle('fade-x', wide && !s.sides);
    [s.pic].concat(s.sides || []).forEach((v) => { v.classList.toggle('fade-t', y > 1); v.classList.toggle('fade-b', y + h * k < r.height - 1); });
    // 光效画布比底图大一圈，粒子可以飞出去
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    s.res = Math.min(1.1, k * dpr);
    const cw = Math.round(w * s.res), ch = Math.round(h * s.res);
    if (s.fx.width !== cw || s.fx.height !== ch) { s.fx.width = cw; s.fx.height = ch; }
    fitAll(s.view);
  }

  function frame(now) {
    raf = 0;
    if (!current) return;
    const s = current, t = now / 1000, dt = Math.min(0.05, last ? t - last : 0.016);
    last = t;
    const ctx = s.fx.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, s.fx.width, s.fx.height);
    ctx.setTransform(s.res || 1, 0, 0, s.res || 1, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 1; ctx.shadowBlur = 0;
    DRAW[s.name](ctx, calm ? t * 0.3 : t, dt, s.st);
    ctx.globalCompositeOperation = 'lighter';
    s.st.ps.draw(ctx, dt);
    raf = requestAnimationFrame(frame);
  }

  function show(viewEl) {
    const el = viewEl && viewEl.querySelector('.scene');
    if (!el) { current = null; if (raf) cancelAnimationFrame(raf); raf = 0; return; }
    current = mount(el);
    layout(current);
    last = 0;
    if (!raf) raf = requestAnimationFrame(frame);
  }

  // 文字放不下时自动缩小，长名字、长题目都不会溢出
  function fit(el) {
    if (!el || !el.clientWidth) return;
    const max = Number(el.dataset.fit), min = Number(el.dataset.fitMin) || max * 0.45;
    let size = max;
    el.style.fontSize = size + 'px';
    while (size > min && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)) {
      size -= Math.max(0.5, max * 0.04);
      el.style.fontSize = size + 'px';
    }
  }
  function fitAll(root) { (root || document).querySelectorAll('[data-fit]').forEach(fit); }
  if (window.MutationObserver) {
    document.querySelectorAll('[data-fit]').forEach((el) => {
      new MutationObserver(() => fit(el)).observe(el, { childList: true, characterData: true, subtree: true });
    });
  }

  const S = (n) => { const el = document.querySelector(`.scene[data-scene="${n}"]`); return el ? mount(el) : null; };
  const st = (n) => (S(n) || { st: { ps: new Particles() } }).st;

  // ---------- 酒瓶 ----------
  // 瓶子在图里天生斜 49 度，这里统一用“瓶口朝向”角度：0 = 正上方，顺时针
  function setBottle(deg) {
    const b = document.getElementById('bottleProp');
    if (b) b.style.transform = `scaleY(.94) rotate(${deg - 49}deg)`;
    const s = st('bottle'), api = window.Table3D && window.Table3D.api('bottle');
    s.deg = deg;
    if (api) api.set(deg, s);
  }
  // to、turns 可选：指定停在哪个方向、先转几圈（房间里由服务器定）
  function spinBottle(done, to, turns) {
    const s = st('bottle');
    if (s.spin) return false;
    s.spin = true; s.done = false;
    const from = s.deg, add = to == null ? 1440 + Math.random() * 1080 : turns * 360 + ((((to - from) % 360) + 360) % 360), dur = 3600, t0 = performance.now();
    let prev = from;
    (function step(now) {
      const p = Math.max(0, Math.min(1, (now - t0) / dur)), e = 1 - Math.pow(1 - p, 3.6), deg = from + add * e;
      s.vel = Math.abs(deg - prev); prev = deg;
      setBottle(deg);
      if (p < 1) return void requestAnimationFrame(step);
      s.vel = 0; s.spin = false; s.done = true; setBottle(deg % 360);
      const a = (deg - 90) * Math.PI / 180, api = window.Table3D && window.Table3D.api('bottle');
      const [bx, by] = api && is3D('bottle') ? toBox('bottle', api.tip()) : [425 + Math.cos(a) * 385, 723 + Math.sin(a) * 360];
      s.ps.burst(bx, by, 46, { color: '#ffc14a', speed: 620 });
      done && done();
    })(t0);
    return add;
  }

  // 场景里的屏幕坐标 → 底图坐标
  function toBox(name, [x, y]) { const s = scenes[name]; return [(x - s.x) / s.scale, (y - s.y) / s.scale]; }

  function fromBox(name, [x, y]) { const s = scenes[name]; return [x * s.scale + s.x, y * s.scale + s.y]; }

  window.DrinkStage = {
    toBox, fromBox,
    show,
    fit,
    neonRing,
    laser,
    refresh() { if (current) layout(current); },
    is3D: (n) => Boolean(scenes[n]) && is3D(n),
    set(name, patch) { Object.assign(st(name), patch); },
    get(name) { return st(name); },
    burst(name, x, y, n, opt) { st(name).ps.burst(x, y, n || 40, opt); },
    // 屏幕坐标，给需要直接读手指位置的页面用
    scaleOf(name) { const s = scenes[name]; return s ? s.scale : 1; },
    boom(on) { const b = st('bomb'); if (on && !b.boom) { b.boomT = 0; b.ps.burst(448, 700, 110, { speed: 1500, life: 1.6, size: 8, g: 500 }); } b.boom = on; },
    clink() { const b = st('never'); b.ps.burst(425, 290, 60, { kind: 'drop', color: '#ffb52e', size: 7, speed: 900, dir: -Math.PI / 2, spread: 1.1, g: 1500, life: 1.3 }); },
    setBottle, spinBottle,
    CUPS,
    preload(names) { names.forEach((n) => { const i = new Image(); i.src = BASE + n + '.webp'; }); },
  };
  window.addEventListener('resize', () => current && layout(current));
})();
