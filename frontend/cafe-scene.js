'use strict';

// ============================================================================
// frontend/cafe-scene.js — Cafe Life 3D v3.0 (GLTF character + luxury cafe)
// ============================================================================

var Cafe = (function () {
  var TABLES = [
    // ===== منطقة الشطرنج — الشمال الغربي (طاولات رخام فيتيسة كبيرة) =====
    [-26, 14], [-19, 14], [-12, 14], [-26, 19], [-19, 19], [-12, 19],
    // ===== منطقة الشكبة — الغرب =====
    [-34, -4], [-28, -4], [-28, 2], [-34, 2],
    // ===== منطقة الرامي — الشرق =====
    [26, -4], [32, -4], [26, 2], [32, 2],
    // ===== VIP لوونج — الشمال الشرقي (طاولات كبيرة زجاج) =====
    [18, 19], [26, 19], [34, 19],
    // ===== البلاصة العامة — الوسط (طاولات دائرية خشب فاخر) =====
    [-10, 4.5], [-4, 4.5], [4, 4.5], [10, 4.5],
    [-10, -3], [-4, -3], [4, -3], [10, -3],
    // ===== ركن الكنبايات — الجنوب الشرقي (طاولات قهوة واطية) =====
    [18, -7], [24, -7], [30, -7]
  ];
  var OFFS = [[0, 1.7], [0, -1.7], [1.7, 0], [-1.7, 0]];
  var STOOL_X = [-30, -26, -22, -18, -14, -10, -6];
  var STOOL_Z = -8.8;
  var BAR = { x1: -32, x2: -4, z1: -10.7, z2: -9.5 };

  var CHAIRS = [];
  TABLES.forEach(function (t, ti) {
    OFFS.forEach(function (o) {
      CHAIRS.push({ key: t[0] + ',' + t[1], tableIdx: ti, x: t[0] + o[0], z: t[1] + o[1] });
    });
  });
  STOOL_X.forEach(function (x) {
    CHAIRS.push({ key: 'bar,' + x, tableIdx: -1, x: x, z: STOOL_Z });
  });

  var BOUND = { minX: -38, maxX: 38, minZ: -11, maxZ: 22 }; // expanded v4
  var SIT_DIST = 1.25;
  var SPEED = 4.6;

  var THREE = window.THREE;
  if (!THREE || !THREE.GLTFLoader || !THREE.SkeletonUtils) {
    console.error('THREE/GLTFLoader/SkeletonUtils required');
    return {};
  }

  var renderer, scene, camera, canvasEl;
  var rafId = 0;
  var running = false;
  var uiOpen = false;
  var isTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);

  var me = null;
  var meshes = new Map();

  var keys = Object.create(null);
  var joy = { active: false, vx: 0, vy: 0, id: -1 };
  var cam = { yaw: Math.PI * 0.55, dist: 7.2, height: 3.6 };
  var camPtrs = new Map();
  var dragId = -1, lastX = 0, lastY = 0, pinchD = 0;
  var lastSend = 0;
  var lastPos = { x: 0, z: 2, ry: 0, s: 0 };

  // ================= GLTF CHARACTER SYSTEM =================

  var charModel = null;
  var charAnim = {};
  var modelReady = false;

  function preloadCharacter(cb) {
    var loader = new THREE.GLTFLoader();
    loader.load('assets/character.glb', function (gltf) {
      var sc = gltf.scene;
      var animations = gltf.animations;
      charAnim = {};
      animations.forEach(function (clip) {
        charAnim[clip.name.toLowerCase()] = clip;
      });
      sc.traverse(function (child) {
        if (child.isMesh) {
          child.castShadow = true;
          child.frustumCulled = false;
          if (child.name.indexOf('visor') >= 0) {
            child.visible = false;
          }
          child.material = child.material.clone();
        }
      });
      charModel = sc;
      modelReady = true;
      if (cb) cb();
    }, undefined, function (err) {
      console.error('Character load failed:', err);
    });
  }

  function hashStr(s) {
    var h = 2166136261;
    s = String(s);
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return Math.abs(h >>> 0);
  }

  var SHIRT_COLORS = [0xe74c3c, 0x27503b, 0x3c5a7a, 0x7a3c5a, 0xa05a2a, 0x0f6d5c, 0x6d5a0f, 0xe67e22, 0x2c3e50, 0x8e44ad];
  var SKIN_TONES = [0xf2cba4, 0xdca86f, 0xb97f52, 0x8d5c3a]; // بشرة مختلفة

  function styleOf(id) {
    var h = hashStr(id || 'x');
    return {
      tint: SHIRT_COLORS[h % SHIRT_COLORS.length],
      skin: SKIN_TONES[(h >> 3) % SKIN_TONES.length],
      visor: (h >> 15) % 4 === 0,
      // ✅ scale فرق خفيف باش الناس ما يبقاوش كلهم نفس الحجم
      height: 1.68 + ((h >> 9) % 7) * 0.02
    };
  }

  function makeCharacter(id, name, color, isMe) {
    var st = styleOf(id);
    var g = new THREE.Group();

    if (!modelReady || !charModel) {
      var ph = new THREE.Mesh(
        new THREE.CylinderGeometry(0.25, 0.3, 1.2, 10),
        new THREE.MeshLambertMaterial({ color: color || 0xa0a0a0 })
      );
      ph.position.y = 0.7;
      g.add(ph);
      var ph2 = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), new THREE.MeshLambertMaterial({ color: 0xdca86f }));
      ph2.position.y = 1.5;
      g.add(ph2);
      var tg = makeTag(name, color);
      tg.position.y = 2.05;
      g.add(tg);
      return { group: g, tag: tg, mixer: null, clips: null, cur: null, px: 0, pz: 0, pry: 0, lastX: 0, lastZ: 0 };
    }

    var clone = THREE.SkeletonUtils.clone(charModel);
    g.add(clone);

    clone.traverse(function (child) {
      if (child.isMesh) {
        if (child.name.indexOf('visor') >= 0) {
          child.visible = st.visor;
          if (child.material) {
            child.material = child.material.clone();
            child.material.color = new THREE.Color(0x1a1a2e);
          }
        } else if (child.material) {
          child.material = child.material.clone();
          child.material.color = new THREE.Color(st.tint);
          child.material.roughness = 0.75;
          child.material.metalness = 0.02;
        }
      }
    });
    var bbox = new THREE.Box3().setFromObject(clone);
    var height = bbox.max.y - bbox.min.y;
    var scal = st.height / Math.max(height, 0.001);
    clone.scale.setScalar(Math.max(0.4, scal));
    clone.position.y = -bbox.min.y * scal;

    // ✅ شعر مختلف لكل لاعب (كرة مدببة فوق الراس بلون من id) — بعد ال scale باش تبقى محكمة
    var hairColors = [0x1a1a1a, 0x3d2b1a, 0x8b4513, 0xd2b48c, 0x696969];
    var hairC = hairColors[(hashStr(id + 'hair') % hairColors.length)];
    var hairTop = bbox.max.y * scal;
    var hairMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.085, 10, 8),
      new THREE.MeshLambertMaterial({ color: hairC })
    );
    hairMesh.scale.set(1, 0.62, 1);
    hairMesh.position.set(0, st.visor ? 1.62 : hairTop - 0.02, 0.03);
    clone.add(hairMesh);

    var mixer = new THREE.AnimationMixer(clone);
    var clips = {};
    if (charAnim.idle) clips.idle = mixer.clipAction(charAnim.idle);
    if (charAnim.walk) clips.walk = mixer.clipAction(charAnim.walk);
    if (charAnim.run) clips.run = mixer.clipAction(charAnim.run);

    var cur = null;
    if (clips.idle) { clips.idle.play(); cur = clips.idle; }

    var tag = makeTag(name, color);
    tag.position.y = 2.15;
    g.add(tag);

    if (isMe) {
      var ring = new THREE.Mesh(
        new THREE.CircleGeometry(0.5, 20),
        new THREE.MeshBasicMaterial({ color: 0xffca58, transparent: true, opacity: 0.35 })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.02;
      g.add(ring);
    }

    return { group: g, tag: tag, mixer: mixer, clips: clips, cur: cur, style: st, px: 0, pz: 0, pry: 0, lastX: 0, lastZ: 0 };
  }

  function switchAnim(ch, name) {
    if (!ch.mixer || !ch.clips) return;
    var next = ch.clips[name];
    if (!next || ch.cur === next) return;
    if (ch.cur) ch.cur.crossFadeTo(next, 0.18, true);
    next.reset();
    next.play();
    ch.cur = next;
  }

  function makeTag(name, color) {
    var c = document.createElement('canvas');
    c.width = 512; c.height = 128;
    var ctx = c.getContext('2d');
    ctx.fillStyle = 'rgba(15,10,8,0.78)';
    var w = Math.min(500, 160 + name.length * 24);
    var x0 = (512 - w) / 2;
    ctx.beginPath();
    var r = 28;
    ctx.moveTo(x0 + r, 20); ctx.lineTo(x0 + w - r, 20);
    ctx.quadraticCurveTo(x0 + w, 20, x0 + w, 20 + r);
    ctx.lineTo(x0 + w, 108 - r); ctx.quadraticCurveTo(x0 + w, 108, x0 + w - r, 108);
    ctx.lineTo(x0 + r, 108); ctx.quadraticCurveTo(x0, 108, x0, 108 - r);
    ctx.lineTo(x0, 20 + r); ctx.quadraticCurveTo(x0, 20, x0 + r, 20);
    ctx.fill();
    ctx.strokeStyle = color || '#ffca58';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 46px system-ui, Arial';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(name, 256, 66, 470);
    var tex = new THREE.CanvasTexture(c);
    tex.minFilter = THREE.LinearFilter;
    var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
    sp.scale.set(1.7, 0.42, 1);
    return sp;
  }

  // ================= CAFE TEXTURES =================

  function marbleTexture() {
    var c = document.createElement('canvas');
    c.width = c.height = 512;
    var ctx = c.getContext('2d');
    var g = ctx.createLinearGradient(0, 0, 512, 512);
    g.addColorStop(0, '#e8e0d0'); g.addColorStop(0.4, '#d5cbb8');
    g.addColorStop(0.7, '#e8e0d0'); g.addColorStop(1, '#c8bfa8');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle = 'rgba(160,150,130,0.3)';
    for (var i = 0; i < 12; i++) {
      ctx.beginPath();
      ctx.moveTo(0, i * 43 + Math.sin(i) * 30);
      ctx.bezierCurveTo(150, i * 43 + Math.cos(i * 3) * 50, 350, i * 43 + Math.sin(i * 2) * 40, 512, i * 43 + Math.cos(i * 4) * 20);
      ctx.lineWidth = 1 + (i % 3);
      ctx.stroke();
    }
    var t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(14, 8);
    return t;
  }

  function woodWallTexture() {
    var c = document.createElement('canvas');
    c.width = c.height = 256;
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#3a281c'; ctx.fillRect(0, 0, 256, 256);
    for (var i = 0; i < 6; i++) {
      ctx.fillStyle = i % 2 ? '#4a3828' : '#3a281c';
      ctx.fillRect(i * 43, 0, 40, 256);
    }
    ctx.strokeStyle = 'rgba(80,60,40,0.4)';
    for (var j = 0; j < 12; j++) {
      ctx.beginPath();
      ctx.moveTo(0, j * 21 + Math.sin(j * 3) * 4);
      ctx.lineTo(256, j * 21 + Math.cos(j * 5) * 3);
      ctx.lineWidth = 0.5; ctx.stroke();
    }
    ctx.fillStyle = '#2f7d6d'; ctx.fillRect(0, 0, 256, 28);
    ctx.fillStyle = '#a01320'; ctx.fillRect(0, 28, 256, 10);
    ctx.fillStyle = '#ffca58'; ctx.fillRect(0, 38, 256, 5);
    var t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  }

  function addZoneSign(text, color, x, y, z) {
    var c = document.createElement('canvas');
    c.width = 512; c.height = 160;
    var ctx = c.getContext('2d');
    ctx.fillStyle = 'rgba(20,12,8,0.9)';
    ctx.fillRect(0, 0, 512, 160);
    ctx.strokeStyle = color;
    ctx.lineWidth = 6;
    ctx.strokeRect(10, 10, 492, 140);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 58px system-ui, Arial';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, 256, 80, 480);
    var tex = new THREE.CanvasTexture(c);
    tex.minFilter = THREE.LinearFilter;
    var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
    sp.scale.set(4.0, 1.25, 1);
    sp.position.set(x, y, z);
    scene.add(sp);
  }

  // ================= WULD BUILDING =================

  function buildWorld() {
    var floor = new THREE.Mesh(
      new THREE.PlaneGeometry(80, 42),
      new THREE.MeshStandardMaterial({ map: marbleTexture(), roughness: 0.3, metalness: 0.1 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, 5);
    floor.receiveShadow = true;
    scene.add(floor);

    var dr = new THREE.Mesh(
      new THREE.CircleGeometry(2.2, 30),
      new THREE.MeshStandardMaterial({ color: 0x8c2f39, roughness: 0.8 })
    );
    dr.rotation.x = -Math.PI / 2;
    dr.position.set(0, 0.01, -8.6);
    scene.add(dr);

    var wTex = woodWallTexture();
    var WALL_H = 4.2;
    function wall(w, d, x, z, repeatX) {
      var t = wTex.clone(); t.needsUpdate = true;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(repeatX, 1);
      var inner = new THREE.MeshStandardMaterial({ map: t, roughness: 0.7 });
      var plain = new THREE.MeshStandardMaterial({ color: 0x2a1a0e, roughness: 0.9 });
      var m = new THREE.Mesh(new THREE.BoxGeometry(w, WALL_H, d), [plain, plain, inner, inner, inner, inner]);
      m.position.set(x, WALL_H / 2, z);
      m.receiveShadow = true;
      scene.add(m);
      var crown = new THREE.Mesh(
        new THREE.BoxGeometry(w + 0.1, 0.12, d + 0.1),
        new THREE.MeshStandardMaterial({ color: 0x8a7050, metalness: 0.4, roughness: 0.3 })
      );
      crown.position.set(x, WALL_H - 0.06, z);
      scene.add(crown);
    }
    wall(27, 0.35, -18.5, -11, 9);
    wall(27, 0.35, 18.5, -11, 9);
    wall(80, 0.35, 0, 23, 26);
    wall(0.35, 34, -38, 5, 11);
    wall(0.35, 34, 38, 5, 11);

    for (var cb = -32; cb <= 32; cb += 8) {
      var beam = new THREE.Mesh(
        new THREE.BoxGeometry(76, 0.3, 0.5),
        new THREE.MeshStandardMaterial({ color: 0x4a3020, roughness: 0.8 })
      );
      beam.position.set(0, WALL_H - 0.15, cb);
      scene.add(beam);
    }

    // Curtains
    var curtainMat = new THREE.MeshStandardMaterial({
      color: 0xa02030, roughness: 1.0, side: THREE.DoubleSide, transparent: true, opacity: 0.85
    });
    function curtains(cx, cz, ry) {
      var panel = new THREE.Group();
      for (var sf = 0; sf < 3; sf++) {
        var fold = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 3.2), curtainMat);
        fold.position.set(sf * 0.65 - 0.65, 2.0, sf * 0.08 - 0.08);
        panel.add(fold);
      }
      panel.position.set(cx, 0, cz);
      panel.rotation.y = ry || 0;
      scene.add(panel);
    }
    curtains(-14, -10.85, 0); curtains(-9, -10.85, 0);
    curtains(8, -10.85, 0); curtains(16, -10.85, 0);

    var glassMat = new THREE.MeshStandardMaterial({ color: 0x9fd4e8, transparent: true, opacity: 0.35, roughness: 0.05, metalness: 0.9 });
    function windowP(cx, cz, width, ry) {
      var p = new THREE.Mesh(new THREE.PlaneGeometry(width, 2.0), glassMat);
      p.position.set(cx, 2.0, cz);
      p.rotation.y = ry || 0;
      scene.add(p);
      var fr = new THREE.Mesh(
        new THREE.BoxGeometry(width + 0.3, 0.12, 0.1),
        new THREE.MeshStandardMaterial({ color: 0x8a7050, metalness: 0.5 })
      );
      fr.position.set(cx, 1.0, cz); fr.rotation.y = ry || 0;
      scene.add(fr);
      var fr2 = fr.clone(); fr2.position.y = 3.0; scene.add(fr2);
    }
    windowP(-16, -10.9, 5, 0); windowP(-9, -10.9, 5, 0);
    windowP(8, -10.9, 5, 0); windowP(16, -10.9, 5, 0);
    windowP(26.9, -4, 5, Math.PI / 2); windowP(-26.9, -4, 5, Math.PI / 2);
    windowP(26.9, 6, 5, Math.PI / 2);
    windowP(-26.9, 14, 5, Math.PI / 2); windowP(26.9, 14, 5, Math.PI / 2);

    // Espresso bar
    var counterMat = new THREE.MeshStandardMaterial({ color: 0x1a2a30, roughness: 0.4, metalness: 0.3 });
    var topMat = new THREE.MeshStandardMaterial({ color: 0xe8e0d0, roughness: 0.2, metalness: 0.1 });
    var counter = new THREE.Mesh(new THREE.BoxGeometry(BAR.x2 - BAR.x1, 1.06, 0.75), counterMat);
    counter.position.set((BAR.x1 + BAR.x2) / 2, 0.53, -10.05);
    counter.castShadow = true;
    scene.add(counter);
    var countert = new THREE.Mesh(new THREE.BoxGeometry(BAR.x2 - BAR.x1 + 0.5, 0.08, 1.05), topMat);
    countert.position.set((BAR.x1 + BAR.x2) / 2, 1.10, -10.05);
    scene.add(countert);
    var machMat = new THREE.MeshStandardMaterial({ color: 0x8a8a8a, roughness: 0.2, metalness: 0.8 });
    var mach = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.65, 0.45), machMat);
    mach.position.set(-22.4, 1.47, -10.05);
    mach.castShadow = true;
    scene.add(mach);
    for (var cue = 0; cue < 8; cue++) {
      var cup = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.04, 0.1, 8),
        new THREE.MeshStandardMaterial({ color: 0xf5f5f0, roughness: 0.3 })
      );
      cup.position.set(-20 + cue * 1.8, 1.22, -10.1);
      cup.castShadow = true;
      scene.add(cup);
    }
    addZoneSign('☕ قهوة تونس', '#ffca58', -15, 3.0, -10.5);

    for (var sh = 0; sh < 3; sh++) {
      var shelf = new THREE.Mesh(new THREE.BoxGeometry(14, 0.04, 0.2), counterMat);
      shelf.position.set(-14, 1.6 + sh * 0.5, -10.55);
      scene.add(shelf);
      for (var bo = 0; bo < 4; bo++) {
        var bottle = new THREE.Mesh(
          new THREE.CylinderGeometry(0.04, 0.04, 0.28, 6),
          new THREE.MeshStandardMaterial({ color: 0x8c2f39, roughness: 0.4, metalness: 0.3 })
        );
        bottle.position.set(-19 + (sh * 2 + bo) * 1.7, 1.78 + sh * 0.5, -10.55);
        scene.add(bottle);
      }
    }

    // Chandeliers
    var ornMat = new THREE.MeshStandardMaterial({ color: 0x8a7050, metalness: 0.7, roughness: 0.3 });
    var bulbMat = new THREE.MeshStandardMaterial({
      color: 0xffe2a8,
      emissive: new THREE.Color(0xffc060),
      emissiveIntensity: 0.8
    });
    [[-19, 16], [-12, 16], [22, 16], [-31, -1], [-31, 5], [29, -1], [29, 5], [0, 8], [-16, -5], [16, -5], [24, 20], [0, -7]].forEach(function (pos) {
      var chG = new THREE.Group();
      var ring = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.03, 8, 20), ornMat);
      ring.rotation.x = Math.PI / 2;
      chG.add(ring);
      var stem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.4, 6), ornMat);
      stem.position.y = 0.2;
      chG.add(stem);
      for (var bl = 0; bl < 4; bl++) {
        var ang = (bl / 4) * Math.PI * 2;
        var bulb = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), bulbMat);
        bulb.position.set(Math.cos(ang) * 0.6, -0.05, Math.sin(ang) * 0.6);
        chG.add(bulb);
      }
      chG.position.set(pos[0], WALL_H - 0.6, pos[1]);
      scene.add(chG);
    });

    // Lighting
    scene.add(new THREE.HemisphereLight(0xfff2e0, 0x5a4632, 0.8));
    var dir = new THREE.DirectionalLight(0xffe9c9, 0.6);
    dir.position.set(5, 18, 8);
    dir.castShadow = true;
    dir.shadow.mapSize.width = 1024;
    dir.shadow.mapSize.height = 1024;
    dir.shadow.camera.left = -42; dir.shadow.camera.right = 42;
    dir.shadow.camera.top = 26; dir.shadow.camera.bottom = -13;
    dir.shadow.camera.far = 40;
    dir.shadow.bias = -0.002;
    scene.add(dir);
    [[-19, 2.6, 16], [-12, 2.6, 19], [0, 2.6, 19], [22, 2.6, 17],
     [-31, 2.6, 0], [-31, 2.6, 4], [29, 2.6, 0], [29, 2.6, 4],
     [0, 2.6, 1], [14, 2.6, -7], [24, 2.6, -7], [8, 2.6, 9]].forEach(function (p) {
      var l = new THREE.PointLight(0xffd28a, 0.5, 18);
      l.position.set(p[0], p[1], p[2]);
      scene.add(l);
    });

    // Tables + chairs
    var nT = TABLES.length, nC = nT * 4;
    var tableTopM = new THREE.MeshStandardMaterial({ color: 0x6b4020, roughness: 0.35, metalness: 0.15 });
    var brassM = new THREE.MeshStandardMaterial({ color: 0x8a7050, metalness: 0.8, roughness: 0.3 });
    var velvetM = new THREE.MeshStandardMaterial({ color: 0x5c2a2a, roughness: 0.9 });
    var M = new THREE.Matrix4();
    var Q = new THREE.Quaternion();
    var E = new THREE.Euler();
    var V = new THREE.Vector3(1, 1, 1);

    // ✅ v4: طاولات فخمة أكبر — سطح 1.15m + تاج نحاسي + قاعدة رخام
    var topIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(1.12, 1.12, 0.1, 22), tableTopM, nT);
    var legIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.08, 0.13, 0.66, 10), brassM, nT);
    var rimIM = new THREE.InstancedMesh(new THREE.TorusGeometry(1.13, 0.035, 8, 26), brassM, nT);
    var baseIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.3, 0.36, 0.08, 12), tableTopM, nT);
    var glintIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(1.1, 1.1, 0.02, 22), brassM, nT);
    var seatIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.28, 0.3, 0.09, 10), velvetM, nC);
    var backIM = new THREE.InstancedMesh(new THREE.BoxGeometry(0.44, 0.5, 0.06), velvetM, nC);
    var chairLegIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.04, 0.05, 0.4, 6), brassM, nC);
    var ci = 0;

    TABLES.forEach(function (t, ti) {
      M.compose(V.set(t[0], 0.76, t[1]), Q.identity(), V);
      topIM.setMatrixAt(ti, M);
      M.compose(V.set(t[0], 0.38, t[1]), Q, V);
      legIM.setMatrixAt(ti, M);
      Q.setFromEuler(E.set(Math.PI / 2, 0, 0));
      M.compose(V.set(t[0], 0.815, t[1]), Q, V);
      rimIM.setMatrixAt(ti, M);
      Q.identity();
      M.compose(V.set(t[0], 0.04, t[1]), Q, V);
      baseIM.setMatrixAt(ti, M);
      M.compose(V.set(t[0], 0.715, t[1]), Q, V);
      glintIM.setMatrixAt(ti, M);
      OFFS.forEach(function (o) {
        var cx = t[0] + o[0], cz = t[1] + o[1];
        var ang = Math.atan2(t[0] - cx, t[1] - cz);
        Q.setFromEuler(E.set(0, ang, 0));
        M.compose(V.set(cx, 0.47, cz), Q, V);
        seatIM.setMatrixAt(ci, M);
        M.compose(V.set(cx - Math.sin(ang) * 0.34, 0.74, cz - Math.cos(ang) * 0.34), Q, V);
        backIM.setMatrixAt(ci, M);
        M.compose(V.set(cx, 0.22, cz), Q.identity(), V);
        chairLegIM.setMatrixAt(ci, M);
        ci++;
      });
    });
    [topIM, legIM, rimIM, baseIM, glintIM, seatIM, backIM, chairLegIM].forEach(function (im) {
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = true;
      scene.add(im);
    });
    Q.identity();

    // Rugs
    var ZONE_RUGS = [
      [0xf5c462, 0xf5c462, 0xf5c462, 0xf5c462, 0xf5c462, 0xf5c462],
      [0x3c7a5c, 0x3c7a5c, 0x3c7a5c],
      [0xa03c46, 0xa03c46, 0xa03c46],
      [0x4a6a9a, 0x4a6a9a, 0x4a6a9a, 0x4a6a9a, 0x7a5a35, 0x7a5a35]
    ];
    var rugIM = new THREE.InstancedMesh(
      new THREE.CircleGeometry(2.55, 30),
      new THREE.MeshStandardMaterial({ roughness: 0.9 }), nT
    );
    TABLES.forEach(function (t, ti) {
      var zoneIdx = 0;
      if (ti >= 6 && ti < 9) zoneIdx = 1;
      else if (ti >= 9 && ti < 12) zoneIdx = 2;
      else if (ti >= 12) zoneIdx = 3;
      Q.setFromEuler(E.set(-Math.PI / 2, 0, 0));
      M.compose(V.set(t[0], 0.015, t[1]), Q, V);
      rugIM.setMatrixAt(ti, M);
      var flat = ti < 6 ? ZONE_RUGS[0][ti] : ZONE_RUGS[zoneIdx][ti % ZONE_RUGS[zoneIdx].length];
      rugIM.setColorAt(ti, new THREE.Color(flat));
    });
    rugIM.instanceMatrix.needsUpdate = true;
    if (rugIM.instanceColor) rugIM.instanceColor.needsUpdate = true;
    scene.add(rugIM);
    Q.identity();

    // Bar stools
    var nS = STOOL_X.length;
    var stoolBaseIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.16, 0.22, 0.55, 8), brassM, nS);
    var stoolCushIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.28, 0.28, 0.09, 10), velvetM, nS);
    STOOL_X.forEach(function (x, i) {
      M.compose(V.set(x, 0.28, STOOL_Z), Q, V);
      stoolBaseIM.setMatrixAt(i, M);
      M.compose(V.set(x, 0.6, STOOL_Z), Q, V);
      stoolCushIM.setMatrixAt(i, M);
    });
    stoolBaseIM.instanceMatrix.needsUpdate = true;
    stoolCushIM.instanceMatrix.needsUpdate = true;
    scene.add(stoolBaseIM); scene.add(stoolCushIM);

    addZoneSign('♟️ الشطرنج', '#f5c462', -19, 3.2, 21.5);
    addZoneSign('🎴 الرامي', '#3c7a5c', 29, 3.2, 5);
    addZoneSign('🃏 الشكبة', '#a03c46', -31, 3.2, 5);
    addZoneSign('👑 VIP', '#ffca58', 26, 3.2, 21.5);
    addZoneSign('☕ البلاصة العامة', '#ffca58', 0, 3.2, 7);
    addZoneSign('🛋️ الكنبايات', '#3c5a7a', 20, 3.2, -4);

    // Plants
    var potM = new THREE.MeshStandardMaterial({ color: 0x8c4a2a, roughness: 0.8 });
    var leafM = new THREE.MeshStandardMaterial({ color: 0x2f6d3f, roughness: 0.7 });
    var plants = [
      [-36.5, 20], [36.5, 20], [-36.5, -9.5], [36.5, -9.5],
      [-7, 10.5], [7, 10.5], [-23, 21.5], [0, 21.5], [23, 21.5],
      [-36.5, 9], [36.5, 9], [14, -9.5], [-14, -9.5],
      [-36.5, 14], [36.5, 14], [8, 14], [-8, 14]
    ];
    plants.forEach(function (p) {
      var pot = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.35, 0.45, 10), potM);
      pot.position.set(p[0], 0.22, p[1]);
      pot.castShadow = true;
      scene.add(pot);
      for (var pl = 0; pl < 3; pl++) {
        var leaf = new THREE.Mesh(new THREE.SphereGeometry(0.4, 8, 6), leafM);
        leaf.scale.set(1, 1.4 - pl * 0.2, 1);
        leaf.position.set(p[0], 0.8 + pl * 0.55, p[1]);
        leaf.castShadow = true;
        scene.add(leaf);
      }
    });

    // ✅ v4: كنبايات فاخرة في ركن الكنبايات (جنوب شرق) + VIP
    var sofaM = new THREE.MeshStandardMaterial({ color: 0x6b3a2a, roughness: 0.95 });
    var sofaWoodM = new THREE.MeshStandardMaterial({ color: 0x4a3020, roughness: 0.7 });
    function sofa(x, z, ry) {
      var g = new THREE.Group();
      var seat = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.45, 0.95), sofaM);
      seat.position.y = 0.35;
      g.add(seat);
      var back = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.75, 0.28), sofaM);
      back.position.set(0, 0.72, -0.4);
      g.add(back);
      var armL = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.62, 0.95), sofaWoodM);
      armL.position.set(-1.28, 0.42, 0);
      g.add(armL);
      var armR = armL.clone();
      armR.position.x = 1.28;
      g.add(armR);
      var legL = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.16, 8), sofaWoodM);
      legL.position.set(-1, 0.08, 0.3); g.add(legL);
      var legR = legL.clone(); legR.position.x = 1; g.add(legR);
      g.position.set(x, 0, z);
      g.rotation.y = ry;
      g.traverse(function (c) { if (c.isMesh) c.castShadow = true; });
      scene.add(g);
    }
    // ركن الكنبايات (جنوب شرق) — حول الطاولات الواطية
    sofa(18, -8.9, 0); sofa(24, -8.9, 0); sofa(30, -8.9, 0);
    sofa(15.2, -5.2, Math.PI / 2); // مواجهة الشرقي
    // VIP lounge
    sofa(16.5, 20.8, Math.PI); sofa(24.5, 20.8, Math.PI); sofa(32.5, 20.8, Math.PI);

    // Wall art
    var artColors = [0x8c2f39, 0x27503b, 0x3c5a7a, 0x7a5a35, 0x5a2a8c];
    for (var art = 0; art < 6; art++) {
      var side = art % 2 === 0 ? -26.6 : 26.6;
      var frame = new THREE.Mesh(
        new THREE.BoxGeometry(0.06, 1.6, 1.2),
        new THREE.MeshStandardMaterial({ color: 0x8a7050, metalness: 0.6 })
      );
      frame.position.set(side, 2.4, -5 + art * 5);
      scene.add(frame);
      var canvasA = new THREE.Mesh(
        new THREE.PlaneGeometry(1.0, 1.4),
        new THREE.MeshStandardMaterial({ color: artColors[art % 5], roughness: 0.9 })
      );
      canvasA.position.set(side - (side > 0 ? 0.04 : -0.04), 2.4, -5 + art * 5);
      canvasA.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
      scene.add(canvasA);
    }
  }

  // ================= BOOT =================

  function boot(canvas) {
    if (running) return;
    canvasEl = canvas;
    renderer = new THREE.WebGLRenderer({
      canvas: canvas, antialias: !isTouch, powerPreference: 'high-performance'
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isTouch ? 1.5 : 2));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.setClearColor(0x120c08, 1);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x120c08, 34, 85);
    camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 200);

    buildWorld();
    running = true;
    bindInput();
    if (!modelReady) preloadCharacter();

    var lastT = performance.now();
    var clock = new THREE.Clock();
    function loop(now) {
      if (!running) return;
      rafId = requestAnimationFrame(loop);
      var dt = Math.min(0.06, (now - lastT) / 1000);
      lastT = now;
      step(dt, now, clock.getDelta());
      renderer.render(scene, camera);
    }
    rafId = requestAnimationFrame(loop);
  }

  function shutdown() {
    running = false;
    if (rafId) cancelAnimationFrame(rafId);
    unbindInput();
    clearPlayers();
    me = null;
    lastPos = { x: 0, z: 2, ry: 0, s: 0 };
  }

  // ================= PLAYERS =================

  function clearPlayers() {
    meshes.forEach(function (m) {
      if (m.char) {
        if (m.char.group) scene.remove(m.char.group);
        if (m.char.mixer) m.char.mixer.stopAllAction();
      }
    });
    meshes.clear();
    if (me && me.char) {
      if (me.char.group) scene.remove(me.char.group);
      if (me.char.mixer) me.char.mixer.stopAllAction();
    }
  }

  function setMe(info) {
    clearPlayers();
    var ch = makeCharacter(info.id, info.name, info.color, true);
    ch.px = 0; ch.pz = 2; ch.pry = 0;
    ch.group.position.set(0, 0, 2);
    scene.add(ch.group);
    me = { id: info.id, name: info.name, color: info.color, x: 0, z: 2, ry: 0, seated: false, chairIdx: -1, char: ch, moving: false };
  }

  function setMyProfile(name, color) {
    if (!me || !me.char) return;
    me.name = name || me.name;
    me.color = color || me.color;
    var ch = me.char;
    ch.group.remove(ch.tag);
    var t = makeTag(me.name, me.color);
    t.position.y = 2.15;
    ch.group.add(t);
    ch.tag = t;
  }

  function addPlayer(p) {
    if (me && p.id === me.id) return;
    if (meshes.has(p.id)) return;
    var ch = makeCharacter(p.id, p.name || 'Player', p.color || '#e74c3c', false);
    ch.px = p.x || 0; ch.pz = p.z || 2; ch.pry = p.ry || 0;
    ch.lastX = ch.px; ch.lastZ = ch.pz;
    ch.group.position.set(ch.px, 0, ch.pz);
    ch.group.rotation.y = ch.pry;
    scene.add(ch.group);
    meshes.set(p.id, { char: ch });
  }

  function removePlayer(id) {
    var m = meshes.get(id);
    if (m) {
      if (m.char.group) scene.remove(m.char.group);
      if (m.char.mixer) m.char.mixer.stopAllAction();
      meshes.delete(id);
    }
  }

  // ================= SIT/STAND =================

  function chairIdxNear(x, z, maxD) {
    var best = -1, bd = maxD;
    for (var i = 0; i < CHAIRS.length; i++) {
      var d = Math.hypot(x - CHAIRS[i].x, z - CHAIRS[i].z);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  function occupiedBy() {
    var occ = new Map();
    Net.players.forEach(function (p) {
      if (!p.s) return;
      var ci = chairIdxNear(p.x, p.z, 0.6);
      if (ci >= 0) occ.set(ci, p.id);
    });
    if (me && me.seated && me.chairIdx >= 0) occ.set(me.chairIdx, me.id);
    return occ;
  }

  function candidateChair() {
    if (!me || me.seated) return null;
    var ci = chairIdxNear(me.x, me.z, SIT_DIST);
    if (ci < 0) return null;
    var occ = occupiedBy();
    if (occ.has(ci)) {
      var pid = occ.get(ci);
      if (Net.players.get(pid) && pid !== me.id) return null;
    }
    return CHAIRS[ci];
  }

  function sit() {
    var c = candidateChair();
    if (!c) return false;
    me.seated = true;
    me.chairIdx = CHAIRS.indexOf(c);
    me.x = c.x; me.z = c.z;
    if (c.tableIdx >= 0) {
      var t = TABLES[c.tableIdx];
      me.ry = Math.atan2(t[0] - c.x, t[1] - c.z);
    } else {
      me.ry = Math.atan2(0, -10.05 - c.z);
    }
    if (me.char && me.char.group) {
      me.char.group.position.set(me.x, -0.42, me.z);
      me.char.group.rotation.y = me.ry;
      // ✅ كي يقعد نبدلو timeScale للـ idle باش يبدا "يجلس рублей" (calm breathing)
      switchAnim(me.char, 'idle');
      if (me.char.cur && me.char.clips && me.char.cur === me.char.clips.idle) me.char.cur.timeScale = 0.7;
    }
    forceSend();
    if (typeof App !== 'undefined' && App.onSeatedChange) App.onSeatedChange(true);
    return true;
  }

  function stand() {
    if (!me || !me.seated) return;
    var c = CHAIRS[me.chairIdx];
    me.seated = false;
    me.chairIdx = -1;
    var dx = 0, dz = 0;
    if (c) {
      if (c.tableIdx >= 0) {
        var t = TABLES[c.tableIdx];
        dx = c.x - t[0]; dz = c.z - t[1];
      } else { dx = 0; dz = 1; }
      var len = Math.hypot(dx, dz) || 1;
      me.x = THREE.MathUtils.clamp(c.x + dx / len * 1.15, BOUND.minX, BOUND.maxX);
      me.z = THREE.MathUtils.clamp(c.z + dz / len * 1.15, BOUND.minZ, BOUND.maxZ);
    }
    if (me.char && me.char.group) {
      me.char.group.position.set(me.x, 0, me.z);
      resolveCollision(me);
    }
    forceSend();
    if (typeof App !== 'undefined' && App.onSeatedChange) App.onSeatedChange(false);
  }

  // ================= COLLISION =================

  function collideCircle(cx, cz, r, tx, tz) {
    var x = tx - cx, z = tz - cz;
    var d = Math.hypot(x, z);
    if (d < r) { if (d < 0.0001) d = 0.0001; return { x: cx + x / d * r, z: cz + z / d * r }; }
    return null;
  }

  function collideBox(box, r, tx, tz) {
    var nx = Math.max(box.x1, Math.min(box.x2, tx));
    var nz = Math.max(box.z1, Math.min(box.z2, tz));
    var dx = tx - nx, dz = tz - nz;
    var d = Math.hypot(dx, dz);
    if (d < r) {
      if (d < 0.0001) {
        var west = tx - box.x1, south = tz - box.z1, east = box.x2 - tx, north = box.z2 - tz;
        var m = Math.min(west, south, east, north);
        if (m === west) return { x: box.x1 - r, z: tz };
        if (m === east) return { x: box.x2 + r, z: tz };
        if (m === south) return { x: tx, z: box.z1 - r };
        return { x: tx, z: box.z2 + r };
      }
      return { x: nx + dx / d * r, z: nz + dz / d * r };
    }
    return null;
  }

  function resolveCollision(target) {
    var R = 0.35;
    for (var i = 0; i < TABLES.length; i++) {
      var fix = collideCircle(TABLES[i][0], TABLES[i][1], 1.29 + R, target.x, target.z);
      if (fix) { target.x = fix.x; target.z = fix.z; }
    }
    for (var s = 0; s < STOOL_X.length; s++) {
      var f2 = collideCircle(STOOL_X[s], STOOL_Z, 0.28 + R * 0.6, target.x, target.z);
      if (f2) { target.x = f2.x; target.z = f2.z; }
    }
    var f3 = collideBox(BAR, R, target.x, target.z);
    if (f3) { target.x = f3.x; target.z = f3.z; }
    target.x = THREE.MathUtils.clamp(target.x, BOUND.minX, BOUND.maxX);
    target.z = THREE.MathUtils.clamp(target.z, BOUND.minZ, BOUND.maxZ);
  }

  function inputDir() {
    var ix = 0, iz = 0;
    if (keys['w'] || keys['arrowup']) iz += 1;
    if (keys['s'] || keys['arrowdown']) iz -= 1;
    if (keys['d'] || keys['arrowright']) ix += 1;
    if (keys['a'] || keys['arrowleft']) ix -= 1;
    if (joy.active) { ix = joy.vx; iz = -joy.vy; }
    var len = Math.hypot(ix, iz);
    if (len > 1) { ix /= len; iz /= len; }
    return { x: ix, z: iz };
  }

  function sendMoveIfChanged(now) {
    if (!me) return;
    if (now - lastSend < 90) return;
    var moved = Math.abs(me.x - lastPos.x) > 0.05 || Math.abs(me.z - lastPos.z) > 0.05;
    var rotated = Math.abs(me.ry - lastPos.ry) > 0.06;
    if (!moved && !rotated) return;
    lastSend = now;
    lastPos = { x: me.x, z: me.z, ry: me.ry, s: me.seated ? 1 : 0 };
    Net.send({
      type: 'move',
      x: Number(me.x.toFixed(2)),
      z: Number(me.z.toFixed(2)),
      ry: Number(me.ry.toFixed(3)),
      s: me.seated ? 1 : 0
    });
  }

  function forceSend() {
    if (!me) return;
    lastSend = 0;
    lastPos = { x: -999, z: -999, ry: -999, s: -1 };
    sendMoveIfChanged(4000000000);
    lastSend = performance.now();
  }

  // ================= MAIN LOOP =================

  function step(dt, now, clockDt) {
    if (!me || !me.char) return;

    me.moving = false;
    if (!me.seated && !uiOpen) {
      var d = inputDir();
      if (d.x !== 0 || d.z !== 0) {
        var fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw);
        var rx = Math.cos(cam.yaw), rz = -Math.sin(cam.yaw);
        var wx = fx * d.z + rx * d.x;
        var wz = fz * d.z + rz * d.x;
        me.x += wx * SPEED * dt;
        me.z += wz * SPEED * dt;
        resolveCollision(me);
        me.ry = Math.atan2(wx, wz);
        me.moving = true;
        sendMoveIfChanged(now);
      } else {
        sendMoveIfChanged(now);
      }
    }

    var ch = me.char;
    if (ch.group) {
      ch.group.position.x = me.x;
      ch.group.position.z = me.z;
      ch.group.position.y = me.seated ? -0.42 : 0;
      // ✅ دوران سلس (lerp) باش يبدا "يتلف" كيما إنسان — موش snap
      var targetRy = me.ry;
      var curRy = ch.group.rotation.y;
      var diff = targetRy - curRy;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      var turnSpeed = Math.min(1, dt * 12);
      ch.group.rotation.y = curRy + diff * turnSpeed;
    }
    if (ch.mixer) {
      if (me.moving && !me.seated) {
        // ✅ سرعة الأنيميشن تتناسب مع سرعة المشي (4.6 m/s ≈ timeScale 1.15)
        switchAnim(ch, 'walk');
        if (ch.cur && ch.clips && ch.cur === ch.clips.walk) ch.cur.timeScale = 1.15;
      } else {
        if (ch.cur && ch.clips && ch.cur === ch.clips.walk) ch.cur.timeScale = 1.0;
        switchAnim(ch, 'idle');
        // ✅ Idle breathing subtle: slow down idle slightly
        if (ch.cur && ch.clips && ch.cur === ch.clips.idle) ch.cur.timeScale = 0.85;
      }
      ch.mixer.update(clockDt);
    }

    meshes.forEach(function (m, id) {
      var ch2 = m.char;
      var p = Net.players.get(id);
      if (!p || !ch2) return;
      var k = Math.min(1, dt * 12);
      var nx = ch2.px + (p.x - ch2.px) * k;
      var nz = ch2.pz + (p.z - ch2.pz) * k;
      var movedDist = Math.hypot(nx - ch2.lastX, nz - ch2.lastZ);
      var isMoving = movedDist > 0.02;
      ch2.lastX = nx; ch2.lastZ = nz;
      ch2.px = nx; ch2.pz = nz;
      ch2.pry += (p.ry - ch2.pry) * k;
      ch2.group.position.x = nx;
      ch2.group.position.z = nz;
      ch2.group.position.y = p.s ? -0.42 : 0;
      // ✅ دوران سلس للآخرين برضو
      var tRy = p.ry;
      var cRy = ch2.group.rotation.y;
      var df = tRy - cRy;
      while (df > Math.PI) df -= Math.PI * 2;
      while (df < -Math.PI) df += Math.PI * 2;
      ch2.group.rotation.y = cRy + df * Math.min(1, dt * 12);
      if (ch2.mixer) {
        if (isMoving && !p.s) {
          switchAnim(ch2, 'walk');
          if (ch2.cur && ch2.clips && ch2.cur === ch2.clips.walk) ch2.cur.timeScale = 1.15;
        } else {
          if (ch2.cur && ch2.clips && ch2.cur === ch2.clips.walk) ch2.cur.timeScale = 1.0;
          switchAnim(ch2, 'idle');
          if (ch2.cur && ch2.clips && ch2.cur === ch2.clips.idle) ch2.cur.timeScale = 0.85;
        }
        ch2.mixer.update(clockDt);
      }
    });

    var cx = me.x + Math.sin(cam.yaw) * cam.dist;
    var cz = me.z + Math.cos(cam.yaw) * cam.dist;
    var kx = Math.min(1, dt * 7);
    camera.position.x += (cx - camera.position.x) * kx;
    camera.position.y += (cam.height - camera.position.y) * kx;
    camera.position.z += (cz - camera.position.z) * kx;
    camera.lookAt(me.x, 1.35, me.z);

    if (typeof App !== 'undefined' && App.onCafeTick) App.onCafeTick(dt);
  }

  // ================= INPUT =================

  function isTyping() {
    var a = document.activeElement;
    return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA');
  }

  function onKeyDown(e) {
    if (isTyping() || uiOpen) return;
    keys[e.key.toLowerCase()] = true;
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].indexOf(e.key.toLowerCase()) >= 0) e.preventDefault();
  }
  function onKeyUp(e) { keys[e.key.toLowerCase()] = false; }

  function camPointerDown(e) {
    if (uiOpen) return;
    camPtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (camPtrs.size === 1) { dragId = e.pointerId; lastX = e.clientX; lastY = e.clientY; }
    if (camPtrs.size === 2) {
      var pts = [];
      camPtrs.forEach(function (v) { pts.push(v); });
      pinchD = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
  }
  function camPointerMove(e) {
    if (!camPtrs.has(e.pointerId)) return;
    camPtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (camPtrs.size === 1 && e.pointerId === dragId) {
      var dx = e.clientX - lastX; var dy = e.clientY - lastY;
      lastX = e.clientX; lastY = e.clientY;
      cam.yaw -= dx * 0.0105;
      cam.height = THREE.MathUtils.clamp(cam.height - dy * 0.012, 1.8, 8.5);
    } else if (camPtrs.size >= 2) {
      var pts = [];
      camPtrs.forEach(function (v) { pts.push(v); });
      var d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (pinchD > 0) cam.dist = THREE.MathUtils.clamp(cam.dist - (d - pinchD) * 0.02, 4.0, 13.0);
      pinchD = d;
    }
  }
  function camPointerUp(e) {
    camPtrs.delete(e.pointerId);
    if (e.pointerId === dragId) dragId = -1;
    if (camPtrs.size < 2) pinchD = 0;
    if (camPtrs.size === 1) {
      dragId = camPtrs.keys().next().value;
      var p = camPtrs.get(dragId);
      if (p) { lastX = p.x; lastY = p.y; }
    }
  }
  function onWheel(e) {
    cam.dist = THREE.MathUtils.clamp(cam.dist + e.deltaY * 0.004, 4.0, 13.0);
  }

  function bindInput() {
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('resize', onResize);
    canvasEl.addEventListener('pointerdown', camPointerDown);
    window.addEventListener('pointermove', camPointerMove);
    window.addEventListener('pointerup', camPointerUp);
    window.addEventListener('pointercancel', camPointerUp);
    canvasEl.addEventListener('wheel', onWheel, { passive: true });
    canvasEl.style.touchAction = 'none';
    bindJoystick();
  }
  function unbindInput() {
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('resize', onResize);
    canvasEl.removeEventListener('pointerdown', camPointerDown);
    window.removeEventListener('pointermove', camPointerMove);
    window.removeEventListener('pointerup', camPointerUp);
    window.removeEventListener('pointercancel', camPointerUp);
    canvasEl.removeEventListener('wheel', onWheel);
  }
  function onResize() {
    if (!renderer || !camera) return;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  function bindJoystick() {
    var zone = document.getElementById('joyZone');
    var knob = document.getElementById('joyKnob');
    if (!zone || !knob) return;
    zone.hidden = false;
    if (!isTouch) { zone.hidden = true; return; }
    var rect = null;
    var R = 46;
    function axis(e) {
      var cx = rect.left + rect.width / 2;
      var cy = rect.top + rect.height / 2;
      var dx = e.clientX - cx; var dy = e.clientY - cy;
      var len = Math.hypot(dx, dy) || 1;
      if (len > R) { dx = dx / len * R; dy = dy / len * R; }
      knob.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
      joy.active = true;
      joy.vx = dx / R; joy.vy = dy / R;
    }
    zone.addEventListener('pointerdown', function (e) {
      if (uiOpen) return;
      rect = zone.getBoundingClientRect();
      joy.id = e.pointerId;
      zone.setPointerCapture(e.pointerId);
      axis(e);
    });
    zone.addEventListener('pointermove', function (e) {
      if (joy.id !== e.pointerId) return;
      axis(e);
    });
    function endJoy(e) {
      if (joy.id !== e.pointerId) return;
      joy.id = -1; joy.active = false; joy.vx = 0; joy.vy = 0;
      knob.style.transform = 'translate(0px,0px)';
    }
    zone.addEventListener('pointerup', endJoy);
    zone.addEventListener('pointercancel', endJoy);
  }

  // ================= API =================

  return {
    boot: boot,
    shutdown: shutdown,
    setMe: setMe,
    setMyProfile: setMyProfile,
    addPlayer: addPlayer,
    removePlayer: removePlayer,
    clearPlayers: clearPlayers,
    sit: sit,
    stand: stand,
    isSeated: function () { return !!(me && me.seated); },
    candidateChair: candidateChair,
    myChair: function () { return (me && me.chairIdx >= 0) ? CHAIRS[me.chairIdx] : null; },
    myChairTableIdx: function () { return (me && me.chairIdx >= 0) ? CHAIRS[me.chairIdx].tableIdx : -1; },
    uiOpen: function (v) { uiOpen = !!v; },
    myPos: function () { return me ? { x: me.x, z: me.z } : { x: 0, z: 0 }; },
    posOf: function (id) {
      if (me && id === me.id) return { x: me.x, z: me.z };
      var m = meshes.get(id);
      return m ? { x: m.char.px, z: m.char.pz } : null;
    },
    seats: CHAIRS, tables: TABLES, occupiedBy: occupiedBy
  };
})();
