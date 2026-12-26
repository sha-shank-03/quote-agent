import assert from "node:assert/strict";
import { test } from "node:test";

const kit = new URL("../src/page/kit.js", import.meta.url).href;
const { readable } = (await import(kit)) as { readable: (text: string, currencies: string[]) => string };

test("amounts in the page's own currencies and plain dates become easier to read", () => {
  assert.equal(readable("Already billed GBP 1,100.00 on 2026-11-28.", ["GBP"]), "Already billed £1,100.00 on 28 Nov 2026.");
  assert.equal(readable("EUR 749.70 and JPY 158,400", ["EUR", "JPY"]), "€749.70 and ¥158,400");
});

test("text that only looks like money or a date is shown exactly as written", () => {
  for (const text of ["PVC 40 mm pipe", "INV 1042", "LED 12 W", "SBI 00123456789", "GBP 00123456", "GBP 12-34-56", "PO-2026-01-05", "scan-2026-01-05.pdf", "2026-01-05.pdf", "USD 20.00"])
    assert.equal(readable(text, ["GBP"]), text);
});
