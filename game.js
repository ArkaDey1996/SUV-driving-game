/* Drive SUV – browser version. Re-implements the Blender game in three.js (Z is up). */
(function () {
'use strict';
const WD = window.WORLD, T = THREE;
const $ = id => document.getElementById(id);
const IS_TOUCH = (window.matchMedia && matchMedia('(pointer:coarse)').matches) || /[?&]touch=1/.test(location.search);
if (IS_TOUCH) document.body.classList.add('touch');
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = a => a[(Math.random() * a.length) | 0];
const wrapd = (d, L) => { d %= L; if (d > L / 2) d -= L; else if (d < -L / 2) d += L; return d; };
const sstep = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };

/* ------------------------------------------------------------------ decode */
function b64(s) { const bin = atob(s), n = bin.length, u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = bin.charCodeAt(i); return u; }
const geoCache = new Map();
function mkGeo(pos, nrm) {
  let g = geoCache.get(pos); if (g) return g;
  const pu = b64(pos), nu = b64(nrm);
  g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(new Float32Array(pu.buffer, 0, pu.length >> 2), 3));
  g.setAttribute('normal', new T.BufferAttribute(new Int8Array(nu.buffer, 0, nu.length), 3, true));
  g.computeBoundingSphere();
  geoCache.set(pos, g); return g;
}

/* --------------------------------------------------------------- materials */
const ROLE = {};
const VEH = /^(T_|E_|Paint_|Gloss_|Matte_|Silver|Headlamp|Glass|Ind_|Reverse|Roof_|TailLamp|Tyre|Bar_|C_)/;
const PAINT = /^(T_Paint_|Paint_|E_(White|Red|Yellow|Navy|Stripe))/;
const MAT = WD.mats.map((m, i) => {
  const glass = m.n === 'Glass' || m.n === 'T_Glass';
  const col = new T.Color(m.c[0], m.c[1], m.c[2]);
  let mt;
  if (glass) {
    mt = new T.MeshPhysicalMaterial({ color: col, roughness: 0.03, metalness: 0.0, transparent: true, opacity: 0.34, depthWrite: false, envMapIntensity: 1.8, clearcoat: 1, clearcoatRoughness: 0.02 });
  } else if (PAINT.test(m.n)) {
    mt = new T.MeshPhysicalMaterial({ color: col, roughness: 0.34, metalness: 0.55, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.1 });
  } else if (VEH.test(m.n)) {
    const chrome = /^(Silver|T_Silver|C_Trim|C_Mirror|T_Silver)/.test(m.n);
    mt = new T.MeshStandardMaterial({ color: col, roughness: clamp(chrome ? 0.22 : m.r, 0.12, 1), metalness: chrome ? 0.9 : Math.min(m.m, 0.5), envMapIntensity: chrome ? 1.2 : 0.7 });
  } else {
    mt = new T.MeshStandardMaterial({ color: col, roughness: clamp(m.r, 0.15, 1), metalness: Math.min(m.m, 0.35), envMapIntensity: 0.3 });
  }
  mt.userData.veh = VEH.test(m.n) || glass; mt.userData.asphalt = m.n === 'Black_Asphalt';
  const n = m.n;
  if (n === 'T_HeadLamp') ROLE.head = mt;
  else if (n === 'T_TailLamp') ROLE.tail = mt;
  else if (n === 'Window_Lit' || n === 'R_2') (ROLE.win = ROLE.win || []).push(mt);
  else if (n === 'Bar_Blue') ROLE.barB = mt;
  else if (n === 'Bar_Red') ROLE.barR = mt;
  else if (n === 'Bar_Blue_P') ROLE.pbarB = mt;
  else if (n === 'Bar_Red_P') ROLE.pbarR = mt;
  else if (n === 'Ind_Left') ROLE.indL = mt;
  else if (n === 'Ind_Right') ROLE.indR = mt;
  else if (n === 'TailLamp') ROLE.ptail = mt;
  else if (n === 'ReverseLamp') ROLE.rev = mt;
  else if (n === 'Headlamp') ROLE.phead = mt;
  else if (m.es > 0) { mt.emissive = new T.Color(m.c[0], m.c[1], m.c[2]); mt.emissiveIntensity = Math.min(m.es, 2) * 0.35; }
  if (ROLE.indL === mt || ROLE.indR === mt) { mt.emissive = new T.Color(1, 0.32, 0); mt.emissiveIntensity = 0; }
  return mt;
});
function setEm(mt, r, g, b, k) { if (!mt) return; if (!mt.emissive) mt.emissive = new T.Color(); mt.emissive.setRGB(r, g, b); mt.emissiveIntensity = k; }
for (const mt of [ROLE.barB, ROLE.barR, ROLE.pbarB, ROLE.pbarR]) if (mt) setEm(mt, mt.color.r, mt.color.g, mt.color.b, 0);
setEm(ROLE.ptail, 1, 0, 0, 0.15); setEm(ROLE.rev, 1, 1, 1, 0); setEm(ROLE.phead, 1, 1, 0.9, 0);

/* --------------------------------------------------------------------- road */
const Road = (() => {
  const P = WD.road, n = P.length, X = new Float64Array(n), Y = new Float64Array(n), cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) { X[i] = P[i][0]; Y[i] = P[i][1]; }
  for (let i = 0; i < n; i++) cum[i + 1] = cum[i] + Math.hypot(X[(i + 1) % n] - X[i], Y[(i + 1) % n] - Y[i]);
  const L = cum[n], TX = new Float64Array(n), TY = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i + n - 1) % n, b = (i + 1) % n; let dx = X[b] - X[a], dy = Y[b] - Y[a]; const l = Math.hypot(dx, dy) || 1;
    TX[i] = dx / l; TY[i] = dy / l;
  }
  const o = { x: 0, y: 0, tx: 1, ty: 0 };
  function at(s, out) {
    out = out || o; s = ((s % L) + L) % L; let lo = 0, hi = n;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
    const i = lo, j = (i + 1) % n, u = (s - cum[i]) / ((cum[i + 1] - cum[i]) || 1e-6);
    out.x = X[i] + (X[j] - X[i]) * u; out.y = Y[i] + (Y[j] - Y[i]) * u;
    let tx = TX[i] + (TX[j] - TX[i]) * u, ty = TY[i] + (TY[j] - TY[i]) * u; const l = Math.hypot(tx, ty) || 1;
    out.tx = tx / l; out.ty = ty / l; return out;
  }
  function place(s, lat, out) { out = out || {}; at(s, o); out.x = o.x - o.ty * lat; out.y = o.y + o.tx * lat; out.tx = o.tx; out.ty = o.ty; return out; }
  function project(x, y, hint, out) {
    out = out || {}; let best = 1e18, bi = 0;
    const scan = i => { const dx = x - X[i], dy = y - Y[i], d = dx * dx + dy * dy; if (d < best) { best = d; bi = i; } };
    if (hint == null || hint < 0) { for (let i = 0; i < n; i++) scan(i); }
    else { for (let k = -60; k <= 60; k++) scan((hint + k + n) % n); if (best > 400) { best = 1e18; for (let i = 0; i < n; i++) scan(i); } }
    const rx = x - X[bi], ry = y - Y[bi];
    out.s = (cum[bi] + rx * TX[bi] + ry * TY[bi] + L) % L; out.lat = TX[bi] * ry - TY[bi] * rx; out.i = bi; return out;
  }
  const a0 = {}, a1 = {};
  function straight(s, d, dist) {
    const t0 = at(s, a0); const tx = t0.tx, ty = t0.ty;
    for (let k = 8; k <= dist; k += 8) { const t1 = at(s + d * k, a1); if (Math.acos(clamp(tx * t1.tx + ty * t1.ty, -1, 1)) > 0.16) return false; }
    return true;
  }
  return { L, n, X, Y, at, place, project, straight };
})();
const RL = Road.L;
// footpath lateral offset from the lamp positions
const FP = (() => {
  const a = []; for (let i = 0; i + 2 < WD.lamps.length; i += 3) a.push(Math.abs(Road.project(WD.lamps[i], WD.lamps[i + 1]).lat));
  a.sort((x, y) => x - y); const m = a.length ? a[a.length >> 1] : 6; return clamp(m - 0.9, 4.2, 8);
})();

/* -------------------------------------------------------------- three setup */
const canvas = $('c');
const renderer = new T.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.outputEncoding = T.sRGBEncoding;
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, IS_TOUCH ? 1.25 : 1.5));
const scene = new T.Scene();
scene.fog = new T.Fog(0x9fc4e8, 60, 320);
scene.background = new T.Color(0x9fc4e8);
const camera = new T.PerspectiveCamera(65, 1, 0.15, 450); camera.up.set(0, 0, 1);
const hemi = new T.HemisphereLight(0xcfe3ff, 0x4a4338, 0.7); scene.add(hemi);
const sun = new T.DirectionalLight(0xfff1d8, 1.2); scene.add(sun, sun.target);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap;
sun.castShadow = false; sun.shadow.mapSize.set(IS_TOUCH ? 1024 : 2048, IS_TOUCH ? 1024 : 2048);
{ const sc = sun.shadow.camera; sc.left = -50; sc.right = 50; sc.top = 50; sc.bottom = -50; sc.near = 10; sc.far = 520; sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.05; }
// procedural sky environment for reflections on paint and glass
{
  const pm = new T.PMREMGenerator(renderer), es = new T.Scene();
  const sg = new T.SphereGeometry(50, 32, 16), pos = sg.attributes.position, cols = new Float32Array(pos.count * 3), cTop = new T.Color(0x5f97dc), cHor = new T.Color(0xe4edf8), cBot = new T.Color(0x4d5249), tc = new T.Color();
  for (let i = 0; i < pos.count; i++) { const z = pos.getY(i) / 50; tc.copy(z > 0 ? cHor.clone().lerp(cTop, Math.pow(z, 0.6)) : cHor.clone().lerp(cBot, Math.min(1, -z * 3))); cols.set([tc.r, tc.g, tc.b], i * 3); }
  sg.setAttribute('color', new T.BufferAttribute(cols, 3));
  es.add(new T.Mesh(sg, new T.MeshBasicMaterial({ vertexColors: true, side: T.BackSide })));
  const sd = new T.Mesh(new T.SphereGeometry(5, 12, 8), new T.MeshBasicMaterial({ color: new T.Color(6, 5.4, 4.2) })); sd.position.set(25, 20, 30); es.add(sd);
  scene.environment = pm.fromScene(es, 0.03).texture; pm.dispose();
}

for (const e of WD.static) {
  const m = new T.Mesh(mkGeo(e[3], e[4]), MAT[e[2]]);
  m.matrixAutoUpdate = false; m.receiveShadow = true; m.castShadow = MAT[e[2]].userData.asphalt ? false : true; scene.add(m);
}
function meshes(list, parent) { for (const e of list) { const m = new T.Mesh(mkGeo(e[1], e[2]), MAT[e[0]]); m.castShadow = !MAT[e[0]].transparent; m.receiveShadow = true; parent.add(m); } return parent; }

/* -------------------------------------------------------------------- audio */
const Snd = (() => {
  let ac = null, eng, engG, hornG, sirG, sirO, sirL, sirLG, rainG;
  function init() {
    if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
    try {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      const master = ac.createGain(); master.gain.value = 0.6; master.connect(ac.destination);
      eng = ac.createOscillator(); eng.type = 'sawtooth'; const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
      engG = ac.createGain(); engG.gain.value = 0; eng.connect(lp); lp.connect(engG); engG.connect(master); eng.start();
      hornG = ac.createGain(); hornG.gain.value = 0; hornG.connect(master);
      for (const f of [420, 525]) { const o = ac.createOscillator(); o.type = 'square'; o.frequency.value = f; const g = ac.createGain(); g.gain.value = 0.25; o.connect(g); g.connect(hornG); o.start(); }
      sirO = ac.createOscillator(); sirO.type = 'sawtooth'; sirG = ac.createGain(); sirG.gain.value = 0;
      sirL = ac.createOscillator(); sirL.frequency.value = 0.9; sirLG = ac.createGain(); sirLG.gain.value = 260; sirL.connect(sirLG); sirLG.connect(sirO.frequency);
      sirO.frequency.value = 850; sirO.connect(sirG); sirG.connect(master); sirO.start(); sirL.start();
      const nb = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate), d = nb.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      const ns = ac.createBufferSource(); ns.buffer = nb; ns.loop = true; const hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1500;
      rainG = ac.createGain(); rainG.gain.value = 0; ns.connect(hp); hp.connect(rainG); rainG.connect(master); ns.start();
      Snd.noise = nb; Snd.master = master;
    } catch (e) { ac = null; }
  }
  const api = {
    init,
    update(on, speed, thr, horn, siren, sirenFast, rain) {
      if (!ac) return; const t = ac.currentTime;
      eng.frequency.setTargetAtTime(38 + speed * 3.2 + thr * 14, t, 0.08);
      engG.gain.setTargetAtTime(on ? 0.07 + thr * 0.06 : 0, t, 0.1);
      hornG.gain.setTargetAtTime(horn ? 0.35 : 0, t, 0.02);
      sirG.gain.setTargetAtTime(siren * 0.16, t, 0.1); sirL.frequency.setTargetAtTime(sirenFast ? 2.4 : 0.9, t, 0.2);
      rainG.gain.setTargetAtTime(rain * 0.05, t, 0.5);
    },
    crash(k) {
      if (!ac) return; const t = ac.currentTime, s = ac.createBufferSource(); s.buffer = Snd.noise; const g = ac.createGain();
      g.gain.setValueAtTime(clamp(k, 0.15, 1) * 0.8, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.5); s.connect(g); g.connect(Snd.master); s.start(t, 0, 0.55);
    },
    honk(kind, dist) {
      if (!ac) return; const v = Math.pow(clamp(1 - dist / 90, 0, 1), 1.5) * 0.28; if (v < 0.01) return;
      const f = { bus: [235, 300], truck: [250, 320], bike: [760, 960], auto: [620, 780], car: [420, 520] }[kind] || [420, 520], t = ac.currentTime, g = ac.createGain();
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v, t + 0.03); g.gain.setValueAtTime(v, t + 0.38); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45); g.connect(Snd.master);
      for (const fr of f) { const o = ac.createOscillator(); o.type = 'square'; o.frequency.value = fr; const og = ac.createGain(); og.gain.value = 0.5; o.connect(og); og.connect(g); o.start(t); o.stop(t + 0.5); }
    },
    beep(f) {
      if (!ac) return; const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = f || 900; o.type = 'sine';
      g.gain.setValueAtTime(0.15, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2); o.connect(g); g.connect(Snd.master); o.start(t); o.stop(t + 0.22);
    },
    tick() { api.beep(1500); },
    suspend() { if (ac) ac.suspend(); }, resume() { if (ac) ac.resume(); }
  };
  return api;
})();

/* ------------------------------------------------------------------ HUD/ui */
const UI = {
  toast(txt, cls) {
    const d = document.createElement('div'); d.className = 'toast ' + (cls || ''); d.textContent = txt; $('toasts').appendChild(d);
    setTimeout(() => d.classList.add('out'), 3200); setTimeout(() => d.remove(), 3800);
    while ($('toasts').children.length > 6) $('toasts').firstChild.remove();
  }
};
const Score = { pts: 1000, lap: 0, clean: true };
function addPts(n, why, cls) {
  Score.pts += n; if (why) UI.toast((n >= 0 ? '+' : '') + Math.round(n) + '  ' + why, cls || (n >= 0 ? 'good' : 'bad'));
}
function penalty(n, why) { Score.clean = false; addPts(-Math.round(n), why, 'bad'); }

/* ------------------------------------------------------------------ player */
const SP = { MAX_FWD: 28, ACCEL: 7, BRAKE: 14, ROLL: 0.7, AERO: 0.0045, WB: 2.76, L: 4.6, W: 1.95, MASS: 1800 };
const P = {
  x: 0, y: 0, h: 0, v: 0, steer: 0, damage: 0, fuel: 65, engine: false, hb: true, lights: false, ind: 0, wipers: false, horn: false,
  s: 0, lat: 0, idx: -1, thr: 0, brk: false, pitch: 0, roll: 0, wheelRot: 0, garageT: 0, rescued: 0, dead: false
};
const blobs = [];
const blobTex = (() => { const cv = document.createElement('canvas'); cv.width = cv.height = 64; const x = cv.getContext('2d'), g = x.createRadialGradient(32, 32, 4, 32, 32, 32); g.addColorStop(0, 'rgba(0,0,0,0.55)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); return new T.CanvasTexture(cv); })();
function addBlob(parent, L, W) { const m = new T.Mesh(new T.PlaneGeometry(L * 1.25, W * 1.5), new T.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, fog: true })); m.position.z = 0.04; m.renderOrder = 1; parent.add(m); blobs.push(m); return m; }
const carRoot = new T.Group(); scene.add(carRoot); addBlob(carRoot, 4.6, 1.95);
const body = new T.Group(); carRoot.add(body);
meshes(WD.car, body); const cabinG = new T.Group(); body.add(cabinG); meshes(WD.cabin, cabinG);
const stG = new T.Group(); stG.position.set(...WD.column[0]); stG.rotation.y = WD.column[1]; body.add(stG);
const stR = new T.Group(); stG.add(stR); meshes(WD.steering, stR);
const wiperG = new T.Group(); body.add(wiperG);
const wipers = [];
{
  // windscreen plane measured from the model: base (x 1.03, z 1.14) -> top (x 0.33, z 1.64)
  const ex = new T.Vector3(0, 1, 0), eu = new T.Vector3(-0.814, 0, 0.581), en = new T.Vector3(0.581, 0, 0.814);
  const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(ex, eu, en));
  const wm = new T.MeshStandardMaterial({ color: 0x0b0b0b, roughness: 0.5, metalness: 0.2 });
  for (const y0 of [-0.5, 0.1]) {
    const g = new T.Group(); g.quaternion.copy(q); g.position.set(0.99 + en.x * 0.025, y0, 1.15 + en.z * 0.025); wiperG.add(g);
    const piv = new T.Group(); g.add(piv);
    const arm = new T.Mesh(new T.BoxGeometry(0.6, 0.014, 0.012), wm); arm.position.x = 0.3; piv.add(arm);
    const blade = new T.Mesh(new T.BoxGeometry(0.46, 0.026, 0.01), wm); blade.position.set(0.36, 0.01, 0); piv.add(blade);
    wipers.push(piv);
  }
  wiperG.visible = false;
}
const wheelObjs = WD.wheels.map(w => {
  const g = new T.Group(); g.position.set(...w.pos); const r = new T.Group(); g.add(r); meshes(w.geo, r); carRoot.add(g); return { g, r, front: w.front };
});
const headSpot = new T.SpotLight(0xfff0cc, 0, 70, 0.6, 0.5, 1.2); headSpot.position.set(2.0, 0, 0.8); body.add(headSpot);
const headT = new T.Object3D(); headT.position.set(14, 0, 0.2); body.add(headT); headSpot.target = headT;

function placePlayer(s, lat, forward) {
  const q = Road.place(s, lat); P.x = q.x; P.y = q.y; P.h = Math.atan2(q.ty, q.tx) + (forward ? 0 : Math.PI); P.v = 0; P.steer = 0;
  Road.project(P.x, P.y, -1, P); // s, lat, idx
}
placePlayer(20, 1.75, true);

/* ------------------------------------------------------------ OBB collisions */
function obb(x, y, h, L, W) { return { x, y, c: Math.cos(h), s: Math.sin(h), hl: L / 2, hw: W / 2 }; }
function sat(A, B) {
  const dx = A.x - B.x, dy = A.y - B.y; let best = 1e9, bx = 0, by = 0;
  for (let k = 0; k < 4; k++) {
    let ax, ay; if (k === 0) { ax = A.c; ay = A.s; } else if (k === 1) { ax = -A.s; ay = A.c; } else if (k === 2) { ax = B.c; ay = B.s; } else { ax = -B.s; ay = B.c; }
    const ra = A.hl * Math.abs(ax * A.c + ay * A.s) + A.hw * Math.abs(-ax * A.s + ay * A.c);
    const rb = B.hl * Math.abs(ax * B.c + ay * B.s) + B.hw * Math.abs(-ax * B.s + ay * B.c);
    const dist = dx * ax + dy * ay, ov = ra + rb - Math.abs(dist);
    if (ov <= 0) return null;
    if (ov < best) { best = ov; if (dist >= 0) { bx = ax; by = ay; } else { bx = -ax; by = -ay; } }
  }
  return { d: best, nx: bx, ny: by };
}
const SOLIDS = WD.solids.map(s => ({ x: s[0], y: s[1], b: obb(s[0], s[1], s[2], s[3], s[4]) }));

/* ------------------------------------------------------------------ debris */
const debris = [];
{
  const g = new T.BoxGeometry(1, 1, 1), cols = [0x330000, 0x111111, 0x777777, 0x550a0a];
  for (let i = 0; i < 60; i++) {
    const m = new T.Mesh(g, new T.MeshStandardMaterial({ color: cols[i % 4], roughness: 0.6 })); m.visible = false; scene.add(m);
    debris.push({ m, vx: 0, vy: 0, vz: 0, life: 0, rx: 0, ry: 0 });
  }
}
let debrisI = 0;
function spawnDebris(x, y, vx, vy, n) {
  for (let i = 0; i < n; i++) {
    const d = debris[debrisI++ % debris.length]; d.life = rnd(2, 4); const sz = rnd(0.08, 0.3);
    d.m.scale.set(sz * rnd(0.6, 2), sz, sz * 0.5); d.m.position.set(x + rnd(-0.5, 0.5), y + rnd(-0.5, 0.5), rnd(0.3, 0.9));
    d.vx = vx * 0.4 + rnd(-4, 4); d.vy = vy * 0.4 + rnd(-4, 4); d.vz = rnd(2, 6); d.rx = rnd(-6, 6); d.ry = rnd(-6, 6); d.m.visible = true;
  }
}
function updDebris(dt) {
  for (const d of debris) {
    if (d.life <= 0) continue; d.life -= dt; const p = d.m.position;
    d.vz -= 12 * dt; p.x += d.vx * dt; p.y += d.vy * dt; p.z += d.vz * dt;
    if (p.z < d.m.scale.z * 0.5) { p.z = d.m.scale.z * 0.5; d.vz *= -0.3; d.vx *= 0.6; d.vy *= 0.6; d.rx *= 0.5; d.ry *= 0.5; }
    d.m.rotation.x += d.rx * dt; d.m.rotation.y += d.ry * dt; if (d.life <= 0) d.m.visible = false;
  }
}

/* ---------------------------------------------------------------- props */
const props = WD.props.map(p => {
  const outer = new T.Group(); outer.position.set(p.loc[0], p.loc[1], p.loc[2]); outer.rotation.z = p.h; scene.add(outer);
  const inner = new T.Group(); inner.position.set(...p.pivot); outer.add(inner);
  const mg = new T.Group(); mg.position.set(-p.pivot[0], -p.pivot[1], -p.pivot[2]); inner.add(mg); meshes(p.geo, mg);
  const c = Math.cos(p.h), s = Math.sin(p.h);
  const cx = p.loc[0] + c * p.pivot[0] - s * p.pivot[1], cy = p.loc[1] + s * p.pivot[0] + c * p.pivot[1];
  return { kind: p.kind, outer, inner, cx, cy, r: p.kind === 'tree' ? 0.55 : p.kind === 'lamp' ? 0.25 : 0.3, h: p.h, state: 0, ang: 0, tgt: 0, dir: 1, restore: 0 };
});
function knockProp(pr, away) { // away = unit vector from car to prop
  if (pr.state === 1) return false;
  const c = Math.cos(pr.h), s = Math.sin(pr.h), lx = away[0] * c + away[1] * s;
  pr.dir = lx >= 0 ? 1 : -1; pr.tgt = pr.kind === 'tree' ? 0.18 : 1.47; pr.state = 1; pr.restore = pr.kind === 'tree' ? 90 : 60; return pr.kind !== 'tree';
}
function updProps(dt) {
  for (const pr of props) {
    if (pr.state === 0) continue;
    pr.ang += (pr.tgt - pr.ang) * Math.min(1, dt * (pr.kind === 'tree' ? 5 : 3.2));
    pr.inner.rotation.y = pr.ang * pr.dir;
    pr.restore -= dt;
    if (pr.restore <= 0 && Math.hypot(P.x - pr.cx, P.y - pr.cy) > 50) { pr.state = 0; pr.ang = 0; pr.inner.rotation.y = 0; }
  }
}

/* ---------------------------------------------------------- traffic setup */
const KINDS = {
  auto:      { m: 600,  v: [7, 9] }, bike: { m: 220, v: [9, 12] }, car: { m: 1300, v: [11, 17] }, bus: { m: 9000, v: [9, 10.5] },
  truck:     { m: 7000, v: [8, 10] }, police: { m: 1700, v: [13.5, 13.5] }, ambulance: { m: 3500, v: [23, 23] }, firetruck: { m: 9000, v: [20, 20] }
};
const cars = [];
let carsGroupInit = 0;
const EMG = k => k === 'ambulance' || k === 'firetruck';
WD.traffic.forEach((def, i) => {
  const g = new T.Group(); g.rotation.order = 'ZYX'; meshes(def.geo, g); scene.add(g); addBlob(g, def.len, def.wid);
  const c = {
    i, kind: def.kind, d: def.dir, L: def.len, W: def.wid, g, mode: 'drive', s: 0, lat: def.dir * 1.75, latT: def.dir * 1.75, v: 0, vdes: rnd(...KINDS[def.kind].v),
    x: 0, y: 0, h: 0, vx: 0, vy: 0, w: 0, wait: 0, t: 0, over: 0, target: null, yield: false, yieldT: 0, fuel: rnd(30, 100), served: {}, dwell: 0, onbus: [],
    psi: 0, yawRate: 0, ax: 0, ahead: null, mass: KINDS[def.kind].m, emerg: EMG(def.kind), run: 0, stopAt: null, hx: 1, hy: 0, lr: 0, tilt: 0, ref: null
  };
  c.ref = c; cars.push(c);
});
// spread vehicles along the road
{
  const dirs = { 1: cars.filter(c => c.d === 1 && !c.emerg), '-1': cars.filter(c => c.d === -1 && !c.emerg) };
  for (const k of ['1', '-1']) {
    const list = dirs[k], n = list.length;
    list.forEach((c, j) => { c.s = (60 + (j + Math.random() * 0.6) * (RL - 120) / n + (k === '1' ? 0 : 25)) % RL; c.v = c.vdes * 0.7; });
  }
}
function parkEmergency(c, first) {
  c.mode = 'idle'; c.wait = first ? rnd(25, 60) : rnd(100, 180); c.g.visible = false; c.v = 0; c.s = 0; c.x = 3000; c.y = 3000; c.yield = false; c.latT = c.lat = c.d * 1.75;
}
cars.filter(c => c.emerg).forEach(c => parkEmergency(c, true));
const policeCars = cars.filter(c => c.kind === 'police');
const buses = cars.filter(c => c.kind === 'bus');

/* ------------------------------------------------------------- obstacles */
let OB = [];
function buildOB() {
  OB.length = 0;
  for (const c of cars) {
    if (c.mode === 'idle') continue;
    if (c.mode === 'wreck') { const q = Road.project(c.x, c.y, -1); OB.push({ ref: c, s: q.s, lat: q.lat, vs: 0, L: c.L, W: c.W, wreck: true }); continue; }
    OB.push({ ref: c, s: c.s, lat: c.lat, latT: c.latT, vs: c.v * c.d, L: c.L, W: c.W, yielding: c.yield, car: true });
  }
  const sd = Math.sign(Math.cos(P.h) * Road.at(P.s).tx + Math.sin(P.h) * Road.at(P.s).ty) || 1;
  OB.push({ ref: P, s: P.s, lat: P.lat, vs: P.v * sd, L: SP.L, W: SP.W, player: true });
  for (const g of groups) for (const w of g.members) if (w.down <= 0 && g.state === 'cross') OB.push({ ref: w, s: g.s, lat: g.lat, vs: 0, L: 0.7, W: 0.7, ped: true });
}

/* ------------------------------------------------------------------- IDM */
function idm(c, lead, gap, dv, v0) {
  const a = 1.6, b = 2.2, s0 = 2, Tt = 1.2; let acc = a * (1 - Math.pow(Math.max(c.v, 0) / v0, 4));
  if (lead) { const sx = s0 + Math.max(0, c.v * Tt + c.v * dv / (2 * Math.sqrt(a * b))); acc = a * (1 - Math.pow(Math.max(c.v, 0) / v0, 4) - Math.pow(sx / Math.max(gap, 0.1), 2)); }
  return clamp(acc, -9, a);
}
function conflict(c, lane, tm, tol) { // would the lane be blocked during tm seconds?
  for (const o of OB) {
    if (o.ref === c || o.ped) continue; if (o.yielding) continue;
    if (Math.abs(o.lat - lane) > tol && !(o.latT !== undefined && Math.abs(o.latT - lane) <= tol)) continue;
    const ds = wrapd((o.s - c.s) * c.d, RL), ov = o.vs * c.d, rel = ov - c.v;
    if (ds > 200 || ds < -60) continue;
    const r0 = ds, r1 = ds + rel * tm; const rad = (o.L + c.L) / 2 + 6;
    if (Math.abs(r0) < rad || Math.abs(r1) < rad || (r0 > 0) !== (r1 > 0)) return true;
  }
  return false;
}

function laneFree(c, lane, tol) {
  tol = tol || 1.5;
  for (const o of OB) { if (o.ref === c) continue; if (Math.abs(o.lat - lane) < tol && Math.abs(wrapd(o.s - c.s, RL)) < (o.L + c.L) / 2 + 2) return false; }
  return true;
}
function pedQueue(c) { // is a pedestrian crossing in use within 70 m ahead?
  for (const g of groups) { if (g.state !== 'cross' && g.state !== 'wait') continue; const ds = wrapd((g.s - c.s) * c.d, RL); if (ds > -8 && ds < 70) return true; }
  return false;
}
function thinkCar(c, dt) {
  const d = c.d, own = d * 1.75;
  let v0 = c.vdes, stopGap = null;
  // --- yield to emergency vehicles
  if (!c.emerg) {
    let need = false;
    for (const e of cars) {
      if (!e.emerg || (e.mode !== 'drive' && e.mode !== 'over')) continue;
      const dse = wrapd((c.s - e.s) * e.d, RL);
      if (dse > -4 && dse < 100 && (c.d === e.d || e.mode === 'over' || true)) need = true;
    }
    if (need) { c.yield = true; c.yieldT = 1.6; } else if (c.yield) { c.yieldT -= dt; if (c.yieldT <= 0) c.yield = false; }
    if (c.yield && c.mode === 'drive' && Math.abs(c.lat - own) <= 0.6) { if (laneFree(c, d * 2.7, 0.8)) c.latT = d * 2.7; v0 = Math.abs(c.latT - c.lat) > 0.35 ? 1.4 : 0.6; }
    else if (c.yield && c.mode === 'yieldlane') { v0 = 0.6; }
    else if (!c.yield && Math.abs(c.latT) > 2.5 && c.mode === 'drive' && laneFree(c, own)) c.latT = own;
  }
  // --- bus stops
  if (c.kind === 'bus' && c.mode === 'drive') {
    WD.stops.forEach((st, k) => {
      if (st[1] !== d) return;
      const ds = wrapd((st[0] - c.s) * d, RL);
      if (ds < -60) c.served[k] = false;
      if (!c.served[k] && ds > -1.5 && ds < 70) { stopGap = Math.max(ds, 0.2); c.stopAt = k; if (c.v < 0.25 && ds < 2.5) { c.mode = 'dwell'; c.dwell = rnd(8, 12); busArrive(c, k); } }
    });
  }
  // --- fuel stops for ordinary cars
  if (!c.emerg && c.kind !== 'bus' && c.mode === 'drive' && c.fuel < 25) {
    stations.forEach((st, k) => {
      if (Math.sign(st.lat) !== d) return; const ds = wrapd((st.s - c.s) * d, RL);
      if (ds > 0 && ds < 70) { c.mode = 'fuelgo'; c.stopAt = k; }
    });
  }
  if (c.mode === 'fuelgo') {
    const st = stations[c.stopAt], ds = wrapd((st.s - c.s) * d, RL); c.latT = d * 3.1; stopGap = Math.max(ds, 0.2);
    if (ds < -2) { c.mode = 'drive'; c.latT = own; } else if (c.v < 0.25 && ds < 3) { c.mode = 'fuel'; c.wait = 5; }
  }
  if (c.mode === 'fuel') { c.wait -= dt; c.v = 0; c.fuel = Math.min(100, c.fuel + 20 * dt); if (c.wait <= 0) { if (laneFree(c, own)) { c.mode = 'drive'; c.latT = own; c.fuel = 100; } else c.wait = 0.5; } }
  if (c.mode === 'dwell') { c.dwell -= dt; c.v = 0; if (c.dwell <= 0) { c.mode = 'drive'; c.served[c.stopAt] = true; } }
  // --- leader search
  let lead = null, gap = 1e9;
  for (const o of OB) {
    if (o.ref === c) continue; const ds = wrapd((o.s - c.s) * d, RL); if (ds <= 0 || ds > 120) continue;
    if (o.ped && c.emerg && ds > 9) continue; // ambulance / fire engine never queue for a crossing: pedestrians clear the road for them
    const thr = c.emerg ? (o.W + c.W) / 2 - 0.2 : (o.W + c.W) / 2 + 0.35;
    if (Math.abs(o.lat - c.lat) < thr || Math.abs(o.lat - c.latT) < thr) { const g = ds - (o.L + c.L) / 2; if (g < gap) { gap = g; lead = o; } }
  }
  // --- overtaking
  if (c.over > 0) c.over -= dt;
  const laneO = -d * 1.75, ovLane = c.emerg ? ((lead && (lead.player || lead.wreck)) ? laneO : -0.35 * d) : laneO;
  if (c.mode === 'drive' && lead && !lead.ped && !c.yield && c.over <= 0 && Math.abs(c.lat - own) < 0.5 && c.kind !== 'bus'
      && gap < (c.emerg ? 50 : 38) && lead.vs * d < c.vdes - 1.5 && c.stopAt === null) {
    if (Road.straight(c.s, d, c.emerg ? 40 : 110)) {
      const rel = Math.max(c.vdes * 1.1 - lead.vs * d, 2.5), tm = (gap + lead.L + c.L + 18) / rel + 1.2;
      if (c.emerg || !conflict(c, laneO, tm, 1.3)) { c.mode = 'over'; c.target = lead.ref; c.latT = ovLane; }
    }
  }
  if (c.mode === 'over') {
    v0 = c.vdes * 1.12;
    const tg = lead && lead.ref === c.target ? lead : null;
    const t = c.target; let dst = null;
    if (t) { const ts = t === P ? P.s : t.s; dst = wrapd((ts - c.s) * d, RL); }
    if (dst === null || dst < -((t && t.L || 4) + c.L) / 2 - 7) {
      if (!conflict(c, own, 1.5, 1.4) || dst === null) { c.mode = 'drive'; c.latT = own; c.target = null; c.over = 6; }
    } else if (!c.emerg && dst > ((t && t.L || 4) + c.L) / 2 + 3 && conflict(c, laneO, 3, 1.3) && Math.abs(c.lat - own) < 1.2) { c.mode = 'drive'; c.latT = own; c.over = 5; }
    // do not brake for the overtaken car while passing
    if (lead && lead.ref === c.target && Math.abs(c.lat - c.target.lat) > 1.4) lead = null;
  }
  if (c.mode === 'drive' && c.stopAt !== null && stopGap === null) c.stopAt = null;
  if ((c.mode === 'drive' || c.mode === 'over') && c.v < 0.3 && !c.yield && stopGap === null) {
    c.stuck = (c.stuck || 0) + dt;
    if (c.mode === 'over' && c.stuck > 2.5) { c.mode = 'drive'; c.latT = own; c.over = 10; c.target = null; }
    if (c.stuck > 22) { c.stuck = 0; if (!c.emerg) respawnCar(c); else parkEmergency(c, false); return; }
  } else c.stuck = 0;
  if (c.emerg && c.mode === 'drive' && c.stuck > 5 && lead && !conflict(c, laneO, 4, 1.3)) { c.mode = 'over'; c.target = lead.ref; c.latT = laneO; c.stuck = 0; }
  // drivers stuck in a queue (not at a pedestrian crossing) sound their horn
  if (!c.emerg && c.kind !== 'police' && c.mode === 'drive' && c.v < 0.3 && lead && !lead.ped && gap < 9 && !c.yield && !pedQueue(c)) {
    c.qT = (c.qT || 0) + dt;
    if (c.qT > 4) { c.hornT = (c.hornT === undefined || c.hornT < -50) ? rnd(0, 1.5) : c.hornT - dt; if (c.hornT <= 0) { Snd.honk(c.kind, Math.hypot(c.x - P.x, c.y - P.y)); c.hornT = rnd(3, 6.5); c.honks = (c.honks || 0) + 1; G.stats.honks = (G.stats.honks || 0) + 1; } }
  } else { c.qT = 0; c.hornT = -99; }
  // --- longitudinal
  let acc;
  if (c.mode === 'fuel' || c.mode === 'dwell') acc = 0;
  else {
    acc = idm(c, lead, gap, lead ? c.v - lead.vs * d : 0, v0);
    if (stopGap !== null) acc = Math.min(acc, idm(c, true, stopGap, c.v, v0));
    if (c.yield && c.v < 0.5 && Math.abs(c.latT - c.lat) <= 0.35) acc = Math.min(acc, -3);
  }
  if (lead && gap < 0.5 && c.v > 0) acc = -9;
  c.v = Math.max(0, c.v + acc * dt); c.ax = acc;
  // steering: pure-pursuit towards the target lane, yaw rate limited by speed and wheelbase (a car cannot slide sideways)
  {
    const err = c.latT - c.lat, look = Math.max(7, 1.15 * c.v), lim = c.emerg ? 0.26 : (c.kind === 'bus' || c.kind === 'truck') ? 0.13 : 0.2;
    const des = c.v < 0.25 ? 0 : clamp(Math.atan2(err, look), -lim, lim);
    const rate = Math.max(0.04, 0.055 * c.v * clamp(Math.sqrt(4 / c.L), 0.55, 1.2));
    const old = c.psi; c.psi += clamp(des - c.psi, -rate * dt, rate * dt); c.yawRate = (c.psi - old) / dt;
    c.s = (c.s + d * c.v * Math.cos(c.psi) * dt + RL) % RL;
    c.lat += c.v * Math.sin(c.psi) * dt;
    if (Math.abs(err) < 0.04 && Math.abs(c.psi) < 0.02) { c.lat = c.latT; c.psi = 0; }
  }
  if (!c.emerg && c.kind !== 'bus') c.fuel -= dt * 0.1 * (c.v > 0.5 ? 1 : 0.2);
  c.vs = c.v * d;
}
function syncCar(c) {
  if (c.mode === 'wreck') { c.g.position.set(c.x, c.y, 0); c.g.rotation.set(c.tilt * 0.5, c.tilt * 0.3, c.h); return; }
  const q = Road.place(c.s, c.lat, tmpPlace); c.x = q.x; c.y = q.y;
  const cp = Math.cos(c.psi), sp = Math.sin(c.psi);
  c.h = Math.atan2(cp * c.d * q.ty + sp * q.tx, cp * c.d * q.tx - sp * q.ty);
  c.g.position.set(c.x, c.y, 0);
  c.rollS = (c.rollS || 0) + ((clamp(-c.yawRate * c.v * 0.004, -0.05, 0.05)) - (c.rollS || 0)) * 0.15; c.pitS = (c.pitS || 0) + ((clamp(-(c.ax || 0) * 0.004, -0.04, 0.04)) - (c.pitS || 0)) * 0.15;
  c.g.rotation.set(c.kind === 'bike' ? 0 : c.rollS, c.pitS, c.h);
}
const tmpPlace = {};

/* --------------------------------------------------------------- wrecks */
function makeWreck(c, vx, vy, spin) {
  c.mode = 'wreck'; c.vx = vx; c.vy = vy; c.w = spin; c.wait = rnd(14, 20); c.yield = false; c.tilt = rnd(-0.12, 0.12);
  if (c.dir === undefined) { /* keep */ }
}
function wreckStep(c, dt) {
  c.x += c.vx * dt; c.y += c.vy * dt; c.h += c.w * dt; const f = Math.exp(-1.9 * dt); c.vx *= f; c.vy *= f; c.w *= Math.exp(-2.5 * dt);
  c.wait -= dt;
  if (c.wait <= 0 && Math.hypot(c.x - P.x, c.y - P.y) > 40) respawnCar(c);
}
function respawnCar(c) {
  c.psi = 0; c.mode = 'drive'; c.v = 0; c.yield = false; c.tilt = 0; c.over = 0; c.target = null; c.stopAt = null; c.served = {};
  for (let k = 0; k < 20; k++) {
    const s = rnd(0, RL); if (Math.abs(wrapd(s - P.s, RL)) < 150) continue;
    let ok = true; for (const o of cars) if (o !== c && o.mode !== 'idle' && o.mode !== 'wreck' && Math.abs(wrapd(s - o.s, RL)) < 30) ok = false;
    if (ok) { c.s = s; break; }
  }
  c.lat = c.latT = c.d * 1.75; c.g.visible = true; c.fuel = Math.max(c.fuel, 60); c.vdes = rnd(...KINDS[c.kind].v);
}

/* ----------------------------------------------------------- emergency */
let sirenLevel = 0, sirenFast = false, emergencyNear = 0;
function dispatchUpdate(dt) {
  for (const c of cars) {
    if (!c.emerg) continue;
    if (c.mode === 'idle') {
      c.wait -= dt; if (c.wait > 0) continue;
      for (let k = 0; k < 30; k++) {
        const s = rnd(0, RL); if (Math.abs(wrapd(s - P.s, RL)) < 150) continue;
        let ok = true; for (const o of cars) if (o !== c && o.mode !== 'idle' && Math.abs(wrapd(s - o.s, RL)) < 30) ok = false;
        if (ok) { c.s = s; c.lat = c.latT = c.d * 1.75; c.psi = 0; c.v = c.vdes * 0.8; c.mode = 'drive'; c.run = rnd(45, 70); c.g.visible = true; c.over = 0; c.target = null; break; }
      }
      if (c.mode === 'idle') c.wait = 5;
    } else if (c.mode === 'drive' || c.mode === 'over') {
      c.run -= dt;
      if (c.run <= 0 && Math.hypot(c.x - P.x, c.y - P.y) > 110) parkEmergency(c, false);
    } else if (c.mode === 'wreck' && c.wait < 1) { parkEmergency(c, false); }
  }
}
function emergencyAudio(dt) {
  let lv = 0, fast = false, near = 0;
  for (const c of cars) {
    if (!c.emerg || (c.mode !== 'drive' && c.mode !== 'over')) continue;
    const d = Math.hypot(c.x - P.x, c.y - P.y); lv = Math.max(lv, Math.pow(clamp(1 - d / 70, 0, 1), 1.5)); if (c.kind === 'firetruck' && d < 70) fast = true;
    const dse = wrapd((P.s - c.s) * c.d, RL); if (dse > 0 && dse < 90 && d < 90) near = Math.max(near, 90 - dse);
  }
  sirenLevel = lv; sirenFast = fast; emergencyNear = near;
  const flash = Math.floor(G.t * 6) % 2 === 0;
  const on = lv > 0.005 ? 1 : 0;
  if (ROLE.barB) ROLE.barB.emissiveIntensity = on && flash ? 3 : 0;
  if (ROLE.barR) { ROLE.barR.emissiveIntensity = on && !flash ? 3 : 0; }
  const pf = G.alert.police > 0;
  if (ROLE.pbarB) ROLE.pbarB.emissiveIntensity = pf && flash ? 3 : 0;
  if (ROLE.pbarR) ROLE.pbarR.emissiveIntensity = pf && !flash ? 3 : 0;
}

/* ------------------------------------------------------------ stations/garages */
const stations = WD.stations.map(s => { const q = Road.project(s[0], s[1]); return { x: s[0], y: s[1], s: q.s, lat: q.lat }; });
const garages = WD.garages.map(g => ({ x: g[0], y: g[1], h: g[2] }));

/* -------------------------------------------------------------- people */
const FIG = [];
function buildFigure(def) {
  const root = new T.Group(); const parts = {}; root.scale.setScalar(def.size || 1);
  const lay = new T.Group(); root.add(lay);
  for (const k in def.parts) {
    const p = def.parts[k], g = new T.Group(); g.position.set(...p.pos); lay.add(g); meshes(p.geo, g); parts[k] = g;
  }
  scene.add(root); return { root, lay, parts };
}
const groups = [];
const gm = {};
WD.people.forEach(def => {
  const w = { def, fig: buildFigure(def), g: null, k: 0, down: 0, lie: 0, x: 0, y: 0, h: 0, phase: rnd(0, 6), sev: 0 };
  (gm[def.group] = gm[def.group] || []).push(w);
});
for (const id in gm) {
  const ms = gm[id]; const g = { members: ms, s: rnd(0, RL), side: Math.random() < 0.5 ? 1 : -1, dir: Math.random() < 0.5 ? 1 : -1, v: rnd(1.1, 1.5), state: 'walk', lat: 0, cool: 0, wait: 0, cs: -1 };
  g.lat = g.side * FP; ms.forEach((w, k) => { w.g = g; w.k = k; }); groups.push(g);
}
function nearCrossing(s) { let best = -1, bd = 1e9; WD.crossings.forEach((c, i) => { const d = Math.abs(wrapd(s - c, RL)); if (d < bd) { bd = d; best = i; } }); return [best, bd]; }
function groupBusy(g) { return g.members.every(w => w.down > 0); }
function pedBlocked(g, latNext) {
  for (const o of OB) {
    if (o.ped) continue;
    if (Math.abs(wrapd(o.s - g.s, RL)) < o.L / 2 + 1.5 && Math.abs(o.lat - latNext) < o.W / 2 + 0.55) return true;
  }
  return false;
}
function updGroup(g, dt) {
  if (g.cool > 0) g.cool -= dt;
  let emNear = false;
  for (const e of cars) { if (!e.emerg || (e.mode !== 'drive' && e.mode !== 'over')) continue; const dse = wrapd((g.s - e.s) * e.d, RL); if (dse > -6 && dse < 95) { emNear = true; break; } }
  g.em = emNear;
  if (g.state === 'walk') {
    g.s = (g.s + g.dir * g.v * dt + RL) % RL;
    const [ci, cd] = nearCrossing(g.s);
    if (g.cool <= 0 && cd < 1.2 && !emNear && Math.random() < 0.012 * 60 * dt * 6) { g.state = 'wait'; g.cs = ci; g.s = WD.crossings[ci]; g.wait = 0; }
    else if (cd < 1.2 && g.cool <= 0 && Math.random() < 0.02) g.cool = 12;
  } else if (g.state === 'wait') {
    let clear = true;
    for (const c of cars) { if (c.mode === 'idle') continue; if (c.mode === 'wreck') continue; const ds = Math.abs(wrapd(c.s - g.s, RL)); if (ds < 28 && c.v > 1) clear = false; }
    const pd = Math.abs(wrapd(P.s - g.s, RL)); if (pd < 28 && Math.abs(P.v) > 1) clear = false;
    g.wait += dt; if ((clear || g.wait > 25) && !emNear) { g.state = 'cross'; }
  } else if (g.state === 'cross') {
    if (emNear) { // an ambulance / fire engine is coming: clear the road quickly towards the nearest kerb
      const ks = g.lat >= 0 ? 1 : -1, tg = ks * FP, st = 2.6 * dt, dd = tg - g.lat; g.cdir = Math.sign(dd) || 1;
      g.blocked = pedBlocked(g, g.lat + Math.sign(dd) * 0.9);
      if (g.blocked) { /* wait for the vehicle to move */ }
      else if (Math.abs(dd) <= st) { g.lat = tg; g.side = ks; g.state = 'walk'; g.cool = 8; } else g.lat += Math.sign(dd) * st;
    } else {
      const tgt = -g.side * FP, step = 1.3 * dt, dl = tgt - g.lat; g.cdir = Math.sign(dl) || 1;
      g.blocked = pedBlocked(g, g.lat + Math.sign(dl) * 0.9);
      if (g.blocked) { /* a vehicle is stopped in the way: wait until it has passed */ }
      else if (Math.abs(dl) <= step) { g.lat = tgt; g.side = -g.side; g.state = 'walk'; g.cool = 15; } else g.lat += Math.sign(dl) * step;
    }
  }
}
const pq = {};
function placeFigure(w, dt) {
  const g = w.g; let x, y, hd;
  if (w.down > 0) { x = w.x; y = w.y; hd = w.h; }
  else {
    const off = (w.k - (g.members.length - 1) / 2) * 0.75;
    let s = g.s - g.dir * Math.abs(w.k) * 0.0, lat = g.lat + (g.state === 'cross' ? 0 : -g.side * 0);
    // group members stand side by side along the road
    s = g.s + off;
    Road.place(s, lat, pq); x = pq.x; y = pq.y;
    if (g.state === 'cross') { const cd = g.cdir || -g.side; hd = Math.atan2(cd * pq.tx, -cd * pq.ty); }
    else hd = Math.atan2(g.dir * pq.ty, g.dir * pq.tx);
    if (g.state === 'wait') { const nx = -pq.ty * -g.side, ny = pq.tx * -g.side; hd = Math.atan2(ny, nx); }
    w.x = x; w.y = y; w.h = hd;
  }
  const f = w.fig; f.root.position.set(x, y, 0); f.root.rotation.z = hd;
  const walking = w.down <= 0 && g.state !== 'wait' && !(g.state === 'cross' && g.blocked);
  if (w.down > 0) {
    w.lie = Math.min(1, w.lie + dt * 4); f.lay.rotation.y = w.lie * 1.5; f.lay.position.z = 0.15 * w.lie;
    w.down -= dt;
    if (w.down <= 0) { w.lie = 0; f.lay.rotation.y = 0; f.lay.position.z = 0; }
  } else {
    w.phase += dt * (walking ? g.v * 5 : 0); const a = walking ? Math.sin(w.phase) * 0.6 : 0, p = f.parts;
    if (p.legL) p.legL.rotation.y = a; if (p.legR) p.legR.rotation.y = -a; if (p.armL) p.armL.rotation.y = -a * 0.8; if (p.armR) p.armR.rotation.y = a * 0.8;
  }
}
// passengers at bus stops
const pass = WD.passengers.map(def => {
  const fig = buildFigure(def); return { def, fig, state: 'wait', stop: def.stop, x: 0, y: 0, h: 0, tx: 0, ty: 0, bus: null, phase: rnd(0, 6), s: 0, lat: 0, delay: 0 };
});
function stopSpot(k, p) {
  const st = WD.stops[k]; p.s = st[0] + rnd(-4, 4); p.lat = st[1] * (FP + rnd(-0.3, 0.2)); const q = Road.place(p.s, p.lat, pq); p.x = q.x; p.y = q.y; p.h = Math.atan2(-st[1] * pq.tx, st[1] * pq.ty) + 0;
}
pass.forEach(p => { stopSpot(p.stop, p); });
function busArrive(bus, k) {
  const d = bus.d;
  // alighting
  for (const p of bus.onbus.splice(0)) {
    if (Math.random() < 0.7) {
      p.state = 'alight'; p.stop = k; const doorLat = d * 3.3, q = Road.place(bus.s + rnd(-1.5, 1.5), doorLat, pq); p.x = q.x; p.y = q.y; p.fig.root.visible = true;
      stopSpot(k, p); p.tx = p.x; p.ty = p.y; const dq = Road.place(bus.s + rnd(-1.5, 1.5), doorLat, {}); p.x = dq.x; p.y = dq.y;
    } else bus.onbus.push(p);
  }
  // boarding
  for (const p of pass) if (p.state === 'wait' && p.stop === k && Math.random() < 0.55 && bus.onbus.length < 14) { p.state = 'board'; p.bus = bus; }
}
function updPass(dt) {
  for (const p of pass) {
    const f = p.fig; let moving = false;
    if (p.state === 'board') {
      const bus = p.bus, q = Road.place(bus.s + 1, bus.d * 3.0, {}); const dx = q.x - p.x, dy = q.y - p.y, dist = Math.hypot(dx, dy);
      if (dist < 0.5) { p.state = 'onbus'; bus.onbus.push(p); f.root.visible = false; } else { p.x += dx / dist * 1.6 * dt; p.y += dy / dist * 1.6 * dt; p.h = Math.atan2(dy, dx); moving = true; }
      if (bus.mode !== 'dwell' && dist > 2.5) { p.state = 'wait'; stopSpot(p.stop, p); }
    } else if (p.state === 'alight') {
      const dx = p.tx - p.x, dy = p.ty - p.y, dist = Math.hypot(dx, dy);
      if (dist < 0.4) { p.state = 'wait'; stopSpot(p.stop, p); } else { p.x += dx / dist * 1.5 * dt; p.y += dy / dist * 1.5 * dt; p.h = Math.atan2(dy, dx); moving = true; }
    }
    if (p.state !== 'onbus') { f.root.visible = true; f.root.position.set(p.x, p.y, 0); f.root.rotation.z = p.h; }
    p.phase += dt * (moving ? 7 : 0); const a = moving ? Math.sin(p.phase) * 0.6 : 0, pr = f.parts;
    if (pr.legL) pr.legL.rotation.y = a; if (pr.legR) pr.legR.rotation.y = -a; if (pr.armL) pr.armL.rotation.y = -a * 0.8; if (pr.armR) pr.armR.rotation.y = a * 0.8;
  }
}

/* --------------------------------------------------------------- game state */
const G = { stats: { acc: 0, over: 0, ped: 0, dist: 0, top: 0 }, t: 0, started: false, paused: false, alert: { police: 0, fuel: 0, txt: '', txtT: 0 }, cam: 0, orbit: { az: 0, el: 0.35, dist: 9 }, shake: 0, refuelling: false, lastWarn: -9, kmWarnT: 0 };
const keys = {};
const Q = { level: IS_TOUCH ? 1 : 2, slow: 0, acc: 0, n: 0 };
function applyQuality() {
  const dpr = window.devicePixelRatio || 1;
  renderer.setPixelRatio(Q.level >= 2 ? Math.min(dpr, 1.5) : Q.level === 1 ? Math.min(dpr, 1.25) : 0.8);
  resize(); const t = ['Low', 'Medium', 'High'][Q.level]; const b = $('gfx'); if (b) b.textContent = 'Graphics: ' + t;
}

function accident(kind, dvKmh, x, y) {
  G.stats.acc++;
  Snd.crash(dvKmh / 60); G.shake = Math.min(0.5, dvKmh / 80);
  const pen = kind === 'vehicle' ? Math.min(250, 40 + 4 * dvKmh) : Math.min(200, 30 + 3 * dvKmh);
  penalty(pen, kind === 'vehicle' ? 'Vehicle accident' : 'Collision');
  for (const pc of policeCars) {
    if (pc.mode === 'idle') continue;
    if (Math.hypot(pc.x - x, pc.y - y) < 80) { penalty(150, 'Police fine'); G.alert.police = 14.8; break; }
  }
}
function carMass(c) { return c.mass; }

function updatePlayer(dt) {
  const k = keys;
  const fwd = k.KeyW || k.ArrowUp, back = k.KeyS || k.ArrowDown, left = k.KeyA || k.ArrowLeft, right = k.KeyD || k.ArrowRight;
  const drive = P.engine && !P.hb && P.fuel > 0;
  let a = 0; P.brk = false; P.thr = 0;
  if (fwd && drive) { a += SP.ACCEL * (1 - clamp(P.v / SP.MAX_FWD, 0, 1)); P.thr = 1; }
  if (back) { if (P.v > 0.3) { a -= SP.BRAKE; P.brk = true; } else if (drive) { a -= 3.2 * (1 - clamp(-P.v / 6, 0, 1)); P.thr = 0.4; } }
  if (P.hb) a -= Math.sign(P.v) * 10;
  if (Math.abs(P.v) > 0.01) a -= Math.sign(P.v) * (SP.ROLL + SP.AERO * P.v * P.v);
  G.stats.dist += Math.abs(P.v) * dt; G.stats.top = Math.max(G.stats.top, Math.abs(P.v) * 3.6);
  const pv = P.v; P.v += a * dt;
  if ((pv > 0 && P.v < 0 && !(back && drive)) || (pv < 0 && P.v > 0 && !(fwd))) P.v = 0;
  if (!fwd && !back && Math.abs(P.v) < 0.12) P.v = 0;
  P.v = clamp(P.v, -6, SP.MAX_FWD);
  const smax = 0.52 / (1 + Math.pow(P.v / 14, 2)), tgt = (left ? 1 : 0) * smax - (right ? 1 : 0) * smax;
  const sr = (tgt === 0 ? 3.5 : 2.4) * dt; P.steer += clamp(tgt - P.steer, -sr, sr);
  P.h += P.v / SP.WB * Math.tan(P.steer) * dt;
  P.x += Math.cos(P.h) * P.v * dt; P.y += Math.sin(P.h) * P.v * dt;
  // pitch / roll for looks
  P.pitch += ((-a * 0.004) - P.pitch) * Math.min(1, dt * 6); P.roll += ((-P.v * P.steer * 0.012) - P.roll) * Math.min(1, dt * 6);
  // fuel
  if (P.engine) {
    P.fuel -= (0.02 + (0.045 + 0.0036 * Math.abs(P.v) * 3.6)) * dt * (P.thr > 0 || Math.abs(P.v) > 0.5 ? 1 : 0.3);
    if (P.fuel <= 0) { P.fuel = 0; P.engine = false; UI.toast('Out of fuel! Press R for rescue (-100)', 'bad'); }
  }
  // collisions with solids
  const me = obb(P.x, P.y, P.h, SP.L, SP.W);
  for (const s of SOLIDS) {
    if ((s.x - P.x) * (s.x - P.x) + (s.y - P.y) * (s.y - P.y) > 900) continue;
    const r = sat(me, s.b); if (!r) continue;
    P.x += r.nx * r.d; P.y += r.ny * r.d; me.x = P.x; me.y = P.y;
    hitStatic(r.nx, r.ny, s.b.hl > 4 ? 'Building' : 'Parked vehicle');
  }
  // props
  const c = me.c, sn = me.s;
  for (const pr of props) {
    const dx = pr.cx - P.x, dy = pr.cy - P.y; if (dx * dx + dy * dy > 36) continue;
    const lx = dx * c + dy * sn, ly = -dx * sn + dy * c, qx = clamp(lx, -me.hl, me.hl), qy = clamp(ly, -me.hw, me.hw), ex = lx - qx, ey = ly - qy, dist = Math.hypot(ex, ey);
    if (dist >= pr.r) continue;
    const away = [dx, dy], al = Math.hypot(dx, dy) || 1; away[0] /= al; away[1] /= al;
    const sp = Math.abs(P.v) * 3.6;
    if (pr.kind === 'tree') {
      const push = pr.r - dist + 0.02, nx = -away[0], ny = -away[1]; P.x += nx * push; P.y += ny * push; me.x = P.x; me.y = P.y;
      if (pr.state === 0 && sp > 8) { knockProp(pr, away); P.damage = Math.min(100, P.damage + sp * 0.5); accident('object', sp, P.x, P.y); spawnDebris(P.x + c * 2, P.y + sn * 2, 0, 0, 6); UI.toast('Hit a tree', 'bad'); }
      hitStatic(nx, ny, null);
    } else if (pr.state === 0) {
      if (sp > 4) { knockProp(pr, away); P.damage = Math.min(100, P.damage + sp * 0.35 + 2); accident('object', sp * 0.5, P.x, P.y); P.v *= 0.8; spawnDebris(pr.cx, pr.cy, 0, 0, 4); UI.toast(pr.kind === 'lamp' ? 'Knocked down a street lamp' : 'Knocked down a sign', 'bad'); }
    }
  }
  // traffic
  for (const cr of cars) {
    if (cr.mode === 'idle') continue;
    if ((cr.x - P.x) ** 2 + (cr.y - P.y) ** 2 > 100) continue;
    const r = sat(me, obb(cr.x, cr.y, cr.h, cr.L, cr.W)); if (!r) continue;
    let cvx, cvy; if (cr.mode === 'wreck') { cvx = cr.vx; cvy = cr.vy; } else { cvx = Math.cos(cr.h) * cr.v; cvy = Math.sin(cr.h) * cr.v; }
    const pvx = Math.cos(P.h) * P.v, pvy = Math.sin(P.h) * P.v, vrel = (pvx - cvx) * r.nx + (pvy - cvy) * r.ny;
    const mp = SP.MASS, mc = carMass(cr);
    P.x += r.nx * r.d * (mc / (mp + mc)) * 1.05; P.y += r.ny * r.d * (mc / (mp + mc)) * 1.05; me.x = P.x; me.y = P.y;
    if (cr.mode !== 'wreck') { /* push other car along via wreck state */ }
    if (vrel < 0) {
      const dv = -vrel * 3.6;
      const j = -(1.3) * vrel / (1 / mp + 1 / mc);
      const nvx = pvx + j / mp * r.nx, nvy = pvy + j / mp * r.ny; P.v = nvx * Math.cos(P.h) + nvy * Math.sin(P.h);
      const wx = cvx - j / mc * r.nx, wy = cvy - j / mc * r.ny;
      if (dv < 8) { bumpOnce('Bump'); if (cr.mode !== 'wreck') { cr.v = Math.max(0, cr.v - 0.3); } }
      else {
        P.damage = Math.min(100, P.damage + dv * 0.8); spawnDebris(P.x + r.nx * -1.5, P.y + r.ny * -1.5, pvx, pvy, 10);
        if (cr.mode !== 'wreck') { makeWreck(cr, wx, wy, rnd(-1.5, 1.5)); }
        else { cr.vx = wx; cr.vy = wy; cr.w += rnd(-1, 1); }
        accident('vehicle', dv, P.x, P.y);
        if (cr.emerg) UI.toast('You hit an emergency vehicle!', 'bad');
      }
    }
  }
  // pedestrians
  for (const g of groups) for (const w of g.members) {
    if (w.down > 0) continue; const dx = w.x - P.x, dy = w.y - P.y; if (dx * dx + dy * dy > 16) continue;
    const lx = dx * c + dy * sn, ly = -dx * sn + dy * c; if (Math.abs(lx) < me.hl + 0.3 && Math.abs(ly) < me.hw + 0.3) {
      const kmh = Math.abs(P.v) * 3.6; if (kmh < 2) continue;
      if (kmh < 8) { if (bumpOnce('Bumped a pedestrian')) { w.down = 3; w.sev = 0; } }
      else {
        let sev = kmh < 25 ? 1 : kmh < 50 ? 2 : 3, pen = [0, 100, 300, 600][sev], nm = ['', 'Pedestrian minor injury', 'Pedestrian injured', 'Pedestrian severely injured'][sev];
        G.stats.ped++; w.down = [0, 8, 12, 18][sev]; w.sev = sev; w.x += Math.cos(P.h) * kmh * 0.04; w.y += Math.sin(P.h) * kmh * 0.04; w.h = P.h + Math.PI / 2;
        penalty(pen, nm); G.alert.txt = 'PEDESTRIAN HIT'; G.alert.txtT = 3; Snd.crash(0.5); P.v *= sev === 3 ? 0.7 : 0.85;
        for (const pc of policeCars) if (pc.mode !== 'idle' && Math.hypot(pc.x - P.x, pc.y - P.y) < 80) { penalty(150, 'Police fine'); G.alert.police = 14.8; break; }
      }
    }
  }
  // pedestrian warning
  if (Math.abs(P.v) * 3.6 > 15 && G.t - G.lastWarn > 3) {
    const hx = Math.cos(P.h), hy = Math.sin(P.h);
    for (const g of groups) { if (g.state !== 'cross') continue; for (const w of g.members) {
      if (w.down > 0) continue; const dx = w.x - P.x, dy = w.y - P.y, f = dx * hx + dy * hy, l = Math.abs(-dx * hy + dy * hx);
      if (f > 0 && f < 16 && l < 3.5) { G.lastWarn = G.t; penalty(25, 'Pedestrian warning'); G.alert.txt = 'PEDESTRIAN AHEAD'; G.alert.txtT = 2; Snd.beep(1200); return afterPlayer(dt); } } }
  }
  afterPlayer(dt);
}
G.lastBump = -9;
function bumpOnce(txt) { const fresh = G.t - G.lastBump > 1.5; G.lastBump = G.t; if (fresh) { penalty(25, txt); Snd.crash(0.15); } return fresh; }
function hitStatic(nx, ny, label) {
  const vx = Math.cos(P.h) * P.v, vy = Math.sin(P.h) * P.v, vn = vx * nx + vy * ny;
  if (vn >= 0) return;
  const dv = -vn * 3.6; let tx = vx - vn * nx, ty = vy - vn * ny; const e = 0.2;
  const nvx = tx * 0.8 - e * vn * nx, nvy = ty * 0.8 - e * vn * ny; P.v = nvx * Math.cos(P.h) + nvy * Math.sin(P.h);
  if (label && dv > 6) {
    P.damage = Math.min(100, P.damage + dv * 0.6); spawnDebris(P.x + Math.cos(P.h) * 2, P.y + Math.sin(P.h) * 2, vx, vy, 6);
    if (G.t - G.lastBump > 1.5) { G.lastBump = G.t; accident('object', dv, P.x, P.y); UI.toast(label + ' collision', 'bad'); } else G.lastBump = G.t;
  } else if (label && dv > 2) bumpOnce('Bump');
}
function afterPlayer(dt) {
  const q = Road.project(P.x, P.y, P.idx, P); // sets P.s, P.lat, P.idx
  // lap tracking
  if (P.ls === undefined) P.ls = P.s;
  const ds = Math.abs(wrapd(P.s - P.ls, RL)); P.ls = P.s; if (ds < 20) Score.lap += ds;
  if (Score.lap >= RL) { Score.lap = 0; if (Score.clean) addPts(150, 'Clean loop bonus!', 'good'); Score.clean = true; }
  // overtakes
  const tq = Road.at(P.s), sd = Math.sign(Math.cos(P.h) * tq.tx + Math.sin(P.h) * tq.ty) || 1;
  for (const cr of cars) {
    if (cr.mode !== 'drive' && cr.mode !== 'over') { cr.ahead = null; continue; }
    if (cr.d !== sd) { cr.ahead = null; continue; }
    const rel = wrapd((cr.s - P.s) * sd, RL), a = rel > 0;
    if (cr.ahead === true && !a && Math.abs(rel) < 15 && Math.abs(P.v) > cr.v + 1) { const big = cr.kind === 'bus' || cr.kind === 'truck' || cr.kind === 'firetruck'; addPts(big ? 35 : 25, 'Overtake: ' + cr.kind, 'good'); G.stats.over++; }
    if (Math.abs(rel) < 80) cr.ahead = a; else cr.ahead = null;
  }
  // stations: refuelling happens only when the car is stopped inside the pump bay (between the pump islands)
  G.refuelling = false; G.nearStation = false; G.inBay = false;
  for (const st of stations) {
    const dd = Math.hypot(st.x - P.x, st.y - P.y); if (dd < 22) G.nearStation = true;
    if (dd < 3.2) {
      G.inBay = true;
      if (Math.abs(P.v) < 1 && P.fuel < 100) {
        const add = Math.min(100 - P.fuel, 7 * dt); P.fuel += add; Score.pts -= add * 0.5; G.refuelling = true; P.fuelPaid = (P.fuelPaid || 0) + add;
        if (P.fuelPaid > 10) { UI.toast('Refuelled  -' + Math.round(P.fuelPaid * 0.5) + ' pts', 'info'); P.fuelPaid = 0; }
      }
    }
  }
  if (!G.refuelling && P.fuelPaid > 0.5) { UI.toast('Refuelled  -' + Math.round(P.fuelPaid * 0.5) + ' pts', 'info'); P.fuelPaid = 0; }
  // garages
  let inG = false;
  for (const g of garages) {
    const dx = P.x - g.x, dy = P.y - g.y, c = Math.cos(g.h), s = Math.sin(g.h), al = dx * c + dy * s, ac = -dx * s + dy * c;
    if (Math.abs(al) < 2.8 && Math.abs(ac) < 3.0 && Math.abs(P.v) < 0.5) inG = true;
  }
  if (inG && P.damage > 0.5) { P.garageT += dt; if (P.garageT >= 3) { const cost = P.damage * 2.5; addPts(-cost, 'Repair (' + Math.round(P.damage) + '% damage)', 'bad'); P.damage = 0; P.garageT = 0; } }
  else if (!inG) P.garageT = 0;
  G.inGarage = inG;
  // low fuel
  if (P.fuel < 20 && P.engine) { G.alert.fuel += dt; if (Math.floor(G.alert.fuel * 2) % 2 === 0 && Math.floor((G.alert.fuel - dt) * 2) % 2 !== 0) Snd.beep(800); } else G.alert.fuel = 0;
  if (G.alert.police > 0) G.alert.police -= dt; if (G.alert.txtT > 0) G.alert.txtT -= dt;
}

/* ---------------------------------------------------------- environment */
const Env = { tmin: 9 * 60, rain: 0, cloud: 0.2, tRain: 0, tCloud: 0.2, next: 120, weather: 'Sunny', night: 0, day: 1 };
const cloudSprites = [], lampGlow = [];
{
  const cv = document.createElement('canvas'); cv.width = cv.height = 64; const cx = cv.getContext('2d'); const gr = cx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); cx.fillStyle = gr; cx.fillRect(0, 0, 64, 64);
  const tex = new T.CanvasTexture(cv);
  for (let i = 0; i < 28; i++) {
    const sp = new T.Sprite(new T.SpriteMaterial({ map: tex, transparent: true, opacity: 0.5, depthWrite: false, fog: false, color: 0xffffff }));
    sp.scale.set(rnd(90, 190), rnd(50, 90), 1); sp.position.set(rnd(-420, 420), rnd(-420, 420), rnd(110, 170)); scene.add(sp); cloudSprites.push(sp);
  }
  for (let i = 0; i + 2 < WD.lamps.length; i += 3) {
    const sp = new T.Sprite(new T.SpriteMaterial({ map: tex, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, color: 0xffd9a0 }));
    sp.scale.set(5, 5, 1); sp.position.set(WD.lamps[i], WD.lamps[i + 1], WD.lamps[i + 2]); scene.add(sp); lampGlow.push(sp);
  }
  const sunS = new T.Sprite(new T.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false, blending: T.AdditiveBlending, color: 0xfff0b0 })); sunS.scale.set(60, 60, 1); scene.add(sunS); Env.sunS = sunS;
  const moonS = new T.Sprite(new T.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false, blending: T.AdditiveBlending, color: 0xaabbee })); moonS.scale.set(30, 30, 1); scene.add(moonS); Env.moonS = moonS;
}
// rain
const RAIN_N = 1800, rainGeo = new T.BufferGeometry(), rainPos = new Float32Array(RAIN_N * 6);
for (let i = 0; i < RAIN_N; i++) { const x = rnd(-25, 25), y = rnd(-25, 25), z = rnd(0, 22); rainPos.set([x, y, z, x, y, z + 0.6], i * 6); }
rainGeo.setAttribute('position', new T.BufferAttribute(rainPos, 3));
const rainMesh = new T.LineSegments(rainGeo, new T.LineBasicMaterial({ color: 0xbfd0e6, transparent: true, opacity: 0.45, fog: false })); rainMesh.frustumCulled = false; rainMesh.visible = false; scene.add(rainMesh);
const skyDay = new T.Color(0x8fbcf0), skyNight = new T.Color(0x04060e), skyDusk = new T.Color(0xe08a50), skyGrey = new T.Color(0x7d8794), tmpC = new T.Color();
function updEnv(dt) {
  Env.tmin += dt * 3.0;
  if (Env.tmin >= 1440) Env.tmin -= 1440;
  Env.next -= dt * 3.0;
  if (Env.next <= 0) {
    Env.next = rnd(90, 180);
    if (Math.random() < 0.2) { Env.tRain = 1; Env.tCloud = 0.95; Env.weather = 'Rainy'; }
    else if (Math.random() < 0.5) { Env.tRain = 0; Env.tCloud = 0.1; Env.weather = 'Sunny'; }
    else { Env.tRain = 0; Env.tCloud = 0.65; Env.weather = 'Cloudy'; }
  }
  Env.rain += (Env.tRain - Env.rain) * Math.min(1, dt * 0.25); Env.cloud += (Env.tCloud - Env.cloud) * Math.min(1, dt * 0.2);
  const hour = Env.tmin / 60, a = (hour - 6) / 12 * Math.PI, el = Math.sin(a) * 65 * Math.PI / 180, ce = Math.cos(el);
  const dir = [Math.cos(a) * ce, -0.35 * ce, Math.sin(el)];
  const dayf = clamp((Math.sin(el) + 0.1) / 0.3, 0, 1); Env.day = dayf; Env.night = 1 - clamp((Math.sin(el) + 0.15) / 0.3, 0, 1);
  const grey = clamp(Env.cloud * 0.6 + Env.rain * 0.4, 0, 1);
  const sx = Math.round(P.x / 2) * 2, sy = Math.round(P.y / 2) * 2;
  sun.position.set(sx + dir[0] * 200, sy + dir[1] * 200, Math.max(dir[2], 0.05) * 200); sun.target.position.set(sx, sy, 0);
  Env.shadowOn = Q.level >= 2 && dayf > 0.08 && Env.cloud < 0.9; if (sun.castShadow !== Env.shadowOn) sun.castShadow = Env.shadowOn;
  const eiV = 0.12 + 0.95 * dayf * (1 - 0.45 * clamp(Env.cloud * 0.6 + Env.rain * 0.4, 0, 1)), eiS = 0.04 + 0.3 * dayf;
  for (const m of MAT) { m.envMapIntensity = m.userData.veh ? eiV * (m.userData.base || (m.userData.base = m.envMapIntensity)) : eiS * 1.3; if (m.userData.asphalt) m.roughness = 0.6 - 0.45 * Env.rain; }
  for (const b of blobs) b.visible = !Env.shadowOn;
  sun.intensity = 1.5 * dayf * (1 - 0.65 * grey); sun.color.setRGB(1, 0.85 + 0.15 * Math.min(1, dir[2] * 3), 0.7 + 0.3 * Math.min(1, dir[2] * 3));
  hemi.intensity = 0.16 + 0.62 * dayf * (1 - 0.25 * grey);
  const dusk = Math.max(0, 1 - Math.abs(Math.sin(el)) * 5) * (1 - Env.cloud * 0.6);
  tmpC.copy(skyNight).lerp(skyDay, dayf).lerp(skyDusk, dusk * 0.7).lerp(skyGrey.clone().multiplyScalar(0.25 + 0.75 * dayf), grey * 0.75);
  scene.background.copy(tmpC); scene.fog.color.copy(tmpC); scene.fog.far = 330 - 170 * Env.rain - 60 * Env.cloud; scene.fog.near = 60 - 35 * Env.rain;
  Env.sunS.position.set(P.x + dir[0] * 400, P.y + dir[1] * 400, dir[2] * 400); Env.sunS.material.opacity = dayf * (1 - grey) * 0.9;
  Env.moonS.position.set(P.x - dir[0] * 400, P.y - dir[1] * 400, -dir[2] * 400); Env.moonS.material.opacity = Env.night * (1 - grey) * 0.9;
  for (const sp of cloudSprites) { sp.material.opacity = Env.cloud * 0.55; sp.material.color.setScalar(1 - 0.5 * Env.rain - 0.6 * Env.night); sp.position.x += dt * 2; if (sp.position.x - P.x > 450) sp.position.x -= 900; if (sp.position.x - P.x < -450) sp.position.x += 900; if (Math.abs(sp.position.y - P.y) > 450) sp.position.y = P.y + (sp.position.y > P.y ? -440 : 440); }
  for (const sp of lampGlow) sp.material.opacity = Env.night * 0.8;
  const wk = Env.night;
  for (const m of ROLE.win || []) setEm(m, 1, 0.8, 0.45, 0.9 * wk);
  setEm(ROLE.head, 1, 0.95, 0.7, 2.5 * wk); setEm(ROLE.tail, 1, 0, 0, 0.6 + 1.2 * wk);
  rainMesh.visible = Env.rain > 0.05;
}
function rainStep(dt) {
  if (!rainMesh.visible) return; const p = rainPos; const cx = camera.position.x, cy = camera.position.y, cz = Math.max(camera.position.z - 3, 0);
  rainMesh.position.set(cx, cy, cz); rainMesh.material.opacity = 0.15 + 0.35 * Env.rain;
  for (let i = 0; i < RAIN_N; i++) { const o = i * 6; let z = p[o + 2] - 28 * dt; if (z < 0) z += 22; p[o + 2] = z; p[o + 5] = z + 0.6; }
  rainGeo.attributes.position.needsUpdate = true;
}

/* ------------------------------------------------------------ main update */
function step(dt) {
  G.t += dt;
  updEnv(dt);
  updatePlayer(dt);
  buildOB();
  for (const c of cars) {
    if (c.mode === 'idle') continue;
    if (c.mode === 'wreck') wreckStep(c, dt); else thinkCar(c, dt);
  }
  dispatchUpdate(dt);
  for (const c of cars) if (c.mode !== 'idle') syncCar(c);
  for (const g of groups) updGroup(g, dt);
  for (const g of groups) for (const w of g.members) placeFigure(w, dt);
  updPass(dt); updProps(dt); updDebris(dt);
  emergencyAudio(dt);
  // indicator blink
  const bl = Math.floor(G.t * 3) % 2 === 0;
  setEm(ROLE.indL, 1, 0.32, 0, P.ind === 1 && bl ? 3 : 0); setEm(ROLE.indR, 1, 0.32, 0, P.ind === 2 && bl ? 3 : 0);
  setEm(ROLE.ptail, 1, 0, 0, P.brk ? 3 : (P.lights ? 1.2 : 0.15)); setEm(ROLE.rev, 1, 1, 1, P.v < -0.2 ? 2.5 : 0);
  setEm(ROLE.phead, 1, 1, 0.9, P.lights ? 2.5 : 0); headSpot.intensity = P.lights ? 2.2 : 0;
  // car transform
  carRoot.position.set(P.x, P.y, 0); carRoot.rotation.z = P.h;
  body.rotation.set(P.roll, P.pitch, 0); const sq = 1 - P.damage * 0.0012; body.scale.set(sq, 1, 1 - P.damage * 0.0008);
  for (const w of wheelObjs) { w.r.rotation.y += P.v * dt / 0.39; if (w.front) w.g.rotation.z = P.steer; }
  stR.rotation.x = -P.steer * 4.5;
  if (P.wipers) P.wph = (P.wph || 0) + dt * 2.6; P.wa = P.wipers ? (0.5 - 0.5 * Math.cos(P.wph)) * 1.25 : Math.max(0, (P.wa || 0) - dt * 3);
  for (const w of wipers) w.rotation.z = P.wa;
}

/* ---------------------------------------------------------------- camera */
const camState = { x: 0, y: 0, z: 3, h: 0, init: false };
const tmpV = new T.Vector3(), tmpV2 = new T.Vector3();
function updCamera(dt) {
  const cam = G.cam;
  if (cam === 0) {
    const dh = Math.atan2(Math.sin(P.h - camState.h), Math.cos(P.h - camState.h)); camState.h += dh * Math.min(1, dt * 4);
    const bx = P.x - Math.cos(camState.h) * 7.8, by = P.y - Math.sin(camState.h) * 7.8, bz = 3.1 + P.damage * 0;
    camera.position.set(bx, by, bz); camera.lookAt(P.x + Math.cos(P.h) * 3, P.y + Math.sin(P.h) * 3, 1.3); camera.fov = 62 + Math.min(Math.abs(P.v), 28) * 0.4;
  } else if (cam === 1) {
    carRoot.updateMatrixWorld(true); tmpV.set(0.3, -0.42, 1.4); body.localToWorld(tmpV); tmpV2.set(16, -0.42, 1.2); body.localToWorld(tmpV2);
    camera.position.copy(tmpV); camera.lookAt(tmpV2); camera.fov = 74; camera.near = 0.05;
  } else if (cam === 2) {
    carRoot.updateMatrixWorld(true); tmpV.set(2.45, 0, 1.45); body.localToWorld(tmpV); tmpV2.set(16, 0, 1.0); body.localToWorld(tmpV2);
    camera.position.copy(tmpV); camera.lookAt(tmpV2); camera.fov = 70;
  } else {
    const o = G.orbit, az = P.h + o.az + Math.PI;
    camera.position.set(P.x + Math.cos(az) * Math.cos(o.el) * o.dist, P.y + Math.sin(az) * Math.cos(o.el) * o.dist, 0.8 + Math.sin(o.el) * o.dist);
    camera.lookAt(P.x, P.y, 1.0); camera.fov = 60;
  }
  if (G.shake > 0) { camera.position.x += rnd(-1, 1) * G.shake * 0.3; camera.position.y += rnd(-1, 1) * G.shake * 0.3; camera.position.z += rnd(-1, 1) * G.shake * 0.2; G.shake -= dt; }
  if (cam !== 1) camera.near = 0.15;
  camera.updateProjectionMatrix();
}
// mirrors
const mirRT = [0, 1].map(() => new T.WebGLRenderTarget(320, 180));
const mirCam = new T.PerspectiveCamera(48, 320 / 180, 0.3, 300); mirCam.up.set(0, 0, 1);
const quadScene = new T.Scene(), quadCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const quadMats = mirRT.map(rt => { const t = rt.texture; t.wrapS = T.RepeatWrapping; t.repeat.set(-1, 1); t.offset.set(1, 0); return new T.MeshBasicMaterial({ map: t, fog: false }); });
const quad = new T.Mesh(new T.PlaneGeometry(2, 2), quadMats[0]); quadScene.add(quad);
function renderMirrors() {
  const sides = [1, -1];
  for (let i = 0; i < 2; i++) {
    const sd = sides[i]; tmpV.set(0.75, sd * 1.22, 1.12); body.localToWorld(tmpV); tmpV2.set(-30, sd * 8.2, 0.95); body.localToWorld(tmpV2);
    mirCam.position.copy(tmpV); mirCam.lookAt(tmpV2); mirCam.updateMatrixWorld();
    cabinG.visible = false; wiperG.visible = false; stG.visible = false;
    renderer.setRenderTarget(mirRT[i]); renderer.render(scene, mirCam);
    cabinG.visible = true; stG.visible = true; wiperG.visible = true;
  }
  renderer.setRenderTarget(null);
}
function drawMirrors() {
  // setViewport/setScissor take CSS pixels (three multiplies by the pixel ratio itself)
  const W = window.innerWidth, H = window.innerHeight;
  const mw = Math.round(W * (IS_TOUCH ? 0.17 : 0.22)), mh = Math.round(mw * 180 / 320), y = Math.round(H * (IS_TOUCH ? 0.5 : 0.34));
  const pad = IS_TOUCH ? 62 : Math.round(W * 0.015), xs = [pad, W - mw - pad];
  renderer.autoClear = false; renderer.setScissorTest(true);
  for (let i = 0; i < 2; i++) {
    renderer.setViewport(xs[i], y, mw, mh); renderer.setScissor(xs[i], y, mw, mh); quad.material = quadMats[i]; renderer.clear(true, true, false); renderer.render(quadScene, quadCam);
  }
  renderer.setScissorTest(false); renderer.setViewport(0, 0, W, H); renderer.autoClear = true;
  for (const [e, x] of [[$('mirL'), xs[0]], [$('mirR'), xs[1]]]) { e.style.display = 'block'; e.style.left = x + 'px'; e.style.bottom = y + 'px'; e.style.width = mw + 'px'; e.style.height = mh + 'px'; }
}
function resize() {
  const w = window.innerWidth, h = window.innerHeight; renderer.setSize(w, h, false); canvas.style.width = w + 'px'; canvas.style.height = h + 'px'; camera.aspect = w / h; camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize); resize();

function render() {
  updCamera(1 / 60);
  wiperG.visible = true; // wipers are real parts of the car: visible from every camera
  // hide far vehicles / people (cheap culling)
  const cx = camera.position.x, cy = camera.position.y;
  for (const c of cars) if (c.mode !== 'idle') c.g.visible = (c.x - cx) ** 2 + (c.y - cy) ** 2 < 280 * 280;
  for (const g of groups) for (const w of g.members) w.fig.root.visible = (w.x - cx) ** 2 + (w.y - cy) ** 2 < 150 * 150;
  for (const p of pass) if (p.state !== 'onbus') p.fig.root.visible = (p.x - cx) ** 2 + (p.y - cy) ** 2 < 150 * 150;
  rainStep(1 / 60);
  if (G.cam === 1) renderMirrors();
  renderer.render(scene, camera);
  if (G.cam === 1) drawMirrors(); else { $('mirL').style.display = 'none'; $('mirR').style.display = 'none'; }
}

/* ------------------------------------------------------------------- HUD */
const mini = $('mini'), mx = mini.getContext('2d');
let miniBase = null, mb = null;
{
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (let i = 0; i < Road.n; i++) { x0 = Math.min(x0, Road.X[i]); x1 = Math.max(x1, Road.X[i]); y0 = Math.min(y0, Road.Y[i]); y1 = Math.max(y1, Road.Y[i]); }
  const pad = 10, sc = Math.min((mini.width - 2 * pad) / (x1 - x0), (mini.height - 2 * pad) / (y1 - y0)); mb = { x0, y0, sc, pad, h: mini.height };
  miniBase = document.createElement('canvas'); miniBase.width = mini.width; miniBase.height = mini.height; const c = miniBase.getContext('2d');
  c.strokeStyle = '#8a93a0'; c.lineWidth = 3; c.beginPath(); for (let i = 0; i <= Road.n; i++) { const [px, py] = mp(Road.X[i % Road.n], Road.Y[i % Road.n]); i ? c.lineTo(px, py) : c.moveTo(px, py); } c.stroke();
  c.fillStyle = '#f5a623'; c.font = 'bold 10px sans-serif'; for (const s of stations) { const [px, py] = mp(s.x, s.y); c.fillText('⛽', px - 6, py + 4); }
  c.fillStyle = '#4fc3f7'; for (const g of garages) { const [px, py] = mp(g.x, g.y); c.fillText('🔧', px - 6, py + 4); }
}
function mp(x, y) { return [mb.pad + (x - mb.x0) * mb.sc, mb.h - mb.pad - (y - mb.y0) * mb.sc]; }
function fmtTime(m) { const h = Math.floor(m / 60) % 24, mi = Math.floor(m % 60); return String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0'); }
const E = {}; ['spd', 'pts', 'clock', 'wx', 'fuelBar', 'fuelTxt', 'dmgBar', 'dmgTxt', 'fIc', 'iEng', 'iHb', 'iLt', 'iL', 'iR', 'iWp', 'alert', 'garage', 'hint', 'gear'].forEach(k => E[k] = $(k));
let hudT = 0;
function hud(dt) {
  hudT -= dt; if (hudT > 0) return; hudT = 0.05;
  const kmh = Math.abs(P.v) * 3.6; E.spd.textContent = Math.round(kmh); E.gear.textContent = P.v < -0.3 ? 'R' : (P.engine ? (Math.abs(P.v) < 0.3 ? 'N' : 'D') : 'P');
  E.pts.textContent = Math.round(Score.pts); E.clock.textContent = fmtTime(Env.tmin); E.wx.textContent = Env.weather;
  E.fuelBar.style.width = P.fuel + '%'; E.fuelTxt.textContent = Math.round(P.fuel) + '%'; E.fuelBar.className = P.fuel < 20 ? 'low' : '';
  const blink = Math.floor(G.alert.fuel * 2) % 2 === 0; E.fIc.className = P.fuel < 20 ? (blink ? 'on' : 'off') : '';
  E.dmgBar.style.width = P.damage + '%'; E.dmgTxt.textContent = Math.round(P.damage) + '%';
  E.iEng.className = P.engine ? 'on' : ''; E.iHb.className = P.hb ? 'red' : ''; E.iLt.className = P.lights ? 'on' : '';
  const bl = Math.floor(G.t * 3) % 2 === 0; E.iL.className = P.ind === 1 && bl ? 'on' : ''; E.iR.className = P.ind === 2 && bl ? 'on' : ''; E.iWp.className = P.wipers ? 'on' : '';
  let txt = '', cls = '';
  if (G.alert.police > 0) { txt = '🚓 POLICE FINE'; cls = 'police'; }
  else if (G.alert.txtT > 0) { txt = G.alert.txt; cls = 'warn'; }
  else if (emergencyNear > 0) { txt = '🚨 EMERGENCY VEHICLE BEHIND – GIVE WAY'; cls = 'warn'; }
  else if (P.fuel < 20 && blink) { txt = '⛽ LOW FUEL'; cls = 'warn'; }
  else if (G.nearStation && !G.inBay && P.fuel < 99 && Math.abs(P.v) < 8) { txt = '⛽ Fuel station: drive between the pumps and stop to refuel'; cls = 'info'; }
  else if (!P.engine && P.fuel > 0) { txt = 'Press E to start the engine' + (P.hb ? ', B to release handbrake' : ''); cls = 'info'; }
  else if (P.hb) { txt = 'Handbrake is on – press B'; cls = 'info'; }
  E.alert.textContent = txt; E.alert.className = txt ? cls : 'hidden';
  E.garage.textContent = G.inGarage && P.damage > 0.5 ? 'Repairing… hold still ' + Math.max(0, 3 - P.garageT).toFixed(1) + 's' : (G.refuelling ? 'Refuelling…' : '');
  E.garage.className = E.garage.textContent ? '' : 'hidden';
  // minimap
  mx.clearRect(0, 0, mini.width, mini.height); mx.drawImage(miniBase, 0, 0);
  for (const c of cars) { if (c.mode === 'idle') continue; const [px, py] = mp(c.x, c.y); mx.fillStyle = c.emerg ? '#ff3b3b' : c.kind === 'police' ? '#3b7bff' : '#c9d1d9'; mx.fillRect(px - 1.5, py - 1.5, 3, 3); }
  const [px, py] = mp(P.x, P.y); mx.save(); mx.translate(px, py); mx.rotate(-P.h); mx.fillStyle = '#ff4d4d'; mx.beginPath(); mx.moveTo(7, 0); mx.lineTo(-5, 4.5); mx.lineTo(-5, -4.5); mx.closePath(); mx.fill(); mx.restore();
}

/* ---------------------------------------------------------------- input */
function action(code) {
  switch (code) {
    case 'KeyE': if (P.engine) P.engine = false; else if (P.fuel > 0) { P.engine = true; } else UI.toast('No fuel', 'bad'); break;
    case 'KeyB': P.hb = !P.hb; break;
    case 'KeyL': P.lights = !P.lights; break;
    case 'KeyP': P.wipers = !P.wipers; break;
    case 'BracketLeft': P.ind = P.ind === 1 ? 0 : 1; break;
    case 'BracketRight': P.ind = P.ind === 2 ? 0 : 2; break;
    case 'KeyC': G.cam = (G.cam + 1) % 4; UI.toast(['Chase view', 'Cabin view', 'Front view', 'Orbit view (drag to rotate)'][G.cam], 'info'); break;
    case 'KeyR': rescue(); break;
    case 'KeyM': document.body.classList.toggle('nomini'); break;
    case 'KeyQ': Q.level = (Q.level + 2) % 3; applyQuality(); UI.toast('Graphics: ' + ['Low', 'Medium', 'High'][Q.level], 'info'); break;
    case 'F1': case 'Slash': $('help').classList.toggle('hidden'); break;
  }
}
addEventListener('keydown', e => {
  if (e.repeat && !/^Arrow|KeyW|KeyA|KeyS|KeyD/.test(e.code)) return;
  keys[e.code] = true; Snd.init();
  if (/^(Arrow|Space)/.test(e.code)) e.preventDefault();
  if (e.code === 'Escape') { if (G.started && $('end').classList.contains('hidden')) togglePause(); return; }
  if (!G.started || G.paused) return;
  action(e.code);
});
addEventListener('keyup', e => { keys[e.code] = false; });
function rescue() {
  const q = Road.place(P.s, 1.75, {}); const hd = Math.atan2(q.ty, q.tx);
  P.x = q.x; P.y = q.y; P.h = hd; P.v = 0; P.steer = 0;
  if (P.fuel <= 0) { P.fuel = 20; addPts(-100, 'Rescue fuel', 'bad'); }
  UI.toast('Car placed back on the road', 'info');
}
let drag = false, lx = 0, ly = 0;
canvas.addEventListener('pointerdown', e => { drag = true; lx = e.clientX; ly = e.clientY; });
addEventListener('pointerup', () => drag = false); addEventListener('pointercancel', () => drag = false);
addEventListener('pointermove', e => { if (!drag || G.cam !== 3 || G.paused) return; G.orbit.az -= (e.clientX - lx) * 0.01; G.orbit.el = clamp(G.orbit.el + (e.clientY - ly) * 0.008, -0.1, 1.4); lx = e.clientX; ly = e.clientY; });
canvas.addEventListener('wheel', e => { G.orbit.dist = clamp(G.orbit.dist * (1 + Math.sign(e.deltaY) * 0.08), 4, 40); e.preventDefault(); }, { passive: false });
document.querySelectorAll('#touch button').forEach(b => {
  const hold = b.dataset.hold, tap = b.dataset.tap;
  const down = e => { e.preventDefault(); Snd.init(); b.classList.add('act'); if (hold) keys[hold] = true; if (tap && G.started && !G.paused) action(tap); };
  const up = e => { e.preventDefault(); b.classList.remove('act'); if (hold) keys[hold] = false; };
  b.addEventListener('pointerdown', down); b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('pointerleave', up);
  b.addEventListener('contextmenu', e => e.preventDefault());
});
document.addEventListener('contextmenu', e => { if (IS_TOUCH) e.preventDefault(); });
function togglePause(force) {
  if (!G.started) return; const to = force === undefined ? !G.paused : force; if (to === G.paused) return;
  G.paused = to; $('pause').classList.toggle('hidden', !to); for (const k in keys) keys[k] = false;
  if (to) Snd.suspend(); else { Snd.resume(); last = performance.now(); }
}
function fmtDur(t) { const m = Math.floor(t / 60), sec = Math.floor(t % 60); return m + ' min ' + String(sec).padStart(2, '0') + ' s'; }
function endGame() {
  G.paused = true; $('pause').classList.add('hidden'); Snd.suspend();
  const st = G.stats;
  $('stats').innerHTML = [['Final score', Math.round(Score.pts)], ['Time played', fmtDur(G.t)], ['Distance driven', (st.dist / 1000).toFixed(2) + ' km'], ['Top speed', Math.round(st.top) + ' km/h'], ['Overtakes', st.over], ['Accidents', st.acc], ['Pedestrians hit', st.ped]].map(r => '<div><span>' + r[0] + '</span><b>' + r[1] + '</b></div>').join('');
  $('end').classList.remove('hidden');
}
$('menuBtn').addEventListener('click', () => { Snd.init(); togglePause(true); });
$('resume').addEventListener('click', () => togglePause(false));
if ($('mapBtn')) $('mapBtn').addEventListener('click', () => action('KeyM'));
$('endBtn').addEventListener('click', endGame);
$('again').addEventListener('click', () => location.reload());
$('gfx').addEventListener('click', () => { Q.level = (Q.level + 2) % 3; applyQuality(); });
$('fsBtn').addEventListener('click', () => { try { const d = document.documentElement; if (document.fullscreenElement) document.exitFullscreen(); else (d.requestFullscreen || d.webkitRequestFullscreen).call(d); } catch (e) {} });
document.addEventListener('visibilitychange', () => { if (document.hidden) togglePause(true); });
// horn is audible only while H is held
function audioFrame() {
  Snd.update(P.engine, Math.abs(P.v), P.thr, !!keys.KeyH && G.started, sirenLevel, sirenFast, Env.rain);
}

/* --------------------------------------------------------------- loop */
let last = performance.now(), acc = 0, fps = 0, fcnt = 0, ftime = 0;
function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (G.started && !G.paused) {
    acc += dt; let n = 0; while (acc >= 1 / 60 && n < 6) { step(1 / 60); acc -= 1 / 60; n++; } if (n === 6) acc = 0;
    audioFrame(); hud(dt);
  } else { updEnv(dt * 0.2); }
  if (!G.paused || !G.started) render();
  ftime += dt; fcnt++;
  if (ftime > 1) {
    fps = fcnt / ftime; ftime = 0; fcnt = 0; $('fps').textContent = Math.round(fps) + ' fps';
    if (G.started && !G.paused && G.t > 5) { Q.slow = fps < 24 ? Q.slow + 1 : 0; if (Q.slow >= 3 && Q.level > 0) { Q.level--; Q.slow = 0; applyQuality(); UI.toast('Lower graphics for smoother play', 'info'); } }
  }
}
$('go').addEventListener('click', () => { $('start').classList.add('hidden'); G.started = true; Snd.init(); last = performance.now(); });
$('loading').classList.add('hidden'); $('go').disabled = false; $('go').textContent = 'Start driving';
applyQuality();
if (IS_TOUCH) document.body.classList.add('nomini');
if (IS_TOUCH) $('helpTouch') && ($('helpTouch').classList.remove('hidden'));
// seed visuals
step(1 / 60); render();
requestAnimationFrame(frame);
window.__G = { Q, togglePause, endGame, action, step, P, cars, groups, pass, G, Score, Env, keys, props, Road, FP, render, stations, garages, ROLE, setCam: c => G.cam = c, start: () => { $('go').click(); } };
})();
