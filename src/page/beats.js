// The words of the story on the Overview, all taken from one real request. No drawing here, so tests/beats.test.ts can check it.
import { bare, cash, plural } from "./kit.js";
import { span } from "./scene/math.js";

/** How many items, or things that came up, fit beside the picture. */
export const MAX_ROWS = 3;
const MAX_FOUND = 2;
const COUNT = ["Nothing came up", "One thing came up", "Two things came up", "Three things came up"];
const BY_CODE = "Claude matched the items to your list. Plain code looked up your prices and did the sums.";
const BY_HAND = "These include changes made by hand. Plain code did the sums.";

/** The first few, and always the ones that came up, in their own order. */
function firstOf(lines, flagged) {
  const chosen = [...lines.filter(flagged), ...lines.filter((l) => !flagged(l))].slice(0, MAX_ROWS);
  return lines.filter((l) => chosen.includes(l));
}

function pricedBeat(q, flagged) {
  const done = q.lines.filter((l) => l.state === "priced"), rows = firstOf(done, flagged);
  if (!done.length) return { title: q.questions.length ? "It asks before it prices" : "Nothing to price yet", rows: [], more: 0, delivery: "", total: "", asks: q.questions.slice(0, MAX_FOUND).map((a) => a.text), note: q.questions.length ? "Nothing is guessed. Your reply asks the customer first." : "Look at this one first. The reply is ready for you to change." };
  return {
    title: "Your prices, worked out", more: done.length - rows.length, asks: [], total: cash(q.total, q.currency),
    rows: rows.map((l) => ({ name: l.name, count: `${bare(l.quantity, "JPY")} at ${bare(l.price, q.currency)}`, amount: bare(l.amount, q.currency) })),
    delivery: q.delivery ? (q.delivery.amount === "0" ? "Free" : bare(q.delivery.amount, q.currency)) : "", note: q.lines.some((l) => l.by_person) ? BY_HAND : BY_CODE,
  };
}

/** One request as the four steps of the story, and as the `shape` its quote takes in dots. */
export function beatsOf({ name, opened, quote: q }) {
  const who = q.customer.company || q.customer.name || q.customer.email || name, n = q.findings.length;
  const flagged = (l) => q.findings.some((f) => f.line === l.id && f.level !== "note"), asked = q.lines.filter((l) => l.asked), shown = firstOf(asked, flagged);
  const priced = pricedBeat(q, flagged);
  return {
    asked: asked.length ? { title: `${who} asked`, lines: shown.map((l) => l.asked), more: asked.length - shown.length } : { title: `${who} wrote`, lines: [opened.subject || name], more: 0 },
    priced,
    found: { title: COUNT[n] ?? `${n} things came up`, list: q.findings.slice(0, MAX_FOUND).map(({ level, title, detail }) => ({ level, title, detail })), more: Math.max(0, n - MAX_FOUND) },
    shape: { rows: firstOf(q.lines, flagged).map(flagged), warned: q.findings.some((f) => !f.line && f.level !== "note"), total: priced.total },
  };
}

/** The headline and the line under it. They count the same requests as the list in Review. */
export function coverWords(s) {
  const title = s.waiting ? `${plural(s.waiting, "quote")} waiting for you` : s.requests ? "Every request has been answered" : "No requests yet";
  const clean = s.clean ? ` ${s.clean} ${s.clean === 1 ? "has" : "have"} nothing to check.` : "";
  const note = s.waiting ? `Worth ${s.waiting_worth} so far.${clean}` : s.requests ? `Approved: ${s.ready_worth}.` : "Add some customer requests and read them, then reload this page.";
  return { title, note };
}
export const lastWords = (s) => `${s.clean ? `${s.clean} of ${s.waiting} ${s.clean === 1 ? "has" : "have"} nothing to check. ` : ""}You approve each quote, then send the email yourself.`;

// ---------- when each part is shown, from 0 at the top of the story to 1 at its end ----------

const BEATS = [[-1, 0.09], [0.2, 0.35], [0.45, 0.585], [0.605, 0.745], [0.85, 2]];
const CHANGES = [[0.07, 0.22], [0.35, 0.47], [0.745, 0.87]], FLAG = [0.585, 0.63];
/** Which words are shown: 0 the headline, 1 what they asked, 2 the prices, 3 what came up, 4 your decision, -1 none. */
export const beatAt = (p) => BEATS.findIndex(([from, to]) => p >= from && p < to);
export const middleOf = (beat) => { const [from, to] = BEATS[beat]; return (Math.max(0, from) + Math.min(1, to)) / 2; };
/** Which picture: 0 the globe, 1 the envelope, 2 the quote, 3 the tick, and anything between while it changes. */
export const shapeAt = (p) => CHANGES.reduce((sum, [from, to]) => sum + span(p, from, to), 0);
export const flagAt = (p) => span(p, ...FLAG);
