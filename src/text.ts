// The second opinion that costs nothing: what was read is compared with the request's own text.
import { dec, plain } from "./money.ts";

/** Every number in a text, under each way it could be written: 1,234.50 / 1.234,50 / 1 234,50 / 1'234.50. */
export function numbersIn(text: string): Set<string> {
  const found = new Set<string>();
  const add = (value: string) => { const n = dec(value); if (n !== null) found.add(plain(n)); };
  const one = (token: string) => {
    const digits = token.replace(/[ '’\u00a0\u202f]/g, "");
    add(digits.replace(/[.,]/g, ""));
    const last = Math.max(digits.lastIndexOf("."), digits.lastIndexOf(","));
    if (last > 0) add(`${digits.slice(0, last).replace(/[.,]/g, "")}.${digits.slice(last + 1)}`);
  };
  for (const [token] of text.normalize("NFKC").matchAll(/\d(?:[\d.,'’\u00a0\u202f ]*\d)?/g)) {
    const pieces = token.split(/[ \u00a0\u202f]+/);
    for (let i = 0; i < pieces.length; i++) for (let j = i + 1; j <= Math.min(pieces.length, i + 5); j++) one(pieces.slice(i, j).join(""));
  }
  return found;
}

const tokens = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** True when a good part of the copied words can't be found in the request. */
export function missingWords(copied: string, text: string): boolean {
  const there = new Set(tokens(text)), wanted = tokens(copied);
  return wanted.length > 0 && wanted.filter((w) => there.has(w)).length < wanted.length * 0.75;
}

/** Millimetres, grams, millilitres or microns: enough to compare 16 in with 406 mm. */
const UNITS: Record<string, [string, number]> = {
  mm: ["length", 1], cm: ["length", 10], m: ["length", 1000], in: ["length", 25.4], inch: ["length", 25.4], inches: ["length", 25.4], '"': ["length", 25.4], ft: ["length", 304.8], foot: ["length", 304.8], feet: ["length", 304.8], "'": ["length", 304.8], yd: ["length", 914.4], yards: ["length", 914.4],
  meter: ["length", 1000], meters: ["length", 1000], metre: ["length", 1000], metres: ["length", 1000], metros: ["length", 1000], zoll: ["length", 25.4], pulgadas: ["length", 25.4],
  g: ["weight", 1], kg: ["weight", 1000], lb: ["weight", 453.6], lbs: ["weight", 453.6], oz: ["weight", 28.35], ml: ["volume", 1], l: ["volume", 1000],
  mil: ["thickness", 25.4], micron: ["thickness", 1], microns: ["thickness", 1], "\u03bcm": ["thickness", 1], um: ["thickness", 1], gauge: ["thickness", 0.254],
};
const UNIT = Object.keys(UNITS).sort((a, b) => b.length - a.length).join("|");
type Size = { value: number; unit: string; written: string; /** The unit was written after a later number: 2 x 48 mm. */ borrowed?: boolean };

/** Numbers with their units. In 16 x 12 x 8 in, the unit belongs to all three. */
function sizes(text: string): Size[] {
  const clean = text.normalize("NFKC").replace(/\u2032\u2032|[\u201c\u201d]/g, '"').replace(/[\u2032\u2019]/g, "'").replace(/(\d+)\s+(\d)\/(\d)(?!\d)/g, (_, a, b, c) => String(Number(a) + Number(b) / Number(c))).replace(/(?<![\d/])(\d)\/(\d)(?![\d/])/g, (_, b, c) => String(Number(b) / Number(c)));
  const one = new RegExp(`(?<![\\p{L}\\d.,])(\\d+(?:[.,]\\d+)?)\\s*(${UNIT})?(?![\\p{L}\\d])`, "giu");
  const chain = new RegExp(`(?<![\\p{L}\\d.,])\\d+(?:[.,]\\d+)?\\s*(?:${UNIT})?(?:\\s*[x×*]\\s*\\d+(?:[.,]\\d+)?\\s*(?:${UNIT})?)+(?![\\p{L}\\d])`, "giu");
  const found: Size[] = [];
  const rest = clean.replace(chain, (group) => {
    const parts = group.split(/[x×*]/i).map((p) => new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*(${UNIT})?`, "iu").exec(p)!);
    // A unit covers the numbers before it that have none.
    let unit = "";
    for (const m of parts.reverse()) { unit = (m[2] ?? unit).toLowerCase(); found.push({ value: Number(m[1]!.replace(",", ".")), unit, written: `${m[1]}${unit ? ` ${unit}` : ""}`, borrowed: !m[2] }); }
    return " ; ";
  });
  for (const m of rest.matchAll(one)) found.push({ value: Number(m[1]!.replace(",", ".")), unit: (m[2] ?? "").toLowerCase(), written: `${m[1]}${m[2] ? ` ${m[2]}` : ""}` });
  return found;
}

/** Sizes the customer wrote that the product's own description doesn't have, in any unit. Quantities are left out. */
export function sizesThatDiffer(asked: string, product: string, ignore: string[]): string[] {
  const skip = new Set(ignore.flatMap((i) => [...numbersIn(i)]));
  const has = sizes(product);
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(a, b) * 0.03;
  const base = (s: Size) => UNITS[s.unit];
  return sizes(asked).filter((s) => {
    const mine = base(s), quantity = [...numbersIn(s.written)].some((n) => skip.has(n)); // 1.000 can be a thousand
    if (quantity && (!mine || s.borrowed)) return false;
    if (!mine) return !has.some((h) => h.value === s.value); // a bare number must be there as it is
    if (quantity && !has.some((h) => base(h)?.[0] === mine[0])) return false; // 120 m of hose
    return !has.some((h) => { const other = base(h); return other ? other[0] === mine[0] && near(h.value * other[1], s.value * mine[1]) : h.value === s.value; });
  }).map((s) => s.written);
}
