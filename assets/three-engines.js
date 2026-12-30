/**
 * Drink3D v2 — Photorealistic Three.js WebGL 3D Engines
 * - Liar's Dice: Larger beveled ivory dice + automatic 3D leather cup drop-shake-lift reveal on every roll
 * - Number Bomb: Real 3D metallic bomb with dynamically shortening burning fuse + realistic ember & fine sparks
 * - Spin Bottle & Revolver Cylinder
 */
(function () {
  if (typeof window.THREE === 'undefined') {
    window.Drink3D = null;
    return;
  }
  const THREE = window.THREE;

  function makeRenderer(container, w, h) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.22;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    return renderer;
  }

  // Soft circular glow texture for realistic ember & sparks (no ugly WebGL squares!)
  let sparkSpriteTex = null;
  function getSparkTexture() {
    if (sparkSpriteTex) return sparkSpriteTex;
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
    g.addColorStop(0, 'rgba(255, 255, 240, 1)');
    g.addColorStop(0.28, 'rgba(255, 200, 70, 0.95)');
    g.addColorStop(0.6, 'rgba(255, 95, 20, 0.45)');
    g.addColorStop(1, 'rgba(255, 40, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    sparkSpriteTex = new THREE.CanvasTexture(c);
    return sparkSpriteTex;
  }

  // ==================== 1. 3D LIAR'S DICE ENGINE (BEVELED DICE + CUP SHAKE) ====================
  const DICE_PIPS = {
    1: [[0.5, 0.5]],
    2: [[0.27, 0.27], [0.73, 0.73]],
    3: [[0.26, 0.26], [0.5, 0.5], [0.74, 0.74]],
    4: [[0.27, 0.27], [0.73, 0.27], [0.27, 0.73], [0.73, 0.73]],
    5: [[0.26, 0.26], [0.74, 0.26], [0.5, 0.5], [0.26, 0.74], [0.74, 0.74]],
    6: [[0.27, 0.23], [0.73, 0.23], [0.27, 0.5], [0.73, 0.5], [0.27, 0.77], [0.73, 0.77]],
  };

  function createDieFaceTexture(num) {
    const size = 512;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');

    // Outer edge slightly darker to accentuate rounded bevel
    ctx.fillStyle = '#CFC5AE';
    ctx.fillRect(0, 0, size, size);

    // Rounded ivory face inset
    const pad = 18;
    const rad = 64;
    ctx.beginPath();
    ctx.roundRect(pad, pad, size - pad * 2, size - pad * 2, rad);
    const bg = ctx.createRadialGradient(size * 0.28, size * 0.24, 24, size * 0.5, size * 0.5, size * 0.76);
    bg.addColorStop(0, '#FFFFFF');
    bg.addColorStop(0.48, '#FCF8EE');
    bg.addColorStop(0.84, '#ECE4D2');
    bg.addColorStop(1, '#D8CEB8');
    ctx.fillStyle = bg;
    ctx.fill();

    // Subtle specular rim highlight
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 6;
    ctx.stroke();

    const isRed = num === 1 || num === 4;
    const radius = num === 1 ? 82 : 46;

    for (const [px, py] of DICE_PIPS[num]) {
      const x = px * size;
      const y = py * size;

      // Soft ambient occlusion around carved dimple
      ctx.beginPath();
      ctx.arc(x, y, radius + 6, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(120, 108, 86, 0.22)';
      ctx.fill();

      // Bottom-right bright highlight of concave edge
      ctx.beginPath();
      ctx.arc(x + 3.5, y + 3.5, radius + 2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.fill();

      // Deep glossy recessed pip
      const g = ctx.createRadialGradient(x + radius * 0.22, y + radius * 0.24, 4, x, y, radius);
      if (isRed) {
        g.addColorStop(0, '#FF6B6B');
        g.addColorStop(0.45, '#DC2626');
        g.addColorStop(0.85, '#991B1B');
        g.addColorStop(1, '#5B0D0D');
      } else {
        g.addColorStop(0, '#4B5563');
        g.addColorStop(0.45, '#111827');
        g.addColorStop(1, '#020617');
      }
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fillStyle = g;
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }

  // Build a genuine rounded-corner 3D cube by spherifying subdivided BoxGeometry vertices
  function createRoundedDieGeometry(size, radius, segments) {
    const geo = new THREE.BoxGeometry(size, size, size, segments, segments, segments);
    const pos = geo.attributes.position;
    const half = size / 2;
    const inner = half - radius;
    const v = new THREE.Vector3();
    const clamped = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      clamped.set(
        Math.max(-inner, Math.min(inner, v.x)),
        Math.max(-inner, Math.min(inner, v.y)),
        Math.max(-inner, Math.min(inner, v.z))
      );
      const dir = v.clone().sub(clamped);
      if (dir.lengthSq() > 0) {
        dir.normalize().multiplyScalar(radius);
        v.copy(clamped).add(dir);
        pos.setXYZ(i, v.x, v.y, v.z);
      }
    }
    geo.computeVertexNormals();
    return geo;
  }

  const FACE_UP_ROT = {
    1: [0, 0],
    6: [Math.PI, 0],
    2: [-Math.PI / 2, 0],
    5: [Math.PI / 2, 0],
    3: [0, Math.PI / 2],
    4: [0, -Math.PI / 2],
  };

  let diceEngine = null;

  function initDice(container) {
    if (diceEngine && diceEngine.container === container) return diceEngine;
    const rect = container.getBoundingClientRect();
    const w = Math.max(300, Math.floor(rect.width || 350));
    const h = Math.max(230, Math.floor(rect.height || 245));

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, w / h, 0.1, 50);
    // Slightly backed-off camera so the entire circular gold tray rim fits with zero edge clipping
    camera.position.set(0, 7.35, 4.75);
    camera.lookAt(0, -0.1, 0.08);

    const renderer = makeRenderer(container, w, h);

    scene.add(new THREE.AmbientLight(0xfff6e8, 0.92));
    const key = new THREE.DirectionalLight(0xfffaf0, 2.3);
    key.position.set(3.5, 9, 4.5);
    scene.add(key);
    const rim = new THREE.PointLight(0xfbbf24, 3.0, 18);
    rim.position.set(-4, 4.5, -2.5);
    scene.add(rim);
    const fill = new THREE.PointLight(0x10b981, 1.6, 16);
    fill.position.set(3.5, 2.5, -4);
    scene.add(fill);

    // Emerald Velvet Casino Tray
    const felt = new THREE.Mesh(
      new THREE.CylinderGeometry(3.55, 3.65, 0.36, 64),
      new THREE.MeshStandardMaterial({ color: 0x0a3b2c, roughness: 0.9, metalness: 0.04 })
    );
    felt.position.y = -0.82;
    scene.add(felt);

    // Brushed Champagne Gold Rim
    const goldRim = new THREE.Mesh(
      new THREE.TorusGeometry(3.58, 0.16, 20, 64),
      new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.9, roughness: 0.22 })
    );
    goldRim.rotation.x = Math.PI / 2;
    goldRim.position.y = -0.6;
    scene.add(goldRim);

    const faceOrder = [3, 4, 1, 6, 2, 5];
    const dieMats = faceOrder.map((n) => new THREE.MeshStandardMaterial({
      map: createDieFaceTexture(n),
      roughness: 0.18,
      metalness: 0.06,
    }));

    // LARGER 1.28-unit rounded-corner dice!
    const slots = [
      [-1.72, -0.78],
      [0.0, -0.9],
      [1.72, -0.78],
      [-0.95, 0.96],
      [0.95, 0.96],
    ];
    const dieGeo = createRoundedDieGeometry(1.28, 0.18, 6);
    const diceMeshes = slots.map(([sx, sz]) => {
      const m = new THREE.Mesh(dieGeo, dieMats);
      m.position.set(sx, 0.02, sz);
      scene.add(m);
      return {
        mesh: m,
        baseX: sx,
        baseZ: sz,
        targetVal: 1,
        targetYaw: (Math.random() - 0.5) * 0.35,
        endQuat: new THREE.Quaternion(),
      };
    });

    // 3D Stitched Leather Dice Cup (used BOTH for shaking on roll AND manual cover!)
    const cupGroup = new THREE.Group();
    const cupMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(2.45, 3.05, 3.3, 48),
      new THREE.MeshStandardMaterial({ color: 0x1b1525, roughness: 0.62, metalness: 0.18 })
    );
    cupGroup.add(cupMesh);
    const cupTop = new THREE.Mesh(
      new THREE.TorusGeometry(2.44, 0.08, 14, 48),
      new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.92, roughness: 0.2 })
    );
    cupTop.rotation.x = Math.PI / 2;
    cupTop.position.y = 1.62;
    cupGroup.add(cupTop);
    const cupBand = new THREE.Mesh(
      new THREE.TorusGeometry(3.02, 0.1, 16, 48),
      new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.92, roughness: 0.2 })
    );
    cupBand.rotation.x = Math.PI / 2;
    cupBand.position.y = -1.58;
    cupGroup.add(cupBand);
    cupGroup.position.set(0, 8.2, 0);
    cupGroup.visible = false;
    scene.add(cupGroup);

    diceEngine = {
      container,
      diceMeshes,
      cupGroup,
      covered: false,
      shakePhase: 0, // > 0 means cup is dropping, shaking, and lifting! (total 1.15s)
      cupY: 8.2,
    };

    const clock = new THREE.Clock();
    function animate() {
      requestAnimationFrame(animate);
      if (!container.offsetParent) return;
      const dt = Math.min(0.05, clock.getDelta());

      if (diceEngine.shakePhase > 0) {
        diceEngine.shakePhase = Math.max(0, diceEngine.shakePhase - dt);
        const elapsed = 1.15 - diceEngine.shakePhase; // 0 .. 1.15s
        if (elapsed < 0.22) {
          // Cup drops down over dice
          const p = elapsed / 0.22;
          diceEngine.cupY = 8.2 - (8.2 - 1.05) * (1 - Math.pow(1 - p, 2));
          cupGroup.position.set(0, diceEngine.cupY, 0);
          cupGroup.rotation.set(0, 0, 0);
          cupGroup.visible = true;
        } else if (elapsed < 0.82) {
          // Cup shakes vigorously left-right while dice scramble inside!
          const p = (elapsed - 0.22) / 0.6;
          const shakeX = Math.sin(p * Math.PI * 10) * 0.42;
          const shakeZ = Math.cos(p * Math.PI * 8) * 0.14;
          const tiltZ = -shakeX * 0.24;
          cupGroup.position.set(shakeX, 1.05 + Math.abs(Math.sin(p * Math.PI * 5)) * 0.22, shakeZ);
          cupGroup.rotation.set(0, 0, tiltZ);
          cupGroup.visible = true;
          for (const d of diceEngine.diceMeshes) {
            d.mesh.quaternion.copy(d.endQuat);
          }
        } else {
          // Cup lifts smoothly up to reveal the 5 freshly rolled dice!
          const p = (elapsed - 0.82) / 0.33;
          const targetY = diceEngine.covered ? 1.05 : 8.2;
          diceEngine.cupY = 1.05 + (targetY - 1.05) * (p * p);
          cupGroup.position.set(0, diceEngine.cupY, 0);
          cupGroup.rotation.set(0, 0, 0);
          cupGroup.visible = diceEngine.cupY < 7.6;
        }
      } else {
        const targetCupY = diceEngine.covered ? 1.05 : 8.2;
        diceEngine.cupY += (targetCupY - diceEngine.cupY) * Math.min(1, dt * 11);
        cupGroup.position.set(0, diceEngine.cupY, 0);
        cupGroup.rotation.set(0, 0, 0);
        cupGroup.visible = diceEngine.cupY < 7.6;
        for (const d of diceEngine.diceMeshes) {
          d.mesh.position.y = 0.02;
          d.mesh.quaternion.copy(d.endQuat);
        }
      }

      renderer.render(scene, camera);
    }
    animate();
    return diceEngine;
  }

  function setDiceHand(hand, animateRoll) {
    if (!diceEngine || !hand || !hand.length) return;
    diceEngine.diceMeshes.forEach((d, idx) => {
      const val = hand[idx] || 1;
      d.targetVal = val;
      d.targetYaw = (idx % 2 === 0 ? 1 : -1) * (0.1 + (val % 3) * 0.07);
      const [rx, rz] = FACE_UP_ROT[val] || [0, 0];
      const qFace = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, rz, 'XYZ'));
      const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), d.targetYaw);
      d.endQuat.copy(qYaw).multiply(qFace);
      if (!animateRoll) {
        d.mesh.quaternion.copy(d.endQuat);
      }
    });
    if (animateRoll) {
      diceEngine.shakePhase = 1.15;
    }
  }

  function setDiceCovered(covered) {
    if (diceEngine) diceEngine.covered = Boolean(covered);
  }

  // ==================== 2. 3D METALLIC BOMB + SHORTENING BURNING FUSE ====================
  let bombEngine = null;

  function initBomb(container) {
    if (bombEngine && bombEngine.container === container) return bombEngine;
    const rect = container.getBoundingClientRect();
    const w = Math.max(220, Math.floor(rect.width || 260));
    const h = Math.max(185, Math.floor(rect.height || 195));

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, w / h, 0.1, 40);
    camera.position.set(0, 0.55, 5.8);
    camera.lookAt(0, 0.15, 0);

    const renderer = makeRenderer(container, w, h);

    scene.add(new THREE.AmbientLight(0x94a3b8, 0.72));
    const key = new THREE.DirectionalLight(0xffffff, 2.5);
    key.position.set(3.2, 5.5, 4.5);
    scene.add(key);
    const sparkLight = new THREE.PointLight(0xff7b1a, 4.5, 10);
    scene.add(sparkLight);
    const crimsonRim = new THREE.PointLight(0xff2e54, 2.2, 12);
    crimsonRim.position.set(-3.2, -1.2, -2);
    scene.add(crimsonRim);

    const bombGroup = new THREE.Group();
    bombGroup.position.y = -0.25;
    scene.add(bombGroup);

    // Glossy Black Cast-Iron Sphere
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(1.16, 48, 48),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.88, roughness: 0.17 })
    );
    bombGroup.add(sphere);

    // Brushed Brass Collar
    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.35, 0.44, 0.34, 32),
      new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.92, roughness: 0.24 })
    );
    collar.position.y = 1.12;
    bombGroup.add(collar);

    // Full Fuse Path (we dynamically slice this curve as fuseRatio shrinks from 1.0 -> 0.08!)
    const fullCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.0, 1.26, 0.0),
      new THREE.Vector3(0.12, 1.72, 0.10),
      new THREE.Vector3(0.55, 2.02, 0.20),
      new THREE.Vector3(1.12, 1.92, 0.26),
      new THREE.Vector3(1.48, 1.62, 0.22),
    ]);

    const fuseMat = new THREE.MeshStandardMaterial({ color: 0xcbbba0, roughness: 0.92, metalness: 0.05 });
    let fuseMesh = null;
    const tipPos = new THREE.Vector3(1.48, 1.62, 0.22);

    // Glowing White-Hot Ember Core at the burning tip
    const ember = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xfffbeb })
    );
    bombGroup.add(ember);

    function rebuildFuseMesh(ratio) {
      const r = Math.max(0.08, Math.min(1.0, ratio));
      if (fuseMesh) {
        bombGroup.remove(fuseMesh);
        fuseMesh.geometry.dispose();
      }
      const steps = Math.max(6, Math.round(22 * r));
      const pts = [];
      for (let i = 0; i <= steps; i++) {
        pts.push(fullCurve.getPoint((i / steps) * r));
      }
      const subCurve = new THREE.CatmullRomCurve3(pts);
      fuseMesh = new THREE.Mesh(new THREE.TubeGeometry(subCurve, steps * 2, 0.058, 10, false), fuseMat);
      bombGroup.add(fuseMesh);
      tipPos.copy(pts[pts.length - 1]);
      ember.position.copy(tipPos);
      sparkLight.position.set(tipPos.x, tipPos.y - 0.25, tipPos.z + 0.35);
    }
    rebuildFuseMesh(1.0);

    // Fine realistic glowing sparks (using soft circular sprite texture, NOT blocky squares!)
    const count = 65;
    const positions = new Float32Array(count * 3);
    const vels = [];
    const lives = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      lives[i] = Math.random() * 0.5;
      vels.push({ vx: 0, vy: 0, vz: 0 });
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const pMat = new THREE.PointsMaterial({
      map: getSparkTexture(),
      size: 0.22,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sparks = new THREE.Points(pGeo, pMat);
    bombGroup.add(sparks);

    bombEngine = {
      container,
      urgent: false,
      boomFlash: 0,
      curRatio: 1.0,
      targetRatio: 1.0,
      rebuildFuseMesh,
    };

    const clock = new THREE.Clock();
    function animate() {
      requestAnimationFrame(animate);
      if (!container.offsetParent) return;
      const dt = Math.min(0.05, clock.getDelta());
      const t = clock.elapsedTime;

      // Smoothly burn down fuse when targetRatio drops!
      if (Math.abs(bombEngine.curRatio - bombEngine.targetRatio) > 0.004) {
        bombEngine.curRatio += (bombEngine.targetRatio - bombEngine.curRatio) * Math.min(1, dt * 6.5);
        rebuildFuseMesh(bombEngine.curRatio);
      }

      const spd = bombEngine.urgent ? 15 : 2.8;
      const amp = bombEngine.urgent ? 0.065 : 0.02;
      const sc = 1 + Math.sin(t * spd) * amp;
      bombGroup.scale.set(sc, sc, sc);
      bombGroup.rotation.y = Math.sin(t * 0.75) * 0.22;
      bombGroup.rotation.z = bombEngine.urgent ? Math.sin(t * 26) * 0.06 : 0;

      ember.scale.setScalar(0.85 + Math.sin(t * 38) * 0.35);
      sparkLight.intensity = (bombEngine.urgent ? 7.2 : 4.2) + Math.sin(t * 34) * 1.4;
      if (bombEngine.boomFlash > 0) {
        bombEngine.boomFlash = Math.max(0, bombEngine.boomFlash - dt * 2.2);
        sparkLight.intensity = 22 * bombEngine.boomFlash;
      }

      const posArr = pGeo.attributes.position.array;
      for (let i = 0; i < count; i++) {
        lives[i] -= dt * (bombEngine.urgent ? 3.2 : 2.4);
        if (lives[i] <= 0) {
          lives[i] = 0.22 + Math.random() * 0.32;
          posArr[i * 3] = tipPos.x;
          posArr[i * 3 + 1] = tipPos.y;
          posArr[i * 3 + 2] = tipPos.z;
          const spdBurst = bombEngine.boomFlash > 0.2 ? 5.2 : (bombEngine.urgent ? 1.85 : 1.15);
          vels[i].vx = (Math.random() - 0.45) * spdBurst;
          vels[i].vy = (Math.random() * 0.9 + 0.25) * spdBurst;
          vels[i].vz = (Math.random() - 0.5) * spdBurst;
        } else {
          posArr[i * 3] += vels[i].vx * dt;
          posArr[i * 3 + 1] += vels[i].vy * dt;
          posArr[i * 3 + 2] += vels[i].vz * dt;
          vels[i].vy -= 4.2 * dt;
        }
      }
      pGeo.attributes.position.needsUpdate = true;

      renderer.render(scene, camera);
    }
    animate();
    return bombEngine;
  }

  function setBombProgress(fuseRatio, urgent) {
    if (!bombEngine) return;
    bombEngine.targetRatio = Math.max(0.08, Math.min(1.0, fuseRatio));
    bombEngine.urgent = Boolean(urgent);
  }

  function explodeBomb() {
    if (!bombEngine) return;
    bombEngine.targetRatio = 0.08;
    bombEngine.boomFlash = 1.0;
  }

  // ==================== 3. 3D GLASS SPIN BOTTLE ENGINE (PHOTOREALISTIC) ====================
  let bottleEngine = null;

  function createBottleLabelTexture() {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 512, 256);
    g.addColorStop(0, '#B45309');
    g.addColorStop(0.35, '#FDE68A');
    g.addColorStop(0.65, '#D97706');
    g.addColorStop(1, '#78350F');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 256);

    ctx.strokeStyle = '#451A03';
    ctx.lineWidth = 10;
    ctx.strokeRect(14, 14, 484, 228);

    ctx.fillStyle = '#291507';
    ctx.font = 'bold 58px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('喝不喝 · CLUB', 256, 112);
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText('PREMIUM PARTY LAGER', 256, 174);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  function initBottle(container) {
    if (bottleEngine && bottleEngine.container === container) return bottleEngine;
    const rect = container.getBoundingClientRect();
    const w = Math.max(240, Math.floor(rect.width || 270));
    const h = Math.max(240, Math.floor(rect.height || 270));

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, w / h, 0.1, 40);
    // Clean top-down angled tabletop camera so horizontal spin & pointing direction are crystal clear
    camera.position.set(0, 8.6, 2.2);
    camera.lookAt(0, 0, 0);

    const renderer = makeRenderer(container, w, h);

    scene.add(new THREE.AmbientLight(0xfff6e5, 0.95));
    const key = new THREE.DirectionalLight(0xffffff, 2.8);
    key.position.set(4, 10, 4);
    scene.add(key);
    const warmRim = new THREE.PointLight(0xfbbf24, 3.6, 16);
    warmRim.position.set(-3.5, 4.5, -2.5);
    scene.add(warmRim);
    const coolRim = new THREE.PointLight(0x34d399, 2.4, 16);
    coolRim.position.set(3.5, 3.5, 3);
    scene.add(coolRim);

    // Luxury Dark Emerald-Wood Bar Turntable
    const table = new THREE.Mesh(
      new THREE.CylinderGeometry(3.15, 3.25, 0.28, 64),
      new THREE.MeshStandardMaterial({ color: 0x0b1f1a, roughness: 0.65, metalness: 0.2 })
    );
    table.position.y = -0.66;
    scene.add(table);

    const tableRim = new THREE.Mesh(
      new THREE.TorusGeometry(3.16, 0.11, 18, 64),
      new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.92, roughness: 0.2 })
    );
    tableRim.rotation.x = Math.PI / 2;
    tableRim.position.y = -0.5;
    scene.add(tableRim);

    // Subtle compass tick marks around rim
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI * 2) / 12;
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(0.06, 10, 10),
        new THREE.MeshStandardMaterial({ color: 0xfde68a, metalness: 0.85, roughness: 0.25 })
      );
      dot.position.set(Math.sin(a) * 2.75, -0.5, Math.cos(a) * 2.75);
      scene.add(dot);
    }

    // Photorealistic Beer Bottle Lathe Profile
    const pts = [
      new THREE.Vector2(0.0, -1.95),
      new THREE.Vector2(0.56, -1.95),
      new THREE.Vector2(0.64, -1.80),
      new THREE.Vector2(0.64, 0.05),
      new THREE.Vector2(0.55, 0.48),
      new THREE.Vector2(0.26, 0.98),
      new THREE.Vector2(0.21, 1.82),
      new THREE.Vector2(0.25, 1.92),
      new THREE.Vector2(0.0, 1.92),
    ];
    const bottleGroup = new THREE.Group();
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x047857,
      metalness: 0.1,
      roughness: 0.06,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      reflectivity: 1.0,
      transparent: true,
      opacity: 0.92,
    });
    const glass = new THREE.Mesh(new THREE.LatheGeometry(pts, 48), glassMat);
    glass.rotation.x = Math.PI / 2;
    bottleGroup.add(glass);

    // Amber Beer Liquid Core inside bottle for authentic depth
    const liquid = new THREE.Mesh(
      new THREE.CylinderGeometry(0.54, 0.54, 1.95, 32),
      new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.2, metalness: 0.15, transparent: true, opacity: 0.72 })
    );
    liquid.rotation.x = Math.PI / 2;
    liquid.position.z = -0.82;
    bottleGroup.add(liquid);

    // Gold Crown Cap
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.26, 0.25, 0.22, 24),
      new THREE.MeshStandardMaterial({ color: 0xfbbf24, metalness: 0.95, roughness: 0.18 })
    );
    cap.rotation.x = Math.PI / 2;
    cap.position.z = 1.86;
    bottleGroup.add(cap);

    // Gold Neck Foil Collar
    const foil = new THREE.Mesh(
      new THREE.CylinderGeometry(0.23, 0.27, 0.52, 32),
      new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.9, roughness: 0.25 })
    );
    foil.rotation.x = Math.PI / 2;
    foil.position.z = 1.42;
    bottleGroup.add(foil);

    // Embossed Vintage Beer Label
    const label = new THREE.Mesh(
      new THREE.CylinderGeometry(0.652, 0.652, 0.96, 40, 1, true),
      new THREE.MeshStandardMaterial({ map: createBottleLabelTexture(), roughness: 0.35, metalness: 0.3 })
    );
    label.rotation.x = Math.PI / 2;
    label.position.z = -0.62;
    bottleGroup.add(label);

    bottleGroup.position.y = 0.16;
    scene.add(bottleGroup);

    bottleEngine = { container, bottleGroup, angle: Math.PI, targetAngle: Math.PI, spinning: false, startTime: 0, startAngle: Math.PI, duration: 2900, onDone: null };

    function animate() {
      requestAnimationFrame(animate);
      if (!container.offsetParent) return;
      if (bottleEngine.spinning) {
        const p = Math.min(1, (performance.now() - bottleEngine.startTime) / bottleEngine.duration);
        const ease = 1 - Math.pow(1 - p, 3.6);
        bottleEngine.angle = bottleEngine.startAngle + (bottleEngine.targetAngle - bottleEngine.startAngle) * ease;
        if (p >= 1) {
          bottleEngine.spinning = false;
          if (bottleEngine.onDone) { const cb = bottleEngine.onDone; bottleEngine.onDone = null; cb(); }
        }
      }
      bottleGroup.rotation.y = bottleEngine.angle;
      renderer.render(scene, camera);
    }
    animate();
    return bottleEngine;
  }

  function spinBottle(onDone) {
    if (!bottleEngine || bottleEngine.spinning) return false;
    bottleEngine.spinning = true;
    bottleEngine.startTime = performance.now();
    bottleEngine.startAngle = bottleEngine.angle;
    bottleEngine.targetAngle = bottleEngine.angle + Math.PI * 2 * (4 + Math.random() * 4) + Math.random() * Math.PI * 2;
    bottleEngine.onDone = onDone;
    return true;
  }

  // ==================== 4. 3D REVOLVER CYLINDER ENGINE ====================
  let revEngine = null;

  function initRevolver(container) {
    if (revEngine && revEngine.container === container) return revEngine;
    const rect = container.getBoundingClientRect();
    const w = Math.max(200, Math.floor(rect.width || 230));
    const h = Math.max(200, Math.floor(rect.height || 230));

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, w / h, 0.1, 40);
    camera.position.set(0, 0.6, 5.4);
    camera.lookAt(0, 0, 0);

    const renderer = makeRenderer(container, w, h);

    scene.add(new THREE.AmbientLight(0x94a3b8, 0.85));
    const key = new THREE.DirectionalLight(0xffffff, 2.5);
    key.position.set(4, 5, 6);
    scene.add(key);
    const flashLight = new THREE.PointLight(0xff4500, 0, 14);
    flashLight.position.set(0, 1.1, 2.2);
    scene.add(flashLight);

    const cylGroup = new THREE.Group();
    scene.add(cylGroup);

    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(1.42, 1.42, 1.35, 48),
      new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.9, roughness: 0.24 })
    );
    body.rotation.x = Math.PI / 2;
    cylGroup.add(body);

    const pin = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.24, 1.55, 24),
      new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.92, roughness: 0.2 })
    );
    pin.rotation.x = Math.PI / 2;
    cylGroup.add(pin);

    const chamberMeshes = [];
    for (let i = 0; i < 6; i++) {
      const ang = (i * Math.PI) / 3;
      const hole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.31, 0.31, 1.4, 24),
        new THREE.MeshStandardMaterial({ color: 0x090d16, metalness: 0.4, roughness: 0.7 })
      );
      hole.rotation.x = Math.PI / 2;
      hole.position.set(Math.sin(ang) * 0.86, Math.cos(ang) * 0.86, 0.02);
      cylGroup.add(hole);
      chamberMeshes.push(hole);
    }

    revEngine = { container, cylGroup, chamberMeshes, flashLight, curRot: 0, targetRot: 0, flash: 0 };

    const clock = new THREE.Clock();
    function animate() {
      requestAnimationFrame(animate);
      if (!container.offsetParent) return;
      const dt = Math.min(0.05, clock.getDelta());
      revEngine.curRot += (revEngine.targetRot - revEngine.curRot) * Math.min(1, dt * 11);
      cylGroup.rotation.z = revEngine.curRot;
      cylGroup.rotation.y = Math.sin(clock.elapsedTime * 1.1) * 0.16;
      if (revEngine.flash > 0) {
        revEngine.flash = Math.max(0, revEngine.flash - dt * 3.5);
        flashLight.intensity = 22 * revEngine.flash;
      }
      renderer.render(scene, camera);
    }
    animate();
    return revEngine;
  }

  function updateRevolver(rotDeg, firedCount, boomIdx) {
    if (!revEngine) return;
    revEngine.targetRot = (rotDeg * Math.PI) / 180;
    if (boomIdx >= 0) revEngine.flash = 1.0;
    revEngine.chamberMeshes.forEach((m, i) => {
      if (i === boomIdx) {
        m.material.color.setHex(0xff2e54);
        m.material.emissive.setHex(0xff4500);
      } else if (i < firedCount) {
        m.material.color.setHex(0x065f46);
        m.material.emissive.setHex(0x022c22);
      } else {
        m.material.color.setHex(0x090d16);
        m.material.emissive.setHex(0x000000);
      }
    });
  }

  window.Drink3D = {
    initDice,
    setDiceHand,
    setDiceCovered,
    initBomb,
    setBombProgress,
    explodeBomb,
    initBottle,
    spinBottle,
    initRevolver,
    updateRevolver,
  };
})();
