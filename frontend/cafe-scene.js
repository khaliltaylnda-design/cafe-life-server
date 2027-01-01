'use strict';

// frontend/cafe-scene.js — مشهد القهوة 3D بـ Three.js (موجود محليا في vendor/three.min.js)
// الإحداثيات مطابقة للسيرفر (voice.js + server.js):
//   حدود الحركة: x في [-14,14] و z في [-6,9]
//   الطاولات: [-4,-1] [3,-1] [-4,4] [3,4] — الكراسي + 1.7 حول الطاولة
//   كراسي الكاونتر (البار): x=-13.6 و z في [-5.2,-2.6,0,2.6,5.2]
// الجلسة (s=1) ترسل في رسالة move — السيرفر يخصص غرفة الصوت حسب المكان.

var Cafe = (function () {
  var TABLES = [[-4, -1], [3, -1], [-4, 4], [3, 4]];
  var OFFS = [[0, 1.7], [0, -1.7], [1.7, 0], [-1.7, 0]];
  var STOOLS = [-5.2, -2.6, 0, 2.6, 5.2];

  var CHAIRS = [];
  TABLES.forEach(function (t, ti) {
    OFFS.forEach(function (o) {
      CHAIRS.push({ key: t[0] + ',' + t[1], tableIdx: ti, x: t[0] + o[0], z: t[1] + o[1] });
    });
  });
  STOOLS.forEach(function (z) {
    CHAIRS.push({ key: '-15,' + z, tableIdx: -1, x: -13.6, z: z });
  });

  var BOUND = { minX: -13.75, maxX: 13.75, minZ: -5.75, maxZ: 8.75 };
  var SIT_DIST = 1.2;      // مدى الضغط مو "اجلس" (السيرفر يخصّ SNAP=0.8 للكرسي الفعلي)
  var SPEED = 4.6;         // وحدات/ثانية

  var THREE = window.THREE;
  if (!THREE) { console.error('THREE.js مو موجود'); return {}; }

  var renderer, scene, camera, canvasEl;
  var rafId = 0;
  var running = false;
  var uiOpen = false;

  var me = null; // {id,name,color,group,tag,x,z,ry,seated,chairIdx}
  var meshes = new Map(); // id -> {group, tag, px, pz, pry}

  var keys = Object.create(null);
  var joy = { active: false, vx: 0, vy: 0, id: -1 };
  var cam = { yaw: Math.PI * 0.9, dist: 5.4, height: 3.0, dx: 0, dz: 0 };
  var camPtrs = new Map();
  var dragId = -1, lastX = 0, lastY = 0, pinchD = 0;

  var lastSend = 0;
  var lastPos = { x: 0, z: 2, ry: 0, s: 0 };

  // ================= الخلفية والمشهد =================

  function makeTag(name, color) {
    var c = document.createElement('canvas');
    c.width = 512; c.height = 128;
    var ctx = c.getContext('2d');
    ctx.fillStyle = 'rgba(15,10,8,0.72)';
    var w = Math.min(500, 160 + name.length * 22);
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
    var mat = new THREE.SpriteMaterial({ map: tex, transparent: true });
    var sp = new THREE.Sprite(mat);
    sp.scale.set(2.2, 0.55, 1);
    return sp;
  }

  function makeAvatar(name, color, isMe) {
    var g = new THREE.Group();
    var body = new THREE.Mesh(
      new THREE.CylinderGeometry(0.30, 0.34, 0.92, 14),
      new THREE.MeshLambertMaterial({ color: color })
    );
    body.position.y = 0.55;
    g.add(body);
    var head = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 14, 12),
      new THREE.MeshLambertMaterial({ color: '#e8c39e' })
    );
    head.position.y = 1.25;
    g.add(head);
    var tag = makeTag(name, color);
    tag.position.y = 1.85;
    g.add(tag);
    if (isMe) {
      var ring = new THREE.Mesh(
        new THREE.CircleGeometry(0.55, 24),
        new THREE.MeshBasicMaterial({ color: 0xffca58, transparent: true, opacity: 0.45 })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.02;
      g.add(ring);
    }
    return { group: g, tag: tag };
  }

  function addChairMesh(x, z, tableX, tableZ) {
    var g = new THREE.Group();
    var seat = new THREE.Mesh(
      new THREE.CylinderGeometry(0.30, 0.32, 0.09, 12),
      new THREE.MeshLambertMaterial({ color: 0x5d3f2b })
    );
    seat.position.y = 0.47;
    g.add(seat);
    var back = new THREE.Mesh(
      new THREE.BoxGeometry(0.56, 0.52, 0.08),
      new THREE.MeshLambertMaterial({ color: 0x5d3f2b })
    );
    back.position.set(0, 0.75, -0.34);
    g.add(back);
    var leg = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.06, 0.44, 8),
      new THREE.MeshLambertMaterial({ color: 0x3a2a1e })
    );
    leg.position.y = 0.22;
    g.add(leg);
    g.position.set(x, 0, z);
    g.rotation.y = Math.atan2(tableX - x, tableZ - z);
    scene.add(g);
  }

  function buildWorld() {
    // الأرضية
    var floor = new THREE.Mesh(
      new THREE.BoxGeometry(30, 0.2, 17),
      new THREE.MeshLambertMaterial({ color: 0x6b4f3a })
    );
    floor.position.set(0, -0.1, 1.5);
    scene.add(floor);

    // زربية تحت كل طاولة
    var rugColors = [0x8c2f39, 0x27503b, 0x3c5a7a, 0x7a3c5a];
    TABLES.forEach(function (t, i) {
      var rug = new THREE.Mesh(
        new THREE.CircleGeometry(2.1, 26),
        new THREE.MeshLambertMaterial({ color: rugColors[i % rugColors.length] })
      );
      rug.rotation.x = -Math.PI / 2;
      rug.position.set(t[0], 0.01, t[1]);
      scene.add(rug);
    });

    // الحيطان
    var wallMat = new THREE.MeshLambertMaterial({ color: 0x4a3325 });
    function wall(w, h, d, x, y, z) {
      var m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
      m.position.set(x, y, z);
      scene.add(m);
    }
    wall(30, 3, 0.35, 0, 1.5, -6.2);
    wall(30, 3, 0.35, 0, 1.5, 9.2);
    wall(0.35, 3, 16, -14.2, 1.5, 1.5);
    wall(0.35, 3, 16, 14.2, 1.5, 1.5);

    // طاولات + كراسي
    TABLES.forEach(function (t, ti) {
      var top = new THREE.Mesh(
        new THREE.CylinderGeometry(0.95, 0.95, 0.09, 20),
        new THREE.MeshLambertMaterial({ color: 0x7a5230 })
      );
      top.position.set(t[0], 0.78, t[1]);
      scene.add(top);
      var leg = new THREE.Mesh(
        new THREE.CylinderGeometry(0.09, 0.15, 0.76, 10),
        new THREE.MeshLambertMaterial({ color: 0x3a2a1e })
      );
      leg.position.set(t[0], 0.38, t[1]);
      scene.add(leg);
      var lampBall = new THREE.Mesh(
        new THREE.SphereGeometry(0.14, 10, 8),
        new THREE.MeshBasicMaterial({ color: 0xffe2a8 })
      );
      lampBall.position.set(t[0], 2.6, t[1]);
      scene.add(lampBall);
      var lamp = new THREE.PointLight(0xffd28a, 0.55, 7);
      lamp.position.set(t[0], 2.55, t[1]);
      scene.add(lamp);
      OFFS.forEach(function (o) {
        addChairMesh(t[0] + o[0], t[1] + o[1], t[0], t[1]);
      });
    });

    // كاونتر البار في الجهة الغربية + كراسي عالية
    var counter = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 1.1, 11.4),
      new THREE.MeshLambertMaterial({ color: 0x33455a })
    );
    counter.position.set(-14.0, 0.55, 0.5);
    scene.add(counter);
    var counterTop = new THREE.Mesh(
      new THREE.BoxGeometry(0.75, 0.06, 11.6),
      new THREE.MeshLambertMaterial({ color: 0x8c8577 })
    );
    counterTop.position.set(-13.98, 1.13, 0.5);
    scene.add(counterTop);
    STOOLS.forEach(function (z) {
      var base = new THREE.Mesh(
        new THREE.CylinderGeometry(0.20, 0.26, 0.62, 10),
        new THREE.MeshLambertMaterial({ color: 0x3a2a1e })
      );
      base.position.set(-13.6, 0.31, z);
      scene.add(base);
      var cap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.30, 0.30, 0.10, 12),
        new THREE.MeshLambertMaterial({ color: 0x8c2f39 })
      );
      cap.position.set(-13.6, 0.67, z);
      scene.add(cap);
    });

    // إضاءة عامة
    var hemi = new THREE.HemisphereLight(0xfff2e0, 0x5a4632, 0.95);
    scene.add(hemi);
    var dir = new THREE.DirectionalLight(0xffe9c9, 0.45);
    dir.position.set(5, 12, 4);
    scene.add(dir);
  }

  // ================= الإقلاع =================

  function boot(canvas) {
    if (running) return;
    canvasEl = canvas;
    renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.setClearColor(0x1b1412, 1);

    scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x1b1412, 20, 46);

    camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 120);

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
      cam.height = U.clamp(cam.height - dy * 0.012, 1.6, 6.5);
    } else if (camPtrs.size >= 2) {
      var pts = camPtrList();
      var d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (pinchD > 0) {
        cam.dist = U.clamp(cam.dist - (d - pinchD) * 0.02, 3.2, 9.0);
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
    cam.dist = Math.max(3.2, Math.min(9.0, cam.dist + e.deltaY * 0.004));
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
    zone.hidden = false; // يظهر فقط إذا الجهاز فيه touch
    if (!('ontouchstart' in window) && !(navigator.maxTouchPoints > 0)) { zone.hidden = true; return; }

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
    meshes.forEach(function (m) { if (m.group) scene.remove(m.group); });
    meshes.clear();
    if (me) { scene.remove(me.group); me = null; }
  }

  function setMe(info) {
    clearPlayers();
    me = { id: info.id, name: info.name, color: info.color, seated: false, chairIdx: -1, x: 0, z: 2, ry: 0 };
    var av = makeAvatar(info.name, info.color, true);
    me.group = av.group; me.tag = av.tag;
    me.group.position.set(me.x, 0, me.z);
    scene.add(me.group);
  }

  function setMyProfile(name, color) {
    if (!me) return;
    me.name = name || me.name;
    me.color = color || me.color;
    me.group.remove(me.tag);
    var t = makeTag(name, color);
    t.position.y = 1.85;
    me.group.add(t);
    me.tag = t;
    me.group.children[0] && (me.group.children[0].material.color.set(color));
  }

  function addPlayer(p) {
    if (me && p.id === me.id) return;
    if (meshes.has(p.id)) return;
    var av = makeAvatar(p.name || 'Player', p.color || '#e74c3c', false);
    av.group.position.set(p.x || 0, 0, p.z || 2);
    av.group.rotation.y = p.ry || 0;
    scene.add(av.group);
    meshes.set(p.id, { group: av.group, tag: av.tag, px: p.x || 0, pz: p.z || 2, pry: p.ry || 0 });
  }

  function removePlayer(id) {
    var m = meshes.get(id);
    if (m) { scene.remove(m.group); meshes.delete(id); }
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
    // id الكرسي -> لاعب (من حالة اللاعبين: s=1 و المكان = كرسي)
    var occ = new Map();
    Net.players.forEach(function (p) {
      if (!p.s) return;
      var ci = chairIdxNear(p.x, p.z, 0.5);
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
      var pid = occ.get(ci); var p = Net.players.get(pid);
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
      me.ry = Math.atan2(-13.6 - me.x, 0.2); // يواجه الكاونتر
    }
    me.group.position.set(me.x, 0, me.z);
    me.group.rotation.y = me.ry;
    forceSend();
    if (typeof App !== 'undefined' && App.onSeatedChange) App.onSeatedChange(true);
    return true;
  }

  function stand() {
    if (!me || !me.seated) return;
    var c = CHAIRS[me.chairIdx];
    me.seated = false;
    var chairIdx = me.chairIdx;
    me.chairIdx = -1;
    // نزيد خطوة برا الكرسي باش ما يرجعش يلتصق
    var dx = 0, dz = 0;
    if (c) {
      if (c.tableIdx >= 0) {
        var t = TABLES[c.tableIdx];
        dx = c.x - t[0]; dz = c.z - t[1];
      } else { dx = 1; dz = 0; }
      var len = Math.hypot(dx, dz) || 1;
      me.x = U.clamp(c.x + dx / len * 1.1, BOUND.minX, BOUND.maxX);
      me.z = U.clamp(c.z + dz / len * 1.1, BOUND.minZ, BOUND.maxZ);
    }
    me.group.position.set(me.x, 0, me.z);
    resolveCollision(me);
    forceSend();
    if (typeof App !== 'undefined' && App.onSeatedChange) App.onSeatedChange(false);
  }

  // ================= الحركة والتصادم =================

  function collide(cx, cz, r) {
    var x = cx - (me ? me.x : 0), z = cz - (me ? me.z : 0);
    if (!me) return null;
    var d = Math.hypot(x, z);
    if (d < r) {
      if (d < 0.0001) d = 0.0001;
      return { x: cx + x / d * r, z: cz + z / d * r };
    }
    return null;
  }

  function resolveCollision(target) {
    // طاولات
    for (var i = 0; i < TABLES.length; i++) {
      var fix = collide(TABLES[i][0], TABLES[i][1], 1.16);
      if (fix) { target.x = fix.x; target.z = fix.z; }
    }
    // كراسي العالي (كاونتر)
    for (var s = 0; s < STOOLS.length; s++) {
      var f2 = collide(-13.6, STOOLS[s], 0.46);
      if (f2) { target.x = f2.x; target.z = f2.z; }
    }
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
    sendMoveIfChanged(4000000000); // قيمة كبيرة باش يبعث فوراً
    lastSend = performance.now();
  }

  function step(dt, now) {
    if (!me) return;

    if (!me.seated && !uiOpen) {
      var d = inputDir();
      if (d.x !== 0 || d.z !== 0) {
        var fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw); // قدّام (بعيد على الكاميرا)
        var rx = Math.cos(cam.yaw), rz = -Math.sin(cam.yaw);   // يمين
        var wx = fx * d.z + rx * d.x;
        var wz = fz * d.z + rz * d.x;
        me.x += wx * SPEED * dt;
        me.z += wz * SPEED * dt;
        resolveCollision(me);
        me.ry = Math.atan2(wx, wz);
        sendMoveIfChanged(now);
      } else {
        sendMoveIfChanged(now);
      }
    }
    me.group.position.x = me.x;
    me.group.position.z = me.z;
    me.group.rotation.y = me.ry;

    // استيفاء اللاعبين الآخرين
    meshes.forEach(function (m, id) {
      var p = Net.players.get(id);
      if (p) {
        var k = Math.min(1, dt * 12);
        m.px += (p.x - m.px) * k;
        m.pz += (p.z - m.pz) * k;
        var dr = p.ry - m.pry;
        m.pry += dr * k;
        m.group.position.x = m.px;
        m.group.position.z = m.pz;
        m.group.rotation.y = m.pry;
      }
    });

    // الكاميرا تتبع
    var cx = me.x + Math.sin(cam.yaw) * cam.dist;
    var cz = me.z + Math.cos(cam.yaw) * cam.dist;
    var kx = Math.min(1, dt * 7);
    camera.position.x += (cx - camera.position.x) * kx;
    camera.position.y += (cam.height - camera.position.y) * kx;
    camera.position.z += (cz - camera.position.z) * kx;
    camera.lookAt(me.x, 1.15, me.z);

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
      if (m) return { x: m.px, z: m.pz };
      return null;
    },
    seats: CHAIRS,
    tables: TABLES,
    occupiedBy: occupiedBy
  };
})();
