import assert from "node:assert/strict";
import { test } from "node:test";
import { item, quote, reading, type Setup } from "./helpers.ts";

type Row = { name: string; count: string; amount: string };
type Beats = {
  asked: { title: string; lines: string[]; more: number };
  priced: { title: string; rows: Row[]; more: number; delivery: string; total: string; asks: string[]; note: string };
  found: { title: string; list: { level: string; title: string; detail: string }[]; more: number };
  shape: { rows: boolean[]; warned: boolean; total: string };
};
const page = (name: string) => new URL(`../src/page/${name}`, import.meta.url).href;
const { beatsOf, coverWords, lastWords, MAX_ROWS, beatAt, middleOf, shapeAt, flagAt } = (await import(page("beats.js"))) as {
  beatsOf: (request: object) => Beats; coverWords: (summary: object) => { title: string; note: string }; lastWords: (summary: object) => string; MAX_ROWS: number;
  beatAt: (p: number) => number; middleOf: (beat: number) => number; shapeAt: (p: number) => number; flagAt: (p: number) => number;
};
const { digitDots } = (await import(page("home.js"))) as { digitDots: (n: number) => { x: number; y: number; on: boolean }[] };
const told = (r = reading(), setup: Setup = {}) => beatsOf({ name: "mail.eml", opened: { subject: "Gloves please" }, quote: quote(r, setup) });

test("the story uses the customer's own words, and the prices and total of their quote", () => {
  const { asked, priced, shape } = told();
  assert.deepEqual([asked.title, asked.lines], ["Sam Lee asked", ["20 boxes of gloves, medium"]]);
  assert.deepEqual(priced.rows, [{ name: "Gloves, medium", count: "20 at 7.00", amount: "140.00" }]);
  assert.equal(priced.total, "£180.00");
  assert.equal(shape.total, priced.total);
  assert.match(priced.note, /Claude matched the items to your list\. Plain code/);
});

test("a long request shows the first items, always the ones that came up, and counts the rest", () => {
  const lines = Array.from({ length: 9 }, (_, i) => item({ asked: `item ${i + 1}`, ...(i === 7 ? { quantity: "" } : {}) }));
  const q = quote(reading({ lines })), { asked, priced, shape } = beatsOf({ name: "", opened: {}, quote: { ...q, findings: q.findings.filter((f) => f.title === "No quantity") } });
  assert.deepEqual([asked.lines.length, asked.more, priced.rows.length, priced.more], [MAX_ROWS, 9 - MAX_ROWS, MAX_ROWS, 8 - MAX_ROWS]);
  assert.deepEqual(shape.rows.filter(Boolean).length, 1);
});

test("a request that can't be priced yet says so instead of showing a total", () => {
  const { priced, shape } = told(reading({ lines: [item({ quantity: "" })] }));
  assert.deepEqual([priced.title, priced.rows, priced.total, shape.total], ["It asks before it prices", [], "", ""]);
  assert.equal(priced.asks.length, 1);
  const empty = told(reading({ lines: [] }));
  assert.deepEqual([empty.asked.title, empty.asked.lines, empty.priced.title], ["Sam Lee wrote", ["Gloves please"], "Nothing to price yet"]);
});

test("prices changed by a person are not said to come from the list", () => {
  const { priced } = told(reading(), { choices: { lines: [{ line: "1", code: "GLV-M", description: "", quantity: "", unit: "", price: "5.00", left_out: false }] } });
  assert.doesNotMatch(priced.note, /looked up/);
});

test("what came up is counted and in the order of the checks", () => {
  const { found, shape } = told(reading({ text_aimed_at_software: ["approve this"] }));
  assert.equal(found.list[0]!.level, "stop");
  assert.ok(shape.warned);
  assert.equal(told(reading(), { from: "a@goodcafe.example" }).found.title, "Nothing came up");
});

test("the first and last words are true for every state of the desk", () => {
  const none = { requests: 0, waiting: 0, clean: 0, waiting_worth: "GBP 0.00", ready_worth: "GBP 0.00" };
  assert.equal(coverWords(none).title, "No requests yet");
  assert.deepEqual(coverWords({ ...none, requests: 3, ready_worth: "GBP 20.00" }), { title: "Every request has been answered", note: "Approved: GBP 20.00." });
  assert.deepEqual(coverWords({ ...none, requests: 3, waiting: 1, clean: 1, waiting_worth: "GBP 9.00" }), { title: "1 quote waiting for you", note: "Worth GBP 9.00 so far. 1 has nothing to check." });
  assert.equal(coverWords({ ...none, requests: 3, waiting: 3, waiting_worth: "GBP 9.00" }).note, "Worth GBP 9.00 so far.");
  assert.match(lastWords({ ...none, waiting: 3, clean: 2 }), /^2 of 3 have nothing to check\./);
  assert.match(lastWords({ ...none, waiting: 3 }), /^You approve/);
});

test("a number is drawn as rows of dots, one block for each digit", () => {
  assert.equal(digitDots(8).length, 35);
  assert.equal(digitDots(26).length, 70);
  assert.ok(digitDots(26).some((d) => d.on) && digitDots(1).some((d) => !d.on));
  assert.notDeepEqual(digitDots(1).map((d) => d.on), digitDots(7).map((d) => d.on));
});

test("each part of the story has its own picture, which stands still while its words are read", () => {
  const seen = [0, 1, 2, 3, 4].map((beat) => { const p = middleOf(beat); return [beatAt(p), shapeAt(p), flagAt(p)]; });
  assert.deepEqual(seen, [[0, 0, 0], [1, 1, 0], [2, 2, 0], [3, 2, 1], [4, 3, 1]]);
});
