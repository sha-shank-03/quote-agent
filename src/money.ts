// Exact decimal arithmetic. Amounts arrive as text and are never turned into floating point numbers.
const PLACES = 8;
const ONE = 10n ** BigInt(PLACES);

export type Dec = bigint;

export function dec(text: string): Dec | null {
  const match = /^(-?)(\d{1,15})(?:\.(\d{1,8}))?$/.exec(text.trim());
  if (!match) return null;
  const value = BigInt(match[2]!) * ONE + BigInt((match[3] ?? "").padEnd(PLACES, "0"));
  return match[1] ? -value : value;
}

function divide(top: bigint, bottom: bigint): bigint {
  const negative = top < 0n !== bottom < 0n;
  const a = abs(top), b = abs(bottom);
  const result = (a + b / 2n) / b; // half away from zero, as people round money
  return negative ? -result : result;
}

export const abs = (a: Dec): Dec => (a < 0n ? -a : a);
export const mul = (a: Dec, b: Dec): Dec => divide(a * b, ONE);
export const div = (a: Dec, b: Dec): Dec => divide(a * ONE, b);
export const sum = (list: Dec[]): Dec => list.reduce((total, value) => total + value, 0n);
export const percentOf = (a: Dec, percent: Dec): Dec => divide(a * percent, ONE * 100n);
export const max = (a: Dec, b: Dec): Dec => (a > b ? a : b);

/** Decimal places a currency uses: 2 for USD, 0 for JPY, 3 for KWD. */
export function minorDigits(currency: string): number {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

export const cent = (currency: string): Dec => 10n ** BigInt(PLACES - minorDigits(currency));
export const round = (a: Dec, currency: string): Dec => divide(a, cent(currency)) * cent(currency);

/** Plain text, no thousands separators: "1234.50". Extra places are kept only when they are not zero. */
export function plain(a: Dec, places = 0): string {
  const digits = abs(a).toString().padStart(PLACES + 1, "0");
  const whole = digits.slice(0, -PLACES);
  let fraction = digits.slice(-PLACES).replace(/0+$/, "");
  if (fraction.length < places) fraction = fraction.padEnd(places, "0");
  return `${a < 0n ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

/** For people: "GBP 1,234.50". The code is used instead of a symbol because $ means many things. */
export function money(a: Dec, currency: string): string {
  const [whole, fraction] = plain(a, minorDigits(currency)).split(".");
  const grouped = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${currency ? `${currency} ` : ""}${grouped}${fraction ? `.${fraction}` : ""}`;
}
