/**
 * Table3D — 六杯惊魂的转台、转酒瓶的圆桌、指尖轮盘的发光台（Three.js 实时 3D，铺满全屏）
 * 贴图和灯光共用 dice3d.js 的那一套，所以要在它后面加载。三个场景共用一个画布，进哪个就挂到哪个页面。
 */
(function () {
  const THREE = window.THREE, K = window.Drink3D && window.Drink3D.kit;
  if (!THREE || !K) { window.Table3D = null; return; }
  const TAU = Math.PI * 2;
  let R = null, active = null, raf = 0, last = 0;
  const built = {};

  function renderer() {
    if (R) return R;
    R = new THREE.WebGLRenderer({ antialias: true });
    R.toneMapping = THREE.ACESFilmicToneMapping;
    R.toneMappingExposure = 0.96;
    R.shadowMap.enabled = true;
    R.shadowMap.type = THREE.PCFSoftShadowMap;
    R.domElement.className = 'table3d';
    return R;
  }

  // ---------- 公用：灯、桌面、背景 ----------
  function base(bg, lightColor) {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(bg);
    scene.environment = K.barEnvironment(renderer());
    const key = new THREE.DirectionalLight(lightColor || 0xfff0d8, 2.0);
    key.position.set(-4, 11, 3);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.radius = 6; key.shadow.bias = -0.0006; key.shadow.normalBias = 0.03;
    Object.assign(key.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 30 });
    scene.add(key);
    const cam = new THREE.PerspectiveCamera(26, 1, 1, 90);
    cam.position.set(0, 15.2, 14.2);
    cam.lookAt(0, 0.2, -0.4);
    cam.updateMatrixWorld();
    return { scene, cam };
  }
  function backdrop(s, src, repeat, offset, h, y) {
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    mat.visible = false;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(60, h), mat);
    m.position.set(0, y, -8.9);
    m.quaternion.copy(s.cam.quaternion);
    s.scene.add(m);
    new THREE.TextureLoader().load(src, (t) => {
      t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.MirroredRepeatWrapping; t.repeat.set(repeat, 1); t.offset.set(offset, 0);
      mat.map = t; mat.visible = true; mat.needsUpdate = true; s.dirty = true;
    });
  }
  // 桌面最远处和背景底边一起暗下去，看不出接缝
  function seam(s, color, h, y) {
    const fade = K.canvasTex(8, 256, (g, w, hh) => { g.clearRect(0, 0, w, hh); const q = g.createLinearGradient(0, 0, 0, hh); q.addColorStop(0, 'rgba(255,255,255,1)'); q.addColorStop(0.35, 'rgba(255,255,255,.72)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.fillRect(0, 0, w, hh); });
    fade.wrapS = fade.wrapT = THREE.ClampToEdgeWrapping;
    const mat = () => new THREE.MeshBasicMaterial({ map: fade, color, transparent: true, depthWrite: false, toneMapped: false });
    const a = new THREE.Mesh(new THREE.PlaneGeometry(60, 7), mat());
    a.rotation.x = -Math.PI / 2; a.position.set(0, -0.6, -3.1); a.renderOrder = -2; s.scene.add(a);
    const b = new THREE.Mesh(new THREE.PlaneGeometry(60, h * 0.62), mat());
    b.position.set(0, y, -8.9); b.quaternion.copy(s.cam.quaternion); b.rotateZ(Math.PI);
    b.translateY(h * 0.19); b.translateZ(0.05); b.renderOrder = -2;
    // 背景底边的世界高度可能低于桌面远边，这里让渐暗带正好压在能看见的那条边上
    s.scene.add(b);
  }
  function woodFloor(s, tint) {
    const wood = new THREE.Mesh(new THREE.PlaneGeometry(48, 30), new THREE.MeshStandardMaterial({ map: K.woodTexture(), color: tint || 0xffffff, roughness: 0.5, envMapIntensity: 0.4 }));
    wood.rotation.x = -Math.PI / 2;
    wood.position.set(0, -0.62, 8.4);
    wood.receiveShadow = true;
    s.scene.add(wood);
  }
  function goldRing(s, r0) {
    const gold = new THREE.MeshStandardMaterial({ map: K.brushedTexture(), metalness: 0.92, roughness: 0.34, envMapIntensity: 1.25, side: THREE.DoubleSide });
    const side = new THREE.MeshStandardMaterial({ map: K.brushedTexture(), color: 0xc08a48, metalness: 0.25, roughness: 0.42, envMapIntensity: 0.7, side: THREE.DoubleSide });
    const g = new THREE.Group();
    g.add(K.lathe([[r0 - 0.42, 0.5], [r0 - 0.38, 0.62], [r0 - 0.32, 0.68], [r0 - 0.1, 0.66], [r0 - 0.04, 0.6], [r0 - 0.02, 0.48], [r0 - 0.06, 0.42]], gold));
    g.add(K.lathe([[r0 - 0.06, 0.43], [r0, 0.36], [r0, -0.5], [r0 - 0.06, -0.6]], side));
    s.scene.add(g);
    return g;
  }
  const glowTex = (() => { let t; return () => t || (t = K.canvasTex(128, 128, (g) => { const r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, '#fff'); r.addColorStop(0.25, 'rgba(255,255,255,.55)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.clearRect(0, 0, 128, 128); g.fillStyle = r; g.fillRect(0, 0, 128, 128); })); })();
  function glow(color, size) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(), color, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }));
    sp.scale.setScalar(size);
    return sp;
  }
  const circle = (r, y0, y1) => { const o = []; for (let i = 0; i < 40; i++) { const a = (i / 40) * TAU; o.push([Math.cos(a) * r, y0, Math.sin(a) * r], [Math.cos(a) * r, y1, Math.sin(a) * r]); } return o; };

  // ---------- 取景：主体整个放进 .gv-focus，画布铺满全屏 ----------
  function frame(s) {
    const el = s.host, b = el.getBoundingClientRect(), q = s.focus.getBoundingClientRect();
    if (!b.width || !q.width) return;
    const pr = s.plate && s.plate.getBoundingClientRect();
    let top = q.top - b.top + 6;
    if (pr && pr.height) top = Math.max(top, pr.bottom - b.top + (s.gap || 0));
    const bottom = Math.max(top + 60, q.bottom - b.top - 4), left = q.left - b.left, aw = q.width;
    const key = [b.width, b.height, top, bottom, left, aw].map(Math.round).join();
    if (key === s.key) return;
    s.key = key;
    if (s.reshape) s.reshape(aw * 0.965, bottom - top);
    const cam = s.cam, pv = new THREE.Vector3(), B = { x0: 9, x1: -9, y0: 9, y1: -9 };
    cam.clearViewOffset(); cam.aspect = 1; cam.updateProjectionMatrix();
    s.bounds().forEach(([x, y, z]) => { pv.set(x, y, z).project(cam); const u = pv.x / 2 + 0.5, v = 0.5 - pv.y / 2; B.x0 = Math.min(B.x0, u); B.x1 = Math.max(B.x1, u); B.y0 = Math.min(B.y0, v); B.y1 = Math.max(B.y1, v); });
    const k = Math.min((aw * 0.965) / (B.x1 - B.x0), (bottom - top) / (B.y1 - B.y0));
    const cy = Math.min((top + bottom) / 2, top + ((B.y1 - B.y0) * k) / 2 + (bottom - top) * 0.2);
    cam.setViewOffset(k, k, ((B.x0 + B.x1) / 2) * k - (left + aw / 2), ((B.y0 + B.y1) / 2) * k - cy, b.width, b.height);
    cam.updateProjectionMatrix();
    R.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    R.setSize(b.width, b.height, false);
    s.w = b.width; s.h = b.height; s.dirty = true;
    if (s.onframe) s.onframe();
  }
  // 世界坐标 → 屏幕（相对场景左上角）
  function toScreen(s, x, y, z) { const v = new THREE.Vector3(x, y, z).project(s.cam); return [(v.x / 2 + 0.5) * s.w, (0.5 - v.y / 2) * s.h]; }

  function loop(now) {
    raf = requestAnimationFrame(loop);
    const s = active;
    if (!s) return;
    const dt = Math.min(0.05, ((now || 0) - last) / 1000); last = now || 0;
    if (!s.host.offsetParent) return;
    if (s.tick(now / 1000, dt) || s.dirty) { s.dirty = false; R.render(s.scene, s.cam); }
  }

  // ---------- 六杯惊魂 ----------
  function cups() {
    const s = base(0x050201), RIM = 4.4, RAD = 2.68;
    woodFloor(s); backdrop(s, 'assets/s_bar.webp', 3, 0.72, 6.8, 0.9); seam(s, 0x070302, 6.8, 0.9);
    const table = new THREE.Group();
    s.scene.add(table);
    const velvet = K.canvasTex(512, 512, (g, w, h) => {
      g.fillStyle = '#5c0f1a'; g.fillRect(0, 0, w, h); K.speck(g, w, h, 26000, 'rgba(255,140,150,.06)', 'rgba(20,0,4,.2)', 1.1);
    }, 1, 1);
    const top = new THREE.Mesh(new THREE.CircleGeometry(4.0, 96), new THREE.MeshStandardMaterial({ map: velvet, roughness: 0.94, envMapIntensity: 0.5 }));
    top.rotation.x = -Math.PI / 2; top.position.y = 0.34; top.receiveShadow = true; table.add(top);
    const gold = new THREE.MeshStandardMaterial({ map: K.brushedTexture(), metalness: 0.92, roughness: 0.3, envMapIntensity: 1.3 });
    // 台面上的金线把六格分开，转起来看得出是整个台在转
    for (let i = 0; i < 6; i++) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.03, 0.05), gold), a = ((i + 0.5) / 6) * TAU;
      bar.position.set(Math.cos(a) * 2.62, 0.36, Math.sin(a) * 2.62); bar.rotation.y = -a; table.add(bar);
    }
    const knob = K.lathe([[1.25, 0.34], [1.25, 0.44], [1.1, 0.52], [0.62, 0.56], [0.55, 0.72], [0.66, 0.86], [0.66, 1.16], [0.56, 1.24], [0.001, 1.26]], gold, 64);
    table.add(knob);
    for (let i = 0; i < 12; i++) { const n = new THREE.Mesh(new THREE.SphereGeometry(0.075, 14, 10), gold), a = (i / 12) * TAU; n.position.set(Math.cos(a) * 1.0, 0.54, Math.sin(a) * 1.0); table.add(n); }
    goldRing(s, RIM);

    // 杯子直接用设计图里的刻花杯，永远正对镜头，跟着转台走；满杯、红杯、空杯三张叠着换
    const load = (n) => new THREE.TextureLoader().load(`assets/${n}.webp`, () => { s.dirty = true; });
    const tex = ['g_full', 'g_red', 'g_dry'].map((n) => { const t = load(n); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; });
    const flat = new THREE.PlaneGeometry(1, 1);
    const pool = (color, w, blend, op) => { const m = new THREE.Mesh(flat, new THREE.MeshBasicMaterial({ map: glowTex(), color, transparent: true, opacity: op, blending: blend, depthWrite: false, toneMapped: false })); m.rotation.x = -Math.PI / 2; m.scale.set(w, w, 1); return m; };
    const cupsArr = [];
    for (let i = 0; i < 6; i++) {
      const g = new THREE.Group(), a = (i / 6) * TAU;
      const shade = pool(0x000000, 3.0, THREE.NormalBlending, 0.95), light = pool(0xff8a20, 2.7, THREE.AdditiveBlending, 0.5);
      shade.position.y = 0.012; light.position.y = 0.016;
      const sp = tex.map((t) => { const q = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, depthTest: false, toneMapped: false })); q.center.set(0.5, 0.17); q.scale.set(2.12, 2.41, 1); return q; });
      g.add(shade, light, ...sp);
      g.position.set(Math.cos(a) * RAD, 0.35, Math.sin(a) * RAD);
      table.add(g);
      cupsArr.push({ g, sp, light, a, level: 1, want: 1, red: 0, wantRed: 0 });
    }
    // 正前方的指示：桌沿上一个金箭头 + 光斑，停在这儿的就是这一杯
    const mark = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.62, 4), new THREE.MeshStandardMaterial({ color: 0xffc04a, emissive: 0xff8a10, emissiveIntensity: 1.1, metalness: 0.5, roughness: 0.3 }));
    mark.rotation.set(-Math.PI / 2, 0, 0); mark.scale.z = 0.5; mark.position.set(0, 0.86, 4.12); s.scene.add(mark);
    const halo = glow(0xffa030, 3.6); halo.position.set(0, 1.2, RAD + 0.2); s.scene.add(halo);
    const redLight = new THREE.PointLight(0xff1830, 0, 9, 1.6); redLight.position.set(0, 3, RAD + 1); s.scene.add(redLight);

    s.bounds = () => circle(RIM, -0.6, 0.66).concat(circle(RAD + 0.9, 2.1, 2.1));
    s.gap = 2;
    let spin = null, hop = 0;
    const angOf = (i) => cupsArr[i].a - table.rotation.y; // 三维里 y 轴正转 = 俯视逆时针
    s.api = {
      reset() { spin = null; cupsArr.forEach((c) => { c.want = 1; c.wantRed = 0; c.g.position.y = 0.35; }); s.dirty = true; },
      state(i, k) { const c = cupsArr[i]; c.want = k === 'empty' ? 0 : 1; c.wantRed = k === 'bad' ? 1 : 0; if (k === 'bad') hop = 1; s.dirty = true; },
      // 转台转几圈，把第 i 杯停到正前方；每有一杯经过正前方就 onTick 一次
      spin(i, dur, onTick, done) {
        const from = table.rotation.y, want = cupsArr[i].a - Math.PI / 2;
        const add = ((((want - from) % TAU) + TAU) % TAU) + TAU * 3;
        spin = { from, add, t: 0, dur, onTick, done, seg: 0 };
      },
      cancel() { spin = null; },
      front: () => toScreen(s, 0, 1.4, RAD),
      cupAtFront: () => cupsArr.reduce((b, c, i) => (Math.abs(Math.sin((angOf(i) - Math.PI / 2) / 2)) < Math.abs(Math.sin((angOf(b) - Math.PI / 2) / 2)) ? i : b), 0),
    };
    s.tick = (t, dt) => {
      let live = false;
      if (spin) {
        live = true;
        spin.t += dt;
        const p = Math.min(1, spin.t / spin.dur), e = 1 - Math.pow(1 - p, 3.2);
        table.rotation.y = spin.from + spin.add * e;
        const seg = Math.floor((spin.add * e) / (TAU / 6));
        if (seg !== spin.seg) { spin.seg = seg; if (spin.onTick) spin.onTick(); }
        if (p >= 1) { table.rotation.y %= TAU; const d = spin.done; spin = null; if (d) d(); }
      }
      cupsArr.forEach((c) => {
        if (Math.abs(c.level - c.want) > 0.004) { c.level += (c.want - c.level) * Math.min(1, dt * 5); live = true; }
        if (Math.abs(c.red - c.wantRed) > 0.004) { c.red += (c.wantRed - c.red) * Math.min(1, dt * 7); live = true; }
        const [full, red, dry] = c.sp, z = Math.sin(angOf(cupsArr.indexOf(c))); // 前面的杯子后画
        c.sp.forEach((q, k) => { q.renderOrder = 10 + z * 5 + k * 0.01; });
        full.material.opacity = c.level * (1 - c.red); red.material.opacity = c.red; dry.material.opacity = Math.min(1, (1 - c.level) * 1.2);
        full.visible = full.material.opacity > 0.01; red.visible = c.red > 0.01; dry.visible = c.level < 0.99;
        c.light.material.opacity = 0.42 * c.level + 0.4 * c.red; c.light.material.color.setRGB(1, 0.5 * (1 - c.red), 0.1);
      });
      const hot = cupsArr.find((c) => c.wantRed);
      halo.scale.setScalar(hot ? 2.6 : 3.6);
      if (hot) { live = true; hop = Math.max(0, hop - dt * 1.6); hot.g.position.y = 0.35 + Math.abs(Math.sin(hop * 9)) * hop * 0.7; redLight.intensity = 14 + 6 * Math.sin(t * 7); } else redLight.intensity = 0;
      halo.material.color.set(hot ? 0xff2030 : 0xffa030); halo.material.opacity = spin ? 0.35 : 0.5 + 0.2 * Math.sin(t * 3);
      mark.position.y = 0.86 + Math.abs(Math.sin(t * 3)) * 0.08;
      return true;
    };
    return s;
  }

  // ---------- 转酒瓶 ----------
  function bottle() {
    const s = base(0x050201), RIM = 4.4;
    woodFloor(s, 0x9a8478); backdrop(s, 'assets/s_bar.webp', 3, 0.72, 6.8, 0.9); seam(s, 0x070302, 6.8, 0.9);
    const top = new THREE.Mesh(new THREE.CircleGeometry(4.02, 96), new THREE.MeshPhysicalMaterial({ map: K.woodTexture(), color: 0xffd2a8, roughness: 0.32, clearcoat: 0.6, clearcoatRoughness: 0.2, envMapIntensity: 0.55 }));
    top.material.map.repeat.set(1.1, 1.1);
    top.rotation.x = -Math.PI / 2; top.position.y = 0.36; top.receiveShadow = true; s.scene.add(top);
    goldRing(s, RIM);
    const bulbs = [];
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * TAU, x = Math.cos(a) * 4.19, z = Math.sin(a) * 4.19;
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.1, 14, 10), new THREE.MeshBasicMaterial({ color: 0xfff0c0, toneMapped: false })); b.position.set(x, 0.72, z);
      const g = glow(0xffa838, 0.95); g.position.set(x, 0.78, z);
      s.scene.add(b, g); bulbs.push({ g, a });
    }
    // 瓶子：躺着，瓶口朝 +x
    const B = new THREE.Group(), body = new THREE.Group();
    const green = new THREE.MeshPhysicalMaterial({ color: 0x04280e, emissive: 0x06400f, emissiveIntensity: 0.22, roughness: 0.16, metalness: 0.25, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.5 });
    const prof = [[0.001, -3.05], [0.7, -3.05], [0.86, -2.98], [0.92, -2.82], [0.92, 0.5], [0.88, 0.85], [0.74, 1.25], [0.52, 1.62], [0.38, 1.98], [0.33, 2.4], [0.31, 3.0], [0.37, 3.02], [0.37, 3.2], [0.31, 3.24], [0.001, 3.24]];
    body.add(K.lathe(prof, green, 72));
    const paper = K.canvasTex(1024, 512, (g, w, h) => {
      g.fillStyle = '#efe0bd'; g.fillRect(0, 0, w, h);
      K.speck(g, w, h, 5000, 'rgba(120,80,30,.05)', 'rgba(255,255,255,.12)', 1.6);
      g.strokeStyle = '#b07c2c'; g.lineWidth = 10; g.strokeRect(0, 22, w, h - 44); g.lineWidth = 3; g.strokeRect(0, 44, w, h - 88);
      for (const cx of [w * 0.25, w * 0.75]) {
        g.save(); g.translate(cx, h / 2); g.rotate(-Math.PI / 2);
        g.strokeStyle = '#b07c2c'; g.lineWidth = 5; g.beginPath(); g.arc(0, 0, 118, 0, 7); g.stroke(); g.lineWidth = 2; g.beginPath(); g.arc(0, 0, 104, 0, 7); g.stroke();
        g.fillStyle = '#8d1a1c'; g.font = '900 128px "PingFang SC","Noto Sans SC",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('喝', 0, 6);
        g.restore();
        for (let i = 0; i < 24; i++) { const a = (i / 24) * TAU; g.fillStyle = '#c18e3b'; g.beginPath(); g.arc(cx + Math.cos(a) * 138, h / 2 + Math.sin(a) * 138, 5, 0, 7); g.fill(); }
      }
    }, 1, 1);
    const label = new THREE.Mesh(new THREE.CylinderGeometry(0.93, 0.93, 2.0, 72, 1, true), new THREE.MeshStandardMaterial({ map: paper, roughness: 0.7, envMapIntensity: 0.6 }));
    label.position.y = -1.15; label.castShadow = true; body.add(label);
    const foil = new THREE.MeshStandardMaterial({ map: K.brushedTexture(), metalness: 0.9, roughness: 0.32, envMapIntensity: 1.3 });
    body.add(K.lathe([[0.345, 2.3], [0.325, 3.0]], foil, 48)); body.add(K.lathe([[0.385, 3.03], [0.385, 3.19], [0.32, 3.25], [0.001, 3.25]], foil, 48));
    body.rotation.z = -Math.PI / 2; body.position.y = 0.37 + 0.93;
    B.add(body); s.scene.add(B);
    const ring = glow(0xffb030, 2.6), core = glow(0xffffff, 1.0); s.scene.add(ring, core); ring.visible = core.visible = false;

    s.bounds = () => circle(RIM, -0.6, 0.66).concat(circle(3.0, 1.6, 1.6));
    s.gap = 4;
    let deg = 49, spin = false, done = false, speed = 0;
    // deg：瓶口朝向，0 = 屏幕上方，顺时针
    s.api = {
      set(d, st) { speed = Math.abs(d - deg); deg = d; spin = st.spin; done = st.done; B.rotation.y = -((deg - 90) * Math.PI) / 180; s.dirty = true; },
      at: (d, r) => { const a = ((d - 90) * Math.PI) / 180; return toScreen(s, Math.cos(a) * r, 0.9, Math.sin(a) * r); },
      tip: () => { const a = ((deg - 90) * Math.PI) / 180; return toScreen(s, Math.cos(a) * 4.0, 0.9, Math.sin(a) * 4.0); },
    };
    s.tick = (t) => {
      const a = ((deg - 90) * Math.PI) / 180;
      bulbs.forEach((b, i) => {
        const near = Math.cos(b.a - a), ph = spin ? Math.pow(Math.max(0, near), 6) : 0.5 + 0.5 * Math.sin(t * 2 + (i % 2) * Math.PI);
        b.g.material.opacity = spin ? 0.25 + ph * 0.75 : done ? (near > 0.93 ? 1 : 0.18) : 0.25 + 0.4 * ph;
        b.g.scale.setScalar(0.8 + ph * 0.5);
      });
      ring.visible = core.visible = done && !spin;
      if (ring.visible) { ring.position.set(Math.cos(a) * 3.75, 1.2, Math.sin(a) * 3.75); core.position.copy(ring.position); ring.scale.setScalar(2.5 + Math.sin(t * 6) * 0.35); }
      return true;
    };
    s.api.set(deg, { spin: false, done: false });
    return s;
  }

  // ---------- 指尖轮盘 ----------
  function roul() {
    const s = base(0x05061a, 0xbfd0ff);
    s.scene.children.find((c) => c.isDirectionalLight).intensity = 0.9;
    // 接近俯视：台面远近几乎一样宽，几个人的手指都放得下
    s.cam.position.set(0, 30, 7.5); s.cam.lookAt(0, 0, 0); s.cam.updateMatrixWorld();
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), new THREE.MeshStandardMaterial({ color: 0x0a0d2c, roughness: 0.5, metalness: 0.1, envMapIntensity: 0.12, emissive: 0x080b2a, emissiveIntensity: 0.8 }));
    floor.rotation.x = -Math.PI / 2; floor.position.set(0, -0.62, 0); s.scene.add(floor);
    const W = 4.1; // 台面半宽固定，进深按屏幕空地现算，竖屏长、横屏扁
    let D = 4.1, slab = null;
    const metal = new THREE.MeshStandardMaterial({ color: 0x39426e, metalness: 0.3, roughness: 0.4, envMapIntensity: 0.25, emissive: 0x141a4a, emissiveIntensity: 0.7 });
    const topTex = K.canvasTex(512, 512, (g, w, h) => {
      g.fillStyle = '#081030'; g.fillRect(0, 0, w, h);
      for (const [x, y, c] of [[120, 150, 'rgba(60,90,255,.28)'], [400, 340, 'rgba(150,60,230,.24)'], [250, 460, 'rgba(0,190,190,.18)']]) { const r = g.createRadialGradient(x, y, 0, x, y, 230); r.addColorStop(0, c); r.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = r; g.fillRect(0, 0, w, h); }
      g.strokeStyle = 'rgba(110,150,255,.10)'; g.lineWidth = 1; for (let i = 0; i <= 512; i += 32) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, h); g.moveTo(0, i); g.lineTo(w, i); g.stroke(); }
    }, 1, 1);
    const topMat = new THREE.MeshPhysicalMaterial({ map: topTex, roughness: 0.45, clearcoat: 0.4, clearcoatRoughness: 0.3, envMapIntensity: 0.05, emissive: 0x0a1650, emissiveIntensity: 0.55 });
    const rr = (hw, hd, r) => { const p = new THREE.Shape(); p.moveTo(-hw + r, -hd); p.lineTo(hw - r, -hd); p.absarc(hw - r, -hd + r, r, -Math.PI / 2, 0); p.lineTo(hw, hd - r); p.absarc(hw - r, hd - r, r, 0, Math.PI / 2); p.lineTo(-hw + r, hd); p.absarc(-hw + r, hd - r, r, Math.PI / 2, Math.PI); p.lineTo(-hw, -hd + r); p.absarc(-hw + r, -hd + r, r, Math.PI, Math.PI * 1.5); return p; };
    const COLORS = [0x2fd0ff, 0xff4fb0, 0xffa53a, 0x8a5cff];
    const tubes = [];
    function build() {
      if (slab) { s.scene.remove(slab); slab.traverse((o) => o.geometry && o.geometry.dispose()); }
      slab = new THREE.Group(); tubes.length = 0;
      const ex = new THREE.ExtrudeGeometry(rr(W, D, 0.85), { depth: 0.7, bevelEnabled: true, bevelSize: 0.12, bevelThickness: 0.1, bevelSegments: 4, curveSegments: 20 });
      const m = new THREE.Mesh(ex, metal); m.rotation.x = -Math.PI / 2; m.position.y = -0.42; slab.add(m);
      const sg = new THREE.ShapeGeometry(rr(W - 0.32, D - 0.32, 0.62), 20), uv = sg.attributes.uv, ps = sg.attributes.position;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, ps.getX(i) / (2 * W) + 0.5, ps.getY(i) / (2 * W) + 0.5);
      const t = new THREE.Mesh(sg, topMat); t.rotation.x = -Math.PI / 2; t.position.y = 0.4; slab.add(t);
      const pts = rr(W - 0.16, D - 0.16, 0.72).getSpacedPoints(160), n = pts.length - 1;
      for (let k = 0; k < 4; k++) {
        const seg = pts.slice(Math.floor((k * n) / 4), Math.floor(((k + 1) * n) / 4) + 1).map((p) => new THREE.Vector3(p.x, 0.42, -p.y));
        const c = new THREE.CatmullRomCurve3(seg);
        const mk = (r, op) => { const x = new THREE.Mesh(new THREE.TubeGeometry(c, 60, r, 8), new THREE.MeshBasicMaterial({ color: COLORS[k], toneMapped: false, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false })); slab.add(x); return x; };
        tubes.push([mk(0.045, 1), mk(0.12, 0.3), mk(0.24, 0.13)]);
      }
      s.scene.add(slab);
    }
    s.bounds = () => [-1, 1].flatMap((x) => [-1, 1].flatMap((z) => [[x * (W + 0.12), 0.45, z * (D + 0.12)], [x * (W + 0.12), -0.5, z * (D + 0.12)]]));
    s.reshape = (w, h) => {
      // 找一个进深，让台面投影的宽高比正好等于空地的宽高比
      const pv = new THREE.Vector3(), ratio = (d) => { let x0 = 9, x1 = -9, y0 = 9, y1 = -9; for (const x of [-1, 1]) for (const z of [-1, 1]) for (const y of [0.45, -0.5]) { pv.set(x * W, y, z * d).project(s.cam); x0 = Math.min(x0, pv.x); x1 = Math.max(x1, pv.x); y0 = Math.min(y0, pv.y); y1 = Math.max(y1, pv.y); } return (y1 - y0) / (x1 - x0); };
      s.cam.clearViewOffset(); s.cam.aspect = 1; s.cam.updateProjectionMatrix();
      let lo = 1.6, hi = 14;
      for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (ratio(m) < h / w) lo = m; else hi = m; }
      if (Math.abs(lo - D) > 0.01 || !slab) { D = lo; build(); }
    };
    s.gap = 4;
    let live = false;
    s.api = {
      live(v) { live = v; },
      // 台面上的点：u、v 从 -1 到 1，返回相对场景的屏幕坐标
      point: (u, v) => toScreen(s, u * (W - 0.4), 0.42, v * (D - 0.4)),
      size() { const p = (u, v) => toScreen(s, u * (W - 0.4), 0.42, v * (D - 0.4)); return { w: p(1, 0)[0] - p(-1, 0)[0], h: p(0, 1)[1] - p(0, -1)[1] }; },
      ready: () => Boolean(s.w),
    };
    s.tick = (t) => {
      tubes.forEach((g, k) => { const p = live ? 0.55 + 0.45 * Math.sin(t * 9 - k * 1.57) : 0.75 + 0.25 * Math.sin(t * 1.8 - k * 1.57); g[0].material.opacity = 0.5 + 0.5 * p; g[1].material.opacity = 0.34 * p; g[2].material.opacity = 0.17 * p; });
      return true;
    };
    return s;
  }

  const MAKE = { cups, bottle, roul };
  // 把某个场景挂到它的页面上；失败就抛错，由外面退回平面版
  function show(name) {
    const el = document.querySelector(`.scene[data-scene="${name}"]`), view = el.closest('.view');
    const s = built[name] || (built[name] = MAKE[name]());
    if (!s.host) {
      s.host = el; s.focus = view.querySelector('.gv-focus'); s.plate = view.querySelector('.scene-box .at');
      if (window.ResizeObserver) { const ro = new ResizeObserver(() => { if (active === s) frame(s); }); ro.observe(el); ro.observe(s.focus); }
    }
    if (R.domElement.parentNode !== el) { el.insertBefore(R.domElement, el.querySelector('.scene-box')); s.key = ''; }
    el.classList.add('real3d');
    active = s;
    frame(s);
    requestAnimationFrame(() => { if (active === s) frame(s); });
    if (!raf) raf = requestAnimationFrame(loop);
    return s.api;
  }
  window.addEventListener('resize', () => setTimeout(() => active && active.host.offsetParent && frame(active), 60));
  window.Table3D = { show, hide() { active = null; if (raf) cancelAnimationFrame(raf); raf = 0; }, api: (n) => (built[n] && built[n].host ? built[n].api : null) };
})();
