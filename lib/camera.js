// Camera-facing uniforms shared by billboards (same as the game's sprites.js).
// 贴片朝向镜头用的共享量（和游戏里 sprites.js 一样）。
import * as THREE from 'three';
export const spriteUniforms = { uCamRight: { value: new THREE.Vector3(1, 0, 0) }, uCamUp: { value: new THREE.Vector3(0, 1, 0) } };
const _up = new THREE.Vector3();
export function updateSpriteFacing(camera) {
  camera.updateMatrixWorld();
  const e = camera.matrixWorld.elements;
  spriteUniforms.uCamRight.value.set(e[0], e[1], e[2]).normalize();
  // Billboards stand upright (yaw only). Seen from above, upright things look shorter (× the camera-up's y), so heights are
  // stretched back by 1 / up.y and the sprite keeps its painted size on screen. 斜俯视下竖直的东西变矮，按比例拉长回原图大小。
  _up.set(e[4], e[5], e[6]).normalize();
  spriteUniforms.uCamUp.value.set(0, 1 / Math.max(_up.y, 0.45), 0);
}
