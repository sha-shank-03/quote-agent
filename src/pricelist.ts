// Your price list: a spreadsheet you keep. Nothing else in this project decides what something costs.
import { readFileSync } from "node:fs";
import { sheets } from "./files.ts";
import { dec, plain } from "./money.ts";

export type Product = {
  code: string; name: string; also: string[];
  /** What the price is for: box, roll, each, kg. */
  unit: string; price: string;
  /** What one unit holds, such as 100 gloves in a box or 30 m on a roll. */
  holds: { number: string; what: string } | null;
  /** The bigger pack it comes in, such as a carton of 10 boxes. */
  pack: { name: string; holds: string } | null;
  full_packs_only: boolean;
  minimum: string; breaks: { from: string; price: string }[];
  tax_rate: string; lead_days: number | null;
  available: boolean; replaced_by: string;
  /** What has to be known before this can be priced, such as colour. */
  ask_for: string[];
  cost: string; note: string;
};

export const COLUMNS = ["code", "name", "also called", "unit", "price", "unit holds", "pack", "full packs only", "minimum", "price breaks", "tax rate", "lead days", "available", "replaced by", "ask for", "cost", "note"] as const;
const NEEDED = ["code", "name", "unit", "price"];
export const MAX_PRODUCTS = 3000;

export const codeKey = (code: string) => code.normalize("NFKC").toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");

export function csvRows(text: string): { rows: string[][]; separator: string } {
  const body = text.replace(/^\uFEFF/, "");
  const first = body.slice(0, body.search(/\r?\n|$/));
  const separator = [";", "\t", ","].map((s) => [s, first.split(s).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: string[][] = [[]];
  let cell = "", quoted = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (quoted) { if (c !== '"') cell += c; else if (body[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && !cell.trim()) { quoted = true; cell = ""; }
    else if (c === separator) { rows.at(-1)!.push(cell.trim()); cell = ""; }
    else if (c === "\n") { rows.at(-1)!.push(cell.trim()); cell = ""; rows.push([]); }
    else if (c !== "\r") cell += c;
  }
  rows.at(-1)!.push(cell.trim());
  return { rows, separator };
}

/** Turns the rows into products, or says which rows need fixing. Nothing doubtful is let through. */
export function parseProducts(rows: string[][], options: { decimalComma?: boolean } = {}): Product[] {
  const top = rows.findIndex((r) => r.some((c) => c.trim().toLowerCase() === "code"));
  if (top < 0) throw new Error(`The price list needs a first row with these columns: ${NEEDED.join(", ")}.`);
  const names = rows[top]!.map((c) => c.trim().toLowerCase());
  const missing = NEEDED.filter((n) => !names.includes(n));
  const problems: string[] = missing.map((n) => `the "${n}" column is missing`);
  const strange = names.filter((n) => n && !(COLUMNS as readonly string[]).includes(n));
  if (strange.length) problems.push(`these columns aren't known: ${strange.join(", ")}. Use: ${COLUMNS.join(", ")}`);
  if (problems.length) throw new Error(`The price list needs fixing:\n- ${problems.join("\n- ")}`);

  const products: Product[] = [];
  rows.slice(top + 1).forEach((row, i) => {
    if (!row.some((c) => c.trim())) return;
    const at = `row ${top + i + 2}`;
    const bad = (what: string) => { problems.push(`${at}: ${what}`); };
    const get = (name: (typeof COLUMNS)[number]) => (names.includes(name) ? (row[names.indexOf(name)] ?? "").trim() : "");
    const number = (name: string, value: string): string => {
      if (!value) return "";
      const text = options.decimalComma && /^\d+,\d+$/.test(value) ? value.replace(",", ".") : value;
      const parsed = dec(text);
      if (parsed === null || parsed < 0n) { bad(`${name} "${value}" must be a plain number such as 1234.50`); return ""; }
      return plain(parsed);
    };
    const above = (name: string, value: string) => { const n = number(name, value); if (n === "0") bad(`${name} can't be 0`); return n; };
    const yes = (name: (typeof COLUMNS)[number], otherwise: boolean) => {
      const v = get(name).toLowerCase();
      if (!v) return otherwise;
      if (["yes", "y", "true", "1"].includes(v)) return true;
      if (["no", "n", "false", "0"].includes(v)) return false;
      bad(`${name} "${v}" must be yes or no`); return otherwise;
    };
    const code = get("code"), name = get("name"), unit = get("unit");
    if (!code || !name || !unit) return bad("code, name and unit are all needed");
    const holds = /^(\S+)\s+(.+)$/.exec(get("unit holds"));
    if (get("unit holds") && !holds) bad(`unit holds "${get("unit holds")}" must look like "100 gloves"`);
    const pack = /^(.+?)\s+of\s+(\S+)$/i.exec(get("pack"));
    if (get("pack") && !pack) bad(`pack "${get("pack")}" must look like "carton of 10"`);
    const breaks = get("price breaks").split(/\s*[;|\n]\s*/).filter(Boolean).flatMap((part) => {
      const m = /^(\S+?)\s*:\s*(\S+)$/.exec(part);
      if (!m) { bad(`price breaks "${part}" must look like "100: 4.20"`); return []; }
      return [{ from: above("price breaks", m[1]!), price: number("price breaks", m[2]!) }];
    }).filter((b) => b.from && b.price).sort((a, b) => (dec(a.from)! < dec(b.from)! ? -1 : 1));
    const lead = get("lead days");
    if (lead && !/^\d{1,3}$/.test(lead)) bad(`lead days "${lead}" must be a whole number`);
    const list = (text: string) => text.split(/\s*[|;]\s*/).filter(Boolean);
    products.push({
      code, name, also: list(get("also called")), unit, price: number("price", get("price")),
      holds: holds ? { number: above("unit holds", holds[1]!), what: holds[2]! } : null, pack: pack ? { name: pack[1]!, holds: above("pack", pack[2]!) } : null,
      full_packs_only: yes("full packs only", false), minimum: number("minimum", get("minimum")), breaks, tax_rate: number("tax rate", get("tax rate").replace(/\s*%$/, "")),
      lead_days: lead ? Number(lead) : null, available: yes("available", true), replaced_by: get("replaced by"), ask_for: list(get("ask for")),
      cost: number("cost", get("cost")), note: get("note"),
    });
    const added = products.at(-1)!;
    if (added.full_packs_only && !added.pack) bad("full packs only needs a pack such as \"carton of 10\"");
    if (added.price === "" && breaks.length) bad("price breaks need a price");
  });
  const seen = new Map<string, string>();
  for (const p of products) {
    const key = codeKey(p.code);
    if (seen.has(key)) problems.push(`the code ${p.code} is used twice`);
    seen.set(key, p.code);
  }
  for (const p of products) if (p.replaced_by && !seen.has(codeKey(p.replaced_by))) problems.push(`${p.code} is replaced by ${p.replaced_by}, which isn't in the list`);
  if (!products.length && !problems.length) problems.push("it has no products yet");
  if (products.length > MAX_PRODUCTS) problems.push(`it has ${products.length} products. Up to ${MAX_PRODUCTS} can be used`);
  if (problems.length) throw new Error(`The price list needs fixing:\n- ${problems.slice(0, 15).join("\n- ")}${problems.length > 15 ? `\n- and ${problems.length - 15} more` : ""}`);
  return products;
}

export function loadProducts(path: string): Product[] {
  const bytes = readFileSync(path);
  if (/\.xlsx$/i.test(path)) return parseProducts(sheets(bytes)[0]?.rows ?? [], { decimalComma: true });
  const { rows, separator } = csvRows(bytes.toString("utf8"));
  // Where the comma is the decimal mark, spreadsheets separate the cells with semicolons.
  return parseProducts(rows, { decimalComma: separator !== "," });
}

export const findProduct = (products: Product[], code: string): Product | undefined => (codeKey(code) ? products.find((p) => codeKey(p.code) === codeKey(code)) : undefined);

/** The list as Claude sees it while reading. No prices, costs or private notes. */
export function catalogue(products: Product[]): string {
  const clean = (text: string) => text.replace(/\s+/g, " ");
  return products.map((p) => clean([p.code, p.name, p.also.length ? `also called: ${p.also.join(", ")}` : "", `sold per ${p.unit}`, p.holds ? `one ${p.unit} holds ${p.holds.number} ${p.holds.what}` : "", p.pack ? `${p.pack.name} of ${p.pack.holds}` : "", p.ask_for.length ? `must know: ${p.ask_for.join("; ")}` : ""].filter(Boolean).join(" | "))).join("\n");
}
