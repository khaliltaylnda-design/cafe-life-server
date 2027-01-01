'use strict';

// frontend/cafe-scene.js — Cafe Life 3D (Three.js r128 محلي في vendor/)
// ============================================================================
// الإصدار 2.0 — قهوة كبيرة (4x المساحة القديمة) + شخصيات إنسان كاملة:
//   ✓ راس بوجه (عينين، أنف، بق، ودنين) وشعر حسب كل لاعب
//   ✓ رقبة، صدر بملايس، يدين بأصابع، ساقين وحذاء
//   ✓ مشي بأنيميشن طبيعي (تأرجح يدين وساقين)، توقف، دوران، و قعود صحيح على الكرسي
//   ✓ كل لاعب يشف الأشخاص الآخرين بالحركة نفسها في الوقت الحقيقي (WebSocket)
//   ✓ لكل لاعب حوايج وشكل مختلف (deterministic من الـ id)
//   ✓ كرب 4 مناطق: شطرنج، شكبة، رامي، بلاصة عامة + كونتوار، حيوط، شبابك، باب، ديكور تونسي
//   ✓ حدود وتصادم: ما تعديش من الحيوط والطاولات والكونتوار
//   ✓ أداء على التليفون: InstancedMesh للأثاث + مواد مشتركة
// الإحداثيات مطابقة للسيرفر: server.js (حدود الحركة) + voice.js (كراسي الصوت).
// ============================================================================

var Cafe = (function () {
  // ================= تخطيط القهوة (متطابق مع voice.js) =================
  var TABLES = [
    // منطقة الشطرنج — الشمال
    [-20, 13], [-12, 13], [-4, 13], [4, 13], [12, 13], [20, 13],
    // منطقة الرامي — الشرق
    [22, -6], [22, 0], [22, 6],
    // منطقة الشكبة — الغرب
    [-22, -6], [-22, 0], [-22, 6],
    // البلاصة العامة — الوسط والجنوب
    [-14, 4.5], [-8, 4.5], [8, 4.5], [14, 4.5], [-8, -3], [8, -3]
  ];
  var OFFS = [[0, 1.7], [0, -1.7], [1.7, 0], [-1.7, 0]];
  var STOOL_X = [-23, -20, -17, -14, -11, -8];        // كراسي الكونتوار (عالية)
  var STOOL_Z = -8.8;
  var BAR = { x1: -24.5, x2: -5.5, z1: -10.7, z2: -9.5 }; // الكونتوار (تصادم AABB)

  var CHAIRS = [];
  TABLES.forEach(function (t, ti) {
    OFFS.forEach(function (o) {
      CHAIRS.push({ key: t[0] + ',' + t[1], tableIdx: ti, x: t[0] + o[0], z: t[1] + o[1] });
    });
  });
  STOOL_X.forEach(function (x) {
    CHAIRS.push({ key: 'bar,' + x, tableIdx: -1, x: x, z: STOOL_Z });
  });

  var BOUND = { minX: -26.5, maxX: 26.5, minZ: -10.3, maxZ: 16.3 };
  var SIT_DIST = 1.25;
  var SPEED = 4.6;

  var THREE = window.THREE;
  if (!THREE) { console.error('THREE.js مو موجود'); return {}; }

  var renderer, scene, camera, canvasEl;
  var rafId = 0;
  var running = false;
  var uiOpen = false;
  var isTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);

  var me = null; // {id,name,color,char,x,z,ry,seated,chairIdx,moving}
  var meshes = new Map(); // id -> {char}

  var keys = Object.create(null);
  var joy = { active: false, vx: 0, vy: 0, id: -1 };
  var cam = { yaw: Math.PI * 0.55, dist: 7.2, height: 3.6 };
  var camPtrs = new Map();
  var dragId = -1, lastX = 0, lastY = 0, pinchD = 0;

  var lastSend = 0;
  var lastPos = { x: 0, z: 2, ry: 0, s: 0 };

  // ================= هندسة ومواد مشتركة (أداء التليفون) =================
  var MATS = {};
  function mat(hex, opts) {
    var key = hex + (opts ? '1' : '0');
    if (!MATS[key]) {
      MATS[key] = opts
        ? new THREE.MeshBasicMaterial({ color: hex })
        : new THREE.MeshLambertMaterial({ color: hex });
    }
    return MATS[key];
  }
  var GEO = {
    box: new THREE.BoxGeometry(1, 1, 1),
    finger: new THREE.BoxGeometry(0.016, 0.05, 0.016),
    thumb: new THREE.BoxGeometry(0.018, 0.04, 0.018),
    eye: new THREE.SphereGeometry(0.018, 6, 5),
    ear: new THREE.SphereGeometry(0.035, 6, 5),
    nose: new THREE.BoxGeometry(0.03, 0.045, 0.03),
    mouth: new THREE.BoxGeometry(0.055, 0.012, 0.012),
    neck: new THREE.CylinderGeometry(0.05, 0.055, 0.09, 8),
    skull: new THREE.SphereGeometry(0.135, 14, 12),
    thigh: new THREE.BoxGeometry(0.15, 0.45, 0.16),
    shin: new THREE.BoxGeometry(0.13, 0.42, 0.14),
    shoe: new THREE.BoxGeometry(0.14, 0.09, 0.27),
    torso: new THREE.BoxGeometry(0.42, 0.55, 0.24),
    vest: new THREE.BoxGeometry(0.47, 0.34, 0.28),
    belt: new THREE.BoxGeometry(0.44, 0.07, 0.26),
    uarm: new THREE.BoxGeometry(0.09, 0.30, 0.11),
    farm: new THREE.BoxGeometry(0.08, 0.26, 0.09),
    hand: new THREE.BoxGeometry(0.08, 0.09, 0.05),
    hatTop: new THREE.CylinderGeometry(0.10, 0.115, 0.10, 10),
    hairFlat: new THREE.BoxGeometry(0.27, 0.055, 0.26),
    hairPuff: new THREE.SphereGeometry(0.14, 10, 8),
    ponytail: new THREE.BoxGeometry(0.08, 0.24, 0.09),
    tassel: new THREE.BoxGeometry(0.02, 0.06, 0.02)
  };
  function mk(geoKey, color, sx, sy, sz, x, y, z, parent) {
    var m = new THREE.Mesh(GEO[geoKey], mat(color, undefined));
    if (sx != null) m.scale.set(sx, sy, sz);
    m.position.set(x || 0, y || 0, z || 0);
    (parent || scene).add(m);
    return m;
  }

  // ================= شكل اللاعب — deterministic من الـ id =================
  function hashStr(s) {
    var h = 2166136261;
    s = String(s);
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return Math.abs(h >>> 0);
  }
  var SKINS = ['#f2cba4', '#dca86f', '#b97f52', '#8d5c3a'];
  var PANTS = ['#33383f', '#5a4632', '#2b3a52', '#4d4d4d'];
  var SHOES = ['#26201c', '#4a382c', '#1a2836'];
  var HAIRS = ['#1e1710', '#3d2b1a', '#5c4327', '#7b5a35', '#232323'];

  function styleOf(id, color) {
    var h = hashStr(id || 'x');
    return {
      skin: SKINS[h % SKINS.length],
      shirt: color || '#8c2f39',
      pant: PANTS[(h >> 6) % PANTS.length],
      shoe: SHOES[(h >> 9) % SHOES.length],
      hair: HAIRS[(h >> 12) % HAIRS.length],
      hairStyle: (h >> 15) % 5,            // 0 flat | 1 puff | 2 curly | 3 ponytail | 4 خفيف
      vest: ((h >> 18) & 1) === 1,          // vest فوق الـ shirt
      chechia: ((h >> 21) & 3) === 0        // 25% شاشية حمراء (تونسية)
    };
  }

  // ================= اسم فوق الراس (sprite) =================
  function makeTag(name, color) {
    var c = document.createElement('canvas');
    c.width = 512; c.height = 128;
    var ctx = c.getContext('2d');
    ctx.fillStyle = 'rgba(15,10,8,0.75)';
    var w = Math.min(500, 160 + name.length * 24);
    var x0 = (512 - w) / 2;
    ctx.beginPath();
    var r = 28;
    ctx.moveTo(x0 + r, 20);
    ctx.lineTo(x0 + w - r, 20);
    ctx.quadraticCurveTo(x0 + w, 20, x0 + w, 20 + r);
    ctx.lineTo(x0 + w, 108 - r);
    ctx.quadraticCurveTo(x0 + w, 108, x0 + w - r, 108);
    ctx.lineTo(x0 + r, 108);
    ctx.quadraticCurveTo(x0, 108, x0, 108 - r);
    ctx.lineTo(x0, 20 + r);
    ctx.quadraticCurveTo(x0, 20, x0 + r, 20);
    ctx.fill();
    ctx.strokeStyle = color || '#ffca58';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 46px system-ui, Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, 256, 66, 470);
    var tex = new THREE.CanvasTexture(c);
    tex.minFilter = THREE.LinearFilter;
    var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
    sp.scale.set(1.7, 0.42, 1);
    return sp;
  }

  // ================= شخصية الإنسان الكاملة =================
  function makeCharacter(id, name, color, isMe) {
    var st = styleOf(id, color);
    var g = new THREE.Group();

    var HIPS_Y = 0.95;
    var hips = new THREE.Group();
    hips.position.y = HIPS_Y;
    g.add(hips);

    var shirtMat = mat(st.shirt);
    var skinMat = mat(st.skin);
    var pantMat = mat(st.pant);
    var vestMat = mat(st.vest ? '#241b15' : st.skin);

    var rig = { hips: hips, HIPS_Y: HIPS_Y, shirtMat: shirtMat };

    // ---- الساقين (فخذ + ساق + حذاء) ----
    function makeLeg(sideX) {
      var hipP = new THREE.Group();
      hipP.position.set(sideX, 0, 0);
      hips.add(hipP);
      var thigh = new THREE.Mesh(GEO.thigh, pantMat);
      thigh.position.y = -0.225;
      hipP.add(thigh);
      var knee = new THREE.Group();
      knee.position.y = -0.45;
      hipP.add(knee);
      var shin = new THREE.Mesh(GEO.shin, pantMat);
      shin.position.y = -0.21;
      knee.add(shin);
      var foot = new THREE.Group();
      foot.position.y = -0.42;
      knee.add(foot);
      var shoe = new THREE.Mesh(GEO.shoe, mat(st.shoe));
      shoe.position.set(0, -0.045, 0.05);
      foot.add(shoe);
      return { hip: hipP, knee: knee, foot: foot };
    }
    var legL = makeLeg(-0.115);
    var legR = makeLeg(0.115);

    // ---- الصدر والملايس ----
    var torso = new THREE.Mesh(GEO.torso, shirtMat);
    torso.position.y = 1.27 - HIPS_Y;
    hips.add(torso);
    rig.torso = torso;
    if (st.vest) {
      var vest = new THREE.Mesh(GEO.vest, vestMat);
      vest.position.y = 1.36 - HIPS_Y;
      hips.add(vest);
    }
    var belt = new THREE.Mesh(GEO.belt, mat('#1c1512'));
    belt.position.y = 1.03 - HIPS_Y;
    hips.add(belt);

    // ---- الرقبة ----
    var neck = new THREE.Mesh(GEO.neck, skinMat);
    neck.position.y = 1.585 - HIPS_Y;
    hips.add(neck);

    // ---- الراس + الوجه ----
    var head = new THREE.Group();
    head.position.y = 1.66;
    g.add(head);
    rig.head = head;
    var skull = new THREE.Mesh(GEO.skull, skinMat);
    skull.scale.set(1, 1.15, 1.02);
    head.add(skull);
    // عينين (بياض + حدقة)
    mk('eye', '#ffffff', 1.25, 1.2, 1, 0.048, 0.055, 0.118, head);
    mk('eye', '#ffffff', 1.25, 1.2, 1, -0.048, 0.055, 0.118, head);
    mk('eye', '#141414', 1, 1, 1, 0.048, 0.055, 0.133, head);
    mk('eye', '#141414', 1, 1, 1, -0.048, 0.055, 0.133, head);
    // أنف + بق + ودنين
    mk('nose', st.skin, 1, 1, 1.3, 0, -0.005, 0.132, head);
    mk('mouth', '#8d4a44', 1, 1, 1, 0, -0.055, 0.128, head);
    mk('ear', st.skin, 1, 1.25, 0.8, 0.135, 0.02, 0, head);
    mk('ear', st.skin, 1, 1.25, 0.8, -0.135, 0.02, 0, head);

    // ---- الشعر / الشاشية (حسب كل لاعب) ----
    if (st.chechia) {
      var hat = new THREE.Mesh(GEO.hatTop, mat('#a01320'));
      hat.position.set(0, 0.20, -0.01);
      head.add(hat);
      var tas = new THREE.Mesh(GEO.tassel, mat('#ffca58'));
      tas.position.set(0, 0.09, 0.1);
      hat.add(tas);
      mk('hairFlat', '#a01320', 1, 0.6, 1, 0, 0.155, 0, head);
    } else if (st.hairStyle === 0) {
      mk('hairFlat', st.hair, 1, 1, 1, 0, 0.155, 0, head);
      mk('hairFlat', st.hair, 0.7, 1.6, 0.25, 0, 0.10, -0.13, head);
    } else if (st.hairStyle === 1) {
      var puff = new THREE.Mesh(GEO.hairPuff, mat(st.hair));
      puff.scale.set(1.03, 0.75, 1.03);
      puff.position.y = 0.09;
      head.add(puff);
    } else if (st.hairStyle === 2) {
      for (var ci = 0; ci < 4; ci++) {
        var curl = new THREE.Mesh(GEO.hairPuff, mat(st.hair));
        curl.scale.setScalar(0.4);
        curl.position.set(((ci % 2) * 2 - 1) * 0.07, 0.16, (Math.floor(ci / 2) - 0.5) * 0.13);
        head.add(curl);
      }
    } else if (st.hairStyle === 3) {
      mk('hairFlat', st.hair, 1, 1, 1, 0, 0.155, 0, head);
      mk('ponytail', st.hair, 1, 1, 1, 0, 0.05, -0.18, head);
    } else {
      mk('hairFlat', st.hair, 0.85, 0.5, 0.55, 0, 0.155, -0.05, head);
    }

    // ---- يدين بصوابع (كتف + عضد + ساعد + كف + 4 أصابع + إبهام) ----
    function makeArm(sideX, sideSign) {
      var shoulder = new THREE.Group();
      shoulder.position.set(sideX, 1.48, 0);
      g.add(shoulder);
      var uarm = new THREE.Mesh(GEO.uarm, shirtMat);
      uarm.position.y = -0.15;
      shoulder.add(uarm);
      var elbow = new THREE.Group();
      elbow.position.y = -0.30;
      shoulder.add(elbow);
      var foreMat = st.vest ? vestMat : skinMat;
      var farm = new THREE.Mesh(GEO.farm, foreMat);
      farm.position.y = -0.13;
      elbow.add(farm);
      var hand = new THREE.Mesh(GEO.hand, skinMat);
      hand.position.y = -0.295;
      elbow.add(hand);
      for (var f = 0; f < 4; f++) {
        var fin = new THREE.Mesh(GEO.finger, skinMat);
        fin.position.set((f - 1.5) * 0.02, -0.38, 0);
        elbow.add(fin);
      }
      var th = new THREE.Mesh(GEO.thumb, skinMat);
      th.position.set(sideSign * 0.045, -0.30, 0.02);
      th.rotation.z = sideSign * -0.5;
      elbow.add(th);
      return { shoulder: shoulder, elbow: elbow };
    }
    var armL = makeArm(-0.265, -1);
    var armR = makeArm(0.265, 1);

    rig.legL = legL; rig.legR = legR; rig.armL = armL; rig.armR = armR;

    // ---- الاسم فوق الراس ----
    var tag = makeTag(name, color);
    tag.position.y = 2.12;
    g.add(tag);

    // ---- حلقة تحت القدمين لاعب نفسي ----
    if (isMe) {
      var ring = new THREE.Mesh(
        new THREE.CircleGeometry(0.5, 20),
        new THREE.MeshBasicMaterial({ color: 0xffca58, transparent: true, opacity: 0.4 })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.02;
      g.add(ring);
    }

    return {
      group: g, tag: tag, rig: rig, style: st,
      phase: (hashStr(id + 'p') % 628) / 100,
      walkEase: 0, sitEase: 0,
      px: 0, pz: 0, pry: 0, lastX: 0, lastZ: 0
    };
  }

  // ================= أنيميشن الشخصية (مشي / توقف / دوران / قعود) =================
  function animateChar(ch, dt, moving, seated, now) {
    var r = ch.rig;
    ch.walkEase += ((moving ? 1 : 0) - ch.walkEase) * Math.min(1, dt * 9);
    ch.sitEase += ((seated ? 1 : 0) - ch.sitEase) * Math.min(1, dt * 6);

    var sit = ch.sitEase;
    var walk = ch.walkEase * (1 - sit);
    var idle = Math.max(0, 1 - walk - sit);

    var sw = Math.sin(ch.phase);
    var bobW = Math.abs(Math.cos(ch.phase));
    var breathe = Math.sin(now * 0.0021 + ch.phase) * 0.02;

    // idle
    var iA = Math.sin(now * 0.0013 + ch.phase) * 0.04;
    // walk
    var wHL = sw * 0.62, wHR = -sw * 0.62;
    var wKL = Math.max(0, -sw) * 0.95, wKR = Math.max(0, sw) * 0.95;
    var wAL = -sw * 0.5, wAR = sw * 0.5;
    var wHipsY = bobW * 0.04 - 0.02;
    var wTorso = -0.06;
    // sit
    var sHL = -1.45, sKL = 1.42, sAL = -0.5, sElb = -0.7, sHipsY = -0.40, sTorso = 0.05;

    r.legL.hip.rotation.x = wHL * walk + sHL * sit + iA * idle;
    r.legR.hip.rotation.x = wHR * walk + sHL * sit - iA * idle;
    r.legL.knee.rotation.x = wKL * walk + sKL * sit;
    r.legR.knee.rotation.x = wKR * walk + sKL * sit;
    r.legL.foot.rotation.x = (-0.15 + 0.18 * Math.max(0, sw)) * walk + (-0.12) * sit;
    r.legR.foot.rotation.x = (-0.15 + 0.18 * Math.max(0, -sw)) * walk + (-0.12) * sit;
    r.armL.shoulder.rotation.x = wAL * walk + sAL * sit + iA * idle;
    r.armR.shoulder.rotation.x = wAR * walk + sAL * sit - iA * idle;
    r.armL.shoulder.rotation.z = 0.06 + 0.02 * walk;
    r.armR.shoulder.rotation.z = -0.06 - 0.02 * walk;
    r.armL.elbow.rotation.x = (-0.28) * (1 - sit) + sElb * sit;
    r.armR.elbow.rotation.x = (-0.28) * (1 - sit) + sElb * sit;
    r.hips.position.y = r.HIPS_Y + wHipsY * walk + sHipsY * sit;
    r.torso.rotation.x = wTorso * walk + sTorso * sit + breathe * 0.3;
    r.head.rotation.y = Math.sin(now * 0.0006 + ch.phase) * 0.07 * (1 - walk);
    r.head.rotation.x = -0.05 * sit;

    ch.tag.position.y = 2.12 + (r.hips.position.y - r.HIPS_Y) * 0.5;
  }

  // ================= ديكور القهوة (اثاث instanced للأداء) =================
  function floorTexture() {
    var c = document.createElement('canvas');
    c.width = c.height = 256;
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#6b4f3a';
    ctx.fillRect(0, 0, 256, 256);
    for (var i = 0; i < 4; i++) {
      for (var j = 0; j < 4; j++) {
        if ((i + j) % 2 === 0) {
          ctx.fillStyle = '#5d4433';
          ctx.fillRect(i * 64, j * 64, 64, 64);
          ctx.strokeStyle = '#7d5b41';
          ctx.lineWidth = 2;
          ctx.strokeRect(i * 64 + 4, j * 64 + 4, 56, 56);
        }
      }
    }
    ctx.strokeStyle = '#8c6d4f';
    ctx.lineWidth = 1.5;
    for (var s = 0; s < 16; s += 4) {
      var cx = (s % 2) * 128 + 64, cy = Math.floor(s / 2) * 64 + 32;
      for (var a = 0; a < 8; a++) {
        var rad = (Math.PI / 4) * a;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(rad) * 26, cy + Math.sin(rad) * 26);
        ctx.stroke();
      }
    }
    var t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(9, 5);
    return t;
  }

  function wallTexture() {
    var c = document.createElement('canvas');
    c.width = c.height = 256;
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#4a3325';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#2f7d6d';
    ctx.fillRect(0, 0, 256, 30);
    ctx.fillStyle = '#a01320';
    ctx.fillRect(0, 30, 256, 10);
    ctx.fillStyle = '#ffca58';
    ctx.fillRect(0, 40, 256, 5);
    for (var i = 0; i < 24; i++) {
      ctx.fillStyle = i % 2 ? '#e8d5b5' : '#2f7d6d';
      ctx.beginPath();
      ctx.arc((i * 11) % 256, 70 + (i % 3) * 55, 6, 0, Math.PI * 2);
      ctx.fill();
    }
    var t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  }

  function addZoneSign(text, color, x, y, z) {
    var c = document.createElement('canvas');
    c.width = 512; c.height = 160;
    var ctx = c.getContext('2d');
    ctx.fillStyle = 'rgba(25,15,10,0.85)';
    var w = Math.min(500, 200 + text.length * 34);
    var x0 = (512 - w) / 2;
    ctx.beginPath();
    var r = 30;
    ctx.moveTo(x0 + r, 16);
    ctx.lineTo(x0 + w - r, 16);
    ctx.quadraticCurveTo(x0 + w, 16, x0 + w, 16 + r);
    ctx.lineTo(x0 + w, 144 - r);
    ctx.quadraticCurveTo(x0 + w, 144, x0 + w - r, 144);
    ctx.lineTo(x0 + r, 144);
    ctx.quadraticCurveTo(x0, 144, x0, 144 - r);
    ctx.lineTo(x0, 16 + r);
    ctx.quadraticCurveTo(x0, 16, x0 + r, 16);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 58px system-ui, Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 256, 84, 480);
    var tex = new THREE.CanvasTexture(c);
    tex.minFilter = THREE.LinearFilter;
    var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
    sp.scale.set(4.4, 1.4, 1);
    sp.position.set(x, y, z);
    scene.add(sp);
  }

  function buildWorld() {
    // ---- الأرضية 55×28 (4x المساحة القديمة 30×17) ----
    var floor = new THREE.Mesh(
      new THREE.PlaneGeometry(55, 28),
      new THREE.MeshLambertMaterial({ map: floorTexture() })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, 3);
    scene.add(floor);

    var doorMat = new THREE.Mesh(
      new THREE.CircleGeometry(2.0, 26),
      new THREE.MeshLambertMaterial({ color: 0x8c2f39 })
    );
    doorMat.rotation.x = -Math.PI / 2;
    doorMat.position.set(0, 0.012, -8.6);
    scene.add(doorMat);

    // ---- الحيوط 4 + باب + شبابك ----
    var wTex = wallTexture();
    var WALL_H = 3.6;
    function wall(w, d, x, z, repeatX) {
      var t = wTex.clone();
      t.needsUpdate = true;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(repeatX, 1);
      var inner = new THREE.MeshLambertMaterial({ map: t });
      var plain = new THREE.MeshLambertMaterial({ color: 0x3a281c });
      var m = new THREE.Mesh(new THREE.BoxGeometry(w, WALL_H, d), [plain, plain, inner, inner, inner, inner]);
      m.position.set(x, WALL_H / 2, z);
      scene.add(m);
    }
    wall(24.5, 0.35, -14.75, -11, 8);   // جنوبي غرب الباب
    wall(24.5, 0.35, 14.75, -11, 8);    // جنوبي شرق الباب
    wall(55, 0.35, 0, 17, 18);          // شمالي
    wall(0.35, 28, -27, 3, 9);          // غربي
    wall(0.35, 28, 27, 3, 9);           // شرقي

    // الباب (مفتوح)
    var lintel = mk('box', '#241b15', 5.4, 0.4, 0.5, 0, 3.2, -11);
    [-2.7, 2.7].forEach(function (dx) {
      mk('box', '#241b15', 0.4, 3.1, 0.5, dx, 1.55, -11);
    });
    [-1, 1].forEach(function (sx) {
      var leaf = mk('box', '#5d3f2b', 2.5, 3.0, 0.12, sx * 1.7, 1.5, -10.55);
      leaf.rotation.y = sx * -0.5;
      var glassp = mk('box', '#bfe3e0', 1.6, 2.0, 0.4, 0, 0.4, 0, leaf);
    });

    // الشبابك
    var glassMat = new THREE.MeshLambertMaterial({ color: 0x9fd4e8, transparent: true, opacity: 0.4 });
    function windowPanel(w, x, z, ry) {
      var p = new THREE.Mesh(new THREE.BoxGeometry(w, 1.4, 0.08), glassMat);
      p.position.set(x, 2.0, z);
      p.rotation.y = ry || 0;
      scene.add(p);
      var f1 = mk('box', '#241b15', w + 0.3, 0.14, 0.12, x, 1.25, z);
      f1.rotation.y = ry || 0;
      var f2 = mk('box', '#241b15', w + 0.3, 0.14, 0.12, x, 2.75, z);
      f2.rotation.y = ry || 0;
    }
    windowPanel(6, -16, -10.95, 0); windowPanel(6, -9, -10.95, 0);
    windowPanel(6, 8, -10.95, 0);   windowPanel(6, 16, -10.95, 0); windowPanel(6, 23.5, -10.95, 0);
    windowPanel(7, -16, 16.95, 0);  windowPanel(7, 0, 16.95, 0);   windowPanel(7, 16, 16.95, 0);
    windowPanel(6, 26.95, -4, Math.PI / 2); windowPanel(6, 26.95, 6, Math.PI / 2);
    windowPanel(6, -26.95, -4, Math.PI / 2);

    // ---- الكونتوار (بار قهوة) ----
    var counter = mk('box', '#33455a', BAR.x2 - BAR.x1, 1.06, 0.75, (BAR.x1 + BAR.x2) / 2, 0.53, -10.05);
    var countertop = mk('box', '#a89a86', BAR.x2 - BAR.x1 + 0.5, 0.08, 1.05, (BAR.x1 + BAR.x2) / 2, 1.10, -10.05);
    mk('box', '#616161', 0.9, 0.75, 0.55, -22.4, 1.52, -10.05);   // ماكينة قهوة
    for (var cu = 0; cu < 7; cu++) {
      var cupG = new THREE.CylinderGeometry(0.07, 0.05, 0.12, 8);
      var cup = new THREE.Mesh(cupG, mat('#e8e2d5'));
      cup.position.set(-20 + cu * 1.9, 1.24, -10.15);
      scene.add(cup);
    }
    addZoneSign('☕ ☕ ☕', '#ffca58', -15, 2.8, -10.8);

    // ---- الطاولات والكراسي (InstancedMesh) ----
    var nT = TABLES.length, nC = nT * 4;
    var topIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.95, 0.95, 0.09, 18), mat('#7a5230'), nT);
    var legIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.09, 0.15, 0.76, 10), mat('#3a2a1e'), nT);
    var rugIM = new THREE.InstancedMesh(new THREE.CircleGeometry(2.15, 26), new THREE.MeshLambertMaterial({ color: 0xffffff }), nT);
    var seatIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.30, 0.32, 0.09, 10), mat('#5d3f2b'), nC);
    var backIM = new THREE.InstancedMesh(new THREE.BoxGeometry(0.56, 0.52, 0.08), mat('#5d3f2b'), nC);
    var chairLegIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.05, 0.06, 0.44, 8), mat('#3a2a1e'), nC);
    var lampIM = new THREE.InstancedMesh(new THREE.SphereGeometry(0.13, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffe2a8 }), nT);
    var cordIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.02, 0.02, 0.5, 5), mat('#1c1512'), nT);
    var shadeIM = new THREE.InstancedMesh(new THREE.ConeGeometry(0.32, 0.22, 10), mat('#8c2f39'), nT);

    var ZONE_RUGS = [
      0xf5c462, 0xf5c462, 0xf5c462, 0xf5c462, 0xf5c462, 0xf5c462, // شطرنج
      0x3c7a5c, 0x3c7a5c, 0x3c7a5c,                               // رامي
      0xa03c46, 0xa03c46, 0xa03c46,                               // شكبة
      0x4a6a9a, 0x4a6a9a, 0x4a6a9a, 0x4a6a9a, 0x7a5a35, 0x7a5a35 // عامة
    ];
    var M = new THREE.Matrix4(), Q = new THREE.Quaternion();
    var E = new THREE.Euler(), V = new THREE.Vector3(), S1 = new THREE.Vector3(1, 1, 1);
    var ci = 0;
    var tmpV = new THREE.Vector3();
    TABLES.forEach(function (t, ti) {
      M.compose(tmpV.set(t[0], 0.78, t[1]), Q.identity(), S1); topIM.setMatrixAt(ti, M);
      M.compose(tmpV.set(t[0], 0.38, t[1]), Q, S1); legIM.setMatrixAt(ti, M);
      Q.setFromEuler(E.set(-Math.PI / 2, 0, 0));
      M.compose(tmpV.set(t[0], 0.015, t[1]), Q, S1); rugIM.setMatrixAt(ti, M);
      rugIM.setColorAt(ti, new THREE.Color(ZONE_RUGS[ti] || 0x8c2f39));
      Q.setFromEuler(E.set(0, 0, 0));
      M.compose(tmpV.set(t[0], 2.62, t[1]), Q, S1); lampIM.setMatrixAt(ti, M);
      M.compose(tmpV.set(t[0], 2.9, t[1]), Q, S1); cordIM.setMatrixAt(ti, M);
      M.compose(tmpV.set(t[0], 2.7, t[1]), Q, S1); shadeIM.setMatrixAt(ti, M);
      OFFS.forEach(function (o) {
        var cx = t[0] + o[0], cz = t[1] + o[1];
        var ang = Math.atan2(t[0] - cx, t[1] - cz);
        Q.setFromEuler(E.set(0, ang, 0));
        M.compose(tmpV.set(cx, 0.47, cz), Q, S1); seatIM.setMatrixAt(ci, M);
        M.compose(tmpV.set(cx - Math.sin(ang) * 0.34, 0.76, cz - Math.cos(ang) * 0.34), Q, S1); backIM.setMatrixAt(ci, M);
        M.compose(tmpV.set(cx, 0.22, cz), Q, S1); chairLegIM.setMatrixAt(ci, M);
        ci++;
      });
    });
    [topIM, legIM, rugIM, seatIM, backIM, chairLegIM, lampIM, cordIM, shadeIM].forEach(function (im) {
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      scene.add(im);
    });

    // ---- كراسي الكونتوار العالية ----
    var nS = STOOL_X.length;
    var stoolBaseIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.20, 0.26, 0.62, 10), mat('#3a2a1e'), nS);
    var stoolCapIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.30, 0.30, 0.10, 10), mat('#8c2f39'), nS);
    STOOL_X.forEach(function (x, i) {
      M.compose(tmpV.set(x, 0.31, STOOL_Z), Q.identity(), S1); stoolBaseIM.setMatrixAt(i, M);
      M.compose(tmpV.set(x, 0.67, STOOL_Z), Q, S1); stoolCapIM.setMatrixAt(i, M);
    });
    stoolBaseIM.instanceMatrix.needsUpdate = true;
    stoolCapIM.instanceMatrix.needsUpdate = true;
    scene.add(stoolBaseIM); scene.add(stoolCapIM);

    // ---- نباتات ----
    var plants = [
      [-25.5, 15.5], [25.5, 15.5], [-25.5, -9.2], [25.5, -9.2], [-3.8, 8.2], [3.8, 8.2],
      [-18, 15.2], [18, 15.2], [24.5, 10.5], [-24.5, 10.5]
    ];
    var potIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.28, 0.36, 0.5, 10), mat('#a05a2a'), plants.length);
    var leafIM = new THREE.InstancedMesh(new THREE.SphereGeometry(0.55, 8, 6), mat('#2f6d3f'), plants.length * 2);
    plants.forEach(function (p, i) {
      M.compose(tmpV.set(p[0], 0.25, p[1]), Q.identity(), S1); potIM.setMatrixAt(i, M);
      M.compose(tmpV.set(p[0], 0.95, p[1]), Q, V.set(1, 1.4, 1)); leafIM.setMatrixAt(i * 2, M);
      M.compose(tmpV.set(p[0], 1.5, p[1]), Q, V.set(0.7, 1.1, 0.7)); leafIM.setMatrixAt(i * 2 + 1, M);
    });
    potIM.instanceMatrix.needsUpdate = true;
    leafIM.instanceMatrix.needsUpdate = true;
    scene.add(potIM); scene.add(leafIM);

    // ---- لوحات المناطق ----
    addZoneSign('♟️ منطقة الشطرنج', '#f5c462', 0, 3.1, 15.4);
    addZoneSign('🎴 منطقة الرامي', '#3c7a5c', 25.2, 3.1, 0);
    addZoneSign('🃏 منطقة الشكبة', '#a03c46', -25.2, 3.1, 0);
    addZoneSign('☕ البلاصة العامة', '#ffca58', 0, 3.1, 5.5);

    // ---- الإضاءة ----
    scene.add(new THREE.HemisphereLight(0xfff2e0, 0x5a4632, 0.95));
    var dir = new THREE.DirectionalLight(0xffe9c9, 0.5);
    dir.position.set(8, 20, 6);
    scene.add(dir);
    [[0, 2.6, 13], [22, 2.6, 0], [-22, 2.6, 0], [0, 2.6, 2]].forEach(function (p) {
      var l = new THREE.PointLight(0xffd28a, 0.4, 22);
      l.position.set(p[0], p[1], p[2]);
      scene.add(l);
    });
  }

  // ================= الإقلاع =================

  function boot(canvas) {
    if (running) return;
    canvasEl = canvas;
    renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: !isTouch, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isTouch ? 1.5 : 2));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.setClearColor(0x1b1412, 1);

    scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x1b1412, 26, 64);

    camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 160);

    buildWorld();

    running = true;
    bindInput();
    var lastT = performance.now();
    function loop(now) {
      if (!running) return;
      rafId = requestAnimationFrame(loop);
      var dt = Math.min(0.06, (now - lastT) / 1000);
      lastT = now;
      step(dt, now);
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

  // ================= الإدخال =================

  function isTyping() {
    var a = document.activeElement;
    return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA');
  }

  function onKeyDown(e) {
    if (isTyping() || uiOpen) return;
    keys[e.key.toLowerCase()] = true;
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].indexOf(e.key.toLowerCase()) >= 0) e.preventDefault();
  }
  function onKeyUp(e) {
    keys[e.key.toLowerCase()] = false;
  }

  function camPtrList() {
    var out = [];
    camPtrs.forEach(function (v) { out.push(v); });
    return out;
  }
  function camPointerDown(e) {
    if (uiOpen) return;
    camPtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (camPtrs.size === 1) {
      dragId = e.pointerId;
      lastX = e.clientX; lastY = e.clientY;
    }
    if (camPtrs.size === 2) {
      var pts = camPtrList();
      pinchD = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
  }
  function camPointerMove(e) {
    if (!camPtrs.has(e.pointerId)) return;
    camPtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (camPtrs.size === 1 && e.pointerId === dragId) {
      var dx = e.clientX - lastX;
      var dy = e.clientY - lastY;
      lastX = e.clientX; lastY = e.clientY;
      cam.yaw -= dx * 0.0105;
      cam.height = U.clamp(cam.height - dy * 0.012, 1.8, 8.5);
    } else if (camPtrs.size >= 2) {
      var pts = camPtrList();
      var d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (pinchD > 0) {
        cam.dist = U.clamp(cam.dist - (d - pinchD) * 0.02, 4.0, 13.0);
      }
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
    cam.dist = U.clamp(cam.dist + e.deltaY * 0.004, 4.0, 13.0);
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
      var dx = e.clientX - cx;
      var dy = e.clientY - cy;
      var len = Math.hypot(dx, dy) || 1;
      if (len > R) { dx = dx / len * R; dy = dy / len * R; }
      knob.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
      joy.active = true;
      joy.vx = dx / R;
      joy.vy = dy / R;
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

  // ================= اللاعبون =================

  function clearPlayers() {
    meshes.forEach(function (m) { if (m.char && m.char.group) scene.remove(m.char.group); });
    meshes.clear();
    if (me && me.char) { scene.remove(me.char.group); }
  }

  function setMe(info) {
    clearPlayers();
    var ch = makeCharacter(info.id, info.name, info.color, true);
    ch.px = 0; ch.pz = 2; ch.pry = 0;
    ch.group.position.set(0, 0, 2);
    scene.add(ch.group);
    me = {
      id: info.id, name: info.name, color: info.color,
      x: 0, z: 2, ry: 0,
      seated: false, chairIdx: -1,
      char: ch, moving: false
    };
  }

  function setMyProfile(name, color) {
    if (!me || !me.char) return;
    me.name = name || me.name;
    me.color = color || me.color;
    var ch = me.char;
    ch.group.remove(ch.tag);
    var t = makeTag(me.name, me.color);
    t.position.y = 2.12;
    ch.group.add(t);
    ch.tag = t;
    ch.rig.shirtMat.color.set(me.color || ch.style.shirt);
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
    if (m) { scene.remove(m.char.group); meshes.delete(id); }
  }

  // ================= الجلوس =================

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
      var p = Net.players.get(pid);
      if (p && pid !== me.id) return null;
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
      me.ry = Math.atan2(0, -10.05 - c.z); // يواجه الكونتوار
    }
    me.char.group.position.set(me.x, 0, me.z);
    me.char.group.rotation.y = me.ry;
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
      me.x = U.clamp(c.x + dx / len * 1.15, BOUND.minX, BOUND.maxX);
      me.z = U.clamp(c.z + dz / len * 1.15, BOUND.minZ, BOUND.maxZ);
    }
    me.char.group.position.set(me.x, 0, me.z);
    resolveCollision(me);
    forceSend();
    if (typeof App !== 'undefined' && App.onSeatedChange) App.onSeatedChange(false);
  }

  // ================= الحركة والتصادم =================

  function collideCircle(cx, cz, r, tx, tz) {
    var x = tx - cx, z = tz - cz;
    var d = Math.hypot(x, z);
    if (d < r) {
      if (d < 0.0001) d = 0.0001;
      return { x: cx + x / d * r, z: cz + z / d * r };
    }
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
      var fix = collideCircle(TABLES[i][0], TABLES[i][1], 1.12 + R, target.x, target.z);
      if (fix) { target.x = fix.x; target.z = fix.z; }
    }
    for (var s = 0; s < STOOL_X.length; s++) {
      var f2 = collideCircle(STOOL_X[s], STOOL_Z, 0.30 + R * 0.6, target.x, target.z);
      if (f2) { target.x = f2.x; target.z = f2.z; }
    }
    var f3 = collideBox(BAR, R, target.x, target.z);
    if (f3) { target.x = f3.x; target.z = f3.z; }
    target.x = U.clamp(target.x, BOUND.minX, BOUND.maxX);
    target.z = U.clamp(target.z, BOUND.minZ, BOUND.maxZ);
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

  function step(dt, now) {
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
        me.char.phase += SPEED * dt * 2.6;
        sendMoveIfChanged(now);
      } else {
        sendMoveIfChanged(now);
      }
    }

    me.char.group.position.x = me.x;
    me.char.group.position.z = me.z;
    me.char.group.rotation.y = me.ry;
    animateChar(me.char, dt, me.moving && !me.seated, me.seated, now);

    // استيفاء وأنيميشن الآخرين — نفس الشكل والحركة في الوقت الحقيقي
    meshes.forEach(function (m, id) {
      var ch = m.char;
      var p = Net.players.get(id);
      if (!p) return;
      var k = Math.min(1, dt * 12);
      var nx = ch.px + (p.x - ch.px) * k;
      var nz = ch.pz + (p.z - ch.pz) * k;
      var movedDist = Math.hypot(nx - ch.lastX, nz - ch.lastZ);
      var moving = movedDist > 0.02;
      ch.lastX = nx; ch.lastZ = nz;
      ch.px = nx; ch.pz = nz;
      if (moving) ch.phase += movedDist * 11;
      ch.seated = !!p.s;
      ch.pry += (p.ry - ch.pry) * k;
      ch.group.position.x = nx;
      ch.group.position.z = nz;
      ch.group.rotation.y = ch.pry;
      animateChar(ch, dt, moving, ch.seated, now);
    });

    // الكاميرا تبع الشخص — من غير ما تقرب برشا ولا تخفيه
    var cx = me.x + Math.sin(cam.yaw) * cam.dist;
    var cz = me.z + Math.cos(cam.yaw) * cam.dist;
    var kx = Math.min(1, dt * 7);
    camera.position.x += (cx - camera.position.x) * kx;
    camera.position.y += (cam.height - camera.position.y) * kx;
    camera.position.z += (cz - camera.position.z) * kx;
    camera.lookAt(me.x, 1.35, me.z);

    if (typeof App !== 'undefined' && App.onCafeTick) App.onCafeTick(dt);
  }

  // ================= للاستعمال برّة =================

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
      if (m) return { x: m.char.px, z: m.char.pz };
      return null;
    },
    seats: CHAIRS,
    tables: TABLES,
    occupiedBy: occupiedBy
  };
})();
