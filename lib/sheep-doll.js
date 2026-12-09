// Paper-doll ("cut-out") sheep: 2D parts on flat quads, animated with code. Part of the Chimevale "sheep two ways" showcase.
// 纸偶小羊：2D 零件贴在小平面上，用代码做动作。
// - Each sheep is a group of upright quads (body, head, 4 legs, 2 ears) that always face the camera (yaw only, like billboard trees).
//   每只羊是一组竖直的小平面，始终正对镜头（只绕竖轴转）。
// - The poses (walk, idle breathing + ear flicks + blinks, graze, sleep, happy hop) are the same maths as the preview in tools/sheep_rig.py,
//   placed with sub-pixel precision. 动作和 tools/sheep_rig.py 的预览是同一套数学，零件按亚像素摆放。
// - 8 facings from 5 painted sets (SE / S / E / NE / N); the three left-facing ones are mirrors. When the facing changes, the doll
//   "flips" like a paper card (narrow → swap → widen). 八个朝向 = 五套图 + 三个镜像；换朝向时像纸片翻面。
// - Expects a 3D animal object `a` ({ root, body, state, walk, pet, sleeping, phase, shadowHalf }) the way the game drives it;
//   the 3D body is hidden but kept for clicks / shadows. 需要一个和游戏里一样的动物对象，3D 身体隐藏但保留。
import * as THREE from 'three';
import { spriteUniforms } from './camera.js';
// Standalone version: the five rigs are fetched (the game imports them as JSON through Vite). Call loadRigs() once before attachSheepDoll().
const BASE = new URL('../assets/', import.meta.url).href;
const RIG_FILE = { se: 'sheep-rig', s: 'sheep-rig-s', e: 'sheep-rig-e', ne: 'sheep-rig-ne', n: 'sheep-rig-n' };
const RIGS = {}, ATLAS_URL = {};
let POSE_K = 1;
export async function loadRigs() {
  await Promise.all(Object.entries(RIG_FILE).map(async ([dir, f]) => {
    RIGS[dir] = await (await fetch(BASE + f + '.json')).json();
    ATLAS_URL[dir] = BASE + f + '.webp';
  }));
  POSE_K = RIGS.se.k;
  return RIGS;
}
// Debug look for the demo: tint each part a different colour so you can see the cut-out pieces
export const dollDebug = { tint: false, lowFallback: false };

// 第 237 轮：其它朝向（tools/sheep_rig_dir.py 用整羊图 + “擦掉头 / 只留身体 / 闭眼”拆出来）：S 正面、E 侧面、NE 3/4 背影、N 背面；朝左的镜像
// 屏幕上的朝向（度，0 = 朝右，90 = 朝镜头，-90 = 背对）→ 用哪套图、要不要镜像
const FACINGS = [['e', 0, false], ['se', 45, false], ['s', 90, false], ['se', 135, true], ['e', 180, true], ['ne', -135, true], ['n', -90, false], ['ne', -45, false]];
const texCache = {};
function rigTexture(dir) {
  if (texCache[dir]) return texCache[dir];
  const t = new THREE.TextureLoader().load(`${ATLAS_URL[dir]}?v=${RIGS[dir].v || 1}`);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.premultiplyAlpha = true;
  return (texCache[dir] = t);
}
const matCache = {};
function rigMaterial(dir, tint = -1) {
  const id = dir + tint;
  if (matCache[id]) return matCache[id];
  const m = new THREE.MeshLambertMaterial({ map: rigTexture(dir), side: THREE.DoubleSide });
  if (tint >= 0) m.color.setHSL((tint * 0.13) % 1, 0.9, 0.62); // demo: each part its own colour
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        diffuseColor.rgb /= max(diffuseColor.a, 0.0001); // 预乘 alpha 还原
        diffuseColor.rgb *= 1.06;`)
      // 和树的贴片一样：边缘按屏幕像素锐化成 1 像素过渡，交给 MSAA 覆盖抗锯齿
      .replace('#include <alphatest_fragment>', `
        diffuseColor.a = clamp((diffuseColor.a - 0.5) / max(fwidth(diffuseColor.a), 0.0001) + 0.5, 0.0, 1.0);
        if (diffuseColor.a < 0.01) discard;`);
  };
  m.customProgramCacheKey = () => 'sheep-doll-v1';
  m.alphaToCoverage = true;
  // 只写颜色、保留画布 alpha（同 sprites.js：不然边缘透出网页背景）
  m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation;
  m.blendSrc = THREE.OneFactor; m.blendDst = THREE.ZeroFactor;
  m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;
  return (matCache[id] = m);
}
// 每个零件一块平面，几何体按“关节点在原点”摆好（像素单位，y 朝上）
const geoCache = {};
function partGeo(dir, key) {
  const id = dir + key;
  if (geoCache[id]) return geoCache[id];
  const R = RIGS[dir], p = R.parts[key], [x, y, w, h] = p.rect, [AW, AH] = R.atlas;
  const g = new THREE.PlaneGeometry(w, h);
  g.translate(p.at[0] + w / 2 - p.pivot[0], -(p.at[1] + h / 2 - p.pivot[1]), 0);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (x + uv.getX(i) * w) / AW, 1 - (y + (1 - uv.getY(i)) * h) / AH);
  const n = g.attributes.normal; for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0); // 法线朝上：和地面同样受光（同树的贴片）
  return (geoCache[id] = g);
}
// 画的先后（远的先画）：另一侧的腿、近侧的腿、身体、右耳、头、左耳
const ORDER = ['leg_bf', 'leg_ff', 'leg_bn', 'leg_fn', 'body', 'ear_r', 'head', 'ear_l', 'ear_r_closed', 'head_closed', 'ear_l_closed'];

// ---- 动作（和 tools/sheep_rig.py 同一套，单位是原画像素，× rig.k 换成图集像素）----
const sm = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
function flick(t, period, phase = 0, amp = 11) {
  const u = (((t + phase) % period) + period) % period;
  if (u > 0.45) return 0;
  return amp * (u < 0.09 ? Math.sin(Math.PI * Math.min(1, u / 0.09)) : Math.exp(-(u - 0.09) * 9) * Math.cos((u - 0.09) * 16) * 0.35);
}
function walk(ph) {
  const sw = 16, s = Math.sin(ph), c = Math.cos(ph);
  return { legs: { leg_fn: sw * s, leg_bf: sw * s, leg_ff: -sw * s, leg_bn: -sw * s }, legLift: { leg_fn: 8 * Math.max(0, c), leg_bf: 8 * Math.max(0, c), leg_ff: 8 * Math.max(0, -c), leg_bn: 8 * Math.max(0, -c) },
    bodyY: -6 * Math.abs(s), bodyTilt: 1.6 * s, head: 3 * Math.sin(ph + 0.6), headY: -3 * Math.abs(Math.sin(ph + 0.4)), earL: 4 * Math.sin(ph * 2 + 0.9), earR: -3.5 * Math.sin(ph * 2 + 1.3) };
}
function idle(t) {
  const br = Math.sin(t * 2 * Math.PI * 0.45);
  return { squash: 1 + 0.014 * br, head: 4 * Math.sin(t * 0.9), headY: -2.6 * br, closed: t % 2.6 < 0.13, earL: flick(t, 2.7, 0) + 1.2 * br, earR: -flick(t, 3.9, 1.1, 9) - 1.0 * br };
}
function eat(t) {
  const down = sm((t - 0.15) / 0.75) - (t < 0.3 ? 0.15 * Math.sin(Math.PI * Math.min(1, t / 0.3)) : 0);
  const g = Math.max(0, t - 0.9);
  const burst = sm(Math.sin((2 * Math.PI * g) / 1.6) * 1.6 + 0.3);
  const chew = g > 0 ? Math.sin(2 * Math.PI * g * 3.4) * burst : 0;
  const tt = (g % 2.3) - 1.55;
  const tug = g > 0 ? Math.exp(-((tt / 0.09) ** 2)) * 0.9 + Math.max(0, Math.exp(-Math.max(0, tt) * 7) * Math.sin(Math.max(0, tt) * 22)) * 0.25 : 0;
  const drift = g > 0 ? Math.sin((2 * Math.PI * g) / 3.1 + 0.7) : 0;
  const br = Math.sin(2 * Math.PI * t * 0.45);
  return { head: -10 * down + 1.6 * chew - 4 * tug + 2.5 * drift, headX: 7 * down + 2.5 * drift - 2 * tug, headY: 20 * down + 1.8 * Math.abs(chew) - 6 * tug - 2.2 * br,
    bodyTilt: -1.6 * down - 0.6 * tug, bodyY: 1.5 * down, squash: 1 + 0.011 * br, closed: t % 2.9 > 2.76, earL: flick(t, 3.3, 0.6) - 3 * down, earR: -flick(t, 4.6, 2.0, 9) + 2 * down };
}
function sleep(t, R) {
  const br = Math.sin(2 * Math.PI * t * 0.22), drop = (R.ground - R.body_bottom) / POSE_K - 6;
  return { tuck: true, bodyY: drop, squash: 1 + 0.02 * br, head: -6 + 0.6 * br, headY: drop + 4 - 3.4 * br, headX: 3, closed: true, earL: -6, earR: 5 };
}
function happy(t) {
  const u = (t % 0.9) / 0.9, hop = Math.sin(u * Math.PI), w = Math.sin(u * 2 * Math.PI);
  return { hop: true, bodyY: -70 * hop, closed: true, head: 6 * w, headY: -70 * hop, squash: 1 - 0.05 * Math.cos(u * 2 * Math.PI),
    legs: { leg_fn: 12 * hop, leg_ff: 12 * hop, leg_bn: -12 * hop, leg_bf: -12 * hop }, legLift: { leg_fn: 70 * hop, leg_ff: 70 * hop, leg_bn: 70 * hop, leg_bf: 70 * hop },
    earL: -10 * Math.sin(u * 2 * Math.PI + 0.6), earR: 10 * Math.sin(u * 2 * Math.PI + 0.6) };
}
// 两个动作之间 0.35 秒淡过去（数值逐项插值）
const NUM = ['bodyY', 'bodyTilt', 'squash', 'head', 'headX', 'headY', 'earL', 'earR'];
const LEGS = ['leg_fn', 'leg_ff', 'leg_bn', 'leg_bf'];
function mixPose(a, b, k) {
  const o = { closed: k > 0.5 ? b.closed : a.closed, tuck: k > 0.5 ? b.tuck : a.tuck, hop: a.hop || b.hop, legs: {}, legLift: {} };
  for (const n of NUM) { const d = n === 'squash' ? 1 : 0; o[n] = (a[n] ?? d) + ((b[n] ?? d) - (a[n] ?? d)) * k; }
  for (const l of LEGS) {
    o.legs[l] = (a.legs?.[l] || 0) + ((b.legs?.[l] || 0) - (a.legs?.[l] || 0)) * k;
    o.legLift[l] = (a.legLift?.[l] || 0) + ((b.legLift?.[l] || 0) - (a.legLift?.[l] || 0)) * k;
  }
  return o;
}

// 正面 / 背面看过去：腿前后摆在画面上是上下动（抬腿），头低下去是往下挪、不是转；身体只轻轻左右晃
function flat(p) {
  const o = { ...p, legs: {}, legLift: {} };
  for (const l of LEGS) o.legLift[l] = (p.legLift?.[l] || 0) * 0.5 + Math.max(0, p.legs?.[l] || 0) * 0.35;
  o.head = (p.head || 0) * 0.3; o.headY = (p.headY || 0) + Math.max(0, p.headX || 0) * 0.5; o.headX = 0;
  o.bodyTilt = (p.bodyTilt || 0) * 0.6;
  return o;
}
const D2R = Math.PI / 180;
/** 给一只 3D 羊（critters.js 的 a）挂上纸偶；返回 { update(dt, time) } */
export function attachSheepDoll(a) {
  const doll = new THREE.Group();
  doll.name = 'sheep-doll';
  a.root.add(doll);
  a.body.visible = false; // 3D 身体不画，但还在（点击、阴影替身都靠它）
  let low = false; // 镜头压低时换回 3D 羊（见 update）
  const dirs = {};
  function build(dir) {
    const R = RIGS[dir], g = new THREE.Group(), meshes = {};
    g.name = dir;
    (R.order || ORDER).forEach((key, i) => {
      if (!R.parts[key]) return;
      const m = new THREE.Mesh(partGeo(dir, key), rigMaterial(dir));
      m.userData.layer = i; m.raycast = () => {}; m.frustumCulled = false;
      g.add(m); meshes[key] = m;
    });
    doll.add(g);
    return { R, g, meshes };
  }
  // 尺寸：整只羊（脚到头顶）≈ 3D 羊身体的高度
  const H3 = a.shadowHalf ? a.shadowHalf.y / 0.45 : 1.0;
  const cur = { dir: null, mir: false };
  // 第 238 轮：开局就把一个朝向搭好、五张图都开始下载 —— 原来第一次画到时才搭，着色器在开场镜头往下推的半路上编译，电脑上也卡一下
  for (const dir of Object.keys(RIGS)) rigTexture(dir);
  cur.dir = 'se'; (dirs.se = build('se')).g.visible = true;
  // 第 238 轮（反馈：转身像跳帧）：换朝向时像纸片翻面——先收窄、在最窄的时候换图、再展开（左右翻面收到最窄，相邻朝向只收一点）
  const TURN = 0.18;
  let turnT = 1, turnFlip = false, first = true;
  let state = 'idle', since = 0, from = null, fromAt = 0, last = null;
  const camR = spriteUniforms.uCamRight.value;
  function place(D, pose) {
    const R = D.R, K = POSE_K, fw = R.frame[0];
    if (R.view === 'front' || R.view === 'back') pose = flat(pose);
    const by = (pose.bodyY || 0) * K, sq = pose.squash ?? 1;
    const hk = pose.closed && R.parts.head_closed ? 'head_closed' : 'head';
    for (const [key, m] of Object.entries(D.meshes)) m.visible = false;
    const put = (key, rot = 0, dx = 0, dy = 0, sy = 1) => {
      const m = D.meshes[key]; if (!m) return;
      const p = R.parts[key];
      m.visible = true;
      m.material = rigMaterial(D.g.name, dollDebug.tint ? m.userData.layer : -1);
      m.position.set(p.pivot[0] + dx - fw / 2, -(p.pivot[1] + dy - R.ground), m.userData.layer * 1.2);
      m.rotation.z = rot * D2R; m.scale.set(1, sy, 1);
    };
    if (!pose.tuck) for (const k of LEGS) put(k, pose.legs?.[k] || 0, 0, by * 0.3 - (pose.legLift?.[k] || 0) * K);
    put('body', pose.bodyTilt || 0, 0, by, sq);
    // The head rides on the body: when the body squashes (scaled from its bottom), the neck point moves with it.
    // 头跟着身体：身体以底部为轴压扁 / 鼓起时，脖子那一点也跟着上下动（不然头顶的毛和身体的毛错开）
    const neckShift = (R.parts[hk].pivot[1] - R.parts.body.pivot[1]) * (sq - 1);
    // The pet hop lifts the head an extra 70 px above the body ("stretching up happily"). Fine for the first facing, whose head has a
    // full wool cap; but the side / back facings (made by "erase" edits) have a hole in the head where the body's wool shows through,
    // ringed by thin rims of wool — lifting or swinging the head there tears the wool apart. → In those facings the head stays on the body
    // during the hop and only wobbles a little.
    // 被摸蹦跳时头会比身体多抬 70 像素。最早那个朝向的头带一整顶羊毛帽，没问题；侧面、背面那几套图的头中间是空的（露出身体的毛），
    // 周围一圈薄薄的毛边，头一抬一晃毛就“裂开”了 → 这几个朝向蹦跳时头贴着身体，只轻轻晃
    const stick = pose.hop && R.view;
    const hrot = (pose.head || 0) * (stick ? 0.25 : 1), hdx = (pose.headX || 0) * K, hdy = by + neckShift + (pose.headY || 0) * K * (stick ? 0 : 1);
    const ph = R.parts[hk].pivot, th = hrot * D2R, co = Math.cos(th), si = Math.sin(th);
    const child = (key, own) => {
      const p = R.parts[key]; if (!p) return;
      // 跟着头绕头的关节转（原画坐标 y 朝下，和 tools 里的矩阵一致），再绕自己的关节转 own 度
      const vx = p.pivot[0] - ph[0], vy = p.pivot[1] - ph[1];
      const x2 = ph[0] + co * vx + si * vy + hdx, y2 = ph[1] - si * vx + co * vy + hdy;
      put(key, hrot + own, x2 - p.pivot[0], y2 - p.pivot[1]);
    };
    const sfx = hk.slice(4);
    child('ear_r' + sfx, pose.earR || 0);
    put(hk, hrot, hdx, hdy);
    child('ear_l' + sfx, pose.earL || 0);
  }
  return {
    doll,
    update(dt, time) {
      // 第 237 轮：镜头压得很低（拍照低机位、自由 3D 视角贴地）时纸片会露馅（画是按游戏的斜俯视角画的）→ 换回 3D 羊。
      // 镜头“上方向”的竖直分量：斜俯视约 0.81，自由视角约 0.91，低机位 0.95 以上；两头留一点余量，不在边界来回闪
      const upY = 1 / spriteUniforms.uCamUp.value.y;
      const wantLow = dollDebug.lowFallback && (low ? upY > 0.92 : upY > 0.94);
      if (wantLow !== low) { low = wantLow; doll.visible = !low; a.body.visible = low; }
      if (low) return;
      // 朝向镜头（只绕竖轴）；按羊在屏幕上朝左还是朝右挑图 / 镜像
      const yaw = Math.atan2(-camR.z, camR.x);
      doll.rotation.y = yaw - a.root.rotation.y;
      const fx = Math.sin(a.root.rotation.y), fz = Math.cos(a.root.rotation.y);
      const sR = fx * camR.x + fz * camR.z, sT = -fx * camR.z + fz * camR.x; // 朝屏幕右 / 朝镜头的分量
      const phi = Math.atan2(sT, sR) / D2R;
      let best = null, bd = 1e9;
      for (const [dir, ang, mir] of FACINGS) {
        if (!RIGS[dir]) continue;
        let d = Math.abs(((phi - ang + 540) % 360) - 180);
        if (dir === cur.dir && mir === cur.mir) d -= 8; // 在两个朝向之间时不来回跳
        if (mir !== sR < 0) d += 0.5;                  // 一样近时按朝左 / 朝右挑
        if (d < bd) { bd = d; best = [dir, mir]; }
      }
      const differs = best[0] !== cur.dir || best[1] !== cur.mir;
      const swap = () => {
        cur.dir = best[0]; cur.mir = best[1];
        for (const key in dirs) dirs[key].g.visible = false;
        (dirs[cur.dir] ??= build(cur.dir)).g.visible = true;
      };
      if (first) { first = false; if (differs) swap(); } // 刚出现：直接摆好朝向，不翻面
      else if (turnT >= 1 && differs) { turnT = 0; turnFlip = best[1] !== cur.mir; }
      let wk = 1;
      if (turnT < 1) {
        const was = turnT;
        turnT = Math.min(1, turnT + dt / TURN);
        if (was < 0.5 && turnT >= 0.5 && differs) swap(); // 最窄的时候换图（用这一刻最合适的朝向：转回去了就不换）
        const s = Math.sin(Math.PI * turnT);
        wk = turnFlip ? Math.max(0.06, 1 - s) : 1 - 0.28 * s;
      }
      const D = dirs[cur.dir];
      const k = H3 / (D.R.ground - 2);
      doll.scale.set((cur.mir ? -k : k) * wk, k * spriteUniforms.uCamUp.value.y, k);
      // 状态 → 动作
      const st = a.pet > 0 ? 'happy' : a.state === 'walk' ? 'walk' : a.state === 'eat' ? 'eat' : a.sleeping ? 'sleep' : 'idle';
      if (st !== state) { from = last; fromAt = time; state = st; since = 0; }
      since += dt;
      const t = time + (a.phase || 0) * 3;
      let pose = st === 'walk' ? walk(a.walk * 1.4) : st === 'eat' ? eat(since) : st === 'happy' ? happy(since) : st === 'sleep' ? sleep(t, D.R) : idle(t);
      const f = from ? Math.min(1, (time - fromAt) / 0.35) : 1;
      if (f < 1) pose = mixPose(from, pose, sm(f)); else from = null;
      last = pose;
      place(D, pose);
    },
  };
}
