// What the dots become: a globe, an envelope, a quote and a tick. Each is a list of dots with a place and a colour.
import { mix } from "./math.js";

const STEP = 10, SEEN = 110;
const BLUE = "#3f74ff", PALE = "#dfe7ff", DIM = "#26408f", AMBER = "#ffb52e", WHITE = "#ffffff";
const FONT = "Outfit", GOLDEN = Math.PI * (3 - Math.sqrt(5));
export const SPHERE = 1.62;
/** The camera: how wide it sees and how far away it is. The flat drawing uses the same, so both look alike. */
export const FOV = 26, DISTANCE = 8.4;
const NARROW = 820;
export const isNarrow = (width) => width < NARROW;

/** Where the shape stands: in the middle behind the headline, then to one side of the words, or above them on a phone. */
export const placeOf = (narrow, settled) => ({
  scale: narrow ? mix(0.62, 0.46, settled) : mix(1.06, 0.92, settled),
  x: narrow ? 0 : mix(0, 1.55, settled),
  y: narrow ? mix(0, 0.88, settled) : mix(0, 0.02, settled),
});

/** Evenly spread over a ball, from top to bottom. */
export const onGlobe = (count) => Array.from({ length: count }, (_, i) => { const y = 1 - (i / (count - 1)) * 2, r = Math.sqrt(1 - y * y), a = i * GOLDEN; return [Math.cos(a) * r * SPHERE, y * SPHERE, Math.sin(a) * r * SPHERE]; });

/** Paints a picture, then keeps one dot for every STEP pixels of it, row by row: x, y, red, green, blue. */
function dotsOf(w, h, height, paint) {
  const g = Object.assign(document.createElement("canvas"), { width: w, height: h }).getContext("2d", { willReadFrequently: true });
  paint(g, w, h);
  const px = g.getImageData(0, 0, w, h).data, found = [];
  for (let y = STEP / 2; y < h; y += STEP) for (let x = STEP / 2; x < w; x += STEP) { const i = (y * w + x) * 4; if (px[i + 3] > SEEN) found.push([((x - w / 2) / h) * height, ((h / 2 - y) / h) * height, px[i] / 255, px[i + 1] / 255, px[i + 2] / 255]); }
  return found;
}
const line = (g, color, width, points) => { g.strokeStyle = color; g.lineWidth = width; g.lineCap = g.lineJoin = "round"; g.beginPath(); points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); };
function sheet(g, w, h, round, edge) {
  g.fillStyle = DIM; g.beginPath(); g.roundRect(0, 0, w, h, round); g.fill();
  g.strokeStyle = PALE; g.lineWidth = edge; g.beginPath(); g.roundRect(edge / 2, edge / 2, w - edge, h - edge, round - edge / 2); g.stroke();
}

export const envelope = () => dotsOf(1180, 800, 2.12, (g, w, h) => {
  sheet(g, w, h, 60, 26);
  line(g, BLUE, 30, [[40, h - 40], [w * 0.38, h * 0.5]]); line(g, BLUE, 30, [[w - 40, h - 40], [w * 0.62, h * 0.5]]);
  g.fillStyle = BLUE; g.beginPath(); g.moveTo(30, 40); g.lineTo(w / 2, h * 0.64); g.lineTo(w - 30, 40); g.closePath(); g.fill();
  line(g, PALE, 26, [[34, 42], [w / 2, h * 0.64], [w - 34, 42]]);
});

const ROWS = 3, ROW_GAP = 132, FIRST_ROW = 390, TOTAL_WIDTH = 680;
const WIDTHS = [360, 290, 420];
/** The quote itself: a row for each item, amber where something came up, and its real total. `?` stands for a total that isn't known yet. */
export const quoteSheet = ({ rows, warned, total }) => dotsOf(860, 1180, 3.15, (g, w, h) => {
  const bar = (x, y, width, color, thick = 30) => { g.fillStyle = color; g.fillRect(x, y, width, thick); };
  sheet(g, w, h, 50, 22);
  bar(90, 110, 330, PALE, 70); bar(620, 110, 150, BLUE);
  bar(90, 250, 680, warned ? AMBER : BLUE, warned ? 60 : 9);
  rows.slice(0, ROWS).forEach((flagged, i) => { const y = FIRST_ROW + i * ROW_GAP, color = flagged ? AMBER : PALE; bar(90, y, WIDTHS[i], color); bar(640, y, 130, color); bar(90, y + 66, 680, BLUE, 9); });
  const words = total || "?";
  g.font = `700 190px ${FONT}, sans-serif`;
  g.font = `700 ${Math.min(190, (190 * TOTAL_WIDTH) / g.measureText(words).width)}px ${FONT}, sans-serif`;
  g.fillStyle = WHITE; g.textAlign = "right"; g.textBaseline = "middle"; g.fillText(words, 772, 960);
});

export const tick = () => dotsOf(1000, 1000, 3, (g, w) => {
  g.fillStyle = BLUE; g.beginPath(); g.arc(w / 2, w / 2, w / 2 - 6, 0, 7); g.fill();
  line(g, WHITE, 104, [[275, 520], [440, 680], [735, 345]]);
});
/** The total is drawn with the page's own font, so that has to be there first. */
export const fontReady = () => document.fonts.load(`700 100px ${FONT}`);
