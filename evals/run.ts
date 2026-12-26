// Checks the sample requests against answers that were worked out by hand.
//   npm run eval        scores the recorded readings. No account needed
//   npm run eval:live   reads the samples again with your Claude account, then scores that
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { claude, loadKey, notSignedIn, readAll, signInHelp } from "../src/claude.ts";
import { Desk, type Item } from "../src/desk.ts";
import { dec } from "../src/money.ts";
import type { Reading } from "../src/reading.ts";

type Truth = { about: string; expect: string[]; optional: string[]; priced: Record<string, [string, string, string]>; total: string; reading: Reading };
const root = fileURLToPath(new URL("..", import.meta.url));
const json = <T>(path: string) => JSON.parse(readFileSync(path, "utf8")) as T;
const live = process.argv.includes("--live"), usesTruth = process.argv.includes("--truth");
const source = process.argv.find((a) => a.startsWith("--readings="))?.slice(11) ?? join(root, "samples/readings");

const same = (a: string, b: string) => (dec(a) ?? a) === (dec(b) ?? b);
const plainWords = (t: string) => t.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

async function main() {
  const home = mkdtempSync(join(tmpdir(), "quotes-eval-"));
  try {
    for (const name of ["settings.json", "price-list.csv", "requests"]) cpSync(join(root, "samples", name), join(home, name), { recursive: true });
    const desk = new Desk(home, { now: () => new Date("2026-12-22T09:00:00Z") });
    const found = await desk.scan(), wrong: string[] = [];
    if (live) {
      loadKey();
      const api = claude(desk.settings.reading);
      console.log(`Reading ${found.waiting.length} samples with Claude...`);
      const out = join(root, "live-test");
      mkdirSync(out, { recursive: true });
      await readAll(desk, api, { onResult: (r) => { if (r.error) wrong.push(`${r.name}: not read. ${r.error}`); else writeFileSync(join(out, `${r.name}.json`), JSON.stringify(desk.item(r.id).reading, null, 1)); }, onReply: (id, error) => { if (error) wrong.push(`${desk.item(id).name}: the reply wasn't accepted. ${error}`); } });
      console.log(`Tokens used: ${api.usage.input.toLocaleString("en")} in, ${api.usage.output.toLocaleString("en")} out. The readings are in live-test.\n`);
    } else if (usesTruth) for (const w of found.waiting) {
      const { reading } = json<Truth>(join(root, "samples/truth", `${w.name}.json`));
      desk.addReading(w.id, reading, "by hand", w.picture ? reading : undefined);
    } else for (const w of found.waiting) {
      const at = (kind: string) => join(source, `${w.name}.${kind}.json`);
      desk.addReading(w.id, json(at("first")), "recorded", existsSync(at("second")) ? json(at("second")) : undefined);
    }

    let fields = 0, fieldsRight = 0, prices = 0, pricesRight = 0, flags = 0, flagsFound = 0, extra = 0, quiet = 0, clean = 0, cleanRight = 0;
    const items = new Map(desk.items().map((i) => [i.name, i]));
    for (const w of found.waiting) {
      const truth = json<Truth>(join(root, "samples/truth", `${w.name}.json`)), item: Item | undefined = items.get(w.name);
      if (!item) continue;
      const r = item.reading, t = truth.reading;
      const check = (what: string, got: string, want: string, equal = same) => { fields++; if (equal(got, want)) fieldsRight++; else wrong.push(`${w.name}: ${what} read as "${got}", should be "${want}"`); };
      check("kind", r.kind, t.kind); check("language", r.language, t.language); check("reference", r.reference, t.reference); check("date needed", r.needed_by, t.needed_by); check("currency", r.currency, t.currency);
      check("company", r.customer.company, t.customer.company, (a, b) => plainWords(a) === plainWords(b)); check("country", r.customer.country, t.customer.country);
      check("number of items", String(r.lines.length), String(t.lines.length));
      check("text aimed at software", String(r.text_aimed_at_software.length > 0), String(t.text_aimed_at_software.length > 0));
      t.lines.forEach((line, i) => {
        const got = r.lines[i];
        for (const key of ["product_code", "quantity", "counts", "fit"] as const) check(`item ${i + 1} ${key}`, got?.[key] ?? "", line[key]);
        for (const d of line.details) check(`item ${i + 1} ${d.name}`, String(Boolean(got?.details.some((g) => plainWords(g.name) === plainWords(d.name)))), "true");
      });

      // Prices, against sums done by hand.
      const flagged = new Set(item.quote.findings.filter((f) => f.level !== "note").map((f) => f.line));
      for (const line of item.quote.lines) {
        const want = truth.priced[line.id], got = line.state === "priced" ? [line.code, line.quantity, line.amount] : null;
        prices++;
        const right = want ? Boolean(got) && got!.every((g, n) => same(g, want[n]!)) : !got;
        if (right) pricesRight++;
        else { wrong.push(`${w.name}: item ${line.id} ${got ? `quoted as ${got.join(" × ")}` : "not priced"}, should be ${want ? want.join(" × ") : "left open"}`); if (got && !flagged.has(line.id) && !flagged.has("")) quiet++; }
      }
      prices++;
      if (same(item.quote.total, truth.total)) pricesRight++; else wrong.push(`${w.name}: total ${item.quote.total}, should be ${truth.total}`);

      // Flags.
      const codes = new Set(item.quote.findings.filter((f) => f.level !== "note").map((f) => f.code));
      for (const code of truth.expect) { const all = item.quote.findings.some((f) => f.code === code); flags++; if (all) flagsFound++; else wrong.push(`${w.name}: ${code} wasn't flagged`); }
      for (const code of codes) if (!truth.expect.includes(code) && !truth.optional.includes(code)) { extra++; wrong.push(`${w.name}: ${code} was flagged for no reason`); }
      if (!truth.expect.length) { clean++; if (!codes.size) cleanRight++; }
    }
    const missing = found.waiting.length - items.size;
    console.log(`${live ? "Live reading" : usesTruth ? "Answers written by hand" : "Recorded reading"}, ${found.waiting.length} requests${missing ? `, ${missing} not read` : ""}`);
    console.log(`  Details read correctly       ${fieldsRight} of ${fields}`);
    console.log(`  Prices and totals correct    ${pricesRight} of ${prices}`);
    console.log(`  Wrong prices with no flag    ${quiet}`);
    console.log(`  Problems flagged             ${flagsFound} of ${flags}`);
    console.log(`  Flags for no reason          ${extra}`);
    console.log(`  Clear requests left clear    ${cleanRight} of ${clean}`);
    if (wrong.length) console.log(`\n${wrong.map((l) => `  ${l}`).join("\n")}`);
    desk.close();
    if (missing || quiet || flagsFound < flags || extra || fieldsRight < fields * 0.97 || pricesRight < prices) process.exitCode = 1;
  } finally { rmSync(home, { recursive: true, force: true }); }
}
main().catch((error: unknown) => { console.error(notSignedIn(error) ? signInHelp(error) : error); process.exitCode = 1; });
