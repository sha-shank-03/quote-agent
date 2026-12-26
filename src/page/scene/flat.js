// The same four shapes without 3D graphics: drawn once for each step of the story, and still.
import { DISTANCE, envelope, FOV, isNarrow, onGlobe, placeOf, quoteSheet, SPHERE, tick } from "./shapes.js";

const GLOBE_DOTS = 5200, SHARPEST = 2;
const SEEN_HEIGHT = 2 * DISTANCE * Math.tan((FOV * Math.PI) / 360);
const isAmber = ([, , red, , blue]) => red - blue > 0.5;
const PALE = [0.87, 0.91, 1];

const globe = () => onGlobe(GLOBE_DOTS).filter(([, , z]) => z > 0).map(([x, y, z]) => { const near = z / SPHERE; return [x, y, 0.12 + near * 0.3, 0.2 + near * 0.45, 0.52 + near * 0.48]; });

/** Gives back `draw(step, flagged)`: step 0 to 3, and whether what came up is lit in amber. */
export function flatShapes(canvas, shape) {
  const shapes = [globe(), envelope(), quoteSheet(shape), tick()];
  return (step, flagged) => {
    const w = canvas.clientWidth, h = canvas.clientHeight, dpr = Math.min(devicePixelRatio, SHARPEST), narrow = isNarrow(w), { scale, x, y } = placeOf(narrow, step ? 1 : 0), unit = (h / SEEN_HEIGHT) * scale;
    Object.assign(canvas, { width: w * dpr, height: h * dpr });
    const g = canvas.getContext("2d"), size = unit * (step ? 0.0105 : 0.0125);
    g.scale(dpr, dpr);
    g.translate(w / 2 + (x * h) / SEEN_HEIGHT, h / 2 - (y * h) / SEEN_HEIGHT);
    shapes[step].forEach((dot) => {
      const [red, green, blue] = isAmber(dot) && !flagged ? PALE : dot.slice(2);
      g.fillStyle = `rgb(${red * 255} ${green * 255} ${blue * 255})`;
      g.beginPath(); g.arc(dot[0] * unit, -dot[1] * unit, size, 0, 7); g.fill();
    });
  };
}
