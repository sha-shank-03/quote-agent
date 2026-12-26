import assert from "node:assert/strict";
import { test } from "node:test";

type Item = { id: number; kind: string; who: string; why: string; sum: string };
const home = new URL("../src/page/home.js", import.meta.url).href;
const { reasons, viewOf } = (await import(home)) as {
  reasons: (items: Item[]) => { title: string; items: Item[] }[];
  viewOf: (hash: string) => "home" | "desk";
};
const item = (id: number, kind: string, why: string): Item => ({ id, kind, why, who: `Supplier ${id}`, sum: "£1.00" });

test("what came up is grouped by reason, the most common first, and leaves out anything already decided or not flagged", () => {
  const found = reasons([item(1, "check", "Price went up"), item(2, "stop", "Repeat"), item(3, "check", "Price went up"), item(4, "clean", "Past its due date"), item(5, "done", "Repeat")]);
  assert.deepEqual(found.map((r) => [r.title, r.items.map((i) => i.id)]), [["Price went up", [1, 3]], ["Repeat", [2]]]);
});

test("reasons that are equally common show the serious ones first", () => {
  assert.deepEqual(reasons([item(1, "check", "Price went up"), item(2, "stop", "Repeat")]).map((r) => r.title), ["Repeat", "Price went up"]);
});

test("the address decides which screen is shown, so the browser's Back button works and a link inside a screen doesn't leave it", () => {
  assert.deepEqual(["", "#", "#home", "#desk", "#tiles"].map(viewOf), ["home", "home", "home", "desk", "home"]);
});

test("the Overview's pale notes never lend their colour to a finding on the white Review screen", async () => {
  const { readFile } = await import("node:fs/promises"), css = await readFile(new URL("../src/page/home.css", import.meta.url), "utf8");
  assert.ok(css.includes(":where(.story) .note")); assert.doesNotMatch(css, /(?<!:where\(\.story\) )\.note\b/);
});
