// Eleven thousand dots that are a globe, then an envelope, then a quote, then a tick. How far you scroll decides which.
import * as THREE from "../vendor/three.module.min.js";
import { calm } from "../kit.js";
import { clamp, damp, mix, randomFrom } from "./math.js";
import { DISTANCE, envelope, FOV, isNarrow, onGlobe, placeOf, quoteSheet, SPHERE, tick } from "./shapes.js";
import { createStage } from "./stage.js";

const DOTS = 11000, LAYER = 0.13, DIMMED = 0.4;
const FAR_AWAY = 9, NO_MOUSE = Object.freeze({ x: FAR_AWAY, y: FAR_AWAY });
const MOST_ARCS = 40, ARC_POINTS = 70;
/** On a phone the dots are smaller, and closer together once they have settled into a picture. */
const SMALLER = [0.62, 0.86];

const setAll = (geometry, name, size, values) => geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(values), size));

/** Gives every dot a place in a shape. Where there are more dots than places, the rest make dimmer layers behind it. */
function addShape(geometry, n, shape) {
  const picked = Array.from({ length: DOTS }, (_, i) => { const at = (i / DOTS) * shape.length, k = Math.floor(at); return { dot: shape[k], layer: Math.floor((at - k) * (DOTS / shape.length)) }; });
  setAll(geometry, `to${n}`, 3, picked.flatMap(({ dot, layer }) => [dot[0], dot[1], -layer * LAYER]));
  setAll(geometry, `tint${n}`, 3, picked.flatMap(({ dot, layer }) => { const light = layer ? DIMMED : 1; return [dot[2] * light, dot[3] * light, dot[4] * light]; }));
}
function dotGeometry() {
  const random = randomFrom(8), geometry = new THREE.BufferGeometry();
  setAll(geometry, "position", 3, onGlobe(DOTS).flat());
  setAll(geometry, "luck", 1, Array.from({ length: DOTS }, random));
  addShape(geometry, 0, envelope());
  addShape(geometry, 2, tick());
  return geometry;
}

const dotShader = () => ({
  transparent: true, depthWrite: false,
  uniforms: { stage: { value: 0 }, flag: { value: 0 }, time: { value: 0 }, size: { value: 10 }, turn: { value: 0 }, mouse: { value: new THREE.Vector2(FAR_AWAY, FAR_AWAY) }, hush: { value: new THREE.Vector2(1.5, 2.5) } },
  vertexShader: `
    attribute float luck; attribute vec3 to0, to1, to2, tint0, tint1, tint2; uniform float stage, flag, time, size, turn; uniform vec2 mouse, hush; varying vec4 vTint;
    float part(float k, float late) { float t = clamp((stage - k) * 1.55 - late * .55, 0., 1.); return t * t * t * (t * (t * 6. - 15.) + 10.); }
    void main() {
      float late = luck * .55 + (.5 - position.y / ${(SPHERE * 2).toFixed(2)}) * .45, a = part(0., late), b = part(1., late), c = part(2., late);
      float s = sin(turn), k = cos(turn); vec3 g = vec3(position.x * k + position.z * s, position.y, position.z * k - position.x * s);
      float wave = sin(position.y * 3.4 + position.x * 2.1 - time * .9) * sin(position.z * 3.1 + time * .6), swell = smoothstep(.15, .9, wave);
      g *= 1. + swell * .05;
      // What came up is amber in the picture. It turns amber, and comes forward, when the story gets there.
      float came = step(.5, (tint1.r - tint1.b) / max(tint1.r, .01)); vec3 paper = to1 + vec3(0., 0., came * flag * .42), ink = mix(tint1, vec3(.87, .91, 1.) * tint1.r, came * (1. - flag));
      vec3 p = mix(mix(mix(g, to0, a), paper, b), to2, c);
      float flight = sin(a * 3.1416) + sin(b * 3.1416) + sin(c * 3.1416), way = luck * 40. + time * .4;
      p += flight * vec3(sin(way + p.y * 1.7), cos(way * 1.3 + p.x), sin(way * .7) * 1.6) * (.22 + luck * .4);
      p.z += sin(p.x * 1.6 + time * .8) * .06 * a;
      vec4 view = modelViewMatrix * vec4(p, 1.); vec4 at = projectionMatrix * view;
      vec2 off = at.xy / at.w - mouse; float near = exp(-dot(off, off) * 22.); view.z += near * .45; view.xy += off * near * .9; at = projectionMatrix * view;
      float front = smoothstep(-1.2, 1.3, g.z);
      vec3 globe = mix(vec3(.12, .2, .52), mix(vec3(.24, .45, 1.), vec3(.87, .92, 1.), swell), front);
      vec3 tint = mix(mix(mix(globe, tint0, a), ink, b), tint2, c);
      vTint = vec4(tint, mix(.28 + front * .72, 1., a)); gl_Position = at;
      // The globe is dimmer behind the headline, so the words stay easy to read.
      vec2 centre = at.xy / at.w * hush + vec2(0., .1); vTint.a *= mix(mix(.16, 1., smoothstep(.45, 1.15, length(centre))), 1., a);
      gl_PointSize = size * mix(.72 + swell * .75, .92, a) * (1. + flight * .25 + near * .6 + came * flag * b * (1. - c) * .18) / -view.z;
    }`,
  fragmentShader: `varying vec4 vTint; void main() { float d = length(gl_PointCoord - .5), a = 1. - smoothstep(.4, .5, d); if (a < .02) discard; gl_FragColor = vec4(vTint.rgb, vTint.a * a); }`,
});

/** One bright line crossing the globe for each request that is waiting. */
function arcGeometry(count) {
  const random = randomFrom(31), geometry = new THREE.BufferGeometry(), place = [], along = [], offset = [];
  const spot = () => { const y = random() * 1.7 - 0.85, a = random() * Math.PI * 2, r = Math.sqrt(1 - y * y); return new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r); };
  for (let n = 0; n < Math.min(count, MOST_ARCS); n++) {
    const a = spot(), b = spot().lerp(a, 0.35).normalize(), rise = 0.12 + a.distanceTo(b) * 0.26, start = random();
    for (let i = 0; i < ARC_POINTS; i++) { const t = i / (ARC_POINTS - 1), p = a.clone().lerp(b, t).normalize().multiplyScalar(SPHERE * (1.01 + Math.sin(t * Math.PI) * rise)); place.push(p.x, p.y, p.z); along.push(t); offset.push(start); }
  }
  setAll(geometry, "position", 3, place); setAll(geometry, "along", 1, along); setAll(geometry, "start", 1, offset);
  return geometry;
}
const arcShader = () => ({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { time: { value: 0 }, size: { value: 10 }, shown: { value: 1 } },
  vertexShader: `attribute float along, start; uniform float time, size, shown; varying float glow; void main() { vec4 v = modelViewMatrix * vec4(position, 1.); float head = fract(time * .11 + start) * 1.7 - .1, back = head - along; glow = back > 0. ? exp(-back * 7.) : 0.; glow *= shown * smoothstep(-9.6, -7.6, v.z); gl_Position = projectionMatrix * v; gl_PointSize = size * (.35 + glow * 1.1) / -v.z; }`,
  fragmentShader: `varying float glow; void main() { float d = length(gl_PointCoord - .5); gl_FragColor = vec4(mix(vec3(.25, .5, 1.), vec3(1.), glow), glow * smoothstep(.5, .1, d)); }`,
});

/** `where()` tells how far the story has got: { p, step, flag }. Gives back what the page may ask of the scene. */
export function startDots(canvas, where) {
  const stage = createStage(canvas, { alpha: true, shadows: false, fov: FOV }), { scene, camera, renderer } = stage, still = calm();
  const dots = new THREE.Points(dotGeometry(), new THREE.ShaderMaterial(dotShader())), arcs = new THREE.Points(new THREE.BufferGeometry(), new THREE.ShaderMaterial(arcShader())), group = new THREE.Group();
  const u = dots.material.uniforms, a = arcs.material.uniforms;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  dots.frustumCulled = arcs.frustumCulled = false;
  group.add(dots, arcs); scene.add(group); camera.position.z = DISTANCE;
  let narrow = false, near = NO_MOUSE, big = 10;

  const frame = ({ dt, time, pointer }) => {
    const { p, step, flag } = where(dt), settled = Math.min(1, step), { scale, x, y } = placeOf(narrow, settled), sway = still ? 0 : Math.sin(time * 0.4) * 0.08;
    const goal = still || narrow ? NO_MOUSE : { x: pointer.goalX, y: -pointer.goalY };
    near = { x: damp(near.x, goal.x, 9, dt), y: damp(near.y, goal.y, 9, dt) };
    u.size.value = a.size.value = big * (narrow ? mix(...SMALLER, settled) : 1);
    u.stage.value = step; u.flag.value = flag; u.time.value = a.time.value = time; u.turn.value = arcs.rotation.y = time * 0.12 + p * 5; u.mouse.value.set(near.x, near.y);
    a.shown.value = 1 - clamp(step * 3);
    group.rotation.set(0.18 * (1 - settled) + pointer.y * 0.1, -0.32 * settled + pointer.x * 0.2 + sway * settled, 0.08 * settled);
    group.scale.setScalar(scale); group.position.set(x, y, 0);
  };
  const size = (w, h, dpr) => {
    narrow = isNarrow(w);
    big = Math.min(h, narrow ? w * 1.35 : w) * dpr * 0.062;
    u.hush.value.set(narrow ? 0.55 : 1.5, narrow ? 3.1 : 1.95);
  };
  return {
    wake: stage.wake, pause: stage.pause,
    /** The quote it turns into, and how many requests are waiting. */
    show(shape, waiting) { addShape(dots.geometry, 1, quoteSheet(shape)); arcs.geometry.dispose(); arcs.geometry = arcGeometry(waiting); stage.wake(); },
    start: () => stage.start(frame, { size }),
  };
}
