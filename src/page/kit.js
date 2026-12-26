// Small parts used all over the page.
// Everything from a bill or a request is shown as text, never as HTML.
const SVG = "http://www.w3.org/2000/svg";
const LONG_AMOUNT = 13;
const TOAST_MS = 6000;
const BADGE_MS = 900;

export const $ = (id) => document.getElementById(id);
export const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false && c !== ""));
  return node;
};
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Whether this browser can draw in 3D. The one it tries is let go again, because a page may only have a few. */
export const has3d = () => { const gl = document.createElement("canvas").getContext("webgl2"); gl?.getExtension("WEBGL_lose_context")?.loseContext(); return Boolean(gl); };

const styleOf = (currency) => { try { return new Intl.NumberFormat("en", { style: "currency", currency }); } catch { return null; } };
/** Amounts arrive as exact text, so they are never turned into numbers here. */
export const bare = (amount, currency) => {
  const [whole, part = ""] = amount.split(".");
  const decimals = part.padEnd(styleOf(currency)?.resolvedOptions().maximumFractionDigits ?? 2, "0");
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${decimals ? `.${decimals}` : ""}`;
};
export const cash = (amount, currency) => {
  const symbol = styleOf(currency)?.formatToParts(0).find((p) => p.type === "currency")?.value ?? currency;
  const minus = amount.startsWith("-") ? "-" : "";
  return `${minus}${symbol}${/[a-z]$/i.test(symbol) ? "\u00a0" : ""}${bare(amount.slice(minus.length), currency)}`;
};
export const day = (text) => {
  const date = /^\d{4}-\d{2}-\d{2}/.test(text ?? "") ? new Date(`${text.slice(0, 10)}T00:00:00Z`) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : text ?? "";
};
/** The agents write amounts as "GBP 352.80" and dates as "2026-11-28". Here they read as £352.80 and 28 Nov 2026.
    Only the page's own currencies count, so "PVC 40 mm", an account number or a reference stays exactly as written. */
export const readable = (text, currencies) => text
  .replace(/(?<![\w-])([A-Z]{3})[ \u00a0]((?:0|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d*)(?:\.\d+)?)(?![\w-]|,\d)/g, (all, currency, amount) => (currencies.includes(currency) ? cash(amount.replaceAll(",", ""), currency) : all))
  .replace(/(?<![\w/-])\d{4}-\d{2}-\d{2}(?![\w/-]|\.\w)/g, day);
/** A large amount that shrinks to fit its line, because a number split over two lines gets misread. */
export const fit = (node) => { node.classList.add("fit"); node.style.setProperty("--letters", Math.max(node.textContent.length, 1)); return node; };
export const isLong = (amount) => amount.length > LONG_AMOUNT;
/** When something happened, in the reader's own time. */
export const moment = (text) => { const at = new Date(text); return Number.isNaN(at.getTime()) ? text : at.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); };

const MARKS = { stop: "M12 7v6M12 16.6v.1", check: "M9.6 9.4a2.5 2.5 0 1 1 3.4 2.3c-.7.3-1 .8-1 1.6M12 16.8v.1", clean: "", done: "M7.6 12.4l3 3 5.8-6.4", no: "M8.6 8.6l6.8 6.8M15.4 8.6l-6.8 6.8" };
export const shape = (tag, attributes, children = []) => { const node = document.createElementNS(SVG, tag); for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value); node.append(...children); return node; };
/** One state as a small round mark: stop, check, clean, done or no. */
export function mark(kind) {
  const svg = shape("svg", { viewBox: "0 0 24 24", class: `mark ${kind}`, "aria-hidden": "true" });
  svg.append(shape("circle", { cx: 12, cy: 12, r: 11 }), shape("path", { d: MARKS[kind] }));
  return svg;
}

/** How many are in each state, as tabs that choose what the list shows. */
export function drawStates(box, counts, chosen, choose) {
  const before = new Map([...box.children].map((node) => [node.dataset.kind, node]));
  const all = counts.reduce((sum, [, n]) => sum + n, 0);
  const nodes = [["all", all, "in all"], ...counts].filter(([, n]) => n).map(([kind, n, label]) => {
    const node = before.get(kind) ?? el("button", { type: "button", className: kind }, kind === "all" ? null : mark(kind), el("span", {}, el("b"), el("span")));
    node.dataset.kind = kind;
    node.lastChild.firstChild.textContent = n;
    node.lastChild.lastChild.textContent = ` ${label}`;
    const value = kind === "all" ? "" : kind;
    node.onclick = () => choose(value);
    node.setAttribute("aria-pressed", String(chosen === value));
    return node;
  });
  if (nodes.length !== box.childElementCount || nodes.some((node, i) => node !== box.children[i])) box.replaceChildren(...nodes);
}

/** Plays the entrance again, for something that was just opened. */
export const arrive = (...nodes) => nodes.forEach((node) => { node.classList.remove("arrive"); node.getBoundingClientRect(); node.classList.add("arrive"); });

export const badge = (word, by, at, { no = false, fresh = false } = {}) => el("div", { className: `badge${no ? " no" : ""}${fresh ? " fresh" : ""}` }, mark(no ? "no" : "done"), el("div", {}, el("strong", { textContent: word }), el("span", { textContent: `${by}, ${day(at)}` })));
/** Long enough to see the badge land, short enough not to slow anyone down. */
export const letItLand = () => new Promise((done) => { setTimeout(done, calm() ? 0 : BADGE_MS); });

let hide = 0;
/** Errors and longer messages stay until they are closed. */
export function tell(text, bad = false) {
  const box = $("message");
  clearTimeout(hide);
  box.hidden = !text;
  box.className = `toast${bad ? " bad" : ""}`;
  box.replaceChildren(el("p", { textContent: text }), el("button", { type: "button", textContent: "Close", onclick: () => tell("") }));
  if (text && !bad && !text.includes("\n")) hide = setTimeout(() => tell(""), TOAST_MS);
}

export async function call(path, data) {
  let response;
  try { response = await fetch(path, data === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) }); }
  catch { throw new Error("This page lost its connection. Check that the review command is still running in your terminal, then reload."); }
  const answer = await response.json();
  if (!response.ok) throw new Error(answer.error);
  return answer;
}

/** A different item starts at its top, on phones too, where the page itself scrolls. */
let shown;
export function startAtTop(id, box) {
  if (shown === id) return;
  shown = id;
  box.scrollTop = 0;
  if (id !== undefined && $("desk").classList.contains("open")) window.scrollTo(0, 0);
}
/** On phones the list and the open item take turns. */
export function listBack(close) {
  $("back").onclick = () => { $("desk").classList.remove("open"); close(); const item = $("list").querySelector('.item[aria-current="true"]'); item?.scrollIntoView({ block: "center" }); item?.focus({ preventScroll: true }); };
}

/** Opening what is already open must not throw away what was typed there. */
export const mustLoad = (id, open, unsaved) => id !== open?.id || !unsaved;

/** Where one step leads, or -1 at either end. An open item that isn't in the list (it may be filtered out) starts at the nearest end. */
export const stepFrom = (count, at, step) => {
  const next = at < 0 && step < 0 ? count - 1 : at + step;
  return next >= 0 && next < count ? next : -1;
};
/** J and K step through the list, unless that would throw away a half-filled form. The up and down arrows do too while the list has focus. */
export function listKeys(list, isEditing) {
  document.addEventListener("keydown", (e) => {
    if (isEditing() || e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    const inList = list.contains(e.target);
    const step = e.key === "j" || (inList && e.key === "ArrowDown") ? 1 : e.key === "k" || (inList && e.key === "ArrowUp") ? -1 : 0;
    if (!step) return;
    const items = [...list.querySelectorAll(".item")];
    const next = items[stepFrom(items.length, items.findIndex((i) => i.getAttribute("aria-current") === "true"), step)];
    if (!next) return;
    e.preventDefault();
    next.focus({ preventScroll: true });
    next.click();
  });
}
/** Nothing to list: nothing yet, or nothing that matches. A search inside one state offers to look in all of them. */
export const nothing = (text, filtered, showAll) => el("p", { className: "none" }, text, filtered ? el("button", { type: "button", className: "plain", textContent: "Look in all of them", onclick: showAll }) : null);
/** Drawing the list again must not lose the keyboard's place or the scroll position. */
export function keepPlace(list, draw) {
  const id = document.activeElement?.closest?.(".item")?.dataset.id, top = list.scrollTop;
  draw();
  list.scrollTop = top;
  if (id) list.querySelector(`.item[data-id="${id}"]`)?.focus({ preventScroll: true });
  list.querySelector('.item[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
}
