// The sums the moving parts share. No 3D library here, so the page can use these before the scene has loaded.
export const clamp = (n, low = 0, high = 1) => Math.min(high, Math.max(low, n));
/** How far `p` has got between two points, eased at both ends. */
export const span = (p, from, to) => { const t = clamp((p - from) / (to - from)); return t * t * (3 - 2 * t); };
export const mix = (a, b, t) => a + (b - a) * t;
export const damp = (now, goal, speed, dt) => mix(now, goal, 1 - Math.exp(-speed * dt));
/** The same "random" numbers on every visit. */
export function randomFrom(seed) {
  let a = seed;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
