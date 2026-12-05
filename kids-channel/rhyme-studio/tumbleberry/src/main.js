// Tumbleberry Town rhyme renderer. draw(t) is a pure function of film time t.
import * as THREE from 'three';
import { makeEngine, RES, AA } from './engine.js';

const W = 1080, H = 1920;
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const seg = (t, a, b) => clamp((t - a) / ((b - a) || 1e-6));
const eio = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const eob = (t) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
const V = (x, y, z) => new THREE.Vector3(x, y, z);

const cv = document.getElementById('cv'), GL = document.getElementById('gl');
const ctx = cv.getContext('2d');
const OP = (window.OP = { ready: false });

// ---------- materials ----------
const M = {
  berry: new THREE.MeshPhysicalMaterial({ color: '#7B52E0', roughness: 0.32, clearcoat: 0.35, clearcoatRoughness: 0.45, sheen: 0.4, sheenColor: '#C9B6FF' }),
  berryDark: new THREE.MeshStandardMaterial({ color: '#4B2CA8', roughness: 0.5 }),
  leaf: new THREE.MeshStandardMaterial({ color: '#4FC46A', roughness: 0.45 }),
  white: new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.25 }),
  pupil: new THREE.MeshStandardMaterial({ color: '#1A0F35', roughness: 0.2 }),
  cheek: new THREE.MeshStandardMaterial({ color: '#FF8FB8', roughness: 0.6, transparent: true, opacity: 0.85 }),
  mouth: new THREE.MeshStandardMaterial({ color: '#2A1450', roughness: 0.5 }),
  star: new THREE.MeshStandardMaterial({ color: '#FFD84A', emissive: '#FFB800', emissiveIntensity: 0.45, roughness: 0.35 }),
  moon: new THREE.MeshStandardMaterial({ color: '#FFF3C4', emissive: '#FFE79A', emissiveIntensity: 1.1, roughness: 0.8 }),
  moonFace: new THREE.MeshBasicMaterial({ color: '#B8923A' }),
  hill1: new THREE.MeshStandardMaterial({ color: '#3E9B6B', roughness: 0.9 }),
  hill2: new THREE.MeshStandardMaterial({ color: '#2F7F5E', roughness: 0.9 }),
  grass: new THREE.MeshStandardMaterial({ color: '#4BAE73', roughness: 0.95 }),
  trunk: new THREE.MeshStandardMaterial({ color: '#8A5A3B', roughness: 0.8 }),
  crown: new THREE.MeshStandardMaterial({ color: '#3FA66A', roughness: 0.7 }),
  wood: new THREE.MeshStandardMaterial({ color: '#C98A52', roughness: 0.6 }),
  sheet: new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.8 }),
  blanket: new THREE.MeshStandardMaterial({ color: '#FF8FB8', roughness: 0.75 }),
  flowerA: new THREE.MeshStandardMaterial({ color: '#FFB3D1', roughness: 0.6 }),
  flowerB: new THREE.MeshStandardMaterial({ color: '#9AD7FF', roughness: 0.6 }),
  flowerC: new THREE.MeshStandardMaterial({ color: '#FFE36E', roughness: 0.6 }),
};
const shadowy = (o) => { o.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } }); return o; };
const mesh = (g, m, p = [0, 0, 0], s = [1, 1, 1]) => { const x = new THREE.Mesh(g, m); x.position.set(...p); x.scale.set(...s); return x; };
const SPH = new THREE.SphereGeometry(1, 48, 32);

// ---------- Tumble ----------
function makeTumble() {
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  body.add(mesh(SPH, M.berry, [0, 0.5, 0], [0.5, 0.5, 0.5]));
  const leafL = mesh(SPH, M.leaf, [-0.12, 1.02, 0], [0.2, 0.06, 0.1]); leafL.rotation.z = 0.5;
  const leafR = mesh(SPH, M.leaf, [0.13, 1.04, 0], [0.22, 0.06, 0.1]); leafR.rotation.z = -0.45;
  body.add(leafL, leafR, mesh(SPH, M.leaf, [0, 0.99, 0], [0.04, 0.05, 0.04]));
  const eyes = new THREE.Group(); eyes.position.set(0, 0.56, 0); body.add(eyes);
  for (const sx of [-1, 1]) {
    const e = new THREE.Group(); e.position.set(sx * 0.16, 0, 0.42);
    e.add(mesh(SPH, M.white, [0, 0, 0], [0.095, 0.12, 0.06]));
    e.add(mesh(SPH, M.pupil, [sx * 0.01, -0.01, 0.045], [0.058, 0.07, 0.03]));
    e.add(mesh(SPH, M.white, [sx * 0.01 + 0.02, 0.025, 0.07], [0.018, 0.018, 0.01]));
    eyes.add(e);
  }
  body.add(mesh(SPH, M.cheek, [-0.3, 0.42, 0.37], [0.08, 0.05, 0.03]), mesh(SPH, M.cheek, [0.3, 0.42, 0.37], [0.08, 0.05, 0.03]));
  const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.018, 12, 24, Math.PI), M.mouth);
  mouth.position.set(0, 0.42, 0.47); mouth.rotation.z = Math.PI; body.add(mouth);
  const feet = [mesh(SPH, M.berryDark, [-0.2, 0.05, 0.12], [0.12, 0.06, 0.16]), mesh(SPH, M.berryDark, [0.2, 0.05, 0.12], [0.12, 0.06, 0.16])];
  root.add(...feet);
  shadowy(root);
  return { root, body, eyes, mouth };
}

// ---------- star with face ----------
function starShape(R = 0.32, r = 0.15) {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) { const a = Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r : R; const x = Math.cos(a) * rr, y = Math.sin(a) * rr; i ? s.lineTo(x, y) : s.moveTo(x, y); }
  s.closePath(); return s;
}
const STAR_G = new THREE.ExtrudeGeometry(starShape(), { depth: 0.06, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 6 });
STAR_G.translate(0, 0, -0.03);
function makeStar() {
  const g = new THREE.Group(), inner = new THREE.Group(); g.add(inner);
  inner.add(new THREE.Mesh(STAR_G, M.star));
  const eyes = new THREE.Group(); inner.add(eyes);
  for (const sx of [-1, 1]) eyes.add(mesh(SPH, M.pupil, [sx * 0.06, 0.03, 0.1], [0.025, 0.035, 0.015]));
  const sm = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.01, 8, 16, Math.PI), M.mouth); sm.position.set(0, -0.03, 0.1); sm.rotation.z = Math.PI; inner.add(sm);
  inner.add(mesh(SPH, M.cheek, [-0.1, -0.02, 0.09], [0.03, 0.02, 0.01]), mesh(SPH, M.cheek, [0.1, -0.02, 0.09], [0.03, 0.02, 0.01]));
  const light = new THREE.PointLight('#FFD27A', 0, 2.2, 1.5); g.add(light);
  g.traverse((m) => { if (m.isMesh) m.castShadow = true; });
  return { g, inner, eyes, light };
}

// ---------- world ----------
function buildWorld(scene) {
  // sky dome gradient
  const sky = new THREE.Mesh(new THREE.SphereGeometry(80, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms: { uDim: { value: 0 } },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    fragmentShader: `uniform float uDim; varying vec3 vP; void main(){ float h = clamp(vP.y*1.4+0.1,0.,1.);
      vec3 top = vec3(0.10,0.12,0.36), mid = vec3(0.33,0.25,0.62), low = vec3(0.98,0.62,0.66);
      vec3 c = h < 0.35 ? mix(low, mid, h/0.35) : mix(mid, top, (h-0.35)/0.65); c *= 1.0 - uDim*0.35; gl_FragColor = vec4(c,1.); }`,
  }));
  scene.add(sky);
  // tiny background stars
  const pts = [], rnd = (i) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  for (let i = 0; i < 400; i++) { const a = rnd(i) * Math.PI - Math.PI / 2 + Math.PI, e = 0.15 + rnd(i + 99) * 1.2; pts.push(Math.sin(a) * 60 * Math.cos(e), Math.sin(e) * 60, Math.cos(a) * 60 * Math.cos(e)); }
  const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const bgStars = new THREE.Points(pg, new THREE.PointsMaterial({ color: '#FFF6D0', size: 0.35, sizeAttenuation: true, transparent: true, opacity: 0.9 }));
  scene.add(bgStars);
  // moon with sleepy face
  const moon = new THREE.Group(); moon.position.set(-2.4, 5.2, -7);
  moon.add(mesh(SPH, M.moon, [0, 0, 0], [1.1, 1.1, 1.1]));
  for (const sx of [-1, 1]) { const e = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.035, 8, 20, Math.PI), M.moonFace); e.position.set(sx * 0.35, 0.15, 1.08); e.rotation.z = Math.PI; moon.add(e); }
  const ms = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.04, 8, 20, Math.PI), M.moonFace); ms.position.set(0, -0.25, 1.06); ms.rotation.z = Math.PI; moon.add(ms);
  scene.add(moon);
  // ground and hills
  const ground = mesh(new THREE.CircleGeometry(30, 64), M.grass); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  const hills = [[-6, -9, 6, 2.4, M.hill2], [5, -10, 7, 3, M.hill2], [-2, -14, 8, 3.5, M.hill1], [9, -6, 5, 2, M.hill1], [-9, -5, 5, 2.2, M.hill1]];
  for (const [x, z, r, h, m] of hills) { const o = mesh(SPH, m, [x, 0, z], [r, h, r]); o.receiveShadow = true; scene.add(o); }
  // round trees
  for (const [x, z, s] of [[-2.2, -2.2, 1], [2.9, -2.8, 1.2], [-3.4, -4, 1.3], [3.8, -1.2, 0.8]]) {
    const t = new THREE.Group(); t.position.set(x, 0, z); t.scale.setScalar(s);
    t.add(mesh(new THREE.CylinderGeometry(0.08, 0.12, 0.9, 12), M.trunk, [0, 0.45, 0]));
    t.add(mesh(SPH, M.crown, [0, 1.15, 0], [0.55, 0.55, 0.55]), mesh(SPH, M.crown, [0.3, 0.95, 0.1], [0.35, 0.35, 0.35]), mesh(SPH, M.crown, [-0.3, 0.98, 0.05], [0.38, 0.38, 0.38]));
    scene.add(shadowy(t));
  }
  // flowers
  const fm = [M.flowerA, M.flowerB, M.flowerC];
  for (let i = 0; i < 26; i++) {
    const x = (rnd(i + 5) - 0.5) * 7, z = -0.5 - rnd(i + 17) * 3.5 + (rnd(i) > 0.7 ? 2 : 0);
    if (Math.abs(x) < 0.9 && z > -1.2) continue;
    const f = new THREE.Group(); f.position.set(x, 0, z);
    f.add(mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.2, 6), M.crown, [0, 0.1, 0]));
    for (let k = 0; k < 5; k++) { const a = k * Math.PI * 2 / 5; f.add(mesh(SPH, fm[i % 3], [Math.cos(a) * 0.05, 0.22, Math.sin(a) * 0.05], [0.04, 0.02, 0.04])); }
    f.add(mesh(SPH, M.flowerC, [0, 0.23, 0], [0.025, 0.02, 0.025]));
    scene.add(shadowy(f));
  }
  // bed
  const bed = new THREE.Group(); bed.position.set(1.45, 0, -0.3); bed.scale.setScalar(1.6);
  bed.add(mesh(new THREE.BoxGeometry(1.2, 0.25, 1.4), M.wood, [0, 0.2, 0]));
  bed.add(mesh(new THREE.BoxGeometry(1.25, 0.75, 0.1), M.wood, [0, 0.38, -0.7]));
  bed.add(mesh(SPH, M.wood, [-0.62, 0.78, -0.7], [0.07, 0.07, 0.07]), mesh(SPH, M.wood, [0.62, 0.78, -0.7], [0.07, 0.07, 0.07]));
  bed.add(mesh(new THREE.BoxGeometry(1.1, 0.12, 1.3), M.sheet, [0, 0.38, 0]));
  bed.add(mesh(SPH, M.sheet, [0, 0.5, -0.48], [0.42, 0.1, 0.18]));
  const blanket = mesh(new THREE.BoxGeometry(1.16, 0.08, 0.9), M.blanket, [0, 0.47, 0.22]);
  bed.add(blanket); scene.add(shadowy(bed));
  // lights
  scene.add(new THREE.HemisphereLight('#B9B4FF', '#3B5E4A', 1.1));
  const moonL = new THREE.DirectionalLight('#DCE4FF', 2.4); moonL.position.set(-3, 6, 4); moonL.castShadow = true;
  moonL.shadow.mapSize.set(1024, 1024); moonL.shadow.bias = -0.0004; moonL.shadow.normalBias = 0.02; moonL.shadow.radius = 5;
  Object.assign(moonL.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 0.1, far: 20 }); moonL.shadow.camera.updateProjectionMatrix();
  scene.add(moonL);
  const fill = new THREE.DirectionalLight('#FFC9A8', 0.9); fill.position.set(3, 2, 5); scene.add(fill);
  return { sky, moon, bed, blanket, bgStars };
}

// ---------- 2D overlay helpers ----------
function outlinedText(text, x, y, size, fill, stroke = '#3D2491', align = 'center') {
  ctx.font = `800 ${size}px Baloo`; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  ctx.lineWidth = size * 0.2; ctx.strokeStyle = stroke; ctx.strokeText(text, x, y); ctx.fillStyle = fill; ctx.fillText(text, x, y);
}
function drawCaption(t, T) {
  const L = T.lines.find((l) => t >= l.slot && t < l.slot + T.bar);
  if (!L) return;
  const a = clamp(Math.min(seg(t, L.slot, L.slot + 0.15), seg(L.slot + T.bar, L.slot + T.bar - 0.15, t) ? 1 : 1));
  const size = 66; ctx.font = `800 ${size}px Baloo`;
  // wrap into two rows
  const words = L.words, rows = [[], []]; let wsum = 0; const total = words.reduce((s, w) => s + ctx.measureText(w.w + ' ').width, 0);
  for (const w of words) { const ww = ctx.measureText(w.w + ' ').width; (wsum + ww / 2 < total / 2 ? rows[0] : rows[1]).push(w); wsum += ww; }
  ctx.globalAlpha = a;
  rows.forEach((row, ri) => {
    if (!row.length) return;
    const widths = row.map((w) => ctx.measureText(w.w).width), sp = ctx.measureText(' ').width * 1.9;
    const rw = widths.reduce((s, x) => s + x, 0) + sp * (row.length - 1); let x = W / 2 - rw / 2; const y = 1500 + ri * 86;
    row.forEach((w, i) => {
      const on = t >= w.s && t < w.e + 0.05, done = t >= w.s;
      const pop = on ? 1 + 0.12 * Math.sin(seg(t, w.s, w.e) * Math.PI) : 1;
      ctx.save(); ctx.translate(x + widths[i] / 2, y); ctx.scale(pop, pop);
      outlinedText(w.w, 0, 0, size, on ? '#FFD84A' : done ? '#FFFFFF' : '#E6DEFF');
      ctx.restore(); x += widths[i] + sp;
    });
  });
  ctx.globalAlpha = 1;
}
const NUMW = ['One', 'Two', 'Three', 'Four', 'Five'];
function drawCount(t, T) {
  T.lines.slice(0, 5).forEach((L, i) => {
    const k = seg(t, L.s, L.s + 0.45), out = seg(t, L.slot + T.bar - 0.4, L.slot + T.bar);
    if (k <= 0 || out >= 1) return;
    const s = eob(k) * (1 - out);
    ctx.save(); ctx.translate(W / 2, 330); ctx.scale(s, s);
    outlinedText(String(i + 1), 0, -20, 230, '#FFD84A');
    outlinedText(NUMW[i], 0, 120, 70, '#FFFFFF');
    ctx.restore();
  });
}
function drawNotes(t, a0, a1) {
  if (t < a0 || t > a1) return;
  for (let i = 0; i < 4; i++) {
    const p = ((t - a0) * 0.45 + i * 0.25) % 1, x = 300 + i * 170 + Math.sin((t + i) * 3) * 25, y = 1050 - p * 500;
    ctx.globalAlpha = Math.sin(p * Math.PI) * clamp((a1 - t) / 0.3);
    ctx.fillStyle = ['#FF8FB8', '#9AD7FF', '#FFD84A', '#B8F5A0'][i];
    ctx.beginPath(); ctx.ellipse(x, y, 22, 16, -0.4, 0, Math.PI * 2); ctx.fill(); ctx.fillRect(x + 15, y - 70, 7, 70);
    ctx.beginPath(); ctx.moveTo(x + 22, y - 70); ctx.quadraticCurveTo(x + 55, y - 55, x + 42, y - 25); ctx.lineTo(x + 22, y - 50); ctx.fill();
  }
  ctx.globalAlpha = 1;
}
function drawZzz(t, a0) {
  if (t < a0) return;
  for (let i = 0; i < 3; i++) {
    const p = ((t - a0) * 0.5 + i / 3) % 1; ctx.globalAlpha = Math.sin(p * Math.PI);
    outlinedText('z', 780 + p * 120 + i * 10, 820 - p * 260, 60 + i * 18, '#FFFFFF', '#5A37C4');
  }
  ctx.globalAlpha = 1;
}

// ---------- boot ----------
(async () => {
  try {
    await document.fonts.load('800 100px Baloo');
    const script = await (await fetch('script.json', { cache: 'no-store' })).json();
    const T = await (await fetch('data/timing.json', { cache: 'no-store' })).json();
    GL.width = Math.round(1080 * RES); GL.height = Math.round(1920 * RES);
    const E = makeEngine(GL, { w: GL.width, h: GL.height, samples: AA });
    const scene = new THREE.Scene(); scene.environment = E.envMap; scene.environmentIntensity = 0.35;
    const world = buildWorld(scene);
    const tb = makeTumble(); scene.add(tb.root);
    const stars = Array.from({ length: 5 }, () => { const s = makeStar(); scene.add(s.g); return s; });
    const cam = new THREE.PerspectiveCamera(38, W / H, 0.05, 200);
    const L = T.lines, bar = T.bar, beat = T.beat;
    const HOME = [V(-0.85, 3.0, 0), V(0.9, 3.25, -0.2), V(-0.2, 3.6, -0.4), V(0.4, 2.6, 0.2), V(-0.6, 2.35, 0.3)];
    const BED = V(1.45, 0, -0.3);
    const phaseOf = (t) => { let p = -1; L.forEach((l, i) => { if (t >= l.slot) p = i; }); return p; };
    function starPos(k, p, t) {
      if (p <= 1) return HOME[k].clone().add(V(0, Math.sin(t * 2 + k) * 0.06, 0));
      if (p === 2) { const a = k * Math.PI * 2 / 3 + (t - L[2].slot) * 1.8; const n = 3; const aa = k * Math.PI * 2 / n + (t - L[2].slot) * 1.8; return V(Math.cos(aa) * 1.05, 1.55 + Math.sin(aa * 2) * 0.12, Math.sin(aa) * 0.8); }
      if (p === 3) { const a = Math.PI * (0.15 + 0.7 * k / 3); return V(-Math.cos(a) * 1.3, 0.3 + Math.sin(t * 3 + k) * 0.03, -0.35 + Math.sin(a) * 0.1); }
      const a = Math.PI * (0.12 + 0.76 * k / 4); return V(BED.x - Math.cos(a) * 1.0, 1.55 + Math.sin(a) * 0.4 + Math.sin(t * 2 + k) * 0.03, BED.z - 0.1);
    }
    function tumblePose(t, p) {
      // returns position, squash, eyesOpen, rotY
      const bounce = Math.abs(Math.sin(Math.PI * t / beat));
      if (p < 4) return { pos: V(0, bounce * (p === 3 ? 0.04 : 0.1), 0), sq: 1 - 0.05 * (1 - bounce), eye: 1, rotY: p === 2 ? Math.sin(t * 2) * 0.25 : 0 };
      const k = eio(seg(t, L[4].slot + 0.1, L[4].slot + 1.3)), hop = Math.sin(k * Math.PI) * 0.7;
      const target = V(BED.x, 0.5, BED.z - 0.15);
      return { pos: V(lerp(0, target.x, k), lerp(0, target.y, k) + hop, lerp(0, target.z, k)), sq: 1, eye: p === 5 ? 1 - seg(t, L[5].s + 0.8, L[5].s + 1.4) : 1, rotY: 0 };
    }
    const SHOTS = [
      { at: 0, from: [0, 1.7, 8.2], to: [0, 1.35, 5.6], lf: [0, 1.6, 0], lt: [0, 1.25, 0] },
      { at: L[0].slot, from: [1.0, 1.1, 5.4], to: [0.7, 1.3, 5.0], lf: [-0.4, 2.4, 0], lt: [-0.5, 2.6, 0] },
      { at: L[1].slot, from: [-1.1, 1.6, 5.8], to: [-0.8, 1.7, 5.3], lf: [0.1, 2.4, 0], lt: [0.2, 2.5, 0] },
      { at: L[2].slot, from: [-1.5, 2.3, 6.2], to: [1.5, 2.1, 6.0], lf: [0, 1.15, 0], lt: [0, 1.15, 0] },
      { at: L[3].slot, from: [0, 1.0, 5.6], to: [0, 0.9, 5.0], lf: [0, 0.6, 0], lt: [0, 0.55, 0] },
      { at: L[4].slot, from: [0.4, 1.7, 6.6], to: [1.5, 1.8, 6.0], lf: [0.6, 1.0, -0.2], lt: [1.45, 1.1, -0.3] },
      { at: L[5].slot, from: [1.45, 1.6, 5.6], to: [1.45, 1.35, 4.4], lf: [1.45, 1.05, -0.3], lt: [1.45, 0.95, -0.3] },
      { at: L[5].slot + bar, from: [1.45, 1.35, 4.4], to: [0.9, 2.2, 8.0], lf: [1.45, 0.95, -0.3], lt: [0.9, 1.6, -0.5] },
    ];
    const shotAt = (t) => { let i = 0; SHOTS.forEach((s, j) => { if (t >= s.at) i = j; }); return i; };

    function draw(t) {
      t = clamp(t, 0, T.dur - 1e-4);
      const p = phaseOf(t);
      // stars
      stars.forEach((s, k) => {
        const born = L[k].s, vis = t >= born;
        s.g.visible = vis; if (!vis) return;
        let pos = starPos(k, p, t);
        const blendStart = L[p] ? L[p].slot : 0;
        if (p >= 2 && p - 1 >= k) { const prev = starPos(k, p - 1, blendStart); pos = prev.lerp(pos, eio(seg(t, blendStart, blendStart + 0.9))); }
        s.g.position.copy(pos);
        const sc = eob(seg(t, born, born + 0.5)) * (p >= 5 ? lerp(1, 0.85, seg(t, L[5].s, L[5].s + 1)) : 1);
        s.g.scale.setScalar(Math.max(0.001, sc) * 0.62);
        s.g.lookAt(cam.position);
        let rz = 0; if (p === 0 && k === 0) rz = Math.sin((t - born) * 8) * 0.35;
        if (p === 1) rz = Math.sin(t * 4 + k) * 0.2;
        if (p === 2) rz = (t - L[2].slot) * 4 + k;
        s.inner.rotation.z = rz * (p === 2 ? 0.5 : 1);
        s.eyes.scale.y = p === 5 ? 1 - 0.85 * seg(t, L[5].s + 1, L[5].s + 1.6) : (Math.sin(t * 1.3 + k * 2) > 0.985 ? 0.15 : 1);
        s.light.intensity = 0.5;
        M.star.emissiveIntensity = p >= 5 ? lerp(0.45, 0.3, seg(t, L[5].s, L[5].s + 2)) : 0.45;
      });
      // Tumble
      const tp = tumblePose(t, p);
      tb.root.position.copy(tp.pos); tb.body.scale.set(1 / Math.sqrt(tp.sq), tp.sq, 1 / Math.sqrt(tp.sq)); tb.root.rotation.y = tp.rotY;
      let lookUp = p <= 1 ? 0.25 : 0; tb.eyes.rotation.x = -lookUp * 0.3;
      const blink = (Math.sin(t * 1.1) > 0.992) ? 0.1 : 1;
      tb.eyes.scale.y = Math.max(0.08, tp.eye * blink);
      tb.root.rotation.z = p === 0 ? Math.sin(t * 3) * 0.05 : (p === 1 ? Math.sin(t * Math.PI / beat) * 0.12 : 0);
      // blanket pulls up
      const bk = p >= 4 ? eio(seg(t, L[4].slot + 1.3, L[4].slot + 2.2)) : 0;
      world.blanket.scale.set(1, lerp(1, 2.2, bk), lerp(0.25, 1, bk)); world.blanket.position.set(0, lerp(0.47, 0.52, bk), lerp(0.55, 0.25, bk));
      world.sky.material.uniforms.uDim.value = p >= 5 ? seg(t, L[5].s, L[5].s + 3) : 0;
      // camera
      const si = shotAt(t), S = SHOTS[si], end = si < SHOTS.length - 1 ? SHOTS[si + 1].at : T.dur, k = eio(seg(t, S.at, end));
      cam.position.set(...S.from.map((v, i) => lerp(v, S.to[i], k)));
      cam.lookAt(...S.lf.map((v, i) => lerp(v, S.lt[i], k)));
      const focus = cam.position.distanceTo(p >= 4 ? BED : V(0, 1, 0));
      E.render(scene, cam, { bloom: 0.28, bloomThreshold: 0.9, focus, aperture: 0.0008, maxblur: 0.005, vignette: 0.22, grain: 0.006, sat: 1.1, warm: 0.0, t });
      // 2D
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;
      ctx.drawImage(GL, 0, 0, W, H);
      if (t < L[0].slot) {
        const a = Math.min(seg(t, 0.3, 0.9), 1 - seg(t, L[0].slot - 0.5, L[0].slot));
        ctx.globalAlpha = a; const s = eob(seg(t, 0.3, 1.0));
        ctx.save(); ctx.translate(W / 2, 360); ctx.scale(s, s);
        outlinedText('Tumble', 0, -70, 150, '#FFD84A'); outlinedText('Counts the Stars', 0, 70, 96, '#FFFFFF');
        ctx.restore(); ctx.globalAlpha = 1;
      }
      drawCount(t, T);
      drawNotes(t, L[1].s, L[1].slot + bar);
      drawZzz(t, L[5].s + 1.5);
      if (t >= L[5].slot + bar) {
        const a = seg(t, L[5].slot + bar + 0.2, L[5].slot + bar + 0.8), s = eob(a);
        ctx.globalAlpha = a; ctx.save(); ctx.translate(W / 2, 420); ctx.scale(s, s);
        outlinedText('Goodnight!', 0, 0, 150, '#FFD84A'); outlinedText('Tumbleberry Town', 0, 140, 70, '#FFFFFF');
        ctx.restore(); ctx.globalAlpha = 1;
      }
      drawCaption(t, T);
      const fade = Math.min(clamp(t / 0.3), clamp((T.dur - t) / 0.8));
      if (fade < 1) { ctx.fillStyle = '#000'; ctx.globalAlpha = 1 - fade; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
    }
    OP.duration = () => T.dur; OP.draw = draw;
    OP.frame = (t, q = 0.92) => { draw(t); return cv.toDataURL('image/jpeg', q); };
    OP.shots = () => SHOTS.map((s, i) => ({ id: 's' + i, at: s.at, end: i < SHOTS.length - 1 ? SHOTS[i + 1].at : T.dur, note: '' }));
    OP.captions = () => L.map((l) => ({ s: l.s, e: l.e, text: l.text }));
    OP.cues = () => [];
    OP.ready = true;
  } catch (e) { OP.bootError = String(e && e.stack || e); console.error(e); }
})();
