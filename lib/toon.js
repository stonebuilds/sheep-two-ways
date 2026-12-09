// 卡通渲染：
//  1) toonify：把标准材质换成“分层色阶”的卡通材质（亮面/中间调/暗面三层，过渡柔和）
//  2) outline：反向外壳描边（背面放大一圈，用深一号的同色系颜色），让圆润造型轮廓清晰
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { snowPatch } from './season-look.js';

function makeGradient(steps) {
  const data = new Uint8Array(steps.length * 4);
  steps.forEach((v, i) => { const c = Math.round(v * 255); data.set([c, c, c, 255], i * 4); });
  const t = new THREE.DataTexture(data, steps.length, 1, THREE.RGBAFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}
// 暗面不压到很黑，保持明亮的绘本感
export const GRADIENT = makeGradient([0.55, 0.78, 1.0]);

const cache = new WeakMap();
const skip = new WeakSet();
export function keepMaterial(m) { skip.add(m); }

export function toonMaterial(src) {
  // 第一百零五轮：积雪补丁（snowPatch）跟着换：原来切到“卡通色阶”屋顶、谷仓的雪全没了，切回来也可能丢
  if (cache.has(src)) { const t = cache.get(src); if (src.userData.snow && !t.userData.snow) snowPatch(t); return t; }
  const t = new THREE.MeshToonMaterial({
    color: src.color, map: src.map || null, gradientMap: GRADIENT,
    emissive: src.emissive, emissiveIntensity: src.emissiveIntensity ?? 1,
    side: src.side, transparent: src.transparent, opacity: src.opacity, alphaTest: src.alphaTest,
    vertexColors: src.vertexColors, depthWrite: src.depthWrite,
    stencilWrite: src.stencilWrite, stencilRef: src.stencilRef, stencilFunc: src.stencilFunc, stencilZPass: src.stencilZPass,
  });
  if (src.userData.snow) snowPatch(t);
  cache.set(src, t);
  original.set(t, src);
  return t;
}
const original = new WeakMap();

// 全局画面设置：着色方式（卡通色阶 / 柔和）与描边开关，供设置面板对比
// outline：all 全部 / organic 仅动植物（默认）/ off 关闭
export const style = { shading: 'soft', outline: 'off' };
const outlineVisible = (cat) => style.outline === 'all' || (style.outline === 'organic' && cat === 'organic');

export function toonify(root) {
  root.traverse((o) => {
    if (!o.isMesh || o.userData.outline) return;
    o.userData.toonable = true;
    if (style.shading !== 'toon') return;
    const conv = (m) => (m && m.isMeshStandardMaterial && !skip.has(m) ? toonMaterial(m) : m);
    o.material = Array.isArray(o.material) ? o.material.map(conv) : conv(o.material);
  });
  return root;
}

export function setShading(scene, mode) {
  style.shading = mode;
  scene.traverse((o) => {
    if (!o.isMesh || !o.userData.toonable) return;
    const conv = (m) => {
      if (!m) return m;
      if (mode === 'toon') return m.isMeshStandardMaterial && !skip.has(m) ? toonMaterial(m) : m;
      const o = original.get(m);
      if (o && m.userData.snow && !o.userData.snow) snowPatch(o);
      return o || m;
    };
    o.material = Array.isArray(o.material) ? o.material.map(conv) : conv(o.material);
  });
}

export function setOutline(scene, mode) {
  style.outline = mode;
  scene.traverse((o) => { if (o.userData.outline) o.visible = outlineVisible(o.userData.cat); });
}

// ---------- 描边 ----------
const outlineMats = new Map();
function outlineMaterial(color, width) {
  width = Math.round(width * 1000) / 1000;
  const key = color + '|' + width;
  if (outlineMats.has(key)) return outlineMats.get(key);
  const m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uOutline = { value: width };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uOutline;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += normalize(normal) * uOutline;');
  };
  // 所有描边共用一个着色器程序，粗细走 uniform
  m.customProgramCacheKey = () => 'toon-outline';
  outlineMats.set(key, m);
  return m;
}
const hullCache = new WeakMap();
function hullGeometry(g) {
  if (hullCache.has(g)) return hullCache.get(g);
  const h = new THREE.BufferGeometry();
  h.setAttribute('position', g.attributes.position.clone());
  if (g.index) h.setIndex(g.index.clone());
  const merged = mergeVertices(h, 1e-3);
  merged.computeVertexNormals();
  hullCache.set(g, merged);
  return merged;
}

/**
 * 给 root 下的所有网格加描边外壳（作为子物体，跟随动画）。
 * width：世界单位的描边粗细；color：描边色（一般用深棕/深紫，比纯黑柔和）
 */
// userData.liveHull：形状每帧会变的网格（小猫的尾巴，第一百七十八轮）——外壳直接共用它的几何体，跟着一起变
export function outline(root, { width = 0.025, color = '#4a3428', minSize = 0, cat = 'building' } = {}) {
  const list = [];
  root.traverse((o) => { if (o.isMesh && !o.userData.outline && !o.isInstancedMesh && !o.userData.noOutline) list.push(o); });
  for (const o of list) {
    if (minSize) {
      o.geometry.computeBoundingSphere();
      if (o.geometry.boundingSphere.radius * Math.max(o.scale.x, o.scale.y, o.scale.z) < minSize) continue;
    }
    const hull = new THREE.Mesh(o.userData.liveHull ? o.geometry : hullGeometry(o.geometry), outlineMaterial(color, width / Math.max(1e-3, (o.scale.x + o.scale.y + o.scale.z) / 3)));
    hull.userData.outline = true;
    hull.userData.cat = cat;
    hull.visible = outlineVisible(cat);
    hull.raycast = () => {};
    o.add(hull);
  }
  return root;
}
