// The story on the Overview: the most serious request, from the customer's own words to your decision, as you scroll.
// It never decides anything. Without 3D graphics the same shapes are drawn flat, and every word is still there.
import { $, calm, el, has3d, mark, plural, readable } from "./kit.js";
import { beatAt, beatsOf, flagAt, lastWords, middleOf, shapeAt } from "./beats.js";
import { rise } from "./home.js";
import { clamp, damp } from "./scene/math.js";

const SAID = { stop: "Stop: ", check: "Check: ", note: "For information: " };
const BAR = 90, JUMP = 0.6, FOLLOW = 7, NEAR = "700px";
const NO_SHAPE = Object.freeze({ rows: [], warned: false, total: "" });

let request = null, told = null, waiting = 0, dots = null, drawFlat = null, asked = false, now = 0, openIt = () => {};

const story = () => $("story");
const beats = () => [...story().querySelectorAll(".beat")];
/** How far the story has been scrolled through, 0 to 1. With no request to tell about, it stays at the start. */
function goal() {
  if (!request) return 0;
  const box = story().getBoundingClientRect();
  return clamp(-box.top / Math.max(1, box.height - innerHeight));
}
const goTo = (beat) => { const box = story().getBoundingClientRect(); scrollTo({ top: scrollY + box.top + middleOf(beat) * (box.height - innerHeight), behavior: calm() ? "auto" : "smooth" }); };

function followScroll() {
  if (!story().offsetHeight) return; // Review is open.
  const p = goal(), at = beatAt(p);
  beats().forEach((node, i) => node.classList.toggle("on", i === at));
  document.querySelector(".top").classList.toggle("light", story().getBoundingClientRect().bottom < BAR);
  drawFlat?.(Math.round(shapeAt(p)), flagAt(p) > 0.5);
}

// ---------- the words beside the picture ----------

const row = (name, amount, count = "") => el("li", {}, el("span", {}, name, count ? el("small", { textContent: count }) : null), el("b", { textContent: amount }));
const rest = (n, what) => (n ? el("li", { className: "rest", textContent: `and ${plural(n, `more ${what}`)}` }) : null);
const list = (id, ...rows) => { const all = rows.flat().filter(Boolean); $(id).replaceChildren(...all); $(id).hidden = !all.length; };

function drawWords({ asked: words, priced, found }, currencies) {
  rise($("asked"), words.title);
  list("asked-lines", words.lines.map((text) => el("li", { textContent: text })), rest(words.more, "item"));
  rise($("priced"), priced.title);
  list("priced-lines", priced.rows.map((r) => row(r.name, r.amount, r.count)), rest(priced.more, "item"), priced.delivery && row("Delivery", priced.delivery), priced.asks.map((text) => el("li", { textContent: text })));
  $("total").hidden = !priced.total;
  $("total").replaceChildren(el("span", { textContent: "Total" }), el("b", { textContent: priced.total }));
  $("priced-note").textContent = priced.note;
  rise($("found"), found.title);
  list("found-lines", found.list.map(({ level, title, detail }) => el("li", { className: level }, mark(level === "note" ? "clean" : level), el("div", {}, el("b", {}, el("span", { className: "sr-only", textContent: SAID[level] }), title), el("p", { textContent: readable(detail, currencies) })))), rest(found.more, "thing"));
  $("found-note").hidden = found.list.length > 0;
}

// ---------- starting it ----------

/** The picture follows the scroll softly, unless that is a long jump or movement is unwelcome. */
function where(dt) {
  const to = goal(), step = (p) => (calm() ? Math.round(shapeAt(p)) : shapeAt(p));
  now = calm() || Math.abs(to - now) > JUMP ? to : damp(now, to, FOLLOW, dt);
  return { p: calm() ? 0 : now, step: step(now), flag: flagAt(now) };
}
const showShape = async () => {
  const shape = told?.shape ?? NO_SHAPE;
  if (dots) return dots.show(shape, waiting);
  if (!story().classList.contains("no-3d")) return;
  const { flatShapes } = await import("./scene/flat.js");
  drawFlat = flatShapes($("flat"), shape);
  followScroll();
};
async function raise() {
  if (asked) return showShape();
  asked = true;
  const [{ fontReady }, { startField }] = await Promise.all([import("./scene/shapes.js"), import("./scene/field.js")]);
  startField($("field"));
  await fontReady();
  try {
    if (!has3d()) throw new Error("This browser has no 3D graphics, so the story is drawn flat.");
    const { startDots } = await import("./scene/dots.js");
    const scene = startDots($("scene"), where);
    dots = scene;
    await showShape();
    scene.start();
    story().classList.add("ready");
    showPause();
    raiseButton();
  } catch (error) {
    console.info(error.message);
    dots = null;
    document.body.classList.add("flat");
    story().classList.add("no-3d");
    await showShape();
  }
}
/** The button at the end is built only when you get near it. */
function raiseButton() {
  const watch = new IntersectionObserver(async ([entry]) => {
    if (!entry.isIntersecting) return;
    watch.disconnect();
    const { startButton } = await import("./scene/button.js");
    startButton($("button"));
  }, { rootMargin: NEAR });
  watch.observe($("button"));
}
const isPaused = () => localStorage.getItem("movement") === "off";
function showPause() {
  if (calm()) return; // Nothing moves by itself then.
  const button = $("pause"), draw = () => { button.replaceChildren(el("span", { className: isPaused() ? "go" : "wait" })); button.setAttribute("aria-label", isPaused() ? "Start the movement" : "Stop the movement"); dots.pause(isPaused()); };
  button.hidden = false;
  button.onclick = () => { localStorage.setItem("movement", isPaused() ? "on" : "off"); draw(); };
  draw();
}

export function startStory({ openRequest }) {
  openIt = openRequest;
  $("watch").onclick = () => { goTo(1); $("asked").focus({ preventScroll: true }); };
  $("open-request").onclick = () => openIt(request.id);
  // A link that gets the keyboard's focus scrolls to its own part of the story.
  beats().forEach((node, i) => node.addEventListener("focusin", (e) => { if (!node.classList.contains("on") && e.target !== $("asked")) goTo(i); }));
  addEventListener("scroll", followScroll, { passive: true });
  addEventListener("resize", followScroll);
  addEventListener("hashchange", () => requestAnimationFrame(followScroll));
}
/** Tells the Overview what to say. `next` is the most serious request that is waiting, or null. */
export function tellStory({ title, note, summary, next, currencies }) {
  request = next;
  told = next && beatsOf(next);
  waiting = summary.waiting;
  rise($("title"), title);
  $("worth").textContent = readable(note, currencies);
  $("start").hidden = !summary.requests;
  $("watch").hidden = !next;
  story().classList.toggle("told", Boolean(next));
  beats().slice(1).forEach((node) => { node.inert = !next; }); // With nothing waiting there is no story to step into.
  if (told) { drawWords(told, currencies); $("last-words").textContent = lastWords(summary); }
  followScroll();
  raise();
}
