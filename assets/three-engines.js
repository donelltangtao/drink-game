/**
 * Drink3D — Real-time Three.js WebGL 3D Game Engines
 * Engines: 3D Liar's Dice Cup, 3D Metallic Bomb with Sparks, 3D Glass Spin Bottle, 3D Revolver Cylinder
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
    renderer.toneMappingExposure = 1.25;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    return renderer;
  }

  // ==================== 1. 3D LIAR'S DICE ENGINE ====================
  // Face order in BoxGeometry materials: [+X(right), -X(left), +Y(top), -Y(bottom), +Z(front), -Z(back)]
  // Standard opposite faces sum to 7: 1(+Y)/6(-Y), 2(+Z)/5(-Z), 3(+X)/4(-X)
  const DICE_PIPS = {
    1: [[0.5, 0.5]],
    2: [[0.27, 0.27], [0.73, 0.73]],
    3: [[0.26, 0.26], [0.5, 0.5], [0.74, 0.74]],
    4: [[0.27, 0.27], [0.73, 0.27], [0.27, 0.73], [0.73, 0.73]],
    5: [[0.26, 0.26], [0.74, 0.26], [0.5, 0.5], [0.26, 0.74], [0.74, 0.74]],
    6: [[0.27, 0.24], [0.73, 0.24], [0.27, 0.5], [0.73, 0.5], [0.27, 0.76], [0.73, 0.76]],
  };

  function createDieFaceTexture(num) {
    const size = 256;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');

    // Warm glossy ivory resin background
    const bg = ctx.createRadialGradient(size * 0.3, size * 0.25, 14, size * 0.5, size * 0.5, size * 0.78);
    bg.addColorStop(0, '#FFFFFF');
    bg.addColorStop(0.55, '#F8F4E8');
    bg.addColorStop(1, '#DDD4BE');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size, size);

    // Subtle beveled inner border
    ctx.strokeStyle = 'rgba(180, 165, 138, 0.45)';
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, size - 16, size - 16);

    const isRed = num === 1 || num === 4;
    const radius = num === 1 ? 38 : 22;

    for (const [px, py] of DICE_PIPS[num]) {
      const x = px * size;
      const y = py * size;

      // Bottom-right specular rim of carved dimple
      ctx.beginPath();
      ctx.arc(x + 2, y + 2, radius + 1.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.fill();

      // Recessed pip gradient
      const g = ctx.createRadialGradient(x + radius * 0.22, y + radius * 0.25, 2, x, y, radius);
      if (isRed) {
        g.addColorStop(0, '#F87171');
        g.addColorStop(0.55, '#DC2626');
        g.addColorStop(1, '#7F1D1D');
      } else {
        g.addColorStop(0, '#374151');
        g.addColorStop(0.55, '#111827');
        g.addColorStop(1, '#020617');
      }
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fillStyle = g;
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  // Target Euler rotations (X, Z) so that `val` faces straight UP (+Y)
  // Materials: [0:3(+X), 1:4(-X), 2:1(+Y), 3:6(-Y), 4:2(+Z), 5:5(-Z)]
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
    const w = Math.max(280, Math.floor(rect.width || 340));
    const h = Math.max(210, Math.floor(rect.height || 230));

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, w / h, 0.1, 50);
    camera.position.set(0, 7.6, 5.2);
    camera.lookAt(0, -0.15, 0.15);

    const renderer = makeRenderer(container, w, h);

    // Luxury Studio Lighting
    scene.add(new THREE.AmbientLight(0xfff5e4, 0.85));
    const key = new THREE.DirectionalLight(0xfff8e7, 2.2);
    key.position.set(4, 9, 5);
    scene.add(key);
    const rim = new THREE.PointLight(0xfbbf24, 3.2, 18);
    rim.position.set(-4.5, 4, -3);
    scene.add(rim);
    const fill = new THREE.PointLight(0x10b981, 1.8, 16);
    fill.position.set(3.5, 2.5, -4);
    scene.add(fill);

    // Emerald Velvet Casino Tray
    const feltGeo = new THREE.CylinderGeometry(3.45, 3.55, 0.35, 64);
    const feltMat = new THREE.MeshStandardMaterial({ color: 0x0b3a2c, roughness: 0.88, metalness: 0.05 });
    const felt = new THREE.Mesh(feltGeo, feltMat);
    felt.position.y = -0.7;
    scene.add(felt);

    // Brushed Champagne Gold Rim
    const rimGeo = new THREE.TorusGeometry(3.48, 0.16, 20, 64);
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.88, roughness: 0.24 });
    const goldRim = new THREE.Mesh(rimGeo, rimMat);
    goldRim.rotation.x = Math.PI / 2;
    goldRim.position.y = -0.48;
    scene.add(goldRim);

    // Shared Die Materials
    const faceOrder = [3, 4, 1, 6, 2, 5];
    const dieMats = faceOrder.map((n) => new THREE.MeshStandardMaterial({
      map: createDieFaceTexture(n),
      roughness: 0.22,
      metalness: 0.08,
    }));

    // 5 Real 3D Dice arranged in 3-top, 2-bottom inside the velvet tray
    const slots = [
      [-1.55, -0.72],
      [0.0, -0.82],
      [1.55, -0.72],
      [-0.85, 0.88],
      [0.85, 0.88],
    ];
    const dieGeo = new THREE.BoxGeometry(1.06, 1.06, 1.06);
    const diceMeshes = slots.map(([sx, sz]) => {
      const m = new THREE.Mesh(dieGeo, dieMats);
      m.position.set(sx, 0.02, sz);
      scene.add(m);
      return {
        mesh: m,
        baseX: sx,
        baseZ: sz,
        targetVal: 1,
        targetYaw: (Math.random() - 0.5) * 0.45,
        animT: 1,
        startRot: new THREE.Euler(),
        endQuat: new THREE.Quaternion(),
      };
    });

    // 3D Stitched Leather Dice Cup Lid
    const cupGroup = new THREE.Group();
    const cupGeo = new THREE.CylinderGeometry(2.35, 2.85, 3.2, 48);
    const cupMat = new THREE.MeshStandardMaterial({ color: 0x1a1523, roughness: 0.65, metalness: 0.18 });
    const cupMesh = new THREE.Mesh(cupGeo, cupMat);
    cupGroup.add(cupMesh);
    const cupBand = new THREE.Mesh(
      new THREE.TorusGeometry(2.82, 0.09, 16, 48),
      new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.9, roughness: 0.2 })
    );
    cupBand.rotation.x = Math.PI / 2;
    cupBand.position.y = -1.52;
    cupGroup.add(cupBand);
    cupGroup.position.set(0, 7.5, 0);
    cupGroup.visible = false;
    scene.add(cupGroup);

    diceEngine = {
      container,
      scene,
      camera,
      renderer,
      diceMeshes,
      cupGroup,
      covered: false,
      cupY: 7.5,
      active: true,
    };

    const clock = new THREE.Clock();
    function animate() {
      requestAnimationFrame(animate);
      if (!container.offsetParent) return; // pause when hidden
      const dt = Math.min(0.05, clock.getDelta());

      // Animate dice tumbling
      for (const d of diceEngine.diceMeshes) {
        if (d.animT < 1) {
          d.animT = Math.min(1, d.animT + dt * 1.85);
          const ease = 1 - Math.pow(1 - d.animT, 3);
          const bounce = Math.abs(Math.sin(d.animT * Math.PI * 2.2)) * (1 - d.animT) * 1.85;
          d.mesh.position.y = 0.02 + bounce;
          const spinLeft = (1 - ease) * Math.PI * 4.5;
          const qSpin = new THREE.Quaternion().setFromEuler(new THREE.Euler(spinLeft, spinLeft * 0.7, spinLeft * 0.5));
          d.mesh.quaternion.copy(d.endQuat).multiply(qSpin);
        } else {
          d.mesh.position.y = 0.02;
          d.mesh.quaternion.copy(d.endQuat);
        }
      }

      // Animate leather dice cup cover smoothly
      const targetCupY = diceEngine.covered ? 1.15 : 7.5;
      diceEngine.cupY += (targetCupY - diceEngine.cupY) * Math.min(1, dt * 10);
      cupGroup.position.y = diceEngine.cupY;
      cupGroup.visible = diceEngine.cupY < 6.8;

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
      d.targetYaw = (idx % 2 === 0 ? 1 : -1) * (0.12 + (val % 3) * 0.08);
      const [rx, rz] = FACE_UP_ROT[val] || [0, 0];
      const qFace = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, rz, 'XYZ'));
      const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), d.targetYaw);
      d.endQuat.copy(qYaw).multiply(qFace);
      d.animT = animateRoll ? 0 : 1;
      if (!animateRoll) {
        d.mesh.quaternion.copy(d.endQuat);
        d.mesh.position.y = 0.02;
      }
    });
  }

  function setDiceCovered(covered) {
    if (diceEngine) diceEngine.covered = Boolean(covered);
  }

  // ==================== 2. 3D METALLIC BOMB + LIVE SPARKS ENGINE ====================
  let bombEngine = null;

  function initBomb(container) {
    if (bombEngine && bombEngine.container === container) return bombEngine;
    const rect = container.getBoundingClientRect();
    const w = Math.max(200, Math.floor(rect.width || 220));
    const h = Math.max(170, Math.floor(rect.height || 180));

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, w / h, 0.1, 40);
    camera.position.set(0, 0.6, 5.2);
    camera.lookAt(0, 0.1, 0);

    const renderer = makeRenderer(container, w, h);

    scene.add(new THREE.AmbientLight(0x94a3b8, 0.7));
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(3, 5, 4);
    scene.add(key);
    const sparkLight = new THREE.PointLight(0xff6b00, 4.5, 10);
    sparkLight.position.set(0.85, 1.85, 0.6);
    scene.add(sparkLight);
    const crimsonRim = new THREE.PointLight(0xff2e54, 2.5, 12);
    crimsonRim.position.set(-3, -1, -2);
    scene.add(crimsonRim);

    const bombGroup = new THREE.Group();
    scene.add(bombGroup);

    // Glossy Black Metallic Bomb Sphere
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(1.18, 48, 48),
      new THREE.MeshStandardMaterial({ color: 0x111827, metalness: 0.88, roughness: 0.16 })
    );
    sphere.position.y = -0.15;
    bombGroup.add(sphere);

    // Brushed Brass Collar
    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.36, 0.44, 0.34, 32),
      new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.9, roughness: 0.25 })
    );
    collar.position.y = 1.04;
    bombGroup.add(collar);

    // Curved Rope Fuse
    const curve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(0, 1.18, 0),
      new THREE.Vector3(0.25, 1.85, 0.15),
      new THREE.Vector3(0.82, 1.72, 0.28)
    );
    const fuse = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 24, 0.065, 10, false),
      new THREE.MeshStandardMaterial({ color: 0xd6d3d1, roughness: 0.9 })
    );
    bombGroup.add(fuse);

    // Glowing Fuse Tip
    const tip = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xfef08a })
    );
    tip.position.set(0.82, 1.72, 0.28);
    bombGroup.add(tip);

    // 3D Spark Particle System (90 particles)
    const count = 90;
    const positions = new Float32Array(count * 3);
    const velocities = [];
    const lives = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      lives[i] = Math.random();
      velocities.push({ vx: 0, vy: 0, vz: 0 });
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const pMat = new THREE.PointsMaterial({
      color: 0xffa500,
      size: 0.14,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sparks = new THREE.Points(pGeo, pMat);
    bombGroup.add(sparks);

    bombEngine = {
      container,
      urgent: false,
      boomFlash: 0,
    };

    const clock = new THREE.Clock();
    function animate() {
      requestAnimationFrame(animate);
      if (!container.offsetParent) return;
      const dt = Math.min(0.05, clock.getDelta());
      const t = clock.elapsedTime;

      const spd = bombEngine.urgent ? 14 : 3.2;
      const amp = bombEngine.urgent ? 0.08 : 0.025;
      const sc = 1 + Math.sin(t * spd) * amp;
      bombGroup.scale.set(sc, sc, sc);
      bombGroup.rotation.y = Math.sin(t * 0.9) * 0.28;
      bombGroup.rotation.z = bombEngine.urgent ? Math.sin(t * 24) * 0.08 : 0;

      sparkLight.intensity = (bombEngine.urgent ? 7.5 : 4.2) + Math.sin(t * 32) * 1.8;
      if (bombEngine.boomFlash > 0) {
        bombEngine.boomFlash = Math.max(0, bombEngine.boomFlash - dt * 2.5);
        sparkLight.intensity = 18 * bombEngine.boomFlash;
      }

      const posArr = pGeo.attributes.position.array;
      for (let i = 0; i < count; i++) {
        lives[i] -= dt * (bombEngine.urgent ? 2.6 : 1.7);
        if (lives[i] <= 0) {
          lives[i] = 0.6 + Math.random() * 0.5;
          posArr[i * 3] = 0.82;
          posArr[i * 3 + 1] = 1.72;
          posArr[i * 3 + 2] = 0.28;
          const burst = bombEngine.boomFlash > 0.2 ? 5.5 : (bombEngine.urgent ? 2.4 : 1.5);
          velocities[i].vx = (Math.random() - 0.35) * burst;
          velocities[i].vy = (Math.random() * 0.8 + 0.3) * burst;
          velocities[i].vz = (Math.random() - 0.5) * burst;
        } else {
          posArr[i * 3] += velocities[i].vx * dt;
          posArr[i * 3 + 1] += velocities[i].vy * dt;
          posArr[i * 3 + 2] += velocities[i].vz * dt;
          velocities[i].vy -= 3.8 * dt;
        }
      }
      pGeo.attributes.position.needsUpdate = true;

      renderer.render(scene, camera);
    }
    animate();
    return bombEngine;
  }

  function setBombUrgent(urgent) {
    if (bombEngine) bombEngine.urgent = Boolean(urgent);
  }

  function explodeBomb() {
    if (bombEngine) bombEngine.boomFlash = 1.0;
  }

  // ==================== 3. 3D GLASS SPIN BOTTLE ENGINE ====================
  let bottleEngine = null;

  function initBottle(container) {
    if (bottleEngine && bottleEngine.container === container) return bottleEngine;
    const rect = container.getBoundingClientRect();
    const w = Math.max(220, Math.floor(rect.width || 260));
    const h = Math.max(220, Math.floor(rect.height || 260));

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, w / h, 0.1, 40);
    camera.position.set(0, 8.2, 2.6);
    camera.lookAt(0, 0, 0);

    const renderer = makeRenderer(container, w, h);

    scene.add(new THREE.AmbientLight(0xfff5e4, 0.9));
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(4, 9, 4);
    scene.add(key);
    const goldLight = new THREE.PointLight(0xfbbf24, 3.2, 16);
    goldLight.position.set(-3, 4, -2);
    scene.add(goldLight);

    // Table disc
    const table = new THREE.Mesh(
      new THREE.CylinderGeometry(3.0, 3.1, 0.25, 64),
      new THREE.MeshStandardMaterial({ color: 0x0b221c, roughness: 0.75, metalness: 0.15 })
    );
    table.position.y = -0.6;
    scene.add(table);

    const tableRim = new THREE.Mesh(
      new THREE.TorusGeometry(3.02, 0.1, 16, 64),
      new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.9, roughness: 0.2 })
    );
    tableRim.rotation.x = Math.PI / 2;
    tableRim.position.y = -0.45;
    scene.add(tableRim);

    // Realistic Lathe 3D Beer Bottle Profile
    const pts = [
      new THREE.Vector2(0.0, -1.75),
      new THREE.Vector2(0.58, -1.75),
      new THREE.Vector2(0.62, -1.62),
      new THREE.Vector2(0.62, 0.15),
      new THREE.Vector2(0.52, 0.52),
      new THREE.Vector2(0.24, 0.95),
      new THREE.Vector2(0.21, 1.72),
      new THREE.Vector2(0.25, 1.82),
      new THREE.Vector2(0.0, 1.82),
    ];
    const bottleGroup = new THREE.Group();
    const glass = new THREE.Mesh(
      new THREE.LatheGeometry(pts, 40),
      new THREE.MeshStandardMaterial({
        color: 0x059669,
        metalness: 0.25,
        roughness: 0.1,
        transparent: true,
        opacity: 0.92,
      })
    );
    glass.rotation.x = Math.PI / 2; // lie flat, pointing along +Z
    bottleGroup.add(glass);

    // Gold Foil Cap
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.25, 0.24, 0.28, 32),
      new THREE.MeshStandardMaterial({ color: 0xfbbf24, metalness: 0.92, roughness: 0.2 })
    );
    cap.rotation.x = Math.PI / 2;
    cap.position.z = 1.74;
    bottleGroup.add(cap);

    // Champagne Label Band
    const label = new THREE.Mesh(
      new THREE.CylinderGeometry(0.635, 0.635, 0.85, 36, 1, true),
      new THREE.MeshStandardMaterial({ color: 0xf59e0b, metalness: 0.65, roughness: 0.35 })
    );
    label.rotation.x = Math.PI / 2;
    label.position.z = -0.55;
    bottleGroup.add(label);

    bottleGroup.position.y = 0.15;
    scene.add(bottleGroup);

    bottleEngine = {
      container,
      bottleGroup,
      angle: 0,
      targetAngle: 0,
      spinning: false,
      startTime: 0,
      startAngle: 0,
      duration: 2800,
      onDone: null,
    };

    function animate() {
      requestAnimationFrame(animate);
      if (!container.offsetParent) return;
      if (bottleEngine.spinning) {
        const p = Math.min(1, (performance.now() - bottleEngine.startTime) / bottleEngine.duration);
        const ease = 1 - Math.pow(1 - p, 3.4);
        bottleEngine.angle = bottleEngine.startAngle + (bottleEngine.targetAngle - bottleEngine.startAngle) * ease;
        if (p >= 1) {
          bottleEngine.spinning = false;
          if (bottleEngine.onDone) {
            const cb = bottleEngine.onDone;
            bottleEngine.onDone = null;
            cb();
          }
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

    // Main Steel Cylinder
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(1.42, 1.42, 1.35, 48),
      new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.9, roughness: 0.24 })
    );
    body.rotation.x = Math.PI / 2;
    cylGroup.add(body);

    // Center Ejector Pin
    const pin = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.24, 1.55, 24),
      new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.92, roughness: 0.2 })
    );
    pin.rotation.x = Math.PI / 2;
    cylGroup.add(pin);

    // 6 Chamber Holes + Brass Rims
    const chamberMeshes = [];
    for (let i = 0; i < 6; i++) {
      const ang = (i * Math.PI) / 3;
      const hx = Math.sin(ang) * 0.86;
      const hy = Math.cos(ang) * 0.86;
      const hole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.31, 0.31, 1.4, 24),
        new THREE.MeshStandardMaterial({ color: 0x090d16, metalness: 0.4, roughness: 0.7 })
      );
      hole.rotation.x = Math.PI / 2;
      hole.position.set(hx, hy, 0.02);
      cylGroup.add(hole);
      chamberMeshes.push(hole);
    }

    revEngine = {
      container,
      cylGroup,
      chamberMeshes,
      flashLight,
      curRot: 0,
      targetRot: 0,
      flash: 0,
    };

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
    setBombUrgent,
    explodeBomb,
    initBottle,
    spinBottle,
    initRevolver,
    updateRevolver,
  };
})();
