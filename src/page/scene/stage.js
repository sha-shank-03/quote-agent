// The 3D stage: one canvas and one loop, which stops when nobody can see it or nothing moves.
import * as THREE from "../vendor/three.module.min.js";
import { RoomEnvironment } from "../vendor/RoomEnvironment.js";
import { calm } from "../kit.js";
import { clamp, damp } from "./math.js";

const SLOW_FRAME = 1 / 38, FRAMES_TO_JUDGE = 50, LONGEST_STEP = 0.05;
/** How long the loop keeps drawing after the last touch, scroll or change, when nothing moves by itself. */
const SETTLE = 2.5;

function makeRenderer(canvas, { exposure, alpha, shadows }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha, powerPreference: "high-performance" });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = exposure;
  renderer.shadowMap.enabled = shadows;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  return renderer;
}

/** Follows a mouse or a finger over the canvas, from -1 to 1 in both directions. */
function followPointer(canvas, wake) {
  const pointer = { x: 0, y: 0, goalX: 0, goalY: 0 };
  const move = (e) => {
    const box = canvas.getBoundingClientRect();
    if (!box.width) return;
    pointer.goalX = clamp(((e.clientX - box.left) / box.width) * 2 - 1, -1, 1);
    pointer.goalY = clamp(((e.clientY - box.top) / box.height) * 2 - 1, -1, 1);
    wake();
  };
  ["pointermove", "pointerdown"].forEach((name) => addEventListener(name, move, { passive: true }));
  return pointer;
}

/** Watches how late the frames come. Says true when most of the last ones were too late. */
function slowness() {
  let frames = 0, slow = 0;
  return (dt) => {
    frames += 1;
    if (dt > SLOW_FRAME) slow += 1;
    if (frames < FRAMES_TO_JUDGE) return false;
    const tooSlow = slow > FRAMES_TO_JUDGE / 2;
    frames = 0; slow = 0;
    return tooSlow;
  };
}

export function createStage(canvas, { exposure = 1, maxDpr = 2, alpha = false, shadows = true, fov = 30 } = {}) {
  const renderer = makeRenderer(canvas, { exposure, alpha, shadows }), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(fov, 1, 0.1, 200), still = calm(), isSlow = slowness();
  let dpr = Math.min(devicePixelRatio, maxDpr), visible = false, paused = false, running = 0, last = 0, time = 0, awakeUntil = 0;
  let onFrame = null, onSize = () => {}, draw = () => renderer.render(scene, camera);

  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    onSize(w, h, dpr);
    camera.updateProjectionMatrix();
    wake();
  };
  const loop = (now) => {
    const quiet = (still || paused) && now > awakeUntil;
    if (!visible || document.hidden || quiet) { running = 0; return; }
    running = requestAnimationFrame(loop);
    const dt = Math.min((now - last) / 1000, LONGEST_STEP);
    last = now;
    if (isSlow(dt) && dpr > 1) { dpr = Math.max(1, dpr - 0.5); resize(); }
    if (!still && !paused) time += dt;
    pointer.x = damp(pointer.x, still ? 0 : pointer.goalX, 4, dt);
    pointer.y = damp(pointer.y, still ? 0 : pointer.goalY, 4, dt);
    onFrame({ dt, time, pointer });
    draw();
  };
  function wake(seconds = SETTLE) {
    awakeUntil = Math.max(awakeUntil, performance.now() + seconds * 1000);
    if (running || !visible || document.hidden || !onFrame) return;
    running = requestAnimationFrame((now) => { last = now; loop(now); });
  }
  const pointer = followPointer(canvas, () => wake());
  document.addEventListener("visibilitychange", () => wake());
  addEventListener("scroll", () => wake(), { passive: true });
  return {
    renderer, scene, camera, wake,
    size: () => [canvas.clientWidth, canvas.clientHeight],
    pause(yes) { paused = yes; wake(); },
    start(frame, { size, render } = {}) {
      onFrame = frame; onSize = size ?? onSize; draw = render ?? draw;
      new ResizeObserver(resize).observe(canvas);
      new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; wake(); }).observe(canvas);
      resize();
    },
  };
}

/** Soft studio reflections, made in code. */
export function softReflections(stage, intensity) {
  const maker = new THREE.PMREMGenerator(stage.renderer);
  stage.scene.environment = maker.fromScene(new RoomEnvironment(), 0.04).texture;
  stage.scene.environmentIntensity = intensity;
  maker.dispose();
}
