// The button at the end of the Overview, with a tick on it. It leans towards the pointer and goes down when you press it.
import * as THREE from "../vendor/three.module.min.js";
import { RoundedBoxGeometry } from "../vendor/RoundedBoxGeometry.js";
import { damp } from "./math.js";
import { createStage, softReflections } from "./stage.js";

const UP = -0.4, DOWN = -0.62, LEAN = 0.5, TILT = 0.62;
const TICK = [[-0.62, 0.02], [-0.4, 0.24], [-0.14, -0.02], [0.44, 0.56], [0.66, 0.34], [-0.14, -0.46]];
const gloss = (color, more = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.12, ...more });

function put(group, geometry, material, [x, y, z]) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}
function build() {
  const group = new THREE.Group(), button = new THREE.Group(), shape = new THREE.Shape(TICK.map(([x, y]) => new THREE.Vector2(x, y)));
  const steel = new THREE.MeshStandardMaterial({ color: "#dfe6ff", metalness: 1, roughness: 0.16 });
  put(group, new RoundedBoxGeometry(2.7, 0.42, 2.2, 6, 0.18), gloss("#1a2450"), [0, -1, 0]);
  put(group, new THREE.CylinderGeometry(0.95, 0.95, 0.18, 80), steel, [0, -0.74, 0]);
  put(button, new THREE.CylinderGeometry(0.82, 0.86, 0.5, 80), gloss("#2f66ff"), [0, 0, 0]);
  const mark = put(button, new THREE.ExtrudeGeometry(shape, { depth: 0.08, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.06, bevelSegments: 8 }).center(), gloss("#eef2ff", { roughness: 0.35 }), [0, 0.3, 0]);
  mark.rotation.x = -Math.PI / 2;
  mark.scale.setScalar(0.95);
  group.add(button);
  group.position.y = 0.42;
  return { group, button };
}

export function startButton(canvas) {
  const stage = createStage(canvas, { alpha: true, fov: 28, exposure: 1.05 }), { group, button } = build();
  softReflections(stage, 0.42);
  const key = new THREE.DirectionalLight("#ffffff", 2.6), rim = new THREE.PointLight("#5f8bff", 60);
  key.position.set(3, 5, 6); key.castShadow = true; key.shadow.mapSize.set(1024, 1024); rim.position.set(-4, 2, -2);
  stage.scene.add(key, rim, group);
  stage.camera.position.z = 7.4;
  let height = UP, goal = UP;
  const press = (to) => () => { goal = to; stage.wake(); };
  const link = canvas.closest("a");
  link.addEventListener("pointerenter", press(DOWN)); link.addEventListener("pointerdown", press(DOWN)); link.addEventListener("pointerleave", press(UP));
  stage.pause(true); // It moves only when you do.
  stage.start(({ dt, pointer }) => {
    height = damp(height, goal, 14, dt);
    button.position.y = height;
    group.rotation.set(TILT + pointer.goalY * 0.12, damp(group.rotation.y, pointer.goalX * LEAN, 5, dt), 0);
  });
}
