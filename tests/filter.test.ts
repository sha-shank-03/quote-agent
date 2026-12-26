import assert from "node:assert/strict";
import { test } from "node:test";

type Row = { id: number; kind: string; why: string; text: string };
type Filter = { kind: string; reason: string; words: string };
const at = (name: string) => new URL(`../src/page/${name}`, import.meta.url).href;
const { ALL, keepShown, matches, tidy } = (await import(at("filter.js"))) as {
  ALL: Filter;
  keepShown: (filter: Filter, row?: Row) => Filter;
  matches: (row: Row, filter: Filter) => boolean;
  tidy: (filter: Filter, rows: Row[]) => Filter;
};
const { reasons } = (await import(at("home.js"))) as { reasons: (rows: Row[]) => { title: string; items: Row[] }[] };

const row = (id: number, kind: string, why: string, text = why): Row => ({ id, kind, why, text });
const rows = [
  row(1, "check", "New name"), row(2, "stop", "Sent before"), row(3, "check", "New name"),
  row(4, "clean", "", "A clean one that mentions New name"), row(5, "check", "Not sure", "New name Ltd, not sure"), row(6, "done", "New name"),
];

test("a tile opens a list with exactly as many rows as the tile counted", () => {
  for (const { title, items } of reasons(rows)) assert.deepEqual(rows.filter((r) => matches(r, { ...ALL, reason: title })), items, title);
  assert.deepEqual(rows.filter((r) => matches(r, { ...ALL, reason: "New name" })).map((r) => r.id), [1, 3]);
});

test("a state, a reason and a search can be used together", () => {
  assert.deepEqual(rows.filter((r) => matches(r, ALL)).length, rows.length);
  assert.deepEqual(rows.filter((r) => matches(r, { kind: "check", reason: "", words: "  NEW name " })).map((r) => r.id), [1, 3, 5]);
  assert.deepEqual(rows.filter((r) => matches(r, { kind: "stop", reason: "New name", words: "" })), []);
});

test("the list never hides what was just opened, whatever was left in the search box", () => {
  assert.deepEqual(keepShown({ ...ALL, words: "sent before" }, rows[0]), ALL);
  assert.deepEqual(keepShown({ ...ALL, kind: "stop" }, rows[0]), ALL);
  assert.deepEqual(keepShown({ ...ALL, reason: "Sent before" }, rows[0]), ALL);
  const fits = { ...ALL, kind: "check" };
  assert.equal(keepShown(fits, rows[0]), fits);
  assert.equal(keepShown(fits, undefined), fits);
});

test("a state or a reason that nothing belongs to any more is dropped, and the search stays", () => {
  assert.deepEqual(tidy({ kind: "no", reason: "", words: "ltd" }, rows), { ...ALL, words: "ltd" });
  assert.deepEqual(tidy({ kind: "", reason: "Gone", words: "ltd" }, rows), { ...ALL, words: "ltd" });
  const fits = { kind: "check", reason: "New name", words: "nothing like this" };
  assert.equal(tidy(fits, rows), fits);
});
