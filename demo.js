// One sheep, two ways — live comparison. Left / top: paper-doll sheep (2D parts). Right / bottom: code-modeled 3D sheep.
// Both are driven by the same little "brain" (walk a circle, turn in place, graze, get petted…) and seen through the same camera.
import * as THREE from 'three';
import { makeSheep } from './lib/sheep-model.js';
import { attachSheepDoll, loadRigs, dollDebug } from './lib/sheep-doll.js';
import { updateSpriteFacing } from './lib/camera.js';
import { toonify, outline } from './lib/toon.js';

const cv = document.getElementById('stage');
const R = new THREE.WebGLRenderer({ canvas: cv, antialias: true }); // MSAA matters: the doll's edges use alpha-to-coverage
R.outputColorSpace = THREE.SRGBColorSpace; R.toneMapping = THREE.NeutralToneMapping; R.toneMappingExposure = 0.95;
R.setScissorTest(true); R.info.autoReset = false;

const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight('#f2f7ff', '#b8b0a4', 1.5));
const sun = new THREE.DirectionalLight('#fff1d2', 2.4); sun.position.set(1.5, 3, 3); scene.add(sun);

// ---- ground: soft grass with little darker tufts so you can see the sheep move
function grassTexture() {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'); g.fillStyle = '#8fbf62'; g.fillRect(0, 0, S, S);
  let s = 7; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 140; i++) { g.fillStyle = r() < 0.5 ? 'rgba(70,120,40,0.22)' : 'rgba(210,235,150,0.25)'; g.beginPath(); g.ellipse(r() * S, r() * S, 2 + r() * 5, 1 + r() * 2.5, 0, 0, 7); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(30, 30); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
const ground = new THREE.Mesh(new THREE.PlaneGeometry(240, 240).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: grassTexture() }));
scene.add(ground);
// a soft round shadow under each sheep (the game also uses stand-in shadows for animals)
const shadowTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(0,0,0,0.32)'); gr.addColorStop(0.6, 'rgba(0,0,0,0.16)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
})();
const blob = () => { const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false })); m.position.y = 0.005; scene.add(m); return m; };

// ---- the two sheep, far apart in the same scene (each half of the canvas looks at its own one)
const OFF = 40;
function measure(a) {
  const box = new THREE.Box3(); a.root.updateMatrixWorld(true);
  a.root.traverse((o) => { if (o.isMesh && !o.userData.outline) box.expandByObject(o); });
  a.shadowHalf = box.getSize(new THREE.Vector3()).multiplyScalar(0.45);
}
function newSheep(x) {
  const a = makeSheep(0);
  toonify(a.root); outline(a.root, { width: 0.018, color: '#5a3d36', cat: 'organic' }); // same as the game
  a.home = new THREE.Vector3(x, 0, 0); a.root.position.copy(a.home);
  a.state = 'idle'; a.walk = 0; a.pet = 0; a.phase = 0; a.sleeping = false;
  scene.add(a.root); measure(a);
  a.shadow = blob(); a.shadow.scale.set(a.shadowHalf.x * 2.6, 1, a.shadowHalf.z * 2.6);
  return a;
}
const S3 = newSheep(OFF);
const SD = newSheep(-OFF);
const ui = { mode: 'circle', slow: false, el: 0.62, az: 0, zoom: 1 };

// ---- the shared "brain"
const CIRCLE_R = 0.85;
let clock = 0, ang = 0, heading = 0.65;
function brain(dt) {
  const walking = ui.mode === 'circle';
  if (walking) ang += dt * (0.5 / CIRCLE_R);                                  // walk round a circle, facing along the path
  else if (ui.mode === 'turn') heading += dt * 0.55;                          // turn slowly in place
  for (const a of [SD, S3]) {
    const p = walking ? new THREE.Vector3(Math.cos(ang) * CIRCLE_R, 0, -Math.sin(ang) * CIRCLE_R) : new THREE.Vector3();
    a.root.position.copy(a.home).add(p);
    if (walking) faceAlongCircle(a); else a.root.rotation.y = heading;
    a.state = walking ? 'walk' : ui.mode === 'eat' ? 'eat' : 'idle';
    a.sleeping = ui.mode === 'sleep';
    if (walking) a.walk += dt * 7;
    a.shadow.position.set(a.root.position.x, 0.005, a.root.position.z);
  }
}
// tangent direction of the circle: position (cos, -sin) * r → velocity (-sin, -cos); the sheep's +z is its front
function faceAlongCircle(a) {
  const vx = -Math.sin(ang), vz = -Math.cos(ang);
  a.root.rotation.y = Math.atan2(vx, vz);
}

// ---- 3D poses (the same few lines the game uses in critters.js)
function pose3D(a, dt, time) {
  const walking = a.state === 'walk';
  a.body.position.y = walking ? Math.abs(Math.sin(a.walk)) * 0.06 : Math.sin(time * 2 + a.phase) * 0.008;
  let sq = walking ? 1 + Math.sin(a.walk * 2) * 0.03 : 1;
  if (a.pet > 0) { // squash (anticipation) → happy hop → land → wiggle
    const u = 1.2 - a.pet, hop = 0.13;
    if (u < 0.12) sq = 1 - 0.12 * Math.sin((u / 0.12) * Math.PI / 2);
    else if (u < 0.42) { const v = (u - 0.12) / 0.3; a.body.position.y += Math.sin(v * Math.PI) * hop; sq = 1 + 0.08 * Math.sin(v * Math.PI); }
    else if (u < 0.56) sq = 1 - 0.1 * Math.sin(((u - 0.42) / 0.14) * Math.PI);
  }
  a.body.scale.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq));
  const sw = walking ? Math.sin(a.walk) : 0;
  a.legs.forEach((l, i) => { l.rotation.x = sw * 0.55 * ((i % 2) * 2 - 1) * (i >= 2 ? -1 : 1); });
  let pitch = a.state === 'eat' ? a.eatPitch : 0;
  if (a.pet > 0) { pitch = -0.3; a.body.rotation.z = 1.2 - a.pet > 0.56 ? Math.sin(time * 18) * 0.06 : 0; } else a.body.rotation.z = walking ? Math.sin(a.walk) * 0.025 : 0;
  a.neck.rotation.x += (pitch - a.neck.rotation.x) * Math.min(1, dt * 4);
  if (a.tail) a.tail.rotation.z = Math.sin(time * 2.4 + a.phase) * 0.4;
}

// ---- camera: orthographic, pitched down like the game (0.62 rad); drag to orbit
const cams = [new THREE.OrthographicCamera(), new THREE.OrthographicCamera()];
function aim(cam, ctr, w, h) {
  const half = (document.body.classList.contains('tall') ? 1.8 : 1.45) / ui.zoom, asp = w / h; // phones: a bit wider so the walk circle stays clear of the label
  Object.assign(cam, { left: -half * asp, right: half * asp, top: half, bottom: -half, near: 0.1, far: 80 }); cam.updateProjectionMatrix();
  const d = 20, ce = Math.cos(ui.el);
  cam.position.set(ctr.x + Math.sin(ui.az) * ce * d, ctr.y + Math.sin(ui.el) * d, ctr.z + Math.cos(ui.az) * ce * d);
  cam.lookAt(ctr);
}

// ---- layout: side by side on wide screens, stacked on phones in portrait
const labels = [document.getElementById('lab-doll'), document.getElementById('lab-3d')];
let views = [];
function layout() {
  const w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
  R.setPixelRatio(dpr); R.setSize(w, h, false);
  const tall = h > w * 0.9;
  views = tall ? [[0, 0, w, h / 2], [0, h / 2, w, h / 2]] : [[0, 0, w / 2, h], [w / 2, 0, w / 2, h]]; // CSS px, top-left origin
  document.body.classList.toggle('tall', tall);
}
new ResizeObserver(layout).observe(cv); layout();

// pointer: orbit
let drag = null;
cv.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; cv.setPointerCapture(e.pointerId); });
cv.addEventListener('pointermove', (e) => {
  if (!drag) return;
  ui.az -= (e.clientX - drag.x) * 0.008;
  // touch: vertical swipes scroll the page (touch-action: pan-y), so only the mouse tilts the camera; the slider works everywhere
  if (e.pointerType === 'mouse') ui.el = Math.min(1.35, Math.max(0.03, ui.el + (e.clientY - drag.y) * 0.005));
  drag = { x: e.clientX, y: e.clientY }; syncPitch();
});
cv.addEventListener('pointerup', () => (drag = null)); cv.addEventListener('pointercancel', () => (drag = null));

// ---- controls
const $ = (s) => document.querySelector(s);
document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
  ui.mode = b.dataset.mode;
  document.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('on', x === b));
  if (ui.mode !== 'circle' && ui.mode !== 'turn') heading = 0.65; // a nice 3/4 view
}));
$('#pet').addEventListener('click', () => { for (const a of [SD, S3]) a.pet = 1.2; });
$('#slow').addEventListener('change', (e) => (ui.slow = e.target.checked));
$('#parts').addEventListener('change', (e) => { dollDebug.tint = e.target.checked; S3.root.traverse((o) => { if (o.isMesh && !o.userData.outline) o.material.wireframe = e.target.checked; }); });
$('#fallback').addEventListener('change', (e) => (dollDebug.lowFallback = e.target.checked));
const pitch = $('#pitch');
const syncPitch = () => { pitch.value = Math.round(ui.el * 100); };
pitch.addEventListener('input', () => (ui.el = pitch.value / 100));
$('#gamecam').addEventListener('click', () => { ui.el = 0.62; ui.az = 0; ui.zoom = 1; syncPitch(); });
syncPitch();

// ---- numbers shown under the demo (measured here, not typed in)
function stats3D() {
  let meshes = 0, tris = 0;
  S3.root.traverse((o) => { if (o.isMesh && !o.userData.outline && o.visible) { meshes++; tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; } });
  return { meshes, tris: Math.round(tris) };
}
async function bytesOf(urls) { let n = 0; for (const u of urls) n += (await (await fetch(u)).blob()).size; return n; }
const kb = (n) => (n / 1024).toFixed(0) + ' KB';

// ---- go
const rigs = await loadRigs();
{ // quads per facing = its parts, minus the eyes-closed swaps (only one head / ear set shows at a time)
  const n = Object.values(rigs).map((r) => Object.keys(r.parts).filter((k) => !k.endsWith('_closed')).length);
  $('#n-doll-mesh').textContent = `${Math.min(...n)}–${Math.max(...n)} quads · ${Math.min(...n) * 2}–${Math.max(...n) * 2} tris`;
}
SD.doll = attachSheepDoll(SD);
{
  const names = ['sheep-rig', 'sheep-rig-s', 'sheep-rig-e', 'sheep-rig-ne', 'sheep-rig-n'];
  const img = await bytesOf(names.map((n) => `assets/${n}.webp`)), js = await bytesOf(names.map((n) => `assets/${n}.json`));
  const code3 = await bytesOf(['lib/sheep-model.js']), codeD = await bytesOf(['lib/sheep-doll.js']);
  const s3 = stats3D();
  $('#n-doll-img').textContent = `${kb(img)} (5 × WebP) + ${kb(js)} JSON`;
  $('#n-3d-img').textContent = '0 KB';
  $('#n-doll-code').textContent = kb(codeD);
  $('#n-3d-code').textContent = kb(code3);
  $('#n-3d-mesh').textContent = `${s3.meshes} meshes · ${s3.tris.toLocaleString()} tris`;
}
document.body.classList.add('ready');
window.demo = { ui, doll: SD, sheep3D: S3 }; // handy from the console

let last = performance.now();
R.setAnimationLoop(() => {
  const now = performance.now(), raw = Math.min(0.05, (now - last) / 1000); last = now;
  const dt = raw * (ui.slow ? 0.25 : 1); clock += dt;
  brain(dt);
  pose3D(S3, dt, clock); pose3D(SD, dt, clock); // the doll's hidden 3D body still moves (it is what the game clicks on)
  if (S3.pet > 0) S3.pet -= dt;
  // the doll reads the camera facing from these shared uniforms → set them before its update
  const w = cv.clientWidth, h = cv.clientHeight;
  [SD, S3].forEach((a, i) => aim(cams[i], a.home.clone().setY(0.45), views[i][2], views[i][3]));
  updateSpriteFacing(cams[0]);
  SD.doll.update(dt, clock);
  if (SD.pet > 0) SD.pet -= dt;
  R.info.reset();
  R.setScissor(0, 0, w, h); R.setViewport(0, 0, w, h); R.setClearColor('#8fbf62'); R.clear();
  views.forEach(([x, y, vw, vh], i) => {
    const gy = h - y - vh; // WebGL viewport origin is bottom-left
    R.setViewport(x, gy, vw, vh); R.setScissor(x, gy, vw, vh);
    R.render(scene, cams[i]);
  });
});
