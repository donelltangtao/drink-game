/**
 * Led — 点阵电子屏。先在一格一灯的小画布上画字和图案，再放大成一颗颗灯珠。
 * 所有图案都只由时间算出来（不用随机数），所以几台手机各画各的，也能拼成一条连着的长屏。
 * cfg: { text, fx, bg, color, speed }
 */
(function () {
  const TAU = Math.PI * 2;
  const COLORS = ['#ff3b9d', '#ffbe1a', '#2ba6ff', '#25ff74', '#ffffff', 'rainbow'];
  const FX = [['scroll', '滚动'], ['wave', '波浪'], ['pop', '蹦字'], ['beat', '心跳'], ['glitch', '抖动'], ['flash', '爆闪']];
  const BG = [['none', '纯字'], ['firework', '烟花'], ['heart', '爱心'], ['flow', '流光'], ['star', '星空'], ['fire', '火焰'], ['eq', '音浪'], ['confetti', '彩带']];
  const FONT = '"PingFang SC","HarmonyOS Sans SC","MiSans","Noto Sans SC","Microsoft YaHei",sans-serif';
  const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
  const mod = (a, b) => ((a % b) + b) % b;
  const hue = (h, l) => `hsl(${mod(h, 360)},100%,${l || 60}%)`;
  const isEmoji = (c) => /\p{Extended_Pictographic}/u.test(c);
  const split = (s) => (window.Intl && Intl.Segmenter ? [...new Intl.Segmenter('zh', { granularity: 'grapheme' }).segment(s)].map((x) => x.segment) : Array.from(s));

  const cache = {};
  const probe = document.createElement('canvas').getContext('2d');
  // 每个字占多宽、从哪开始
  function measure(text, size) {
    const key = `${size}|${text}`;
    if (cache[key]) return cache[key];
    probe.font = `900 ${size}px ${FONT}`;
    let x = 0;
    const list = split(text).map((ch) => { const w = Math.max(size * 0.3, probe.measureText(ch).width) + size * 0.07, g = { ch, x, w, emoji: isEmoji(ch) }; x += w; return g; });
    const keys = Object.keys(cache);
    if (keys.length > 40) delete cache[keys[0]];
    return (cache[key] = { list, w: x });
  }
  // 一屏放不下就分几页，给“蹦字、心跳、爆闪、抖动”用
  function pages(m, W) {
    const out = [];
    let cur = null;
    m.list.forEach((g) => { if (!cur || g.x + g.w - cur.x0 > W) { cur = { x0: g.x, list: [], w: 0 }; out.push(cur); } cur.list.push(g); cur.w = g.x + g.w - cur.x0; });
    return out.length ? out : [{ x0: 0, list: [], w: 0 }];
  }

  const HEART = ['0110110', '1111111', '1111111', '0111110', '0011100', '0001000'];
  const BACK = {
    none() {},
    firework(c, t, W, R) {
      const n = Math.max(1, Math.round(W / 60)), gap = 1.15;
      for (let lane = 0; lane < n; lane++) for (let k = 0; k < 2; k++) {
        const q = t / gap + lane * 0.37, i = Math.floor(q) - k, age = (q - i) * gap, id = i * 13 + lane * 101;
        if (age > 1.9) continue;
        const cx = (lane + 0.15 + hash(id) * 0.7) * W / n, cy = R * (0.2 + hash(id + 1) * 0.42), h = hash(id + 2) * 360;
        if (age < 0.35) { c.fillStyle = '#fff'; c.globalAlpha = 0.9; const y = R - (R - cy) * (age / 0.35); c.fillRect(cx, y, 1, 3); continue; }
        const u = (age - 0.35) / 1.55, r = R * 0.5 * (1 - Math.pow(1 - u, 2.6));
        for (let j = 0; j < 22; j++) {
          const a = j * TAU / 22, rr = r * (j % 2 ? 1 : 0.62);
          c.globalAlpha = (1 - u) * (0.6 + 0.4 * hash(j + Math.floor(t * 12)));
          c.fillStyle = hue(h + (j % 2) * 50, 62);
          c.fillRect(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr + u * u * R * 0.16, 1.2, 1.2);
        }
      }
    },
    heart(c, t, W, R) {
      const n = Math.ceil(W / 11);
      for (let i = 0; i < n; i++) {
        const sp = 0.16 + hash(i) * 0.16, u = mod(t * sp + hash(i + 50), 1), lap = Math.floor(t * sp + hash(i + 50));
        const x = hash(i * 7 + lap) * (W + 8) - 8 + Math.sin(t * 2 + i) * 1.5, y = R - u * (R + 9), big = hash(i + 9) > 0.72 ? 2 : 1;
        c.fillStyle = i % 3 ? '#ff2f6d' : '#ff86b8'; c.globalAlpha = 0.85 * Math.sin(Math.PI * Math.min(1, u * 1.1));
        HEART.forEach((row, yy) => { for (let xx = 0; xx < 7; xx++) if (row[xx] === '1') c.fillRect(Math.round(x) + xx * big, Math.round(y) + yy * big, big, big); });
      }
    },
    star(c, t, W, R) {
      const n = Math.round(W * R / 42);
      for (let i = 0; i < n; i++) { c.globalAlpha = Math.pow(0.5 + 0.5 * Math.sin(t * (1 + hash(i) * 3) + i), 3); c.fillStyle = hash(i + 4) > 0.75 ? '#7cc8ff' : '#fff'; c.fillRect(Math.floor(hash(i + 1) * W), Math.floor(hash(i + 2) * R), 1, 1); }
      const k = Math.floor(t / 1.6), u = t / 1.6 - k, sx = hash(k) * W * 0.8, sy = hash(k + 3) * R * 0.4;
      for (let j = 0; j < 14; j++) { const v = u * 1.7 - j * 0.02; if (v < 0) break; c.globalAlpha = (1 - j / 14) * (1 - u); c.fillStyle = '#dff3ff'; c.fillRect(sx + v * 46, sy + v * 17, 1, 1); }
    },
    fire(c, t, W, R, off, vw) {
      for (let x = Math.floor(off); x < off + vw; x++) {
        const f = 0.5 + 0.2 * Math.sin(x * 0.23 + t * 5) + 0.16 * Math.sin(x * 0.61 - t * 8) + 0.2 * hash(x + Math.floor(t * 14) * 3.1);
        const h = R * 0.42 * f;
        c.globalAlpha = 0.9;
        c.fillStyle = '#c41604'; c.fillRect(x, R - h * 1.25, 1, h * 1.25);
        c.fillStyle = '#ff6a08'; c.fillRect(x, R - h * 0.85, 1, h * 0.85);
        c.fillStyle = '#ffd436'; c.fillRect(x, R - h * 0.4, 1, h * 0.4);
      }
      for (let i = 0; i < W / 6; i++) { const u = mod(t * (0.5 + hash(i) * 0.5) + hash(i + 8), 1); c.globalAlpha = 1 - u; c.fillStyle = '#ff9a2a'; c.fillRect(hash(i + 20) * W + Math.sin(t * 4 + i) * 2, R - u * R, 1, 1); }
    },
    eq(c, t, W, R, off, vw) {
      for (let b = Math.floor(off / 4); b * 4 < off + vw; b++) {
        const beat = Math.pow(1 - mod(t * 2, 1), 2), v = Math.abs(Math.sin(b * 0.7 + t * 3.1) * 0.5 + Math.sin(b * 1.9 - t * 4.3) * 0.3 + Math.sin(b * 0.31 + t) * 0.3), h = Math.round(R * (0.12 + v * 0.5 + beat * 0.2));
        for (let y = 0; y < h; y += 2) { c.globalAlpha = 0.8; c.fillStyle = y > R * 0.55 ? '#ff2e55' : y > R * 0.34 ? '#ffc22a' : hue(150 + b * 5, 50); c.fillRect(b * 4, R - 1 - y, 3, 1); }
      }
    },
    confetti(c, t, W, R) {
      for (let i = 0; i < W * R / 46; i++) { const u = mod(t * (0.25 + hash(i) * 0.3) + hash(i + 3), 1), flip = Math.sin(t * 7 + i); c.globalAlpha = 0.95; c.fillStyle = hue(hash(i + 5) * 360, 60); c.fillRect(hash(i + 6) * W + Math.sin(t * 2 + i) * 3, u * (R + 4) - 3, flip > 0 ? 2 : 1, flip > 0 ? 1 : 2); }
    },
    flow(c, t, W, R, off, vw) {
      for (let k = 0; k < 5; k++) {
        for (let x = Math.floor(off); x < off + vw; x++) {
          const y = R * (0.5 + 0.3 * Math.sin(x * 0.045 + t * 1.7 + k * 0.5) + 0.1 * Math.sin(x * 0.11 - t * 2 + k)), p = mod(x * 0.02 - t * 0.7 + k * 0.2, 1);
          c.globalAlpha = 0.25 + 0.75 * Math.pow(p, 3); c.fillStyle = k % 2 ? '#ff5bd0' : k === 2 ? '#fff0b0' : '#ffae2b'; c.fillRect(x, y, 1, 1);
        }
      }
    },
  };

  /** 画一格一灯的小图。W 是整条长屏宽，off 是这一台从第几列开始，size 是字高 */
  function paint(low, cfg, t, o) {
    const c = low.getContext('2d'), vw = low.width, R = low.height, W = o.total || vw, off = o.off || 0, size = o.size || Math.round(R * 0.8);
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    c.fillStyle = '#000'; c.fillRect(0, 0, vw, R);
    c.setTransform(1, 0, 0, 1, -off, 0);
    (BACK[cfg.bg] || BACK.none)(c, t, W, R, off, vw);
    c.globalAlpha = 1;
    const main = COLORS[cfg.color] || COLORS[0], m = measure(cfg.text || '', size), v = size * (cfg.speed ? 1.9 : 0.85), cy = R * (o.cy || 0.5) + size * 0.02;
    const tint = (x, i) => (main === 'rainbow' ? hue(x * (300 / Math.max(60, size * 3)) - t * 90 + i * 8, 62) : main);
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
    const glyph = (g, x, y, k, rot, color) => {
      if (x + size < off || x - size > off + vw || k <= 0) return;
      c.save(); c.translate(x, y); if (rot) c.rotate(rot); if (k !== 1) c.scale(k, k);
      c.font = `900 ${size}px ${FONT}`;
      if (cfg.bg !== 'none' && !o.flat) { c.strokeStyle = '#000'; c.lineWidth = Math.max(3, size * 0.2); c.strokeText(g.ch, 0, 0); }
      c.fillStyle = color; c.fillText(g.ch, 0, 0); c.restore();
    };
    const fx = cfg.fx;
    if (fx === 'scroll' || fx === 'wave') {
      const gap = Math.max(W * 0.45, size * 2), loop = m.w + gap, x0 = W * 0.72 - t * v;
      for (let k = Math.floor((off - x0) / loop) - 1; k * loop + x0 < off + vw; k++) {
        if (k < 0 && x0 + k * loop + m.w < 0 && t < 0.01) continue;
        m.list.forEach((g, i) => { const x = x0 + k * loop + g.x + g.w / 2, a = x * 0.11 - t * 6; glyph(g, x, cy + (fx === 'wave' ? Math.sin(a) * Math.max(2, (R - size) * 0.42 + size * 0.06) : 0), fx === 'wave' ? 0.9 : 1, fx === 'wave' ? Math.cos(a) * 0.1 : 0, tint(x, i)); });
      }
    } else {
      const list = pages(m, W), step = fx === 'pop' ? (cfg.speed ? 0.11 : 0.22) : 0;
      const spans = list.map((p) => (fx === 'pop' ? p.list.length * step * 2 + 1.1 : list.length > 1 ? (cfg.speed ? 1.3 : 2.4) : 1e9)), sum = spans.reduce((a, b) => a + b, 0);
      let u = mod(t, sum), at = 0;
      while (at < list.length - 1 && u >= spans[at]) { u -= spans[at]; at += 1; }
      const p = list[at], sx = (W - p.w) / 2 - p.x0, rate = cfg.speed ? 2.4 : 1.3;
      if (fx === 'flash') {
        // 一秒最多闪两次多一点，太快了对眼睛不好
        const on = mod(t * rate, 1) < 0.5;
        if (on) { c.globalAlpha = 1; for (let x = Math.floor(off / 6) * 6; x < off + vw; x += 6) { c.fillStyle = tint(x, 0); c.fillRect(x, 0, 6, R); } }
        p.list.forEach((g, i) => { const x = sx + g.x + g.w / 2; c.save(); c.translate(x, cy); c.font = `900 ${size}px ${FONT}`; c.fillStyle = on ? '#000' : tint(x, i); c.fillText(g.ch, 0, 0); c.restore(); });
      } else if (fx === 'beat') {
        const q = mod(t * rate * 0.8, 1), k = 0.84 + 0.2 * Math.exp(-q * 9) + 0.14 * (q > 0.22 ? Math.exp(-(q - 0.22) * 9) : 0);
        p.list.forEach((g, i) => { const x = W / 2 + (sx + g.x + g.w / 2 - W / 2) * k; glyph(g, x, cy, k, 0, tint(x, i)); });
      } else if (fx === 'glitch') {
        const f = Math.floor(t * (cfg.speed ? 14 : 8)), hit = hash(f) > 0.45;
        p.list.forEach((g, i) => {
          const x = sx + g.x + g.w / 2, dx = hit ? (hash(f + i) - 0.5) * size * 0.2 : 0, dy = hit ? (hash(f * 2 + i) - 0.5) * size * 0.14 : 0;
          if (!g.emoji && hit) { c.globalCompositeOperation = 'lighter'; c.globalAlpha = 0.8; glyph({ ch: g.ch }, x + dx - 2, cy + dy, 1, 0, '#00c8ff'); glyph({ ch: g.ch }, x + dx + 2, cy + dy, 1, 0, '#ff0048'); c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1; }
          glyph(g, x + dx, cy + dy, 1, hit ? (hash(f * 3 + i) - 0.5) * 0.16 : 0, tint(x, i));
        });
      } else {
        const n = p.list.length, out = u - (n * step + 1.1);
        p.list.forEach((g, i) => {
          const a = u - i * step, b = out - i * step, x = sx + g.x + g.w / 2;
          if (a < 0) return;
          const e = Math.min(1, a / 0.34), k = b > 0 ? Math.max(0, 1 - b / 0.16) : 1 + Math.sin(e * Math.PI * 1.5) * (1 - e) * 1.1 - (1 - e);
          glyph(g, x, cy - (b > 0 ? 0 : Math.abs(Math.sin(Math.max(0, a - 0.34) * 5 - i * 0.3)) * size * 0.07), k, (1 - e) * 0.5, tint(x, i));
        });
      }
    }
    // 四周一圈跑马灯
    if (o.edge !== false) {
      const s = Math.floor(t * 9);
      for (let x = Math.floor(off); x < off + vw; x++) { const a = mod(x - s, 6) < 2, b = mod(x + s, 6) < 2; c.fillStyle = tint(x, 0); c.globalAlpha = 0.9; if (a) c.fillRect(x, 0, 1, 1); if (b) c.fillRect(x, R - 1, 1, 1); }
      for (let y = 0; y < R; y++) { c.fillStyle = tint(0, y); if (mod(y + s, 6) < 2) c.fillRect(0, y, 1, 1); if (mod(y - s, 6) < 2) c.fillRect(W - 1, y, 1, 1); }
      c.globalAlpha = 1;
    }
  }

  const holes = {};
  // 灯珠之间的黑缝：黑底上打一排圆孔，没亮的灯珠也留一点反光
  function grid(s, w, h) {
    const key = `${s.toFixed(3)}|${w}|${h}`;
    if (holes[key]) return holes[key];
    const k = document.createElement('canvas'); k.width = w; k.height = h;
    const c = k.getContext('2d');
    c.fillStyle = '#07050b'; c.fillRect(0, 0, w, h);
    c.globalCompositeOperation = 'destination-out'; c.beginPath();
    for (let y = s / 2; y < h; y += s) for (let x = s / 2; x < w; x += s) { c.moveTo(x + s * 0.41, y); c.arc(x, y, s * 0.41, 0, TAU); }
    c.fill();
    c.globalCompositeOperation = 'source-over'; c.fillStyle = 'rgba(150,140,175,.13)'; c.beginPath();
    for (let y = s / 2; y < h; y += s) for (let x = s / 2; x < w; x += s) { c.moveTo(x + s * 0.3, y); c.arc(x, y, s * 0.3, 0, TAU); }
    c.fill();
    const keys = Object.keys(holes);
    if (keys.length > 5) delete holes[keys[0]];
    return (holes[key] = k);
  }
  /** 把小图的一段放大成灯珠，画到 (x, y, w, h)；坐标是真实像素 */
  function blit(c, low, x, y, w, h, sx, sw) {
    const a = sx || 0, b = sw || low.width, s = w / b;
    c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip();
    c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    c.imageSmoothingEnabled = false; c.drawImage(low, a, 0, b, low.height, x, y, w, low.height * s);
    c.drawImage(grid(s, Math.ceil(w), Math.ceil(h)), x, y);
    c.globalCompositeOperation = 'lighter'; c.imageSmoothingEnabled = true; c.globalAlpha = 0.42;
    c.drawImage(low, a, 0, b, low.height, x, y, w, low.height * s);
    c.restore();
  }
  const canvas = (w, h) => { const k = document.createElement('canvas'); k.width = Math.max(1, Math.round(w)); k.height = Math.max(1, Math.round(h)); return k; };

  window.Led = { COLORS, FX, BG, paint, blit, canvas, colorOf: (i, t) => (COLORS[i] === 'rainbow' ? hue(-t * 90) : COLORS[i] || COLORS[0]) };
})();
