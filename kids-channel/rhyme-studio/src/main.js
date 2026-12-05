// Tumbleberry Town rhyme renderer (multi-segment). draw(t) is a pure function of film time t.
// data/timing.json (from gen_audio.py) lists blocks: channel intro, rhyme segments, channel outro.
import * as THREE from 'three';
import { makeEngine, RES, AA } from './engine.js';

const W = 1080, H = 1920;
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const seg = (t, a, b) => clamp((t - a) / ((b - a) || 1e-6));
const eio = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const ein = (t) => t * t;
const eob = (t) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const rnd = (i) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const TAU = Math.PI * 2;

const cv = document.getElementById('cv'), GL = document.getElementById('gl');
const ctx = cv.getContext('2d');
const OP = (window.OP = { ready: false });

// ---------------- materials ----------------
const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.55, ...o });
const M = {
  berry: new THREE.MeshPhysicalMaterial({ color: '#7B52E0', roughness: 0.32, clearcoat: 0.35, clearcoatRoughness: 0.45, sheen: 0.4, sheenColor: '#C9B6FF' }),
  berryDark: std('#4B2CA8', { roughness: 0.5 }), leaf: std('#4FC46A', { roughness: 0.45 }), white: std('#FFFFFF', { roughness: 0.25 }),
  pupil: std('#1A0F35', { roughness: 0.2 }), cheek: std('#FF8FB8', { roughness: 0.6, transparent: true, opacity: 0.85 }), mouth: std('#2A1450', { roughness: 0.5 }),
  trunk: std('#8A5A3B', { roughness: 0.8 }), crown: std('#3FA66A', { roughness: 0.7 }), pine: std('#2F8A5A', { roughness: 0.7 }),
  wood: std('#C98A52', { roughness: 0.6 }), sheet: std('#FFFFFF', { roughness: 0.8 }), blanket: std('#FF8FB8', { roughness: 0.75 }),
  snow: std('#F7FBFF', { roughness: 0.9 }), carrot: std('#FF8A2A'), coal: std('#222'),
  water: new THREE.MeshPhysicalMaterial({ color: '#4FB6E8', roughness: 0.08, metalness: 0.0, clearcoat: 1, transparent: true, opacity: 0.92 }),
  lily: std('#5CC46B'), reed: std('#6BA84A'), basket: std('#B9783F', { roughness: 0.8 }),
  cloud: std('#FFFFFF', { roughness: 1 }), darkCloud: std('#8D97AB', { roughness: 1 }),
  sun: std('#FFE15A', { emissive: '#FFC21A', emissiveIntensity: 1.0 }), moon: std('#FFF3C4', { emissive: '#FFE79A', emissiveIntensity: 1.1, roughness: 0.8 }),
  face: new THREE.MeshBasicMaterial({ color: '#B8743A' }),
};
const shadowy = (o) => { o.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } }); return o; };
const SPH = new THREE.SphereGeometry(1, 40, 28);
const mesh = (g, m, p = [0, 0, 0], s = [1, 1, 1]) => { const x = new THREE.Mesh(g, m); x.position.set(...p); x.scale.set(...s); return x; };
const arcMouth = (r, th, m = M.mouth) => { const x = new THREE.Mesh(new THREE.TorusGeometry(r, th, 8, 18, Math.PI), m); x.rotation.z = Math.PI; return x; };

// ---------------- Tumble ----------------
function makeTumble() {
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  body.add(mesh(SPH, M.berry, [0, 0.5, 0], [0.5, 0.5, 0.5]));
  const lL = mesh(SPH, M.leaf, [-0.12, 1.02, 0], [0.2, 0.06, 0.1]); lL.rotation.z = 0.5;
  const lR = mesh(SPH, M.leaf, [0.13, 1.04, 0], [0.22, 0.06, 0.1]); lR.rotation.z = -0.45;
  body.add(lL, lR, mesh(SPH, M.leaf, [0, 0.99, 0], [0.04, 0.05, 0.04]));
  const eyes = new THREE.Group(); eyes.position.set(0, 0.56, 0); body.add(eyes);
  for (const sx of [-1, 1]) {
    const e = new THREE.Group(); e.position.set(sx * 0.16, 0, 0.42);
    e.add(mesh(SPH, M.white, [0, 0, 0], [0.095, 0.12, 0.06]), mesh(SPH, M.pupil, [sx * 0.01, -0.01, 0.045], [0.058, 0.07, 0.03]), mesh(SPH, M.white, [sx * 0.01 + 0.02, 0.025, 0.07], [0.018, 0.018, 0.01]));
    eyes.add(e);
  }
  body.add(mesh(SPH, M.cheek, [-0.3, 0.42, 0.37], [0.08, 0.05, 0.03]), mesh(SPH, M.cheek, [0.3, 0.42, 0.37], [0.08, 0.05, 0.03]));
  const mouth = arcMouth(0.08, 0.018); mouth.position.set(0, 0.42, 0.47); body.add(mouth);
  const open = mesh(SPH, M.mouth, [0, 0.4, 0.46], [0.07, 0.05, 0.03]); open.visible = false; body.add(open);
  root.add(mesh(SPH, M.berryDark, [-0.2, 0.05, 0.12], [0.12, 0.06, 0.16]), mesh(SPH, M.berryDark, [0.2, 0.05, 0.12], [0.12, 0.06, 0.16]));
  shadowy(root);
  return { root, body, eyes, mouth, open };
}

// ---------------- counted objects ----------------
function face(parent, s, z, y = 0, eyeCol = M.pupil) {
  const eyes = new THREE.Group(); parent.add(eyes);
  for (const sx of [-1, 1]) eyes.add(mesh(SPH, eyeCol, [sx * 0.19 * s, y + 0.09 * s, z], [0.075 * s, 0.1 * s, 0.04 * s]));
  const m = arcMouth(0.11 * s, 0.028 * s); m.position.set(0, y - 0.08 * s, z); parent.add(m);
  parent.add(mesh(SPH, M.cheek, [-0.3 * s, y - 0.06 * s, z - 0.01], [0.08 * s, 0.055 * s, 0.03 * s]), mesh(SPH, M.cheek, [0.3 * s, y - 0.06 * s, z - 0.01], [0.08 * s, 0.055 * s, 0.03 * s]));
  return eyes;
}
function starShape(R = 0.32, r = 0.15) {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) { const a = Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r : R; i ? s.lineTo(Math.cos(a) * rr, Math.sin(a) * rr) : s.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); }
  s.closePath(); return s;
}
const STAR_G = new THREE.ExtrudeGeometry(starShape(), { depth: 0.06, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 5 }); STAR_G.translate(0, 0, -0.03);
const RAINBOW = ['#FF4D4D', '#FF9A3C', '#FFD93C', '#5CD65C', '#4DA6FF'];
const OBJ = {
  star: (k) => { const g = new THREE.Group(); g.add(new THREE.Mesh(STAR_G, std('#FFD84A', { emissive: '#FFB800', emissiveIntensity: 0.45, roughness: 0.35 }))); const e = face(g, 0.32, 0.1); return { g, eyes: e, glow: '#FFD27A', scale: 0.62 }; },
  apple: (k) => { const g = new THREE.Group(); g.add(mesh(SPH, std('#E83B3B', { roughness: 0.3 }), [0, 0, 0], [0.24, 0.22, 0.24])); g.add(mesh(new THREE.CylinderGeometry(0.012, 0.016, 0.1, 6), M.trunk, [0, 0.24, 0])); const lf = mesh(SPH, M.leaf, [0.06, 0.27, 0], [0.06, 0.02, 0.035]); lf.rotation.z = -0.5; g.add(lf); const e = face(g, 0.22, 0.2); return { g, eyes: e, scale: 1, groundY: 0.22 }; },
  duck: (k) => { const g = new THREE.Group(), y = std('#FFD23C', { roughness: 0.45 }); g.add(mesh(SPH, y, [0, 0.12, -0.05], [0.22, 0.16, 0.26]), mesh(SPH, y, [0, 0.34, 0.08], [0.14, 0.14, 0.14])); const bk = mesh(SPH, std('#FF8A1F'), [0, 0.31, 0.22], [0.07, 0.035, 0.07]); g.add(bk); g.add(mesh(SPH, y, [0, 0.2, -0.27], [0.06, 0.06, 0.06])); const e = face(g, 0.13, 0.205, 0.37); return { g, eyes: e, scale: 1, groundY: 0.02, upright: true }; },
  balloon: (k) => { const g = new THREE.Group(), c = RAINBOW[k % 5]; g.add(mesh(SPH, std(c, { roughness: 0.18, metalness: 0.05 }), [0, 0, 0], [0.26, 0.31, 0.26])); g.add(mesh(new THREE.ConeGeometry(0.04, 0.06, 10), std(c), [0, -0.33, 0])); g.add(mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.75, 4), std('#FFFFFF'), [0, -0.72, 0])); const e = face(g, 0.24, 0.24); return { g, eyes: e, scale: 1 }; },
  butterfly: (k) => { const g = new THREE.Group(), c = ['#FF7EB6', '#9B7BFF', '#4DC3FF', '#FFB347', '#7BE07B'][k % 5]; g.add(mesh(SPH, std('#4A2E6B'), [0, 0, 0], [0.04, 0.16, 0.04])); const head = mesh(SPH, std('#4A2E6B'), [0, 0.17, 0.0], [0.06, 0.06, 0.06]); g.add(head); const wings = []; for (const s of [-1, 1]) { const w = new THREE.Group(); w.add(mesh(SPH, std(c, { roughness: 0.4, side: THREE.DoubleSide }), [s * 0.16, 0.06, 0], [0.16, 0.13, 0.015]), mesh(SPH, std(c, { roughness: 0.4 }), [s * 0.12, -0.1, 0], [0.1, 0.08, 0.015]), mesh(SPH, M.white, [s * 0.17, 0.08, 0.016], [0.04, 0.04, 0.005])); g.add(w); wings.push([w, s]); } const e = new THREE.Group(); for (const sx of [-1, 1]) e.add(mesh(SPH, M.white, [sx * 0.025, 0.19, 0.05], [0.018, 0.022, 0.01])); g.add(e); return { g, eyes: e, wings, scale: 1.2 }; },
  snowflake: (k) => { const g = new THREE.Group(), m = std('#7FC4FF', { emissive: '#4FA8FF', emissiveIntensity: 0.3, roughness: 0.3 }); for (let i = 0; i < 6; i++) { const a = mesh(new THREE.BoxGeometry(0.05, 0.36, 0.03), m, [0, 0, 0]); a.rotation.z = i * Math.PI / 3; a.translateY(0.17); g.add(a); const b = mesh(new THREE.BoxGeometry(0.035, 0.12, 0.025), m); b.rotation.z = i * Math.PI / 3 + 0.7; b.position.set(Math.sin(-i * Math.PI / 3) * 0.24, Math.cos(i * Math.PI / 3) * 0.24, 0); g.add(b); } g.add(mesh(SPH, m, [0, 0, 0], [0.13, 0.13, 0.05])); const e = face(g, 0.12, 0.05); return { g, eyes: e, scale: 0.9, glow: '#BFE4FF' }; },
  firefly: (k) => { const g = new THREE.Group(); g.add(mesh(SPH, std('#5A3E2B'), [0, 0.05, 0], [0.09, 0.09, 0.09])); g.add(mesh(SPH, std('#D9FF6B', { emissive: '#C8FF3A', emissiveIntensity: 1.2 }), [0, -0.1, -0.02], [0.1, 0.12, 0.1])); for (const s of [-1, 1]) { const w = mesh(SPH, std('#FFFFFF', { transparent: true, opacity: 0.55 }), [s * 0.1, 0.12, -0.04], [0.09, 0.04, 0.02]); w.rotation.z = s * 0.5; g.add(w); } const e = face(g, 0.08, 0.085, 0.06, M.white); return { g, eyes: e, scale: 1.3, glow: '#CFFF6A', glowI: 0.9 }; },
  bee: (k) => { const g = new THREE.Group(); g.add(mesh(SPH, std('#FFC928', { roughness: 0.5 }), [0, 0, 0], [0.2, 0.17, 0.17])); for (const x of [-0.06, 0.06]) { const r = mesh(new THREE.TorusGeometry(0.165, 0.025, 8, 24), std('#2B2135'), [x, 0, 0]); r.rotation.y = Math.PI / 2; r.scale.set(1, 0.95, 1); g.add(r); } const wings = []; for (const s of [-1, 1]) { const w = new THREE.Group(); w.add(mesh(SPH, std('#FFFFFF', { transparent: true, opacity: 0.6 }), [s * 0.03, 0.2, -0.04], [0.07, 0.11, 0.02])); w.rotation.z = s * 0.4; g.add(w); wings.push([w, s]); } const e = face(g, 0.13, 0.165, 0.02); return { g, eyes: e, wings, scale: 1.3 }; },
  raindrop: (k) => { const g = new THREE.Group(), m = new THREE.MeshPhysicalMaterial({ color: '#5EB8FF', roughness: 0.1, clearcoat: 1, transparent: true, opacity: 0.9 }); g.add(mesh(SPH, m, [0, 0, 0], [0.2, 0.2, 0.2])); g.add(mesh(new THREE.ConeGeometry(0.17, 0.26, 24), m, [0, 0.24, 0])); const e = face(g, 0.18, 0.17); return { g, eyes: e, scale: 1 }; },
};

// ---------------- worlds ----------------
const SKIES = {
  night: ['#1a1f5c', '#54409e', '#f99ea8'], summernight: ['#0e2346', '#2b4c7a', '#5f86a8'], day: ['#3f9df5', '#8fd0ff', '#e6f6ff'],
  sunset: ['#4f3a8c', '#ff8a7a', '#ffd59a'], snow: ['#5f93d8', '#9cc4f0', '#dcecff'], rain: ['#5d6b85', '#8c99b0', '#bcc6d4'],
};
function skyDome(cols, alt) {
  const c = (h) => new THREE.Color(h);
  const u = { uT: { value: c(cols[0]) }, uM: { value: c(cols[1]) }, uL: { value: c(cols[2]) }, aT: { value: c((alt || cols)[0]) }, aM: { value: c((alt || cols)[1]) }, aL: { value: c((alt || cols)[2]) }, uMix: { value: 0 }, uDim: { value: 0 } };
  return new THREE.Mesh(new THREE.SphereGeometry(80, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms: u,
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    fragmentShader: `uniform vec3 uT,uM,uL,aT,aM,aL; uniform float uMix,uDim; varying vec3 vP; void main(){ float h = clamp(vP.y*1.4+0.1,0.,1.);
      vec3 T=mix(uT,aT,uMix), Mi=mix(uM,aM,uMix), Lo=mix(uL,aL,uMix);
      vec3 col = h < 0.35 ? mix(Lo, Mi, h/0.35) : mix(Mi, T, (h-0.35)/0.65); col *= 1.0 - uDim*0.35; gl_FragColor = vec4(col,1.); }`,
  }));
}
function roundTree(x, z, s, crownM = M.crown) {
  const t = new THREE.Group(); t.position.set(x, 0, z); t.scale.setScalar(s);
  t.add(mesh(new THREE.CylinderGeometry(0.08, 0.12, 0.9, 10), M.trunk, [0, 0.45, 0]));
  t.add(mesh(SPH, crownM, [0, 1.15, 0], [0.55, 0.55, 0.55]), mesh(SPH, crownM, [0.3, 0.95, 0.1], [0.35, 0.35, 0.35]), mesh(SPH, crownM, [-0.3, 0.98, 0.05], [0.38, 0.38, 0.38]));
  return shadowy(t);
}
function pineTree(x, z, s, snowy) {
  const t = new THREE.Group(); t.position.set(x, 0, z); t.scale.setScalar(s);
  t.add(mesh(new THREE.CylinderGeometry(0.07, 0.1, 0.4, 8), M.trunk, [0, 0.2, 0]));
  for (let i = 0; i < 3; i++) { t.add(mesh(new THREE.ConeGeometry(0.55 - i * 0.13, 0.6, 14), M.pine, [0, 0.55 + i * 0.35, 0])); if (snowy) t.add(mesh(new THREE.ConeGeometry(0.3 - i * 0.07, 0.22, 14), M.snow, [0, 0.8 + i * 0.35, 0])); }
  return shadowy(t);
}
function cloud(x, y, z, s, m = M.cloud) { const g = new THREE.Group(); g.position.set(x, y, z); g.scale.setScalar(s); for (const [a, b, r] of [[0, 0, 0.6], [0.6, -0.1, 0.45], [-0.6, -0.12, 0.45], [0.25, 0.3, 0.45]]) g.add(mesh(SPH, m, [a, b, 0], [r, r * 0.85, r * 0.7])); return g; }
function flowers(scene, n, seed, spread = 7, big = 1) {
  const fm = [std('#FFB3D1'), std('#9AD7FF'), std('#FFE36E'), std('#C9A4FF'), std('#FF8A8A')];
  for (let i = 0; i < n; i++) {
    const x = (rnd(i + seed) - 0.5) * spread, z = -0.4 - rnd(i + 17 + seed) * 3.6 + (rnd(i + seed * 3) > 0.7 ? 1.9 : 0);
    if (Math.abs(x) < 0.9 && z > -1.3) continue;
    const f = new THREE.Group(); f.position.set(x, 0, z); f.scale.setScalar(big * (0.8 + rnd(i + 5) * 0.6));
    f.add(mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.2, 6), M.crown, [0, 0.1, 0]));
    for (let k = 0; k < 5; k++) { const a = k * TAU / 5; f.add(mesh(SPH, fm[(i + seed) % 5], [Math.cos(a) * 0.05, 0.22, Math.sin(a) * 0.05], [0.04, 0.02, 0.04])); }
    f.add(mesh(SPH, std('#FFE36E'), [0, 0.23, 0], [0.025, 0.02, 0.025]));
    scene.add(shadowy(f));
  }
}
function particles(n, kind, seed) {
  const pos = new Float32Array(n * 3), base = [];
  for (let i = 0; i < n; i++) base.push([(rnd(i + seed) - 0.5) * 12, rnd(i * 3 + seed) * 7, -0.5 - rnd(i * 7 + seed) * 7, 0.5 + rnd(i + 99) * 0.6]);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial(kind === 'snow' ? { color: '#FFFFFF', size: 0.07 } : { color: '#BFE1FF', size: 0.045, transparent: true, opacity: 0.8 }));
  p.userData.update = (t, amt = 1) => { for (let i = 0; i < n; i++) { const [x, y, z, sp] = base[i]; const v = kind === 'snow' ? 0.5 : 6; pos[i * 3] = x + (kind === 'snow' ? Math.sin(t * sp + i) * 0.2 : 0); pos[i * 3 + 1] = ((y - t * v * sp) % 7 + 7) % 7 - (1 - amt) * 20; pos[i * 3 + 2] = z; } g.attributes.position.needsUpdate = true; };
  return p;
}
function buildWorld(scene, setting) {
  const W_ = { anchors: {} };
  const dayish = ['orchard', 'pond', 'garden', 'meadow'].includes(setting);
  const skyKey = dayish ? 'day' : setting;
  const sky = skyDome(SKIES[skyKey], setting === 'rain' ? SKIES.day : null); scene.add(sky); W_.sky = sky;
  const snowy = setting === 'snow';
  const groundM = std(snowy ? '#DDE8F7' : setting === 'summernight' ? '#2F8F5B' : setting === 'night' ? '#4BAE73' : '#6CCB5F', { roughness: 0.95 });
  const g = mesh(new THREE.CircleGeometry(30, 64), groundM); g.rotation.x = -Math.PI / 2; g.receiveShadow = true; scene.add(g);
  const h1 = std(snowy ? '#E3EEFF' : setting.includes('night') ? '#2F7F5E' : '#58B86A', { roughness: 0.9 }), h2 = std(snowy ? '#CFE0FA' : setting.includes('night') ? '#3E9B6B' : '#7ED67A', { roughness: 0.9 });
  for (const [x, z, r, h, m] of [[-6, -9, 6, 2.4, h1], [5, -10, 7, 3, h1], [-2, -14, 8, 3.5, h2], [9, -6, 5, 2, h2], [-9, -5, 5, 2.2, h2]]) { const o = mesh(SPH, m, [x, 0, z], [r, h, r]); o.receiveShadow = true; scene.add(o); }
  // sky bodies
  if (setting === 'night' || setting === 'summernight') {
    const pts = []; for (let i = 0; i < 400; i++) { const a = rnd(i) * Math.PI + Math.PI / 2, e = 0.15 + rnd(i + 99) * 1.2; pts.push(Math.sin(a) * 60 * Math.cos(e), Math.sin(e) * 60, Math.cos(a) * 60 * Math.cos(e)); }
    const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    scene.add(new THREE.Points(pg, new THREE.PointsMaterial({ color: '#FFF6D0', size: 0.35, transparent: true, opacity: 0.9 })));
    const moon = new THREE.Group(); moon.position.set(setting === 'night' ? -2.4 : 2.6, 5.2, -7); moon.add(mesh(SPH, M.moon, [0, 0, 0], [1.1, 1.1, 1.1]));
    for (const sx of [-1, 1]) { const e = arcMouth(0.16, 0.035, M.face); e.position.set(sx * 0.35, 0.15, 1.08); moon.add(e); }
    const ms = arcMouth(0.25, 0.04, M.face); ms.position.set(0, -0.25, 1.06); moon.add(ms); scene.add(moon);
  } else if (setting !== 'rain') {
    const sun = new THREE.Group(); sun.position.set(setting === 'sunset' ? 2.6 : -2.8, setting === 'sunset' ? 2.6 : 6, -8); const s = setting === 'sunset' ? 1.8 : 1.2;
    sun.add(mesh(SPH, setting === 'sunset' ? std('#FFB35A', { emissive: '#FF8A3A', emissiveIntensity: 1 }) : M.sun, [0, 0, 0], [s, s, s]));
    for (const sx of [-1, 1]) { const e = arcMouth(0.18 * s / 1.2, 0.04, M.face); e.position.set(sx * 0.38 * s / 1.2, 0.18, s * 0.97); sun.add(e); }
    const sm = arcMouth(0.26 * s / 1.2, 0.045, M.face); sm.position.set(0, -0.2, s * 0.96); sun.add(sm); scene.add(sun);
    if (!snowy) for (const [x, y, z, sc] of [[-3, 4.2, -9, 1.3], [3.5, 5, -10, 1.6], [0.5, 6, -12, 1.2]]) scene.add(cloud(x, y, z, sc, setting === 'sunset' ? std('#FFC4D6', { roughness: 1 }) : M.cloud));
  }
  if (setting === 'rain') { W_.clouds = []; for (const [x, y, z, s] of [[-2.5, 4.4, -6, 1.6], [2, 4.8, -7, 1.9], [0, 5.5, -9, 2.2], [-4, 5.6, -10, 1.8]]) { const c = cloud(x, y, z, s, M.darkCloud); scene.add(c); W_.clouds.push(c); } W_.rain = particles(500, 'rain', 3); scene.add(W_.rain);
    // rainbow
    const rb = new THREE.Group(); rb.position.set(0, -0.5, -6); RAINBOW.concat(['#8A5CFF']).forEach((c, i) => rb.add(new THREE.Mesh(new THREE.TorusGeometry(4.2 - i * 0.22, 0.11, 8, 64, Math.PI), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0 })))); scene.add(rb); W_.rainbow = rb;
    const pud = mesh(new THREE.CircleGeometry(0.9, 40), M.water, [0.9, 0.01, 0.4]); pud.rotation.x = -Math.PI / 2; pud.scale.set(1, 0.6, 1); scene.add(pud); }
  if (snowy) { W_.snowP = particles(400, 'snow', 5); scene.add(W_.snowP); for (const [x, z, s] of [[-2.2, -2.4, 1.1], [2.8, -2.8, 1.3], [-3.6, -4.2, 1.4], [3.9, -1.5, 0.9], [-1.2, -4.5, 1]]) scene.add(pineTree(x, z, s, true));
    const sm = new THREE.Group(); sm.position.set(1.25, 0, -0.4); sm.add(mesh(SPH, M.snow, [0, 0.34, 0], [0.36, 0.34, 0.36]), mesh(SPH, M.snow, [0, 0.82, 0], [0.26, 0.25, 0.26]), mesh(SPH, M.snow, [0, 1.17, 0], [0.18, 0.18, 0.18]));
    sm.add(mesh(new THREE.ConeGeometry(0.035, 0.18, 10), M.carrot, [0, 1.16, 0.24])); sm.children[3].rotation.x = Math.PI / 2;
    for (const sx of [-1, 1]) sm.add(mesh(SPH, M.coal, [sx * 0.07, 1.23, 0.16], [0.025, 0.025, 0.025]));
    for (let i = 0; i < 3; i++) sm.add(mesh(SPH, M.coal, [0, 0.95 - i * 0.12 + 0.05, 0.25 - i * 0.01], [0.025, 0.025, 0.025]));
    sm.add(mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.04, 20), std('#FF5A7A'), [0, 1.02, 0]));
    scene.add(shadowy(sm)); W_.snowman = sm; W_.anchors.snowman = V(1.25, 0, -0.4); }
  if (setting === 'orchard') { const tree = new THREE.Group(); tree.position.set(-1.35, 0, -0.9); tree.add(mesh(new THREE.CylinderGeometry(0.14, 0.2, 1.6, 12), M.trunk, [0, 0.8, 0]));
    tree.add(mesh(SPH, M.crown, [0, 2.2, 0], [1.0, 0.85, 0.8]), mesh(SPH, M.crown, [0.55, 1.9, 0.2], [0.6, 0.55, 0.55]), mesh(SPH, M.crown, [-0.55, 1.95, 0.15], [0.6, 0.55, 0.55])); scene.add(shadowy(tree));
    const bk = new THREE.Group(); bk.position.set(0.95, 0, 0.35); bk.add(mesh(new THREE.CylinderGeometry(0.42, 0.32, 0.34, 24, 1, true), M.basket, [0, 0.17, 0]), mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.03, 24), M.basket, [0, 0.02, 0]), mesh(new THREE.TorusGeometry(0.42, 0.03, 8, 30), M.basket, [0, 0.34, 0]));
    bk.children[2].rotation.x = Math.PI / 2; scene.add(shadowy(bk)); for (const [x, z, s] of [[2.8, -2.8, 1.2], [-3.4, -3.6, 1.3], [3.8, -1.2, 0.8]]) scene.add(roundTree(x, z, s)); flowers(scene, 18, 3); }
  if (setting === 'pond') { const pond = mesh(new THREE.CircleGeometry(1.5, 48), M.water, [0.35, 0.012, -1.35]); pond.rotation.x = -Math.PI / 2; pond.scale.set(1.25, 0.85, 1); scene.add(pond); W_.anchors.pond = V(0.35, 0, -1.35);
    for (let i = 0; i < 4; i++) { const l = mesh(new THREE.CircleGeometry(0.16, 20), M.lily, [0.35 + Math.cos(i * 1.7) * 1.3, 0.02, -1.35 + Math.sin(i * 1.7) * 0.8]); l.rotation.x = -Math.PI / 2; scene.add(l); }
    for (let i = 0; i < 14; i++) { const a = rnd(i + 40) * TAU; scene.add(mesh(new THREE.CylinderGeometry(0.015, 0.02, 0.5 + rnd(i) * 0.4, 5), M.reed, [0.35 + Math.cos(a) * 1.95, 0.3, -1.35 + Math.sin(a) * 1.15 - 0.2])); }
    for (const [x, z, s] of [[-2.4, -2.6, 1.1], [3.4, -3.2, 1.2], [-3.6, -4.2, 1.3]]) scene.add(roundTree(x, z, s)); flowers(scene, 14, 7); }
  if (setting === 'meadow') { for (const [x, z, s] of [[2.9, -2.8, 1.2], [-3.4, -4, 1.3], [3.8, -1.2, 0.8]]) scene.add(roundTree(x, z, s)); const tr = roundTree(-1.5, -1.0, 1.5); scene.add(tr); const hive = new THREE.Group(); hive.position.set(-1.1, 1.05, -0.75); for (let i = 0; i < 4; i++) hive.add(mesh(new THREE.TorusGeometry(0.16 - Math.abs(i - 1.5) * 0.03, 0.06, 10, 24), std('#E0A63A', { roughness: 0.7 }), [0, -i * 0.09, 0], [1, 1, 1])); hive.children.forEach((m) => (m.rotation.x = Math.PI / 2)); hive.add(mesh(SPH, std('#3A2A1A'), [0, -0.15, 0.14], [0.045, 0.045, 0.02])); scene.add(shadowy(hive)); flowers(scene, 30, 23, 7, 1.4); }
  if (setting === 'garden') { for (const [x, z, s] of [[-2.6, -3, 1.1], [3.2, -3.2, 1.2]]) scene.add(roundTree(x, z, s)); flowers(scene, 60, 11, 6, 2.2); }
  if (setting === 'sunset') { for (const [x, z, s] of [[-2.2, -2.2, 1], [2.9, -2.8, 1.2], [-3.4, -4, 1.3]]) scene.add(roundTree(x, z, s)); flowers(scene, 20, 13); }
  if (setting === 'summernight') { for (const [x, z, s] of [[-2.2, -2.2, 1], [2.9, -2.8, 1.2], [-3.4, -4, 1.3], [3.8, -1.2, 0.8]]) scene.add(roundTree(x, z, s, std('#2E7A55'))); flowers(scene, 16, 17); }
  if (setting === 'rain') { for (const [x, z, s] of [[-2.2, -2.2, 1], [2.9, -2.8, 1.2]]) scene.add(roundTree(x, z, s)); flowers(scene, 18, 19); }
  if (setting === 'night') { for (const [x, z, s] of [[-2.2, -2.2, 1], [2.9, -2.8, 1.2], [-3.4, -4, 1.3], [3.8, -1.2, 0.8]]) scene.add(roundTree(x, z, s)); flowers(scene, 26, 0);
    const bed = new THREE.Group(); bed.position.set(1.45, 0, -0.3); bed.scale.setScalar(1.6);
    bed.add(mesh(new THREE.BoxGeometry(1.2, 0.25, 1.4), M.wood, [0, 0.2, 0]), mesh(new THREE.BoxGeometry(1.25, 0.75, 0.1), M.wood, [0, 0.38, -0.7]), mesh(SPH, M.wood, [-0.62, 0.78, -0.7], [0.07, 0.07, 0.07]), mesh(SPH, M.wood, [0.62, 0.78, -0.7], [0.07, 0.07, 0.07]), mesh(new THREE.BoxGeometry(1.1, 0.12, 1.3), M.sheet, [0, 0.38, 0]), mesh(SPH, M.sheet, [0, 0.5, -0.48], [0.42, 0.1, 0.18]));
    const bl = mesh(new THREE.BoxGeometry(1.16, 0.08, 0.9), M.blanket, [0, 0.47, 0.22]); bed.add(bl); scene.add(shadowy(bed)); W_.blanket = bl; W_.anchors.bed = V(1.45, 0, -0.3); }
  // lights
  const L = { night: ['#B9B4FF', '#3B5E4A', 1.1, '#DCE4FF', 2.4], summernight: ['#9FB8FF', '#2A4A3A', 0.95, '#CFE0FF', 1.9], sunset: ['#FFD0B0', '#6A4A5A', 1.2, '#FFB27A', 2.8], snow: ['#E8F0FF', '#8FA6C8', 0.75, '#FFF6E8', 1.5], rain: ['#D8E0EE', '#5A6A5A', 1.25, '#E8EEFF', 1.8] }[setting] || ['#FFFFFF', '#7A6A4A', 1.3, '#FFF1D6', 3.0];
  scene.add(new THREE.HemisphereLight(L[0], L[1], L[2]));
  const key = new THREE.DirectionalLight(L[3], L[4]); key.position.set(-3, 6, 4); key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02; key.shadow.radius = 5;
  Object.assign(key.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 0.1, far: 20 }); key.shadow.camera.updateProjectionMatrix(); scene.add(key); W_.key = key;
  const fill = new THREE.DirectionalLight('#FFC9A8', 0.8); fill.position.set(3, 2, 5); scene.add(fill);
  return W_;
}

// ---------------- formations ----------------
const SKY_HOME = [V(-0.85, 2.9, 0), V(0.9, 3.15, -0.2), V(-0.2, 3.5, -0.4), V(0.45, 2.55, 0.2), V(-0.6, 2.3, 0.3)];
function homeOf(obj, k) {
  if (obj === 'apple') { const a = [[-1.6, 2.05, -0.2], [-0.95, 2.25, -0.25], [-1.35, 2.6, -0.3], [-0.8, 1.8, -0.1], [-1.9, 1.75, -0.35]][k]; return V(...a); }
  if (obj === 'duck') { const a = k * TAU / 5 + 0.6; return V(0.35 + Math.cos(a) * 1.0, 0.02, -1.35 + Math.sin(a) * 0.55); }
  if (obj === 'butterfly') { const a = [[-1.3, 0.55, -0.6], [1.2, 0.6, -0.7], [-0.6, 0.5, -1.4], [0.7, 0.55, -1.5], [-1.6, 0.5, -1.6]][k]; return V(...a); }
  return SKY_HOME[k].clone();
}
function actPos(obj, act, k, n, t, W_) {
  const gy = obj === 'apple' ? 0.22 : obj === 'duck' ? 0.02 : 0.3;
  switch (act) {
    case 'hello': case 'pop': return homeOf(obj, k).add(V(0, Math.sin(t * 2 + k) * 0.05, 0));
    case 'sway': return homeOf(obj, k).add(V(Math.sin(t * 2.2 + k) * 0.15, Math.sin(t * 3 + k) * 0.06, 0));
    case 'rise': return homeOf(obj, k).add(V(Math.sin(t * 1.5 + k) * 0.1, 0.55 + Math.sin(t * 2 + k) * 0.08, 0));
    case 'orbit': { const a = k * TAU / n + t * 1.7; return V(Math.cos(a) * 1.05, 1.55 + Math.sin(a * 2) * 0.12, Math.sin(a) * 0.8); }
    case 'flutter': { const a = t * 1.3 + k * 1.3; return V(Math.sin(a) * 1.2, 1.6 + Math.sin(a * 2.1) * 0.5, Math.cos(a * 0.8) * 0.6 - 0.2); }
    case 'ground': { const a = Math.PI * (0.12 + 0.76 * k / Math.max(1, 4)); return V(-Math.cos(a) * 1.3, gy + Math.abs(Math.sin(t * 3 + k)) * 0.03, -0.35 + Math.sin(a) * 0.1); }
    case 'bounce': { const a = Math.PI * (0.12 + 0.76 * k / 4); return V(-Math.cos(a) * 1.3, gy + Math.abs(Math.sin(t * Math.PI * 1.45 + k * 0.8)) * 0.45, -0.3 + Math.sin(a) * 0.1); }
    case 'fall': { return V(-1.15 + k * 0.32, 0.22, 0.15 - (k % 2) * 0.2); }
    case 'row': { const x = -1.1 + k * 0.55; if (obj === 'duck') return V(-0.6 + k * 0.42, 0.02 + Math.abs(Math.sin(t * 4 + k)) * 0.04, -0.75); return V(x, obj === 'apple' ? 0.22 : 2.0 + Math.sin(t * 3 + k) * 0.05, obj === 'apple' ? 0.55 : 0.2); }
    case 'swim': { const a = k * TAU / 5 + t * 0.55; return V(0.35 + Math.cos(a) * 1.0, 0.02 + Math.sin(t * 3 + k) * 0.015, -1.35 + Math.sin(a) * 0.55); }
    case 'arc': case 'rainbow': { const a = Math.PI * (0.12 + 0.76 * k / 4); return V(-Math.cos(a) * 1.1, 1.75 + Math.sin(a) * 0.55 + Math.sin(t * 2 + k) * 0.04, -0.2); }
    case 'party': { const a = Math.PI * (0.12 + 0.76 * k / 4); const base = obj === 'duck' ? V(-0.6 + k * 0.42 + Math.sin(t * 1.2) * 0.3, 0.02, -0.75) : obj === 'apple' ? V(-1.1 + k * 0.55, 0.22, 0.55) : V(-Math.cos(a) * 1.1, 1.8 + Math.sin(a) * 0.5, -0.2); return base.add(V(0, Math.abs(Math.sin(t * Math.PI * 1.45 + k * 0.6)) * 0.3, 0)); }
    case 'snowman': { const c = W_.anchors.snowman, a = k * TAU / 5 + t * 1.2; return V(c.x + Math.cos(a) * 0.75, 1.0 + Math.sin(a * 2) * 0.15, c.z + Math.sin(a) * 0.55); }
    case 'tuck': case 'night': { const b = W_.anchors.bed, a = Math.PI * (0.12 + 0.76 * k / 4); return V(b.x - Math.cos(a) * 1.0, 1.55 + Math.sin(a) * 0.4 + Math.sin(t * 2 + k) * 0.03, b.z - 0.1); }
  }
  return homeOf(obj, k);
}

// ---------------- 2D overlay ----------------
function outlined(text, x, y, size, fill, stroke = '#3D2491') {
  ctx.font = `800 ${size}px Baloo`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  ctx.lineWidth = size * 0.2; ctx.strokeStyle = stroke; ctx.strokeText(text, x, y); ctx.fillStyle = fill; ctx.fillText(text, x, y);
}
function caption(t, S) {
  const L = S.lines.find((l) => t >= l.slot && t < l.slot + S.bar); if (!L) return;
  const size = 66; ctx.font = `800 ${size}px Baloo`;
  const words = L.words, rows = [[], []], sp = ctx.measureText(' ').width * 1.9; let acc = 0;
  const total = words.reduce((s, w) => s + ctx.measureText(w.w).width + sp, 0);
  for (const w of words) { const ww = ctx.measureText(w.w).width + sp; (acc + ww / 2 < total / 2 ? rows[0] : rows[1]).push(w); acc += ww; }
  ctx.globalAlpha = seg(t, L.slot, L.slot + 0.15);
  rows.forEach((row, ri) => {
    if (!row.length) return; const ws = row.map((w) => ctx.measureText(w.w).width), rw = ws.reduce((s, x) => s + x, 0) + sp * (row.length - 1); let x = W / 2 - rw / 2;
    row.forEach((w, i) => { const on = t >= w.s && t < w.e + 0.05, pop = on ? 1 + 0.12 * Math.sin(seg(t, w.s, w.e) * Math.PI) : 1;
      ctx.save(); ctx.translate(x + ws[i] / 2, 1500 + ri * 86); ctx.scale(pop, pop); outlined(w.w, 0, 0, size, on ? '#FFD84A' : t >= w.s ? '#FFFFFF' : '#E6DEFF'); ctx.restore(); x += ws[i] + sp; });
  });
  ctx.globalAlpha = 1;
}
const NUMW = ['One', 'Two', 'Three', 'Four', 'Five'], COLW = ['Red', 'Orange', 'Yellow', 'Green', 'Blue'];
function counter(t, S) {
  S.lines.slice(0, 5).forEach((L, i) => {
    const k = seg(t, L.s, L.s + 0.45), out = seg(t, L.slot + S.bar - 0.4, L.slot + S.bar); if (k <= 0 || out >= 1) return;
    const s = eob(k) * (1 - out); ctx.save(); ctx.translate(W / 2, 330); ctx.scale(s, s);
    if (S.object === 'balloon') { outlined(COLW[i], 0, 20, 150, RAINBOW[i], '#FFFFFF'); } else { outlined(String(i + 1), 0, -20, 230, '#FFD84A'); outlined(NUMW[i], 0, 120, 70, '#FFFFFF'); }
    ctx.restore();
  });
}
function notes(t, a0, a1) {
  if (t < a0 || t > a1) return;
  for (let i = 0; i < 4; i++) { const p = ((t - a0) * 0.45 + i * 0.25) % 1, x = 300 + i * 170 + Math.sin((t + i) * 3) * 25, y = 1050 - p * 500;
    ctx.globalAlpha = Math.sin(p * Math.PI) * clamp((a1 - t) / 0.3); ctx.fillStyle = ['#FF8FB8', '#9AD7FF', '#FFD84A', '#B8F5A0'][i];
    ctx.beginPath(); ctx.ellipse(x, y, 22, 16, -0.4, 0, TAU); ctx.fill(); ctx.fillRect(x + 15, y - 70, 7, 70); ctx.beginPath(); ctx.moveTo(x + 22, y - 70); ctx.quadraticCurveTo(x + 55, y - 55, x + 42, y - 25); ctx.lineTo(x + 22, y - 50); ctx.fill(); }
  ctx.globalAlpha = 1;
}
function confetti(t, t0) {
  if (t < t0) return; const age = t - t0;
  for (let i = 0; i < 60; i++) { const x = rnd(i) * W, y = -50 + ((rnd(i + 7) * 600 + age * (300 + rnd(i + 3) * 300)) % 2100), r = age * 3 + i;
    ctx.save(); ctx.translate(x + Math.sin(age * 2 + i) * 30, y); ctx.rotate(r); ctx.fillStyle = RAINBOW[i % 5]; ctx.globalAlpha = 0.9 * clamp(age / 0.3); ctx.fillRect(-9, -5, 18, 10); ctx.restore(); }
  ctx.globalAlpha = 1;
}

// ---------------- segment builder ----------------
function buildSegment(S, E) {
  const scene = new THREE.Scene(); scene.environment = E.envMap; scene.environmentIntensity = 0.35;
  const W_ = buildWorld(scene, S.setting);
  const tb = makeTumble(); scene.add(tb.root);
  const objs = Array.from({ length: 5 }, (_, k) => { const o = OBJ[S.object](k); const holder = new THREE.Group(); holder.add(o.g); o.holder = holder; scene.add(holder); o.g.traverse((m) => { if (m.isMesh) m.castShadow = true; }); if (o.glow) { o.light = new THREE.PointLight(o.glow, 0, 2.2, 1.5); holder.add(o.light); } return o; });
  const cam = new THREE.PerspectiveCamera(38, W / H, 0.05, 200);
  const L = S.lines, bar = S.bar, beat = S.beat;
  const phaseOf = (t) => { let p = -1; L.forEach((l, i) => { if (t >= l.slot) p = i; }); return p; };
  const actAt = (p) => (p < 0 ? 'pop' : L[p].act);
  function objPos(k, t, p) {
    const n = Math.min(5, Math.max(1, p + 1)); let pos = actPos(S.object, actAt(p), k, n, t, W_);
    const born = L[k].s;
    if (actAt(p) === 'fall' && p === k) { const h = homeOf(S.object, k); return h.lerp(pos, ein(seg(t, born + 0.35, born + 1.0))); }
    if (p >= 1 && p - 1 >= k) { const b0 = L[p].slot; const prev = actPos(S.object, actAt(p - 1), k, Math.min(5, p), b0, W_); pos = prev.lerp(pos, eio(seg(t, b0, b0 + 0.9))); }
    return pos;
  }
  const isNight = S.setting === 'night' && L.some((l) => l.act === 'tuck');
  function tumble(t, p) {
    const act = actAt(p), bnc = Math.abs(Math.sin(Math.PI * t / beat));
    if (isNight && p >= 4) { const k = eio(seg(t, L[4].slot + 0.1, L[4].slot + 1.3)), hop = Math.sin(k * Math.PI) * 0.7, b = W_.anchors.bed;
      return { pos: V(lerp(0, b.x, k), lerp(0, 0.5, k) + hop, lerp(0, b.z - 0.15, k)), sq: 1, eye: p === 5 ? 1 - seg(t, L[5].s + 0.8, L[5].s + 1.4) : 1, ry: 0, rz: 0 }; }
    const party = act === 'party' || act === 'rainbow' || (p < 0 && t - S.t0 < bar * 2);
    const y = party ? bnc * 0.35 : bnc * 0.08;
    return { pos: V(0, y, 0), sq: 1 - 0.05 * (1 - bnc), eye: 1, ry: act === 'orbit' || act === 'flutter' ? Math.sin(t * 2) * 0.3 : act === 'swim' ? -0.35 : 0, rz: act === 'sway' || act === 'hello' ? Math.sin(t * Math.PI / beat) * 0.1 : 0 };
  }
  // camera: one framing per bar, auto-fit Tumble + objects
  const sides = [0, -0.35, 0.3, -0.2, 0.4, -0.4, 0.15, 0.25, -0.3, 0];
  const shots = [];
  for (let b = 0; b < 10; b++) {
    const t0 = S.t0 + b * bar, p = b - 2; let pts = [V(0, 0.15, 0), V(0, 1.05, 0)];
    if (b < 2) { shots.push({ t0, from: [0, 1.6, 7.6], to: [0, 1.35, 5.8], lf: [0, 1.4, 0], lt: [0, 1.15, 0] }); continue; }
    const pp = Math.min(p, 5), ts = (b < 8 ? L[pp].slot : t0) + 1.1;
    const nvis = Math.min(5, pp + 1); for (let k = 0; k < nvis; k++) pts.push(objPos(k, ts, pp));
    if (isNight && pp >= 4) pts = pts.concat([W_.anchors.bed.clone().add(V(0, 0.4, 0))]).filter((v, i) => i > 1 || pp < 4);
    if (S.object === 'duck') pts.push(V(0.35, 0, -1.35));
    const box = new THREE.Box3().setFromPoints(pts), c = box.getCenter(V(0, 0, 0)), sz = box.getSize(V(0, 0, 0));
    const fovH = 2 * Math.atan(Math.tan((38 * Math.PI / 180) / 2) * (W / H));
    const need = Math.max((sz.y * 0.5 + 0.55) / Math.tan(19 * Math.PI / 180), (sz.x * 0.5 + 0.45) / Math.tan(fovH / 2)) + sz.z * 0.5;
    const d = Math.max(3.8, need * 1.12), side = b >= 8 ? 0 : sides[(b + S.object.length) % sides.length];
    const cy = c.y - 0.42, ey = c.y + 0.25 + (b % 3) * 0.2;
    const pos = (dd, s) => [c.x + Math.sin(s) * dd, ey, c.z + Math.cos(s) * dd];
    if (b >= 8) shots.push({ t0, from: pos(d * 1.0, 0), to: pos(d * 1.18, 0.1), lf: [c.x, cy, c.z], lt: [c.x, cy, c.z] });
    else shots.push({ t0, from: pos(d * 1.06, side), to: pos(d * 0.96, side * 0.8), lf: [c.x, cy, c.z], lt: [c.x, cy + 0.05, c.z] });
  }
  function update(t) {
    const p = phaseOf(t), act = actAt(p);
    objs.forEach((o, k) => {
      const born = L[k].s, vis = t >= born; o.holder.visible = vis; if (!vis) return;
      o.holder.position.copy(objPos(k, t, p));
      const sc = eob(seg(t, born, born + 0.5)) * o.scale * (isNight && p >= 5 ? lerp(1, 0.85, seg(t, L[5].s, L[5].s + 1)) : 1);
      o.holder.scale.setScalar(Math.max(0.001, sc));
      if (o.upright) { o.holder.lookAt(cam.position.x, o.holder.position.y, cam.position.z); if (act === 'swim' || act === 'row' || act === 'party') o.holder.rotation.y += Math.sin(t * 2 + k) * 0.5; }
      else o.holder.lookAt(cam.position);
      let rz = 0; if (act === 'hello' && k === 0) rz = Math.sin((t - born) * 8) * 0.35; if (act === 'sway') rz = Math.sin(t * 4 + k) * 0.2; if (act === 'orbit' && S.object !== 'balloon') rz = (t - L[p].slot) * 2 + k; if (act === 'party') rz = Math.sin(t * 6 + k) * 0.25;
      if (S.object !== 'duck') o.g.rotation.z = rz;
      if (o.wings) o.wings.forEach(([w, s]) => (w.rotation.y = s * Math.sin(t * 14 + k) * 0.9));
      o.eyes.scale.y = isNight && p === 5 ? 1 - 0.85 * seg(t, L[5].s + 1, L[5].s + 1.6) : (Math.sin(t * 1.3 + k * 2) > 0.985 ? 0.15 : 1);
      if (o.light) o.light.intensity = (o.glowI || 0.5) * (S.object === 'firefly' ? 0.6 + 0.4 * Math.sin(t * 5 + k * 2) : 1);
    });
    const tp = tumble(t, p);
    tb.root.position.copy(tp.pos); tb.body.scale.set(1 / Math.sqrt(tp.sq), tp.sq, 1 / Math.sqrt(tp.sq)); tb.root.rotation.y = tp.ry; tb.root.rotation.z = tp.rz;
    tb.eyes.scale.y = Math.max(0.08, tp.eye * (Math.sin(t * 1.1) > 0.992 ? 0.1 : 1));
    const singing = L.some((l) => t >= l.s && t < l.e) || (p < 0 && t - S.t0 > S.beat * 0.5 && t - S.t0 < S.bar * 1.4);
    const open = singing && Math.sin(t * 14) > 0.1; tb.open.visible = open; tb.mouth.visible = !open;
    if (W_.blanket) { const bk = isNight && p >= 4 ? eio(seg(t, L[4].slot + 1.3, L[4].slot + 2.2)) : 0; W_.blanket.scale.set(1, lerp(1, 2.2, bk), lerp(0.25, 1, bk)); W_.blanket.position.set(0, lerp(0.47, 0.52, bk), lerp(0.55, 0.25, bk)); }
    W_.sky.material.uniforms.uDim.value = isNight && p >= 5 ? seg(t, L[5].s, L[5].s + 3) : 0;
    if (W_.snowP) W_.snowP.userData.update(t);
    if (W_.rain) { const rbk = act === 'rainbow' ? eio(seg(t, L[5].slot, L[5].slot + 1.5)) : 0; W_.rain.userData.update(t, 1 - rbk); W_.rain.visible = rbk < 0.99; W_.sky.material.uniforms.uMix.value = rbk; W_.rainbow.children.forEach((m) => (m.material.opacity = rbk * 0.85)); W_.clouds.forEach((c, i) => (c.position.x += 0 * i)); W_.clouds.forEach((c, i) => (c.visible = rbk < 0.95 || i > 1)); }
    if (W_.snowman) { const k = act === 'snowman' || act === 'party' ? eob(seg(t, L[4].slot + 0.2, L[4].slot + 1.0)) : 0; W_.snowman.scale.setScalar(Math.max(0.001, k)); }
    // camera
    let i = 0; shots.forEach((s, j) => { if (t >= s.t0) i = j; }); const s = shots[i], k = eio(seg(t, s.t0, s.t0 + bar));
    cam.position.set(...s.from.map((v, j) => lerp(v, s.to[j], k))); cam.lookAt(...s.lf.map((v, j) => lerp(v, s.lt[j], k)));
    return { scene, cam, focus: cam.position.distanceTo(tb.root.position) };
  }
  function overlay(t) {
    const lt = t - S.t0;
    if (lt < bar * 2) { const a = Math.min(seg(lt, 0.2, 0.7), 1 - seg(lt, bar * 2 - 0.4, bar * 2)), s = eob(seg(lt, 0.2, 0.9)); ctx.globalAlpha = a; ctx.save(); ctx.translate(W / 2, 380); ctx.scale(s, s);
      const words = S.title.split(' '), half = Math.ceil(words.length / 2); outlined(words.slice(0, half).join(' '), 0, -70, 128, '#FFD84A'); outlined(words.slice(half).join(' '), 0, 60, 104, '#FFFFFF'); ctx.restore(); ctx.globalAlpha = 1; }
    counter(t, S);
    const sw = L.find((l) => l.act === 'sway'); if (sw && S.object !== 'snowflake') notes(t, sw.s, sw.slot + bar);
    if (isNight) { const a0 = L[5].s + 1.5; if (t >= a0) for (let i = 0; i < 3; i++) { const p = ((t - a0) * 0.5 + i / 3) % 1; ctx.globalAlpha = Math.sin(p * Math.PI); outlined('z', 780 + p * 120 + i * 10, 820 - p * 260, 60 + i * 18, '#FFFFFF', '#5A37C4'); } ctx.globalAlpha = 1; }
    const last = L[5]; if (L.some((l) => l.act === 'party' || l.act === 'rainbow')) confetti(t, last.slot + 0.2);
    if (lt >= bar * 8) { const a = seg(lt, bar * 8 + 0.2, bar * 8 + 0.8); ctx.globalAlpha = a * (1 - seg(lt, bar * 10 - 0.5, bar * 10)); outlined('Yay!', W / 2, 420, 170, '#FFD84A'); ctx.globalAlpha = 1; }
    caption(t, S);
  }
  return { update, overlay, S };
}
// channel intro / outro: sunny meadow, Tumble bouncing
function buildBumper(B, E, kind) {
  const scene = new THREE.Scene(); scene.environment = E.envMap; scene.environmentIntensity = 0.35;
  buildWorld(scene, 'garden'); const tb = makeTumble(); scene.add(tb.root); const cam = new THREE.PerspectiveCamera(38, W / H, 0.05, 200);
  function update(t) { const lt = t - B.t0, bnc = Math.abs(Math.sin(Math.PI * t / B.beat)); tb.root.position.set(0, bnc * 0.35, 0); tb.root.rotation.z = Math.sin(t * 3) * 0.08;
    const open = lt > 0.3 && lt < B.bar * 1.6 && Math.sin(t * 14) > 0.1; tb.open.visible = open; tb.mouth.visible = !open;
    const k = eio(seg(lt, 0, B.bar * 2)); cam.position.set(Math.sin(k * 0.6 - 0.3) * 4.6, 1.3, Math.cos(k * 0.6 - 0.3) * 4.6); cam.lookAt(0, 1.0, 0); return { scene, cam, focus: 4.6 }; }
  function overlay(t) { const lt = t - B.t0, s = eob(seg(lt, 0.15, 0.8)); ctx.save(); ctx.translate(W / 2, 400); ctx.scale(s, s);
    if (kind === 'intro') { outlined('Tumbleberry', 0, -60, 150, '#FFD84A'); outlined('Town', 0, 80, 110, '#FFFFFF'); } else { outlined('Bye bye!', 0, -40, 160, '#FFD84A'); outlined('See you soon!', 0, 100, 80, '#FFFFFF'); }
    ctx.restore(); confetti(t, B.t0 + 0.3); }
  return { update, overlay, S: B };
}

// ---------------- boot ----------------
(async () => {
  try {
    await document.fonts.load('800 100px Baloo');
    const T = await (await fetch('data/timing.json', { cache: 'no-store' })).json();
    GL.width = Math.round(1080 * RES); GL.height = Math.round(1920 * RES);
    const E = makeEngine(GL, { w: GL.width, h: GL.height, samples: AA });
    const blocks = T.segs.map((B) => (B.kind === 'seg' ? buildSegment(B, E) : buildBumper(B, E, B.kind)));
    function draw(t) {
      t = clamp(t, 0, T.dur - 1e-4);
      let bi = 0; blocks.forEach((b, i) => { if (t >= b.S.t0) bi = i; }); const b = blocks[bi];
      const r = b.update(t);
      E.render(r.scene, r.cam, { bloom: 0.28, bloomThreshold: 0.9, focus: r.focus, aperture: 0.0008, maxblur: 0.005, vignette: 0.22, grain: 0.006, sat: 1.1, warm: 0.0, t });
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.drawImage(GL, 0, 0, W, H);
      b.overlay(t);
      // fade between blocks and at ends
      const into = t - b.S.t0, left = b.S.end - t;
      const fade = Math.min(clamp(into / 0.3), bi === blocks.length - 1 ? clamp(left / 0.8) : clamp(left / 0.25));
      if (fade < 1) { ctx.fillStyle = '#000'; ctx.globalAlpha = 1 - fade; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
    }
    OP.duration = () => T.dur; OP.draw = draw;
    OP.frame = (t, q = 0.92) => { draw(t); return cv.toDataURL('image/jpeg', q); };
    OP.shots = () => blocks.map((b, i) => ({ id: 'b' + i, at: b.S.t0, end: b.S.end, note: b.S.title || b.S.kind }));
    OP.captions = () => T.segs.flatMap((s) => (s.lines || []).map((l) => ({ s: l.s, e: l.e, text: l.text })));
    OP.cues = () => [];
    OP.ready = true;
  } catch (e) { OP.bootError = String(e && e.stack || e); console.error(e); }
})();
