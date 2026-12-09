// Code-modeled 3D sheep (no image files): the sheep Chimevale ships. Part of the "sheep two ways" showcase.
// 代码建模的 3D 小羊（不用一张图片）：风铃溪谷游戏里正在用的那只。
// - The fleece is about a dozen big soft clumps merged into ONE mesh, giving a cloud-like silhouette; each clump carries a faint
//   painted curl from a small canvas texture (no extra geometry), and the seams between clumps are darkened a little.
//   羊毛是十来团又大又软的毛合成一个网格（云朵轮廓），每团上一层淡淡的卷毛小贴图（不加面），团和团之间的缝压暗一点。
// - Curly cap on the head, a pair of curled horns, a cream face framed by wool, small eyes with one highlight, a soft nose + smile,
//   ears sticking out sideways, short legs with dark hooves. 头顶卷毛帽、卷角、被毛框住的奶油色脸、小眼睛、软鼻头和一道笑、往两侧伸的耳朵、短腿深色蹄子。
// - About 7 meshes per sheep (fleece 1 + head 1 + face details 1 + legs 4 sharing one geometry); geometry is cached and shared.
//   一只羊大约 7 个网格；几何体缓存，所有羊共用。
// - Same interface as the game's other animals: { root, body, neck, legs, kind, speed, eatPitch, height, name, mutant, effect }
import * as THREE from 'three';

// ---------- 小工具 ----------
export function rng(seed) { let a = (seed * 2654435761) >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export const rgb = (h) => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; }; // 线性空间（顶点色要线性的）
export const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const sstep = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

// 毛上的卷：白底上很多淡淡的小卷（像羊羔毛 / 圈圈绒），大小、朝向都是乱的，四边接得上（乘在顶点色上）。
// 上一版每团毛正中一个大螺旋 → “像蜗牛组成的”；现在每团毛按自己的大小、随机的位置和角度铺这张图，一团上十来个小卷，没有居中的图案。
// 别的零件（脑袋、腿、角）都采角上那一小块纯白（角附近不画卷）
let FELT = null;
function feltTexture() {
  if (FELT) return FELT;
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'), r = rng(23);
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, S, S);
  g.lineCap = 'round'; g.lineJoin = 'round';
  const wrapD = (a, b) => { const d = Math.abs(a - b); return Math.min(d, S - d); };
  const curls = [];
  for (let k = 0; k < 400 && curls.length < 30; k++) {
    const x = r() * S, y = r() * S, rad = 9 + r() * 9;
    if (Math.hypot(wrapD(x, 0), wrapD(y, 0)) < rad + 16) continue; // 角上留白
    if (curls.some((q) => Math.hypot(wrapD(x, q.x), wrapD(y, q.y)) < (rad + q.rad) * 0.8)) continue;
    curls.push({ x, y, rad, a0: r() * 6.28, turns: (0.65 + r() * 0.6) * (r() < 0.5 ? -1 : 1), hook: r() });
  }
  const arm = (q, ox, oy, da, r0, r1) => { g.beginPath(); for (let i = 0; i <= 24; i++) { const t = i / 24, a = q.a0 + da + t * q.turns * Math.PI * 2, rr = q.rad * (r0 + (r1 - r0) * t); g.lineTo(q.x + ox + Math.cos(a) * rr, q.y + oy + Math.sin(a) * rr); } g.stroke(); };
  for (const q of curls) for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
    if (q.x + ox < -30 || q.x + ox > S + 30 || q.y + oy < -30 || q.y + oy > S + 30) continue;
    for (const [w, al] of [[7, 0.07], [3.5, 0.09]]) { g.strokeStyle = `rgba(176,140,104,${al * 0.8})`; g.lineWidth = w; arm(q, ox, oy, 0, q.hook < 0.5 ? 0.25 : 1, q.hook < 0.5 ? 1 : 0.3); }
    g.strokeStyle = 'rgba(255,255,255,0.3)'; g.lineWidth = 4; arm(q, ox, oy, 0.5, q.hook < 0.5 ? 0.45 : 1.15, q.hook < 0.5 ? 1.2 : 0.5); // 卷旁边亮一点的一道
  }
  FELT = new THREE.CanvasTexture(c);
  FELT.colorSpace = THREE.SRGBColorSpace; FELT.wrapS = FELT.wrapT = THREE.RepeatWrapping; FELT.anisotropy = 4;
  return FELT;
}
// 绒毛边：视线越贴着表面越亮一点（和小猫一样）。切到“卡通色阶”时材质被换掉，这一圈就没有了，缝里的深浅还在（顶点色）
let WOOL = null, FACE = null;
function woolMat() {
  if (WOOL) return WOOL;
  WOOL = new THREE.MeshStandardMaterial({ vertexColors: true, map: feltTexture(), roughness: 0.92 });
  WOOL.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      { vec3 fzV = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(vViewPosition);
        float fz = pow(1.0 - clamp(abs(dot(normalize(vNormal), fzV)), 0.0, 1.0), 2.6);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.16 + 0.035, fz); }`);
  };
  WOOL.customProgramCacheKey = () => 'sheep-fuzz';
  return WOOL;
}
export const faceMat = () => FACE || (FACE = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }));

// ---------- 往一个大数组里攒三角形 ----------
export function builder() {
  const pos = [], nor = [], col = [], idx = [], uvs = [];
  return {
    pos, nor, col, idx,
    vert(p, n, c, u = 0, v = 0) { pos.push(p[0], p[1], p[2]); nor.push(n[0], n[1], n[2]); col.push(c[0], c[1], c[2]); uvs.push(u, v); return pos.length / 3 - 1; },
    done() {
      const g = new THREE.BufferGeometry(), uv = new Float32Array(uvs);
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.setIndex(idx);
      return g;
    },
  };
}
// 单位球的模板（经纬网格），按分段数缓存
const UNIT = new Map();
export function unitSphere(ws, hs) {
  const k = ws + 'x' + hs;
  if (!UNIT.has(k)) { const g = new THREE.SphereGeometry(1, ws, hs); UNIT.set(k, { p: g.attributes.position.array, i: g.index.array }); }
  return UNIT.get(k);
}
// 椭球：c 中心、r 三个半径、q 朝向（可无）
const inside = (e, x, y, z) => { // < 1 在里面
  let dx = x - e.c[0], dy = y - e.c[1], dz = z - e.c[2];
  if (e.qi) { _v.set(dx, dy, dz).applyQuaternion(e.qi); dx = _v.x; dy = _v.y; dz = _v.z; }
  return Math.hypot(dx / e.r[0], dy / e.r[1], dz / e.r[2]);
};
const _v = new THREE.Vector3(), _n = new THREE.Vector3();
// 一团毛球：puffs 画出来，blockers 只用来挡（核心、脑袋）。
// 每个三角形三个顶点都埋在别的球里 → 看不见，不要；顶点离旁边的球越近越暗（缝）
function cloud(B, puffs, blockers, shade) {
  const all = [...puffs, ...blockers];
  for (const e of all) if (e.q && !e.qi) e.qi = e.q.clone().invert();
  for (const e of puffs) {
    const big = Math.max(...e.r) > 0.2, U = e.seg ? unitSphere(...e.seg) : big ? unitSphere(16, 10) : unitSphere(11, 7);
    const n = U.p.length / 3, map = new Int32Array(n).fill(-1), hid = new Uint8Array(n), P = new Float32Array(n * 3), N = new Float32Array(n * 3), near = new Float32Array(n);
    // 这一团的卷朝哪：ax（没给就朝上），绕它转 e.rot
    const AX = new THREE.Vector3(...(e.ax || [0, 1, 0])).normalize(), T1 = new THREE.Vector3().crossVectors(AX, Math.abs(AX.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize().applyAxisAngle(AX, e.rot || 0), T2 = new THREE.Vector3().crossVectors(AX, T1);
    const UV = new Float32Array(n * 2), USC = Math.max(...e.r) * 2.3, UO = ((e.rot || 0) * 0.37) % 1, VO = ((e.rot || 0) * 0.61 + e.c[2]) % 1; // 贴图铺多大跟着这团毛的大小走（卷一样大），位置随机
    const others = all.filter((o) => o !== e && Math.hypot(o.c[0] - e.c[0], o.c[1] - e.c[1], o.c[2] - e.c[2]) < Math.max(...o.r) + Math.max(...e.r) + 0.1);
    for (let i = 0; i < n; i++) {
      _v.set(U.p[i * 3] * e.r[0], U.p[i * 3 + 1] * e.r[1], U.p[i * 3 + 2] * e.r[2]);
      _n.set(U.p[i * 3] / e.r[0], U.p[i * 3 + 1] / e.r[1], U.p[i * 3 + 2] / e.r[2]).normalize();
      if (e.q) { _v.applyQuaternion(e.q); _n.applyQuaternion(e.q); }
      UV[i * 2] = UO + USC * (e.flip ? -1 : 1) * _n.dot(T1); UV[i * 2 + 1] = VO + USC * _n.dot(T2);
      const x = _v.x + e.c[0], y = _v.y + e.c[1], z = _v.z + e.c[2];
      P[i * 3] = x; P[i * 3 + 1] = y; P[i * 3 + 2] = z; N[i * 3] = _n.x; N[i * 3 + 1] = _n.y; N[i * 3 + 2] = _n.z;
      let m = 1;
      for (const o of others) { const d = (inside(o, x, y, z) - 1) * Math.min(...o.r); if (d < m) m = d; }
      near[i] = m; hid[i] = m < -0.012 ? 1 : 0;
    }
    for (let t = 0; t < U.i.length; t += 3) {
      const a = U.i[t], b = U.i[t + 1], c = U.i[t + 2];
      if (hid[a] && hid[b] && hid[c]) continue;
      for (const i of [a, b, c]) if (map[i] < 0) map[i] = B.vert([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], [N[i * 3], N[i * 3 + 1], N[i * 3 + 2]], shade(e, near[i], P[i * 3 + 1], N[i * 3 + 1]), UV[i * 2], UV[i * 2 + 1]);
      B.idx.push(map[a], map[b], map[c]);
    }
  }
}
// 实心的小零件（不裁、不压暗）：椭球，整个一个颜色
export function blobTo(B, c, r, color, q = null, seg = [10, 7]) {
  const U = unitSphere(...seg), base = B.pos.length / 3;
  for (let i = 0; i < U.p.length / 3; i++) {
    _v.set(U.p[i * 3] * r[0], U.p[i * 3 + 1] * r[1], U.p[i * 3 + 2] * r[2]);
    _n.set(U.p[i * 3] / r[0], U.p[i * 3 + 1] / r[1], U.p[i * 3 + 2] / r[2]).normalize();
    if (q) { _v.applyQuaternion(q); _n.applyQuaternion(q); }
    B.vert([_v.x + c[0], _v.y + c[1], _v.z + c[2]], [_n.x, _n.y, _n.z], typeof color === 'function' ? color(_v, _n) : color);
  }
  for (let t = 0; t < U.i.length; t++) B.idx.push(base + U.i[t]);
}
// 一根圆头的细线（嘴、眉毛）：沿着 pts 走的小管子
export function strokeTo(B, pts, rad, color) {
  const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), g = new THREE.TubeGeometry(curve, Math.max(3, pts.length * 2), rad, 4, false);
  const base = B.pos.length / 3, p = g.attributes.position.array, n = g.attributes.normal.array;
  for (let i = 0; i < p.length / 3; i++) B.vert([p[i * 3], p[i * 3 + 1], p[i * 3 + 2]], [n[i * 3], n[i * 3 + 1], n[i * 3 + 2]], color);
  for (const i of g.index.array) B.idx.push(base + i);
  for (const e of [pts[0], pts[pts.length - 1]]) blobTo(B, e, [rad, rad, rad], color, null, [5, 3]);
  g.dispose();
}

// ---------- 颜色 ----------
const WOOL_C = { lit: rgb('#fffdf7'), base: rgb('#fbf3e4'), deep: rgb('#e6d6c0') }; // 第六版：奶油白（原来奶黄，暖光下像黄油团）
const RAINBOW = ['#ffb3c7', '#ffd0a0', '#fdf5a8', '#c4f5b8', '#a2ecf7', '#c3b6ff'];
const SKIN = rgb('#f2dccb'), SKIN_DARK = rgb('#e0c2ac'), LEG = rgb('#a88068'), LEG_DARK = rgb('#8c6652'), HOOF = rgb('#5e3f33'), PINK = rgb('#f2a0a0'), BLUSH = rgb('#f6b3b0'), INK = rgb('#2e1c16'), EYE = rgb('#3a2218'), NOSE = rgb('#5c382c'), BROW = rgb('#8a5e48'); // 第六版：浅色脸（米白带一点粉），腿单独一个暖棕
// 毛的颜色：缝里深、朝上的面亮、肚子底下暗
function woolShade(tint) {
  return (e, near, y, ny) => {
    const t = e.tint || tint, ao = sstep(-0.02, 0.1, near), up = ny * 0.5 + 0.5, low = sstep(0.62, 0.22, y + (e.lift || 0));
    let c = mix(t.deep, mix(t.base, t.lit, up), 0.62 + 0.38 * ao * (0.6 + 0.4 * up)); // 第六版：团和团之间的缝淡很多（反馈：凸起太明显）
    c = mix(c, t.deep, low * 0.3);
    const k = e.k || 1; return [c[0] * k, c[1] * k, c[2] * k];
  };
}
function tintOf(hex) { const c = new THREE.Color(hex), l = c.clone().lerp(new THREE.Color('#ffffff'), 0.22), d = c.clone().multiplyScalar(0.72).lerp(new THREE.Color('#d98a9a'), 0.12); return { lit: [l.r, l.g, l.b], base: [c.r, c.g, c.b], deep: [d.r, d.g, d.b] }; }
const RAINBOW_T = RAINBOW.map(tintOf);

// ---------- 光滑的曲面：形状是一个函数（方向 → 点） ----------
// F = [极点朝哪, 另外两个方向]：极点藏到看不见的地方；法线按三角形面积加权算出来（接缝、极点共用顶点，没有缝）
export function surface(B, fn, col, nu, nv, F) {
  const v0 = B.pos.length / 3, i0 = B.idx.length, ids = [], [A, S, T] = F;
  for (let j = 0; j <= nv; j++) {
    const v = (j / nv) * Math.PI, row = [];
    for (let i = 0; i < nu; i++) {
      if ((j === 0 || j === nv) && i > 0) { row.push(row[0]); continue; }
      const u = (i / nu) * Math.PI * 2, cv = Math.cos(v), sv = Math.sin(v), cu = Math.cos(u) * sv, su = Math.sin(u) * sv;
      const d = [A[0] * cv + S[0] * cu + T[0] * su, A[1] * cv + S[1] * cu + T[1] * su, A[2] * cv + S[2] * cu + T[2] * su], p = fn(d);
      row.push(B.vert(p, d, col(d, p)));
    }
    ids.push(row);
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = ids[j][i], b = ids[j][(i + 1) % nu], c = ids[j + 1][i], d = ids[j + 1][(i + 1) % nu];
    if (j > 0) B.idx.push(a, c, b); if (j < nv - 1) B.idx.push(b, c, d);
  }
  const n = B.pos.length / 3 - v0, acc = new Float32Array(n * 3), P = (k) => new THREE.Vector3(B.pos[k * 3], B.pos[k * 3 + 1], B.pos[k * 3 + 2]);
  for (let t = i0; t < B.idx.length; t += 3) {
    const a = B.idx[t], b = B.idx[t + 1], c = B.idx[t + 2], pa = P(a), fnm = P(b).sub(pa).cross(P(c).sub(pa));
    for (const k of [a, b, c]) { acc[(k - v0) * 3] += fnm.x; acc[(k - v0) * 3 + 1] += fnm.y; acc[(k - v0) * 3 + 2] += fnm.z; }
  }
  let out = 0;
  for (let k = 0; k < n; k++) out += acc[k * 3] * B.nor[(v0 + k) * 3] + acc[k * 3 + 1] * B.nor[(v0 + k) * 3 + 1] + acc[k * 3 + 2] * B.nor[(v0 + k) * 3 + 2];
  const sg = out < 0 ? -1 : 1;
  if (sg < 0) for (let t = i0; t < B.idx.length; t += 3) { const x = B.idx[t + 1]; B.idx[t + 1] = B.idx[t + 2]; B.idx[t + 2] = x; }
  for (let k = 0; k < n; k++) { const l = Math.hypot(acc[k * 3], acc[k * 3 + 1], acc[k * 3 + 2]) || 1; for (let q = 0; q < 3; q++) B.nor[(v0 + k) * 3 + q] = (sg * acc[k * 3 + q]) / l; }
}
// 一根越来越细的弯管（羊角）：pts 中心线，rad(t) 半径，col(t) 颜色
export function hornTo(B, pts, rad, col, sides = 8) {
  const V = pts.map((p) => new THREE.Vector3(...p)), n = V.length, rows = [];
  let N1 = null;
  for (let i = 0; i < n; i++) {
    const T = V[Math.min(n - 1, i + 1)].clone().sub(V[Math.max(0, i - 1)]).normalize();
    N1 = N1 ? N1.clone().sub(T.clone().multiplyScalar(N1.dot(T))).normalize() : new THREE.Vector3(1, 0, 0).sub(T.clone().multiplyScalar(T.x)).normalize();
    const N2 = T.clone().cross(N1), t = i / (n - 1), r = rad(t), c = col(t), row = [];
    for (let k = 0; k < sides; k++) { const a = (k / sides) * Math.PI * 2, d = N1.clone().multiplyScalar(Math.cos(a)).addScaledVector(N2, Math.sin(a)); row.push(B.vert([V[i].x + d.x * r, V[i].y + d.y * r, V[i].z + d.z * r], [d.x, d.y, d.z], c)); }
    rows.push(row);
  }
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < sides; k++) { const a = rows[i][k], b = rows[i][(k + 1) % sides], c = rows[i + 1][k], d = rows[i + 1][(k + 1) % sides]; B.idx.push(a, b, c, b, d, c); }
  const T = V[n - 1].clone().sub(V[n - 2]).normalize(), tip = B.vert([V[n - 1].x + T.x * rad(1), V[n - 1].y + T.y * rad(1), V[n - 1].z + T.z * rad(1)], [T.x, T.y, T.z], col(1));
  for (let k = 0; k < sides; k++) B.idx.push(rows[n - 1][k], rows[n - 1][(k + 1) % sides], tip);
}

// ---------- 身子：十来团又大又软的毛 ----------
const BODY_C = [0, 0.56, -0.1], BODY_R = [0.3, 0.25, 0.38], TUCK = 0.82, PUFF = 1.1;
// [x, y, z, 半径]：背上两团、两肋各两团、胸口、屁股、肩上两团
const CLUMPS = [
  [0.02, 0.74, -0.33, 0.27], [-0.02, 0.77, 0.0, 0.27],
  [-0.24, 0.6, -0.14, 0.27], [0.24, 0.61, -0.17, 0.27],
  [-0.21, 0.47, 0.16, 0.245], [0.21, 0.47, 0.14, 0.245],
  [-0.2, 0.48, -0.42, 0.245], [0.2, 0.48, -0.44, 0.245],
  [0, 0.6, -0.54, 0.22], [0, 0.46, 0.27, 0.25],
  [-0.2, 0.74, 0.16, 0.2], [0.21, 0.73, 0.14, 0.2],
];
function bodyGeometry(variant, rainbow) {
  const r = rng(101 + variant * 17), B = builder();
  const puffs = CLUMPS.map(([x, y, z, rad], i) => {
    // 第六版：每团往身子中心收一点、再放大一点 → 团和团叠得更多，鼓包浅了，只在轮廓边上留一圈“云朵边”
    const c0 = [x + (r() - 0.5) * 0.04, y + (r() - 0.5) * 0.03, z + (r() - 0.5) * 0.05], c = c0.map((v, k) => BODY_C[k] + (v - BODY_C[k]) * TUCK), rr = rad * (1.03 + r() * 0.08) * PUFF;
    const ax = [c[0] - BODY_C[0], c[1] - BODY_C[1] + 0.22, c[2] - BODY_C[2]]; // 卷朝外、偏上（游戏里是从斜上方看）
    return { c, r: [rr, rr * 0.93, rr], ax, rot: r() * 6.28, flip: r() < 0.5, k: 0.985 + r() * 0.03, tint: rainbow ? RAINBOW_T[(i * 5 + variant) % 6] : null };
  });
  // 小尾巴
  const tz = BODY_C[2] - 0.63;
  puffs.push({ c: [0, 0.6, tz], r: [0.105, 0.1, 0.105], ax: [0, 0.6, -1], rot: 1, tint: rainbow ? RAINBOW_T[5] : null });
  cloud(B, puffs, [{ c: BODY_C, r: BODY_R }], woolShade(WOOL_C));
  // 核心：缝里万一露出来，看到的是深色的毛而不是洞
  blobTo(B, BODY_C, BODY_R.map((v) => v * 1.02), rainbow ? RAINBOW_T[0].deep : WOOL_C.deep, null, [10, 6]);
  return B.done();
}

// ---------- 脑袋 ----------
// 宽、扁一点的圆脑袋，嘴筒往前下方微微鼓出来、收窄；比身子上的毛明显靠前，脸整个露在外面
const HEAD_R = [0.225, 0.22, 0.195], MUZ = new THREE.Vector3(0, -0.3, 1).normalize();
function headPoint(dx, dy, dz, lift = 0) {
  const w = Math.pow(Math.max(0, dx * MUZ.x + dy * MUZ.y + dz * MUZ.z), 2.2);
  const k = 1 + lift;
  return [dx * HEAD_R[0] * (1 - 0.2 * w) * k, (dy * HEAD_R[1] + MUZ.y * 0.055 * w) * k, (dz * HEAD_R[2] + MUZ.z * 0.06 * w) * k];
}
// 脸上的位置：yaw 左右（弧度）、pitch 上下
const facePt = (yaw, pitch, lift = 0.012) => headPoint(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch), lift);
const HEAD_AT = [0, 0.33, 0.27], HEAD_S = 1.3; // 脑袋中心（相对脖子的轴）、放大倍数
const EAR_Q = (s) => new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, -s * 0.15, -s * 0.5, 'ZYX')), EAR_AT = (s) => [HEAD_AT[0] + s * 0.27, HEAD_AT[1] - 0.095, HEAD_AT[2] - 0.0]; // 第七版：脸收窄后耳朵贴着两侧的毛往外平伸
// 第八版：羊角那一圈的平面往前转一点（原来正对侧面，游戏镜头从前面看只是竖着的两块棕板）
const HORN_TURN = [Math.sin(0.65), Math.cos(0.65)];
const HORN = rgb('#d79a62'), HORN_TIP = rgb('#f3d2a4'), HORN_RING = rgb('#bf7c48'); // 第六版：暖橙棕，和白毛一眼分得开
function headGeometry(rainbow) {
  const B = builder(), H = HEAD_AT;
  // 脑袋：极点放在两腮（耳朵、羊角底下）
  surface(B, (d) => { const p = headPoint(...d); return [p[0] + H[0], p[1] + H[1], p[2] + H[2]]; }, (d) => mix(SKIN, SKIN_DARK, sstep(0.1, -0.9, d[1]) * 0.55), 22, 14, [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
  // 耳朵：扁扁的叶子形，在羊角下面往外耷拉
  for (const s of [-1, 1]) blobTo(B, EAR_AT(s), [0.12, 0.074, 0.042], (v) => mix(SKIN, SKIN_DARK, 0.25 + 0.3 * sstep(0.02, -0.03, v.z)), EAR_Q(s), [10, 7]);
  // 羊角：脑袋两侧各一只，往后、往下、再往前卷一圈；象牙色，小小的，贴着脑袋
  const hornTint = rainbow ? rgb('#ffc9dc') : null;
  for (const s of [-1, 1]) {
    const pts = [], n = 20, cy = 0.075, cz = 0.0;
    for (let i = 0; i < n; i++) { const t = i / (n - 1), a = 0.5 + t * Math.PI * 2 * 1.3, rc = 0.015 + 0.112 * Math.pow(1 - t, 1.1), vz = -Math.sin(a) * rc; pts.push([H[0] + s * (0.235 + 0.1 * t + vz * HORN_TURN[0]), H[1] + cy + Math.cos(a) * rc, H[2] + cz + vz * HORN_TURN[1]]); }
    hornTo(B, pts, (t) => 0.078 - 0.04 * t, (t) => { const i = Math.round(t * (n - 1)), c = i % 3 === 1 ? HORN_RING : mix(HORN, HORN_TIP, sstep(0.4, 1, t)); return hornTint ? mix(c, hornTint, 0.4) : c; }, 8);
  }
  // 头顶的卷毛帽子：几团中等大小的毛，每团一个卷
  // 第七版（反馈：脸像一颗凸出来的鸡蛋，参考 Sheep Dash）：毛从头顶一直包到两侧和后脑，只露出前面一张脸；
  // 后脑下面再接两团毛一直伸到脖子的轴上 → 低头吃草时脑袋和身子之间是连着的毛，不再断开
  const cap = [[0, 0.175, 0.125, 0.105], [-0.125, 0.16, 0.1, 0.092], [0.125, 0.16, 0.1, 0.092], [0.01, 0.22, -0.02, 0.125], [-0.14, 0.19, -0.07, 0.11], [0.14, 0.185, -0.08, 0.11], [0, 0.16, -0.2, 0.13],
    [-0.205, 0.05, 0.04, 0.11], [0.205, 0.05, 0.04, 0.11], [-0.19, -0.09, -0.01, 0.1], [0.19, -0.09, -0.01, 0.1], [-0.215, 0.1, -0.08, 0.11], [0.215, 0.1, -0.08, 0.11], [0, 0.05, -0.2, 0.16], [0, -0.09, -0.17, 0.14],
    [0, -0.14, -0.26, 0.15], [0, -0.22, -0.18, 0.16]]
    .map(([x, y, z, rad], i) => ({ c: [H[0] + x, H[1] + y, H[2] + z], r: [rad, rad * 0.93, rad], lift: 1, ax: [x, y + 0.1, z + 0.08], rot: i * 1.7, flip: i % 2 === 0, tint: rainbow ? RAINBOW_T[(i * 2 + 1) % 6] : null }));
  cloud(B, cap, [{ c: H, r: HEAD_R }], woolShade(WOOL_C));
  if (rainbow) { // 变异造型：刘海边一个粉色小蝴蝶结
    const at = [H[0] + 0.1, H[1] + 0.31, H[2] + 0.1], c = rgb('#ff7ab6');
    for (const s of [-1, 1]) blobTo(B, [at[0] + s * 0.05, at[1] + 0.012, at[2] + 0.005], [0.055, 0.04, 0.026], c, new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.5, 0.3, s * 0.45 - 0.3)), [8, 5]);
    blobTo(B, at, [0.026, 0.026, 0.03], rgb('#ff5d9e'), null, [6, 4]);
  }
  return B.done();
}
// 脸上的小零件（不描边）：眼睛 + 高光、眉毛、Y 形鼻子、微笑、粉色内耳
function faceGeometry() {
  const B = builder(), H = HEAD_AT, at = (p) => [p[0] + H[0], p[1] + H[1], p[2] + H[2]];
  for (const s of [-1, 1]) {
    // 第七版（反馈：卡哇伊大眼睛在羊身上有点违和）：眼睛小一号、深棕色、一个小高光，不要眉毛
    const e = facePt(s * 0.44, 0.07, 0.0), d = new THREE.Vector3(Math.sin(s * 0.44), 0, Math.cos(s * 0.44));
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d);
    blobTo(B, at(e), [0.04, 0.05, 0.02], EYE, q, [12, 8]);
    const hl = [e[0] + d.x * 0.02 + 0.012, e[1] + 0.018, e[2] + d.z * 0.02];
    blobTo(B, at(hl), [0.012, 0.012, 0.007], [1, 1, 1], q, [6, 4]);
    // 腮红：眼睛斜下方一小片扁扁的粉
    const ck = facePt(s * 0.74, -0.2, 0.004), cd = new THREE.Vector3(...headPoint(Math.sin(s * 0.74) * Math.cos(-0.2), Math.sin(-0.2), Math.cos(s * 0.74) * Math.cos(-0.2))).normalize();
    blobTo(B, at(ck), [0.05, 0.03, 0.012], BLUSH, new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), cd), [10, 6]);
    // 内耳
    const eq = EAR_Q(s), off = new THREE.Vector3(s * 0.016, -0.004, 0.028).applyQuaternion(eq), ea = EAR_AT(s);
    blobTo(B, [ea[0] + off.x, ea[1] + off.y, ea[2] + off.z], [0.078, 0.04, 0.024], PINK, eq, [10, 6]);
  }
  // 鼻子：小小的 V，下面一竖，再一道弯弯的笑
  const ny = -0.22; // 第八版：鼻子、嘴往上提（原来在脸的下沿，游戏镜头从上往下看只剩一道黑缝）
  // 第八版（参考的卡通羊参考：小小的深色鼻头，下面一小竖，再分成两道弯 ω）
  { const np = facePt(0, ny + 0.03, 0.006), nd = new THREE.Vector3(...headPoint(0, Math.sin(ny + 0.03), Math.cos(ny + 0.03))).normalize();
    blobTo(B, at(np), [0.03, 0.02, 0.012], NOSE, new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), nd), [10, 6]); }
  strokeTo(B, [[0, ny + 0.01], [0, ny - 0.1]].map(([a, b]) => at(facePt(a, b))), 0.0072, INK);
  for (const sd of [-1, 1]) strokeTo(B, [0, 0.06, 0.12, 0.18, 0.24].map((a) => at(facePt(sd * a, ny - 0.1 - Math.sin((a / 0.24) * Math.PI) * 0.07 + (a / 0.24) * 0.025))), 0.0072, INK);
  return B.done();
}

// ---------- 腿：短粗的小圆柱，脚上一圈深色蹄子 ----------
const LEG_LEN = 0.29;
function legGeometry() {
  const B = builder(), R = 0.088, seg = 12, L = LEG_LEN;
  // 侧面轮廓（半径, 高度, 法线朝外多少, 法线朝下多少）
  const prof = [[0, 0.08, 0, 1, 0], [R * 0.7, 0.08, 0.3, 1, 0], [R * 0.93, 0.04, 1, 0.3, 0], [R * 0.94, 0, 1, 0, 0], [R * 0.97, -L * 0.52, 1, 0, 0], [R, -L * 0.6, 1, 0, 0], [R * 1.035, -L * 0.62, 1, 0, 1], [R * 1.04, -L + 0.03, 1, 0, 1], [R * 0.95, -L + 0.006, 0.6, -0.8, 1], [R * 0.6, -L, 0.1, -1, 1], [0, -L, 0, -1, 1]];
  const rows = prof.map(([rad, y, nx, ny, hoof]) => [...Array(seg)].map((_, i) => { const a = (i / seg) * Math.PI * 2, l = Math.hypot(nx, ny); return B.vert([Math.cos(a) * rad, y, Math.sin(a) * rad], [Math.cos(a) * nx / l, ny / l, Math.sin(a) * nx / l], hoof ? HOOF : mix(LEG, LEG_DARK, 0.2 + 0.4 * sstep(-L * 0.4, 0, y))); }));
  for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < seg; i++) { const a = rows[j][i], b = rows[j][(i + 1) % seg], c = rows[j + 1][i], d = rows[j + 1][(i + 1) % seg]; B.idx.push(a, b, c, b, d, c); }
  return B.done();
}

// ---------- 拼起来 ----------
// 脑袋微微仰起一点（绕脑袋中心）：游戏里是从斜上方往下看，脸露得多一些
const tilt = (g) => g.translate(-HEAD_AT[0], -HEAD_AT[1], -HEAD_AT[2]).rotateX(-0.16).translate(...HEAD_AT);
const GEO = new Map();
const geo = (k, make) => { if (!GEO.has(k)) GEO.set(k, make()); return GEO.get(k); };
export function makeSheep(seed = 0, variant) {
  const rainbow = variant === 'rainbow', v = Math.abs(seed | 0) % 3;
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const mesh = (parent, g, m, flags = {}) => { const o = new THREE.Mesh(g, m); o.castShadow = true; Object.assign(o.userData, flags); parent.add(o); return o; };
  mesh(body, geo('body' + v + rainbow, () => bodyGeometry(v, rainbow)), woolMat());
  const legGeo = geo('leg', legGeometry), L = [];
  for (const [x, z] of [[-0.19, 0.16], [0.19, 0.16], [-0.19, -0.34], [0.19, -0.34]]) {
    const l = new THREE.Group(); l.position.set(x, LEG_LEN, z); body.add(l);
    mesh(l, legGeo, woolMat(), { noOutline: true });
    L.push(l);
  }
  // 脖子的轴埋在身子里、比脑袋低：低头吃草时脑袋往前下方探，不是缩进胸口
  const neck = new THREE.Group(); neck.position.set(0, 0.45, 0.24); body.add(neck);
  // 第六版：脑袋放大 1.3 倍（绕脑袋中心）、往前上方提一点 → 游戏镜头下先看到脸（参考图都是 Q 版大头）
  const hd = new THREE.Group(); hd.scale.setScalar(HEAD_S); hd.position.set(HEAD_AT[0] * (1 - HEAD_S), HEAD_AT[1] * (1 - HEAD_S) + 0.05, HEAD_AT[2] * (1 - HEAD_S) + 0.03); neck.add(hd);
  mesh(hd, geo('head' + rainbow, () => tilt(headGeometry(rainbow))), woolMat());
  mesh(hd, geo('face', () => tilt(faceGeometry())), faceMat(), { noOutline: true }).castShadow = false;
  return { root, body, neck, legs: L, kind: 'sheep', speed: 0.55, eatPitch: 0.75, height: 1.38, name: rainbow ? '彩虹棉花糖羊' : '绵羊', mutant: rainbow, effect: '#ffd1f0' };
}
