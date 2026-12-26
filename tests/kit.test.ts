import assert from "node:assert/strict";
import { test } from "node:test";

const kit = new URL("../src/page/kit.js", import.meta.url).href;
const { mustLoad, readable, stepFrom } = (await import(kit)) as { mustLoad: (id: number, open: { id: number } | null, unsaved: boolean) => boolean; readable: (text: string, currencies: string[]) => string; stepFrom: (count: number, at: number, step: 1 | -1) => number };

test("amounts in the page's own currencies and plain dates become easier to read", () => {
  assert.equal(readable("Already billed GBP 1,100.00 on 2026-11-28.", ["GBP"]), "Already billed £1,100.00 on 28 Nov 2026.");
  assert.equal(readable("EUR 749.70 and JPY 158,400", ["EUR", "JPY"]), "€749.70 and ¥158,400");
});

test("text that only looks like money or a date is shown exactly as written", () => {
  for (const text of ["PVC 40 mm pipe", "INV 1042", "LED 12 W", "SBI 00123456789", "GBP 00123456", "GBP 12-34-56", "PO-2026-01-05", "scan-2026-01-05.pdf", "2026-01-05.pdf", "USD 20.00"])
    assert.equal(readable(text, ["GBP"]), text);
});

test("stepping through the list stops at both ends, and starts at an end when the open item is not in the list", () => {
  assert.deepEqual([stepFrom(3, 0, 1), stepFrom(3, 1, -1)], [1, 0]);
  assert.deepEqual([stepFrom(3, 2, 1), stepFrom(3, 0, -1), stepFrom(0, -1, 1)], [-1, -1, -1]);
  assert.deepEqual([stepFrom(3, -1, 1), stepFrom(3, -1, -1)], [0, 2]);
});

test("opening the item that is already open keeps what was typed there", () => {
  assert.equal(mustLoad(4, { id: 4 }, true), false);
  assert.deepEqual([mustLoad(4, { id: 4 }, false), mustLoad(5, { id: 4 }, true), mustLoad(4, null, false)], [true, true, true]);
});
