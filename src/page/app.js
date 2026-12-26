// The quote page. Everything from a request is shown as text, never as HTML.
import { $, arrive, badge, bare, call, cash, day, drawStates, el, fit, isLong, keepPlace, letItLand, listBack, listKeys, mark, moment, mustLoad, nothing, readable, startAtTop, tell } from "./kit.js";
import { coverWords } from "./beats.js";
import { ALL, isFlagged, keepShown, matches, tidy } from "./filter.js";
import { drawReasons, followView, goReview, reviewing } from "./home.js";
import { startStory, tellStory } from "./story.js";

const WIDE = 1040;
const STATES = [["stop", "to stop"], ["check", "to check"], ["clean", "ready for your yes"], ["done", "approved"], ["no", "declined"]];
const writer = (by) => (/^claude/i.test(by) ? "Claude" : by);

let state = null, open = null, editing = null, typing = {}, busy = false, part = 0, draft = null, typedReason = "", landed = null, filter = ALL, told = "";

/** Runs one action at a time. If it fails, what was typed stays on the screen, unless `reset` puts the saved values back. */
async function attempt(work, reset = false) {
  if (busy) return;
  busy = true;
  const focused = document.activeElement?.closest?.(".item")?.dataset.id;
  document.body.setAttribute("aria-busy", "true");
  const buttons = [...document.querySelectorAll("button:not(:disabled)")];
  buttons.forEach((b) => { b.disabled = true; });
  try { tell(""); await work(); draw(); } catch (error) {
    if (reset) draw();
    tell(error.message, true);
  } finally {
    // Most buttons were drawn again. The ones that stay on the page need switching back on.
    buttons.filter((b) => b.isConnected).forEach((b) => { b.disabled = false; });
    busy = false;
    document.body.removeAttribute("aria-busy");
    if (focused) $("items").querySelector(`[data-id="${focused}"]`)?.focus({ preventScroll: true });
  }
}
const keepReply = () => { if (draft) throw new Error("You changed the reply. Save it or undo your changes first."); };
const person = () => { const name = $("person").value.trim(); if (!name) { $("person").focus(); throw new Error("Enter your name at the top first, so the record shows who decided."); } return name; };
const currencies = () => [...new Set([state.currency, ...state.requests.map((r) => r.currency)])];
const refresh = async () => { state = await call("/api/requests"); $("products").replaceChildren(...state.products.map((p) => el("option", { value: p.code, label: `${p.name}${p.price ? `, ${bare(p.price, state.currency)} per ${p.unit}` : ""}` }))); };
/** Opens the form for one item, or closes it. What is typed there is kept when the page is drawn again. */
const edit = (id) => { editing = id; typing = {}; };
const take = (item) => { if (open?.id !== item.id) { part = 0; typedReason = ""; } open = item; edit(null); draft = null; };
const show = async (id) => take(await call(`/api/requests/${id}`));
const act = (action, data) => call(`/api/requests/${open.id}/${action}`, { person: person(), review_hash: open.review_hash, ...data });
/** Most serious first, in the same order as the list. */
const urgency = (r) => (r.stops ? 0 : r.checks ? 1 : 2);
const byUrgency = (a, b) => urgency(a) - urgency(b) || a.id - b.id;
const kindOf = (r) => (r.status === "declined" ? "no" : r.status === "ready" ? "done" : r.stops ? "stop" : r.checks ? "check" : "clean");
/** A request as the list, the tiles and the search see it. */
function row(r) {
  const kind = kindOf(r), sum = r.priced ? cash(r.total, r.currency) : "";
  return { id: r.id, kind, who: r.who, sum, why: isFlagged({ kind }) ? r.first : [r.number, r.subject].filter(Boolean).join(", "), text: `${r.who} ${r.subject} ${r.number ?? ""} ${r.total} ${sum} ${r.first}` };
}
const rows = () => [...state.requests].sort(byUrgency).map(row);
const undecided = () => state.requests.filter((r) => r.status === "waiting").sort(byUrgency);
const unsaved = () => editing !== null || draft !== null || typedReason.trim() !== "";

function narrow(change) { filter = { ...filter, ...change }; $("find").value = filter.words; drawTop(); drawList(); }
/** Whatever was left in the search box, the open request is in the list. */
const keepListed = () => { filter = keepShown(filter, row(state.requests.find((r) => r.id === open.id))); $("find").value = filter.words; };
const openDesk = () => { $("desk").classList.add("open"); goReview(); };
const pick = (id) => attempt(async () => {
  if (id !== open?.id && draft) { openDesk(); keepReply(); }
  if (mustLoad(id, open, unsaved())) await show(id);
  keepListed();
  openDesk();
});
/** Opens the list with only the requests that were flagged for one reason. */
const look = (reason) => attempt(async () => {
  filter = { ...ALL, reason };
  $("find").value = "";
  $("desk").classList.remove("open");
  const first = rows().find((r) => matches(r, filter));
  if (window.innerWidth >= WIDE && !unsaved()) await show(first.id);
  goReview();
});

function drawTop() {
  const s = state.summary;
  filter = tidy(filter, rows());
  $("left").textContent = coverWords(s).title;
  $("reason").hidden = !filter.reason;
  $("reason").textContent = `Only: ${filter.reason}`;
  $("reason").setAttribute("aria-label", `Only requests with “${filter.reason}”. Show all of them again`);
  drawStates($("states"), STATES.map(([kind, label]) => [kind, rows().filter((r) => r.kind === kind).length, label]), filter.kind, (kind) => narrow({ kind }));
  document.title = s.waiting ? `(${s.waiting}) Quotes to review` : "Quotes to review";
  if (!reviewing()) drawHome();
}
/** The story starts again only when there is something new to tell. */
async function drawHome() {
  const next = undecided()[0], words = coverWords(state.summary), key = JSON.stringify([next, words]);
  drawReasons(rows(), { one: "request", look });
  if (key === told) return;
  told = key;
  try { tellStory({ ...words, summary: state.summary, next: next ? await call(`/api/requests/${next.id}`) : null, currencies: currencies() }); }
  catch (error) { told = ""; tell(error.message, true); }
}

const GROUPS = [["Stop", "stop"], ["Check", "check"], ["Ready for your yes", "clean"], ["Approved", "done"], ["Declined", "no"]];

function listItem(r) {
  const { kind, who, sum, why } = row(r), more = r.stops + r.checks - 1;
  const item = el("button", { className: `item${isLong(sum) ? " long" : ""}`, onclick: () => pick(r.id) }, mark(kind), el("strong", { textContent: who }), el("span", { className: "sum", textContent: sum }),
    el("span", { className: "why", textContent: isFlagged({ kind }) && more > 0 ? `${why}, and ${more} more` : why }));
  item.dataset.id = r.id;
  item.setAttribute("aria-current", String(open?.id === r.id));
  return item;
}
function drawList() {
  const shown = state.requests.filter((r) => matches(row(r), filter)).sort(byUrgency);
  const groups = GROUPS.map(([title, kind]) => [title, shown.filter((r) => kindOf(r) === kind)]).filter(([, requests]) => requests.length);
  const inPart = Boolean(filter.kind || filter.reason);
  const items = groups.length ? groups.flatMap(([title, requests]) => [el("h2", {}, title, el("span", { textContent: requests.length })), ...requests.map(listItem)])
    : [nothing(state.requests.length ? `No request ${inPart ? "in this group " : ""}matches that.` : "Requests you read will be listed here.", inPart, () => narrow({ kind: "", reason: "" }))];
  keepPlace($("list"), () => $("items").replaceChildren(...items));
}

/** The decision, shown on what the customer sent. */
function drawBadge() {
  const sent = $("request").querySelector(".sent"), d = open?.decision;
  sent?.querySelector(".badge")?.remove();
  if (sent && d) sent.append(badge(d.decision === "approve" ? "Approved" : "Declined", d.person, d.at, { no: d.decision !== "approve", fresh: landed === open.id }));
  landed = null;
}

function drawRequest() {
  const box = $("request");
  if (!open) return box.replaceChildren(state.requests.length ? el("p", { className: "empty", textContent: "Choose a request to see it here." }) : el("p", { className: "empty" }, el("b", { textContent: "No requests yet" }), "Add customer emails, photos or files to your requests folder, read them, then reload this page."));
  const mark = `${open.id}/${part}`;
  if (box.dataset.shown === mark) return drawBadge();
  box.dataset.shown = mark;
  const { parts } = open.opened, now = parts[part], src = `/api/requests/${open.id}/part/${part}`;
  const tabs = parts.length > 1 ? el("div", { className: "tabs" }, parts.map((p, i) => { const b = el("button", { textContent: i === 0 && /\.eml$/i.test(p.name) ? "Email" : p.name, onclick: () => { part = i; drawRequest(); $("request").querySelectorAll(".tabs button")[i]?.focus(); } }); b.setAttribute("aria-pressed", String(i === part)); return b; })) : null;
  let view;
  if (now.problem) view = el("p", { className: "empty", textContent: `${now.name} couldn't be opened. ${now.problem}` });
  else if (now.type === "text/plain") {
    const rows = now.text.split("\n").filter((l) => l.includes("\t"));
    const letter = el("div", { className: "letter" });
    if (rows.length > 1) { // a spreadsheet
      const table = el("table", {}, now.text.split("\n").filter(Boolean).map((l) => el("tr", {}, l.split("\t").map((c) => el("td", { textContent: c })))));
      letter.append(el("div", { className: "scroll" }, table));
    } else {
      const mail = /^From: (.*)\n(?:Date: (.*)\n)?Subject: (.*)\n\n([\s\S]*)$/.exec(now.text);
      if (mail) letter.append(el("header", {}, el("b", { textContent: mail[3] || "No subject" }), el("span", { textContent: mail[1] }), mail[2] ? el("span", { textContent: day(mail[2]) }) : ""), el("p", { textContent: mail[4] }));
      else letter.append(el("p", { textContent: now.text }));
    }
    view = letter;
  } else view = now.type === "application/pdf" ? el("iframe", { src: `${src}#toolbar=0&navpanes=0&view=FitH`, title: now.name }) : el("img", { src, alt: `Picture of ${now.name}` });
  box.replaceChildren(...[tabs, el("div", { className: "sent arrive" }, el("div", { className: "holder" }, view))].filter(Boolean));
  drawBadge();
}

const finding = (f) => el("div", { className: `slip ${f.level}` }, el("b", { textContent: f.title }), el("span", { textContent: readable(f.detail, currencies()) }));

/** Sends the choices again with one line changed. */
async function choose(change) {
  keepReply();
  const lines = open.choices.lines.map((l) => ({ ...l }));
  if (change.line) { const at = lines.findIndex((l) => l.line === change.line.line); if (at < 0) lines.push(change.line); else lines[at] = change.line; }
  if (change.forget) { const at = lines.findIndex((l) => l.line === change.forget); if (at >= 0) lines.splice(at, 1); }
  take(await act("choose", { choices: { customer: "customer" in change ? change.customer : open.choices.customer, delivery: "delivery" in change ? change.delivery : open.choices.delivery, lines } }));
  await refresh();
}

function lineForm(line) {
  const mine = open.choices.lines.find((c) => c.line === line.id);
  const field = (label, name, value, props = {}) => el("label", { textContent: label }, el("input", { name, value: typing[name] ?? value ?? "", autocomplete: "off", ...props }));
  const code = field("Product code", "code", mine?.code ?? line.code);
  code.querySelector("input").setAttribute("list", "products");
  const counted = line.quantity ? "" : open.reading.lines[Number(line.id) - 1]?.quantity;
  const price = open.choices.lines.find((c) => c.line === line.id)?.price ?? "";
  const form = el("form", { className: "edit", oninput: () => { typing = Object.fromEntries(new FormData(form)); }, onsubmit: (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(form));
    attempt(() => choose({ line: { line: line.id, code: d.code.trim(), description: d.description.trim(), quantity: d.quantity.trim(), unit: "", price: d.price.trim(), left_out: false } }));
  } },
    el("div", { className: "pair" }, code, field("Or something not in the list", "description", mine?.description)),
    el("div", { className: "pair" }, field("Quantity", "quantity", line.quantity, { inputMode: "decimal", placeholder: counted ? `As they asked: ${counted}` : "" }), field("Price each", "price", price, { inputMode: "decimal", placeholder: "From your price list" })),
    el("div", { className: "actions" }, el("button", { type: "submit", className: "yes", textContent: "Save item" }), el("button", { type: "button", textContent: "Cancel", onclick: () => { edit(null); draw(); } }),
      !line.id.startsWith("+") && line.state !== "left_out" ? el("button", { type: "button", className: "plain", textContent: "Leave it out", onclick: () => attempt(() => choose({ line: { line: line.id, code: "", description: "", quantity: "", unit: "", price: "", left_out: true } })) }) : null,
      mine ? el("button", { type: "button", className: "plain", textContent: line.id.startsWith("+") ? "Remove" : "Undo my change", onclick: () => attempt(() => choose({ forget: line.id })) }) : null));
  return form;
}

const unitText = (q, unit) => { if (unit === "each") return bare(q, "JPY"); const measure = /^(kg|g|t|lbs?|oz|m|cm|mm|km|ft|yd|l|ml|gal|hour|h|day)$/i.test(unit); return `${bare(q, "JPY")} ${measure || q === "1" ? unit : /(x|ch|sh|ss)$/i.test(unit) ? `${unit}es` : /s$/i.test(unit) ? unit : `${unit}s`}`; };

function drawLine(line) {
  const { quote } = open, waiting = open.status === "waiting";
  const flags = quote.findings.filter((f) => f.line === line.id);
  const box = el("li", { className: `line ${line.state}` });
  if (line.asked) box.append(el("p", { className: "asked", textContent: line.asked }));
  if (editing === line.id) { box.append(lineForm(line)); return box; }
  const label = line.state === "left_out" ? "Left out of the quote" : line.name || (flags.some((f) => f.blocks) ? "Needs a price from you" : "Asking the customer");
  const change = waiting ? el("button", { className: "plain", textContent: "Change", onclick: () => { edit(line.id); draw(); } }) : null;
  change?.setAttribute("aria-label", `Change item ${line.id}`);
  box.append(el("div", { className: "row" },
    el("div", {}, el("b", { textContent: label }), el("small", {}, [line.code, line.how, line.by_person && line.state === "priced" ? "changed by hand" : ""].filter(Boolean).map((text) => el("span", { textContent: text })), change)),
    line.state === "priced" ? el("div", { className: "sums" }, el("b", { textContent: bare(line.amount, quote.currency) }), el("small", { textContent: `${unitText(line.quantity, line.unit)} at ${bare(line.price, quote.currency)}` })) : null));
  for (const f of flags) box.append(finding(f));
  if (waiting && line.state === "open" && line.options.length) {
    box.append(el("div", { className: "actions" }, line.options.map((code) => el("button", { textContent: `Use ${code}`, title: state.products.find((p) => p.code === code)?.name ?? "", onclick: () => attempt(() => choose({ line: { line: line.id, code, description: "", quantity: "", unit: "", price: "", left_out: false } })) }))));
  }
  return box;
}

function totals() {
  const { quote } = open, waiting = open.status === "waiting";
  const row = (label, value, className = "") => el("div", { className: `total ${className}` }, el("span", { textContent: label }), value instanceof Node ? value : el("span", { textContent: value }));
  let delivery = quote.delivery ? (quote.delivery.amount === "0" ? "Free" : bare(quote.delivery.amount, quote.currency)) : "Not included";
  if (waiting) {
    const input = el("input", { value: quote.delivery?.amount ?? "", placeholder: "Not included", inputMode: "decimal", ariaLabel: "Delivery price", onchange: () => attempt(() => choose({ delivery: input.value.trim() }), true) });
    delivery = input;
  }
  const grand = row("Total", cash(quote.total, quote.currency), "grand");
  fit(grand.lastChild);
  return el("div", { className: "totals" }, row("Goods", bare(quote.goods, quote.currency)), row("Delivery", delivery), quote.taxes.map((t) => row(`${t.name} ${t.rate}%`, bare(t.amount, quote.currency))), grand);
}

function reply() {
  const { message, outdated } = open, waiting = open.status === "waiting";
  const now = draft ?? message, gap = "[Your answer:";
  const parts = [el("h3", { textContent: "Your reply" })];
  if (outdated) parts.push(el("details", { className: "slip check" }, el("summary", { textContent: `The quote changed after ${writer(outdated.by)} wrote the reply, so this is a fresh one. See the old one` }), el("p", { textContent: outdated.body })));
  if (!waiting) return [...parts, el("div", { className: "email" }, el("b", { textContent: message.subject }), el("p", { textContent: message.body }))];
  const note = el("p", { className: "sub" });
  const save = el("button", { textContent: "Save reply", onclick: () => attempt(async () => { take(await act("message", { subject: subject.value, body: body.value })); tell("Reply saved."); }) });
  const undo = el("button", { textContent: "Undo changes", onclick: () => { draft = null; draw(); } });
  const changed = () => {
    draft = subject.value === message.subject && body.value === message.body ? null : { subject: subject.value, body: body.value };
    save.disabled = undo.disabled = !draft;
    note.textContent = body.value.includes(gap) ? "Fill in or delete every [Your answer: …] before you approve." : draft ? "Save your changes before you approve." : `Written by ${message.by === "ready-made" ? "the ready-made template" : writer(message.by)}.`;
    note.className = `sub${body.value.includes(gap) || draft ? " warn" : ""}`;
  };
  const subject = el("input", { value: now.subject, ariaLabel: "Subject", oninput: changed });
  const body = el("textarea", { value: now.body, rows: Math.min(22, now.body.split("\n").reduce((n, l) => n + 1 + Math.floor(l.length / 62), 2)), ariaLabel: "Message", oninput: changed });
  changed();
  return [...parts, subject, body, note, el("div", { className: "actions" }, save, undo, open.can_write ? el("button", { textContent: "Ask Claude to write it", onclick: () => attempt(async () => { keepReply(); tell("Claude is writing the reply."); take(await act("write", {})); tell("Reply written. Read it before you approve."); }) }) : null)];
}

function decide() {
  const { quote, facts } = open;
  if (open.status === "ready") return el("div", { className: "decide" }, el("p", {}, el("b", { textContent: `${open.number} is ready to send.` }), ` Approved by ${open.decision.person}.`),
    el("div", { className: "actions" }, el("a", { className: "button yes", href: `/api/requests/${open.id}/mail`, textContent: "Download the email" }), facts.quote_attached ? el("a", { className: "button", href: `/api/requests/${open.id}/pdf`, target: "_blank", textContent: "See the PDF" }) : null,
      el("button", { textContent: "Copy the reply", onclick: async () => { await navigator.clipboard.writeText(open.message.body); tell("Reply copied."); } }), el("button", { className: "plain", textContent: "Make a new version", onclick: () => attempt(async () => { take(await act("reopen", {})); await refresh(); }) })),
    el("p", { className: "sub", textContent: "The email opens in your mail program with the quote attached. You send it." }));
  if (open.status === "declined") return el("div", { className: "decide" }, el("p", { textContent: `Declined by ${open.decision.person}: ${open.decision.reason}` }), el("div", { className: "actions" }, el("button", { textContent: "Reopen", onclick: () => attempt(async () => { take(await act("reopen", {})); await refresh(); }) })));
  const stops = quote.findings.some((f) => f.level === "stop" && !f.blocks), blocked = quote.findings.find((f) => f.blocks);
  const reason = el("input", { placeholder: stops ? "Why is this fine to send?" : "Only needed to decline", value: typedReason, ariaLabel: "Reason", oninput: () => { typedReason = reason.value; } });
  const done = async (action, text) => {
    keepReply();
    if (action === "approve" && editing) throw new Error("Save or cancel the item you are changing first.");
    const item = await act(action, { reason: reason.value });
    typedReason = ""; await refresh(); take(item); landed = item.id;
    drawTop(); drawRequest();
    await letItLand();
    tell(text(item));
  };
  return el("div", { className: "decide" }, blocked ? el("p", { className: "sub warn", textContent: `Before you can approve: ${blocked.title.toLowerCase()}${blocked.line ? ` (item ${blocked.line.replace("+", "")})` : ""}.` }) : null, reason,
    el("div", { className: "actions wide" }, el("button", { className: "yes", textContent: facts.quote_attached ? "Approve quote" : "Approve reply", onclick: () => attempt(() => done("approve", (i) => `${i.number} is approved. Download the email and send it.`)) }), facts.quote_attached ? el("a", { className: "button", href: `/api/requests/${open.id}/pdf`, target: "_blank", textContent: "See the PDF" }) : null, el("button", { textContent: "Decline", onclick: () => attempt(() => done("decline", () => "Declined.")) })));
}

function drawQuote() {
  const box = $("quote"), top = box.scrollTop;
  if (!open) return box.replaceChildren();
  const { quote } = open, { customer } = quote, waiting = open.status === "waiting";
  const pick = el("select", { ariaLabel: "Customer", onchange: () => attempt(() => choose({ customer: pick.value }), true) }, el("option", { value: "", textContent: "New customer, list prices" }), state.customers.map((c) => el("option", { value: c, textContent: c })));
  pick.value = customer.known ?? "";
  const extra = `+${1 + Math.max(0, ...quote.lines.filter((l) => l.id.startsWith("+")).map((l) => Number(l.id.slice(1))))}`;
  const lines = el("ol", { className: "lines" }, quote.lines.map(drawLine));
  if (editing === extra) lines.append(el("li", { className: "line" }, lineForm({ id: extra, state: "open" })));
  box.replaceChildren(el("div", { className: "body" },
    el("h2", { textContent: customer.company || customer.name || customer.email || open.name }),
    el("p", { className: "sub", textContent: [customer.company ? customer.name : "", customer.email, open.reading.needed_by ? `needed by ${day(open.reading.needed_by)}` : ""].filter(Boolean).join(", ") }),
    waiting && state.customers.length ? el("label", { className: "known" }, "Prices for", pick, customer.discount_percent !== "0" ? el("span", { textContent: `${customer.discount_percent}% off` }) : null) : null,
    el("div", { className: "slips" }, quote.findings.filter((f) => !f.line).map(finding)),
    lines,
    waiting && editing !== extra ? el("button", { className: "plain", textContent: "Add an item", onclick: () => { edit(extra); draw(); } }) : null,
    quote.lines.some((l) => l.state === "priced") ? totals() : null,
    reply(),
    el("details", { className: "log" }, el("summary", { textContent: "What happened so far" }), el("ul", {}, open.log.map((l) => el("li", {}, el("time", { dateTime: l.at, textContent: moment(l.at) }), el("span", { textContent: `${l.event} ${l.detail}` }))))),
  ), decide());
  if (box.dataset.shown === String(open.id)) box.scrollTop = top; else box.scrollTop = 0;
  box.dataset.shown = open.id;
}

function draw() {
  if (!state) return;
  const opened = open && $("quote").dataset.shown !== String(open.id);
  if (opened) keepListed();
  drawTop(); drawList(); drawRequest(); drawQuote();
  if (opened) arrive($("quote").firstChild);
  startAtTop(open?.id, $("quote"));
}

startStory({ openRequest: pick });
followView({ item: "quote", skipTo: "Skip to the open quote", changed: () => { if (state) drawTop(); } });
listKeys($("list"), () => editing !== null || !reviewing());
listBack(drawTop);
$("find").addEventListener("input", () => narrow({ words: $("find").value }));
$("reason").onclick = () => { narrow({ reason: "" }); $("find").focus(); };
$("person").value = localStorage.getItem("person") ?? "";
$("person").addEventListener("change", () => localStorage.setItem("person", $("person").value.trim()));
attempt(async () => {
  await refresh();
  const first = undecided()[0];
  if (first && window.innerWidth >= WIDE) await show(first.id);
});
