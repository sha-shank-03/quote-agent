// The dots behind "What came up": a slow swell that brightens near the pointer. It moves only for a moment after you do.
import { calm } from "../kit.js";
import { clamp } from "./math.js";

const GAP = 22, SETTLE_MS = 4000, FRAME_MS = 32, REACH = 16000;
const COLOR = "#2c3a66";

export function startField(canvas) {
  const g = canvas.getContext("2d");
  let near = { x: -999, y: -999 }, last = 0, running = 0, awakeUntil = 0, visible = false, time = 0;
  const draw = () => {
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = COLOR;
    for (let y = GAP / 2; y < canvas.height; y += GAP) for (let x = GAP / 2; x < canvas.width; x += GAP) {
      const swell = Math.sin(x * 0.006 + time * 0.35) + Math.sin(y * 0.007 - time * 0.28) + Math.sin((x + y) * 0.004 + time * 0.2), lit = Math.exp(-((x - near.x) ** 2 + (y - near.y) ** 2) / REACH);
      const shade = clamp(swell * 0.13 - 0.02, 0, 0.34) + lit * 0.5;
      if (shade < 0.02) continue;
      g.globalAlpha = Math.min(0.8, shade);
      g.beginPath(); g.arc(x, y, 1.1 + lit * 1.6, 0, 7); g.fill();
    }
  };
  const loop = (now) => {
    if (!visible || document.hidden || now > awakeUntil) { running = 0; return; }
    running = requestAnimationFrame(loop);
    if (now - last < FRAME_MS) return;
    time += Math.min(0.1, (now - last) / 1000);
    last = now;
    draw();
  };
  const wake = () => {
    if (calm() || !visible) return;
    awakeUntil = performance.now() + SETTLE_MS;
    if (!running) running = requestAnimationFrame((now) => { last = now; loop(now); });
  };
  new ResizeObserver(() => { Object.assign(canvas, { width: canvas.clientWidth, height: canvas.clientHeight }); draw(); }).observe(canvas);
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; wake(); }).observe(canvas);
  addEventListener("pointermove", (e) => { const box = canvas.getBoundingClientRect(); near = { x: e.clientX - box.left, y: e.clientY - box.top }; wake(); }, { passive: true });
  addEventListener("scroll", wake, { passive: true });
}
