/**
 * Drink3D — 大话骰整张骰桌：绒面金边圆盘、皮盅、骰子、木桌都是实时 3D（Three.js），铺满全屏
 * 皮盅只有一个：平时躺在盘子后面，摇的时候自己立起来扣上去，掀开后躺回原处
 * 接口：initDice(container) / setDiceHand(hand, 是否摇) / setDiceCovered(是否盖住) / onShake({grab,hit,release})
 */
(function () {
  const THREE = window.THREE;
  if (!THREE) { window.Drink3D = null; return; }

  const PIPS = {
    1: [[0.5, 0.5]],
    2: [[0.29, 0.29], [0.71, 0.71]],
    3: [[0.27, 0.27], [0.5, 0.5], [0.73, 0.73]],
    4: [[0.29, 0.29], [0.71, 0.29], [0.29, 0.71], [0.71, 0.71]],
    5: [[0.27, 0.27], [0.73, 0.27], [0.5, 0.5], [0.27, 0.73], [0.73, 0.73]],
    6: [[0.29, 0.25], [0.71, 0.25], [0.29, 0.5], [0.71, 0.5], [0.29, 0.75], [0.71, 0.75]],
  };

  function faceTexture(n) {
    const S = 384, c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    g.fillStyle = '#f3e6cb';
    g.fillRect(0, 0, S, S);
    const red = n === 1 || n === 4, r = n === 1 ? 52 : 36;
    for (const [u, v] of PIPS[n]) {
      const x = u * S, y = v * S;
      const rim = g.createRadialGradient(x, y, r * 0.8, x, y, r * 1.28);
      rim.addColorStop(0, 'rgba(96,66,30,.55)'); rim.addColorStop(1, 'rgba(96,66,30,0)');
      g.fillStyle = rim; g.beginPath(); g.arc(x, y, r * 1.28, 0, 7); g.fill();
      const p = g.createRadialGradient(x + r * 0.3, y + r * 0.36, r * 0.05, x, y, r);
      if (red) { p.addColorStop(0, '#ff5a4a'); p.addColorStop(0.5, '#cf1414'); p.addColorStop(1, '#6d0505'); }
      else { p.addColorStop(0, '#565656'); p.addColorStop(0.45, '#161616'); p.addColorStop(1, '#000'); }
      g.fillStyle = p; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
      g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 3;
      g.beginPath(); g.arc(x, y, r - 2, 0.3, 1.5); g.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return t;
  }

  function canvasTex(w, h, paint, rx, ry) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    paint(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx || 1, ry || 1); t.anisotropy = 8;
    return t;
  }
  const speck = (g, w, h, n, a, b, r) => {
    for (let i = 0; i < n; i++) {
      g.fillStyle = Math.random() > 0.5 ? a : b;
      g.beginPath(); g.arc(Math.random() * w, Math.random() * h, 0.6 + Math.random() * r, 0, 7); g.fill();
    }
  };
  const leatherTexture = () => canvasTex(1024, 512, (g, w, h) => {
    g.fillStyle = '#3a322e'; g.fillRect(0, 0, w, h);
    speck(g, w, h, 11000, 'rgba(255,235,215,.05)', 'rgba(0,0,0,.24)', 3);
    for (const y of [46, 470]) {
      g.strokeStyle = 'rgba(0,0,0,.75)'; g.lineWidth = 12; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
      g.strokeStyle = '#e0953f'; g.lineWidth = 6; g.setLineDash([20, 12]); g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); g.setLineDash([]);
    }
  }, 2, 1);
  const feltTexture = (rx, ry) => canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#0d4d2d'; g.fillRect(0, 0, w, h);
    speck(g, w, h, 26000, 'rgba(120,220,160,.07)', 'rgba(0,20,8,.16)', 1.1);
  }, rx, ry);
  const brushedTexture = () => canvasTex(1024, 128, (g, w, h) => {
    g.fillStyle = '#d9a650'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 700; i++) {
      g.fillStyle = Math.random() > 0.5 ? 'rgba(255,232,170,.10)' : 'rgba(80,45,10,.13)';
      g.fillRect(Math.random() * w, Math.random() * h, 60 + Math.random() * 260, 1);
    }
  }, 4, 1);
  const woodTexture = () => canvasTex(1024, 1024, (g, w, h) => {
    const n = 5, ph = h / n;
    for (let k = 0; k < n; k++) {
      g.fillStyle = ['#4a2616', '#532b19', '#432113', '#4e2817', '#472414'][k];
      g.fillRect(0, k * ph, w, ph);
      for (let i = 0; i < 90; i++) {
        const y = k * ph + Math.random() * ph, a = 2 + Math.random() * 5;
        g.strokeStyle = Math.random() > 0.35 ? 'rgba(18,6,2,.22)' : 'rgba(190,110,60,.08)';
        g.lineWidth = 1 + Math.random() * 2;
        g.beginPath();
        for (let x = 0; x <= w; x += 64) g.lineTo(x, y + Math.sin((x / w) * Math.PI * 2 + i) * a);
        g.stroke();
      }
      g.fillStyle = 'rgba(8,3,1,.75)'; g.fillRect(0, k * ph, w, 3);
    }
  }, 3, 3);

  function roundedBox(size, radius, seg) {
    const geo = new THREE.BoxGeometry(size, size, size, seg, seg, seg);
    const pos = geo.attributes.position, nor = geo.attributes.normal, inner = size / 2 - radius;
    const v = new THREE.Vector3(), c = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      c.set(THREE.MathUtils.clamp(v.x, -inner, inner), THREE.MathUtils.clamp(v.y, -inner, inner), THREE.MathUtils.clamp(v.z, -inner, inner));
      v.sub(c);
      if (v.lengthSq() > 0) {
        v.normalize();
        nor.setXYZ(i, v.x, v.y, v.z);
        pos.setXYZ(i, c.x + v.x * radius, c.y + v.y * radius, c.z + v.z * radius);
      }
    }
    return geo;
  }

  // 程序生成的酒吧灯光环境，给骰子和金边提供反光
  function barEnvironment(renderer) {
    const s = new THREE.Scene();
    s.background = new THREE.Color(0x2a1a0e);
    const add = (color, k, x, y, z, w, h) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), side: THREE.DoubleSide }));
      m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m);
    };
    add(0xfff1dc, 9, 0, 9, 1, 7, 5); add(0xffb566, 5, -8, 4, 2, 3, 6); add(0xffd9a0, 3, 8, 3, 3, 3, 5); add(0x0d5a34, 1.2, 0, -7, 0, 16, 16);
    const p = new THREE.PMREMGenerator(renderer), t = p.fromScene(s, 0.04).texture;
    p.dispose();
    return t;
  }

  const UP = { 1: [0, 0], 6: [Math.PI, 0], 2: [-Math.PI / 2, 0], 5: [Math.PI / 2, 0], 3: [0, Math.PI / 2], 4: [0, -Math.PI / 2] };
  // 尺寸（世界单位）：骰子边长、盘子半径、皮盅口半径和高
  const DIE = 1.2, HOME = DIE / 2, RIM = 4.4, CUP_R = 2.2, CUP_H = 3.5, REST = CUP_H / 2 + 0.095; // 盅口有一圈 0.085 的卷边，抬够了才不陷进绒面
  const NEAR = 1.36, FAR = 1.8;            // 五颗骰子离盘心多远：盅里挤在一起 / 掀开后散开一点
  const ANG = [198, 270, 342, 126, 54].map((a) => (a * Math.PI) / 180);
  // 一次摇骰：（躺着的话先拿起来扣上）→ 摇 → 砸在桌上，骰子落定。声音按同一条时间线排，见 index.html
  const LIFT = 0.62, T_SHAKE = 1.75, T_END = 2.15, BEAT = 3.6;
  let E = null;

  function lathe(pts, mat, seg) {
    const m = new THREE.Mesh(new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), seg || 128), mat);
    m.castShadow = m.receiveShadow = true;
    return m;
  }

  function initDice(container) {
    if (E && E.container === container) return E;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x050201);
    const cam = new THREE.PerspectiveCamera(26, 1, 1, 80);
    cam.position.set(0, 15.2, 14.2);
    cam.lookAt(0, 0.2, -0.4);
    const r = new THREE.WebGLRenderer({ antialias: true });
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.94;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
    container.innerHTML = '';
    container.appendChild(r.domElement);
    scene.environment = barEnvironment(r);

    const key = new THREE.DirectionalLight(0xfff0d8, 2.1);
    key.position.set(-4, 11, 3);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.radius = 6;
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.03;
    Object.assign(key.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 30 });
    scene.add(key);

    // ---- 木桌 + 吧台背景 ----
    const woodMap = woodTexture();
    woodMap.repeat.x *= 2; // 横屏很宽，桌面要够长，不然右边会露出桌子尽头
    const wood = new THREE.Mesh(new THREE.PlaneGeometry(96, 30), new THREE.MeshStandardMaterial({ map: woodMap, roughness: 0.5, envMapIntensity: 0.4 }));
    wood.rotation.x = -Math.PI / 2;
    wood.position.set(0, -0.62, 5.6); // 桌面往后多留一截，皮盅整个搁得下
    wood.receiveShadow = true;
    scene.add(wood);
    const barMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    const bar = new THREE.Mesh(new THREE.PlaneGeometry(120, 6.8), barMat);
    bar.position.set(0, 0.9, -11.7);
    bar.quaternion.copy(cam.quaternion);
    scene.add(bar);
    new THREE.TextureLoader().load('assets/s_bar.webp', (t) => {
      t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.MirroredRepeatWrapping; t.repeat.set(6, 1); t.offset.set(0.22, 0);
      barMat.map = t; barMat.needsUpdate = true; if (E) E.dirty = true;
    });

    // ---- 圆盘：绒面底、绒面内壁、金边 ----
    const felt = new THREE.Mesh(new THREE.CircleGeometry(3.75, 96), new THREE.MeshStandardMaterial({ map: feltTexture(3, 3), roughness: 0.96, envMapIntensity: 0.55 }));
    felt.rotation.x = -Math.PI / 2;
    felt.receiveShadow = true;
    scene.add(felt);
    scene.add(lathe([[3.7, 0], [3.82, 0.05], [3.9, 0.2], [3.95, 0.5], [4.0, 0.58]], new THREE.MeshStandardMaterial({ map: feltTexture(14, 0.6), roughness: 0.96, envMapIntensity: 0.55, side: THREE.DoubleSide })));
    const goldMat = new THREE.MeshStandardMaterial({ map: brushedTexture(), metalness: 0.92, roughness: 0.34, envMapIntensity: 1.25, side: THREE.DoubleSide });
    scene.add(lathe([[3.98, 0.56], [4.02, 0.66], [4.08, 0.7], [4.3, 0.68], [4.36, 0.62], [4.38, 0.5], [4.34, 0.44]], goldMat));
    // 外侧面反光弱一些，不然会映出环境里的绿
    scene.add(lathe([[4.34, 0.45], [RIM, 0.38], [RIM, -0.5], [4.34, -0.6]], new THREE.MeshStandardMaterial({ map: brushedTexture(), color: 0xc08a48, metalness: 0.25, roughness: 0.42, envMapIntensity: 0.7, side: THREE.DoubleSide })));

    // ---- 骰子 ----
    const mats = [3, 4, 1, 6, 2, 5].map((n) => new THREE.MeshPhysicalMaterial({ map: faceTexture(n), roughness: 0.3, clearcoat: 0.7, clearcoatRoughness: 0.16, envMapIntensity: 0.62 }));
    const geo = roundedBox(DIE, 0.28, 14);
    const dice = ANG.map((a, i) => {
      const m = new THREE.Mesh(geo, mats);
      m.castShadow = m.receiveShadow = true;
      scene.add(m);
      return { m, cx: Math.cos(a), cz: Math.sin(a), yaw: -a, q: new THREE.Quaternion(), axis: new THREE.Vector3(1 + i * 0.3, 0.6 - i * 0.35, 0.8 + (i % 2)).normalize(), from: new THREE.Quaternion(), p0: new THREE.Vector3() };
    });

    // ---- 皮盅：口朝下时口在 -CUP_H/2，外皮 + 深色内壁 ----
    const cup = new THREE.Group(), H = CUP_H / 2;
    const leather = leatherTexture();
    const skin = new THREE.MeshStandardMaterial({ map: leather, bumpMap: leather, bumpScale: 1.2, roughness: 0.5, envMapIntensity: 0.95 });
    const plain = new THREE.MeshStandardMaterial({ color: 0x1d1714, roughness: 0.5, envMapIntensity: 0.9 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x0d0a09, roughness: 0.9, envMapIntensity: 0.25, side: THREE.DoubleSide });
    cup.add(lathe([[CUP_R, -H], [2.12, 0], [2.02, H - 0.1]], skin, 96));
    cup.add(lathe([[2.02, H - 0.1], [1.97, H + 0.02], [1.84, H + 0.08], [0.001, H + 0.08]], plain, 96));
    cup.add(lathe([[CUP_R - 0.13, -H], [1.92, H - 0.12], [0.001, H - 0.12]], dark, 96));
    const lip = new THREE.Mesh(new THREE.TorusGeometry(CUP_R - 0.05, 0.085, 16, 96), plain);
    lip.rotation.x = Math.PI / 2; lip.position.y = -H; lip.castShadow = true;
    cup.add(lip);
    const stitch = new THREE.Mesh(new THREE.RingGeometry(1.6, 1.625, 96), new THREE.MeshStandardMaterial({ color: 0xc98338, roughness: 0.6 }));
    stitch.rotation.x = -Math.PI / 2; stitch.position.y = H + 0.085;
    cup.add(stitch);
    scene.add(cup);
    // 躺着的姿势：底搁在盘子后面的木桌上，盅身靠着金边，口朝着人。位置是按盘子和盅的尺寸算出来的，刚好碰到、不穿进去
    const LIE_P = new THREE.Vector3(1.9, 1.64, -6.38);
    const LIE_Q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0.4, -0.15, -0.904).normalize());
    const UPRIGHT = new THREE.Quaternion(), TOP = 4.7;

    E = { container, dice, cup, covered: false, mode: 'idle', t: 0, energy: 0, k: 0, dirty: true, r, drag: null, on: {} };

    // ---- 取景：盘子和皮盅整个放进 .gv-focus 那块空地，画布本身铺满全屏 ----
    const view = container.closest('.view'), focus = view.querySelector('.gv-focus'), plate = view.querySelector('.bid-plate');
    cam.updateMatrixWorld(); cam.updateProjectionMatrix();
    const B = { x0: 9, x1: -9, y0: 9, y1: -9 }, pv = new THREE.Vector3();
    const add = (x, y, z) => { pv.set(x, y, z).project(cam); const u = pv.x / 2 + 0.5, v = 0.5 - pv.y / 2; B.x0 = Math.min(B.x0, u); B.x1 = Math.max(B.x1, u); B.y0 = Math.min(B.y0, v); B.y1 = Math.max(B.y1, v); };
    for (let i = 0; i < 48; i++) { const a = (i / 48) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); add(c * RIM, 0.65, s * RIM); add(c * RIM, -0.6, s * RIM); add(c * 2.0, CUP_H + 0.3, s * 2.0); }
    for (let i = 0; i < 24; i++) for (const y of [-H, H]) { const a = (i / 24) * Math.PI * 2; pv.set(Math.cos(a) * 2.1, y, Math.sin(a) * 2.1).applyQuaternion(LIE_Q).add(LIE_P); add(pv.x, pv.y, pv.z); }
    const size = () => {
      const b = container.getBoundingClientRect(), q = focus.getBoundingClientRect();
      if (!b.width || !q.width) return;
      let top = q.top - b.top + 6;
      const pr = plate && plate.getBoundingClientRect();
      if (pr && pr.height) top = Math.max(top, pr.bottom - b.top - q.height * 0.03);
      const bottom = Math.max(top + 60, q.bottom - b.top - 4), left = q.left - b.left, aw = q.width;
      const key = [b.width, b.height, top, bottom, left, aw].map(Math.round).join();
      if (key === E.sizeKey) return;
      E.sizeKey = key;
      const k = Math.min((aw * 0.965) / (B.x1 - B.x0), (bottom - top) / (B.y1 - B.y0));
      E.unit = (k * (B.x1 - B.x0)) / (RIM * 2); // 盘面上一个单位约多少像素，拖动用
      const cy = Math.min((top + bottom) / 2, top + ((B.y1 - B.y0) * k) / 2 + (bottom - top) * 0.2);
      cam.setViewOffset(k, k, ((B.x0 + B.x1) / 2) * k - (left + aw / 2), ((B.y0 + B.y1) / 2) * k - cy, b.width, b.height);
      cam.aspect = 1; cam.updateProjectionMatrix();
      r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      r.setSize(b.width, b.height, false);
      E.dirty = true;
    };
    E.size = size;
    size();
    window.addEventListener('resize', () => setTimeout(size, 60));
    if (window.ResizeObserver) { const ro = new ResizeObserver(() => size()); ro.observe(focus); ro.observe(container); }
    bindDrag(container);

    // ---- 动作 ----
    const ease = (p) => p * p * (3 - 2 * p);
    // k = 0 躺在旁边，k = 1 扣在骰子上：先拿起、翻正、移到骰子正上方，再直直扣下，不会碰到骰子
    const place = (k) => {
      const a = Math.min(1, k / 0.62), p = ease(Math.max(0, (a - 0.26) / 0.74)), d = Math.max(0, (k - 0.62) / 0.38);
      const up = ease(Math.min(1, a / 0.5)); // 先往上提，过了金边再往前移
      cup.position.set(LIE_P.x * (1 - p), LIE_P.y + (TOP - LIE_P.y) * up + (REST - TOP) * d * d, LIE_P.z * (1 - p));
      cup.quaternion.slerpQuaternions(LIE_Q, UPRIGHT, p);
    };
    const spot = new THREE.Vector3();
    const home = (d, k) => { const dd = FAR + (NEAR - FAR) * ease(Math.max(0, Math.min(1, (k - 0.1) / 0.45))); return spot.set(d.cx * dd, HOME, d.cz * dd); };
    // 盅以后沿为轴往后翘 tilt，再左右移 x、整体抬 y
    const pose = (x, z, y, tilt, roll, yaw) => {
      const s = Math.sin(tilt), c = Math.cos(tilt);
      cup.rotation.set(-tilt, yaw || 0, roll || 0);
      cup.position.set(x, REST * c + CUP_R * s + y + 0.02 * Math.min(1, tilt * 20), z - CUP_R + CUP_R * c - REST * s);
    };
    // 骰子在盅里乱蹦：下层三颗、上层两颗，跟着盅一起转圈翻滚，间距留够，怎么转都不会互相嵌进去；
    // 盅沿翘起来时下层落在绒面附近，从缝里能瞥见。energy 越大越疯
    const tumble = (t, dt, x, z) => {
      const e = E.energy, m = Math.min(1, e * 1.4);
      cup.updateMatrix();
      dice.forEach((d, i) => {
        const up = i > 2, a = t * 5 + (up ? Math.PI / 3 + (i - 3) * Math.PI : (i * Math.PI * 2) / 3), hop = Math.abs(Math.sin(t * 17)) * 0.16;
        spot.set(Math.cos(a) * (up ? 0.9 : 1.0), -CUP_H / 2 + 0.86 + hop + (up ? 1.62 : -0.62 * (Math.sin(a) + CUP_R) * Math.tan(E.tilt || 0)), Math.sin(a) * (up ? 0.9 : 1.0)).applyMatrix4(cup.matrix);
        d.m.position.set(d.cx * NEAR + x, HOME, d.cz * NEAR + z).lerp(spot, m);
        d.m.rotateOnAxis(d.axis, dt * (9 + i * 2) * e);
      });
      dice.forEach((d) => { d.from.copy(d.m.quaternion); d.p0.copy(d.m.position); d.p0.x -= x; d.p0.z -= z; });
    };
    const lay = () => dice.forEach((d) => { if (E.mode !== 'roll') d.m.quaternion.copy(d.q); d.m.position.copy(home(d, E.k)); });
    // 要摇的时候，盖子扣上之前骰子保持旧点数，新点数只在盅里出现
    E.finish = () => { E.mode = 'idle'; E.energy = 0; E.k = E.covered ? 1 : 0; E.x = E.z = 0; place(E.k); lay(); E.dirty = true; };
    // 收尾：盅提一下再砸回桌面，骰子同时落定
    const slam = (p) => {
      const g = Math.max(0, 1 - p * 3), gx = (E.x || 0) * g, gz = (E.z || 0) * g;
      pose(gx, gz, p < 0.45 ? Math.sin((p / 0.45) * Math.PI) * 0.6 : Math.abs(Math.sin((p - 0.45) * 12)) * 0.06 * (1 - p), (E.tilt || 0) * g);
      const k = 1 - Math.pow(1 - Math.min(1, p / 0.8), 2);
      dice.forEach((d) => { d.m.quaternion.slerpQuaternions(d.from, d.q, k); d.m.position.lerpVectors(d.p0, home(d, 1), k); d.m.position.x += gx; d.m.position.z += gz; });
    };
    setDiceHand([1, 2, 3, 4, 5, 6].sort(() => Math.random() - 0.5).slice(0, 5), false);
    place(0); lay();

    let last = 0, clock = 0;
    (function loop(now) {
      requestAnimationFrame(loop);
      const dt = Math.min(0.1, ((now || 0) - last) / 1000); last = now || 0;
      if (!container.offsetParent) { if (E.mode !== 'idle') E.finish(); return; }
      const target = E.covered ? 1 : 0;
      if (E.mode === 'idle' && E.k === target && !E.dirty) return; // 画面没变就不重画，省电
      E.dirty = false;
      clock += dt;
      if (E.mode === 'idle' || (E.mode === 'roll' && E.k < 1)) {
        const to = E.mode === 'roll' ? 1 : target;
        E.k = to > E.k ? Math.min(to, E.k + dt / LIFT) : Math.max(to, E.k - dt / LIFT);
        place(E.k); lay();
      } else if (E.mode === 'roll') {
        E.t += dt;
        const t = E.t;
        if (t < T_SHAKE) {
          const amp = Math.min(1, t / 0.16), w = t * Math.PI * 2 * BEAT;
          E.x = Math.sin(w) * 0.85 * amp;
          E.z = Math.sin(w * 0.5) * 0.25 * amp;
          // 前沿一下一下翘起来，露出里面翻滚的骰子
          E.tilt = (0.1 + 0.44 * Math.pow(0.5 + 0.5 * Math.sin(w * 0.5 - 0.9), 1.4)) * amp;
          pose(E.x, E.z, Math.abs(Math.sin(w)) * 0.16 * amp, E.tilt, -Math.sin(w + 0.5) * 0.1 * amp, Math.sin(w * 0.5) * 0.25 * amp);
          E.energy = amp;
          tumble(clock, dt, E.x, E.z);
        } else if (t < T_END) slam((t - T_SHAKE) / (T_END - T_SHAKE));
        else E.finish();
      } else if (E.mode === 'drag') {
        const g = E.drag, ox = E.x, oz = E.z, f = Math.min(1, dt * 26);
        E.x += (g.x - ox) * f; E.z += (g.z - oz) * f;
        const step = Math.hypot(E.x - ox, E.z - oz), v = step / Math.max(dt, 0.004), vx = (E.x - ox) / Math.max(dt, 0.004);
        E.energy += (Math.min(1, v / 6) - E.energy) * Math.min(1, dt * 12);
        E.tilt = E.energy * 0.42;
        g.roll += (THREE.MathUtils.clamp(-vx * 0.02, -0.12, 0.12) - g.roll) * f;
        pose(E.x, E.z, 0, E.tilt, g.roll);
        g.travel += step; g.beat += step;
        if (g.beat > 0.7) { g.beat = 0; if (E.on.hit) E.on.hit(0.4 + E.energy * 0.6); }
        tumble(clock, dt, E.x, E.z);
      } else if (E.mode === 'settle') {
        E.t += dt;
        if (E.t < T_END - T_SHAKE) slam(E.t / (T_END - T_SHAKE)); else E.finish();
      }
      r.render(scene, cam);
    })(0);
    return E;
  }

  // 按住扣着的皮盅来回晃：盅跟着手走；松手时告诉外面摇了多少，由外面决定换不换点数
  function bindDrag(el) {
    let sx = 0, sy = 0, id = null, tapAt = 0;
    el.style.touchAction = 'none';
    el.addEventListener('pointerdown', (e) => {
      if (!E.covered || E.mode !== 'idle' || E.k < 1) return;
      id = e.pointerId; sx = e.clientX; sy = e.clientY;
      try { el.setPointerCapture(id); } catch (_) {}
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      const u = 1 / (E.unit || 40);
      const dx = (e.clientX - sx) * u, dy = (e.clientY - sy) * u;
      if (E.mode === 'idle') {
        if (Math.hypot(e.clientX - sx, e.clientY - sy) < 9) return;
        E.mode = 'drag'; E.energy = 0; E.drag = { x: 0, z: 0, travel: 0, beat: 0, roll: 0 }; E.x = E.z = E.tilt = 0;
        if (E.on.grab) E.on.grab();
      }
      if (E.mode !== 'drag') return;
      E.drag.x = THREE.MathUtils.clamp(dx, -1.05, 1.05);
      E.drag.z = THREE.MathUtils.clamp(dy, -0.6, 0.6);
      // 手停在边缘外时把起点拖过来，往回一晃马上就有反应
      if (Math.abs(dx) > 1.05) sx = e.clientX - (Math.sign(dx) * 1.05) / u;
      if (Math.abs(dy) > 0.6) sy = e.clientY - (Math.sign(dy) * 0.6) / u;
    });
    const up = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      if (E.mode !== 'drag') return;
      tapAt = Date.now();
      E.mode = 'settle'; E.t = 0;
      if (E.on.release) E.on.release(E.drag.travel);
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    // 晃完松手不算点击，免得一松手就把盅掀开
    el.addEventListener('click', (e) => { if (Date.now() - tapAt < 400) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  }

  function setDiceHand(hand, animate) {
    if (!E || !hand || !hand.length) return;
    const yAxis = new THREE.Vector3(0, 1, 0);
    E.dice.forEach((d, i) => {
      const v = hand[i];
      d.m.visible = v != null;
      if (v == null) return;
      const [rx, rz] = UP[v] || UP[1];
      const face = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, rz));
      d.q.setFromAxisAngle(yAxis, d.yaw + (v % 3) * 0.04).multiply(face);
      if (!animate && E.mode === 'idle') d.m.quaternion.copy(d.q); // 正在摇时只换目标点数，不打断动作
    });
    if (animate) { E.mode = 'roll'; E.t = 0; E.covered = true; }
    E.size();
    E.dirty = true;
  }

  function setDiceCovered(on) { if (E) { E.covered = Boolean(on); E.dirty = true; } }
  function onShake(handlers) { if (E) E.on = handlers || {}; }

  window.Drink3D = { kit: { canvasTex, speck, barEnvironment, woodTexture, brushedTexture, lathe }, initDice, setDiceHand, setDiceCovered, onShake, 
    // 还躺在旁边时，要先花这么多秒扣上去才开始摇；声音据此往后推
    lead: () => (E ? (1 - E.k) * LIFT : 0), rollSec: T_END, debug: () => E };
})();
