// The one place that changes anything. The page, the command line and Claude all go through it.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import { isPicture, MAX_BYTES, openRequest, READABLE, type Opened, type Part } from "./files.ts";
import { buildMail } from "./mail.ts";
import { GAP, messageFacts, messageProblems, readyMessage, type Facts, type Message } from "./message.ts";
import { dec, money, plain } from "./money.ts";
import { quotePdf } from "./pdf.ts";
import { findProduct, loadProducts, type Product } from "./pricelist.ts";
import { buildQuote, NO_CHOICES, whoKey, type Choices, type Confirmed, type Earlier, type Quote } from "./quote.ts";
import { differences, parseReading, type Reading } from "./reading.ts";
import { loadSettings, STARTER, STARTER_PRICES, type Settings } from "./settings.ts";
import { Store, type DecisionRow, type LogRow, type RequestRow } from "./store.ts";

const MAX_TRIES = 3;
type Kept = Omit<Opened, "parts"> & { parts: Omit<Part, "bytes">[] };
type Saved = Message & { by: string; facts_hash: string; day: string };
export type Status = "waiting" | "ready" | "declined";
export type Item = {
  id: number; name: string; status: Status; received: string; opened: Kept; reading: Reading; read_by: string; confirmed: Confirmed;
  quote: Quote; choices: Choices; facts: Facts; /** The day the quote's validity counts from. */ dated: string;
  message: Message & { by: string }; /** A reply that no longer fits, because the quote changed after it was written. */ outdated: { by: string; body: string } | null;
  /** Covers everything a person sees. A decision only counts for the exact version that was on the screen. */
  review_hash: string;
  number: string | null; decision: { decision: "approve" | "decline"; person: string; reason: string; at: string; files: string[] } | null;
};
export type Waiting = { id: number; name: string; parts: { name: string; type: string; problem: string }[]; picture: boolean; error: string | null; tries: number };
type Issued = { quote: Quote; message: Message & { by: string }; facts: Facts; date: string; files: string[] };
export class DeskError extends Error { override name = "DeskError"; }

const hash = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const who = (person: string) => { const name = person.trim(); if (!name) throw new DeskError("Enter your name first."); return name.slice(0, 80); };

export class Desk {
  readonly folder: string;
  readonly store: Store;
  private readonly now: () => Date;
  private listed: { key: string; products: Product[] } | null = null;

  constructor(folder: string, options: { now?: () => Date } = {}) {
    this.folder = resolve(folder);
    this.now = options.now ?? (() => new Date());
    if (!existsSync(join(this.folder, "settings.json"))) throw new DeskError(`${this.folder} isn't set up yet. Run "init" first.`);
    this.store = new Store(join(this.folder, "records.db"));
  }

  static init(folder: string): string {
    const home = resolve(folder);
    mkdirSync(join(home, "requests"), { recursive: true });
    if (!existsSync(join(home, "settings.json"))) writeFileSync(join(home, "settings.json"), `${JSON.stringify(STARTER, null, 2)}\n`);
    if (!existsSync(join(home, "price-list.csv")) && !existsSync(join(home, "price-list.xlsx"))) writeFileSync(join(home, "price-list.csv"), STARTER_PRICES);
    return home;
  }

  get settings(): Settings { return loadSettings(join(this.folder, "settings.json")); }
  get requestsFolder(): string { return join(this.folder, "requests"); }
  get products(): Product[] {
    const path = [join(this.folder, "price-list.xlsx"), join(this.folder, "price-list.csv")].filter((p) => existsSync(p));
    if (path.length > 1) throw new DeskError("There are two price lists, price-list.xlsx and price-list.csv. Keep one.");
    if (!path[0]) throw new DeskError(`Put your price list in ${join(this.folder, "price-list.csv")}, or save it there as price-list.xlsx.`);
    const { mtimeMs, size } = statSync(path[0]);
    const key = `${path[0]}|${mtimeMs}|${size}`;
    if (this.listed?.key !== key) this.listed = { key, products: loadProducts(path[0]) };
    return this.listed.products;
  }
  private stamp(): string { return this.now().toISOString(); }
  private today(): string { return this.stamp().slice(0, 10); }

  // ---------- files ----------

  /** The files of one request: a single file, or everything in a folder. */
  private filesOf(name: string): { name: string; bytes: Uint8Array }[] {
    const path = join(this.requestsFolder, name);
    if (!statSync(path).isDirectory()) return [{ name, bytes: readFileSync(path) }];
    return readdirSync(path, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith(".")).map((e) => join(e.parentPath, e.name)).sort()
      .map((file) => ({ name: relative(path, file).split(sep).join("/"), bytes: readFileSync(file) }))
      .sort((a, b) => Number(/\.eml$/i.test(b.name)) - Number(/\.eml$/i.test(a.name)));
  }
  private fingerprint = (files: { bytes: Uint8Array }[]) => (files.length === 1 ? hash(files[0]!.bytes) : hash(files.map((f) => hash(f.bytes)).join()));

  /** Looks through the requests folder. Each file or folder is one request. A renamed copy isn't read again. */
  async scan(): Promise<{ waiting: Waiting[]; copies: { name: string; same_as: string }[]; refused: { name: string; why: string }[] }> {
    mkdirSync(this.requestsFolder, { recursive: true });
    const copies: { name: string; same_as: string }[] = [], refused: { name: string; why: string }[] = [];
    const seen = new Map<string, string>();
    for (const entry of readdirSync(this.requestsFolder, { withFileTypes: true }).filter((e) => !e.name.startsWith(".")).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }))) {
      const { name } = entry, path = join(this.requestsFolder, name);
      if (entry.isFile() && extname(name).toLowerCase() === ".msg") { refused.push({ name, why: "Outlook's .msg files can't be read. Drag the email to a folder from another mail program, or save it as .eml or PDF." }); continue; }
      if (entry.isFile() && !READABLE.includes(extname(name).toLowerCase())) { refused.push({ name, why: "Save it as an email (.eml), PDF, Excel, Word, text or picture file." }); continue; }
      if (entry.isFile() && statSync(path).size > MAX_BYTES * 2) { refused.push({ name, why: "The file is over 40 MB." }); continue; }
      const files = this.filesOf(name);
      if (!files.length || files.every((f) => !f.bytes.length)) { refused.push({ name, why: "It is empty." }); continue; }
      const id = this.fingerprint(files);
      const row = this.store.one<RequestRow>("SELECT * FROM requests WHERE hash = ?", id);
      const twin = seen.get(id) ?? (row && row.name !== name && existsSync(join(this.requestsFolder, row.name)) ? row.name : undefined);
      if (twin) { copies.push({ name, same_as: twin }); continue; }
      seen.set(id, name);
      if (row) { if (row.name !== name) this.store.run("UPDATE requests SET name = ? WHERE hash = ?", name, id); continue; }
      let opened: Opened;
      try { opened = await openRequest(files); } catch { refused.push({ name, why: "This email can't be opened. It may be damaged." }); continue; }
      if (opened.parts.every((p) => p.problem)) { refused.push({ name, why: opened.parts[0]?.problem ?? "It is empty." }); continue; }
      const kept: Kept = { ...opened, parts: opened.parts.map(({ bytes: _, ...rest }) => rest) };
      const added = this.store.run("INSERT INTO requests (hash, name, opened, received, added_at) VALUES (?, ?, ?, ?, ?)", id, name, JSON.stringify(kept), opened.sent || this.stamp(), this.stamp());
      this.store.log(this.stamp(), Number(added.lastInsertRowid), "arrived", name);
    }
    const waiting = this.store.all<RequestRow>("SELECT * FROM requests WHERE reading IS NULL ORDER BY id").filter((r) => existsSync(join(this.requestsFolder, r.name))).map((r): Waiting => {
      const { parts } = JSON.parse(r.opened) as Kept;
      return { id: r.id, name: r.name, parts: parts.map(({ name, type, problem }) => ({ name, type, problem })), picture: parts.some(isPicture), error: r.error, tries: r.tries };
    });
    return { waiting, copies, refused };
  }

  /** Requests that failed too often are left alone until someone asks for them. */
  readable(list: Waiting[]): Waiting[] { return list.filter((w) => w.tries < MAX_TRIES); }
  failed(id: number, why: string) {
    this.store.run("UPDATE requests SET error = ?, tries = tries + 1 WHERE id = ?", why, id);
    this.store.log(this.stamp(), id, "reading failed", why);
  }

  private row(id: number): RequestRow {
    const row = this.store.one<RequestRow>("SELECT * FROM requests WHERE id = ?", id);
    if (!row) throw new DeskError(`There is no request ${id}.`);
    return row;
  }

  /** The parts with their bytes, opened again from the original file. */
  async parts(id: number): Promise<Part[]> {
    const row = this.row(id);
    const files = existsSync(join(this.requestsFolder, row.name)) ? this.filesOf(row.name) : [];
    if (!files.length || this.fingerprint(files) !== row.hash) throw new DeskError(`${row.name} was moved or changed after it was added.`);
    return (await openRequest(files)).parts;
  }

  /** Lays the parts out as separate files, so Claude Code can open each one. */
  async unpack(id: number): Promise<{ path: string; name: string }[]> {
    const home = join(this.folder, "unpacked", String(id));
    rmSync(home, { recursive: true, force: true });
    mkdirSync(home, { recursive: true });
    return (await this.parts(id)).filter((p) => !p.problem).map((part, i) => {
      const clean = basename(part.name).replace(/[^\p{L}\p{N}. _-]/gu, "_").slice(-80);
      const path = join(home, `${i + 1}-${clean}${part.type === "text/plain" && !clean.endsWith(".txt") ? ".txt" : ""}`);
      writeFileSync(path, part.type === "text/plain" ? part.text : part.bytes);
      return { path, name: part.name };
    });
  }

  // ---------- readings ----------

  addReading(id: number, input: unknown, readBy: string, second?: unknown): Item {
    const row = this.row(id), products = this.products;
    if (row.reading) throw new DeskError(`Request ${id} has already been read. Change the quote on the review page instead.`);
    const reading = parseReading(input, products);
    const other = second === undefined ? null : parseReading(second, products);
    const picture = (JSON.parse(row.opened) as Kept).parts.some(isPicture);
    const confirmed: Confirmed = other ? "second reading" : picture ? "no" : "text";
    this.store.run("UPDATE requests SET reading = ?, read_by = ?, confirmed = ?, disagreements = ?, error = NULL WHERE id = ?", JSON.stringify(reading), readBy, confirmed, JSON.stringify(other ? differences(reading, other) : []), id);
    this.store.log(this.stamp(), id, "read", `by ${readBy}`);
    return this.item(id);
  }

  // ---------- looking ----------

  /** Every request that has been read, with its quote worked out afresh from today's price list. Approved quotes stay as they were approved. */
  items(): Item[] {
    const settings = this.settings, products = this.products, today = this.today();
    const last = new Map<number, DecisionRow>(), number = new Map<number, string>();
    for (const d of this.store.all<DecisionRow>("SELECT * FROM decisions ORDER BY id")) { last.set(d.request_id, d); if (d.number) number.set(d.request_id, d.number); }
    const rows = this.store.all<RequestRow>("SELECT * FROM requests WHERE reading IS NOT NULL ORDER BY received, id");
    // A reply names the date the quote is valid until, so that date stays put for a few days after the reply was written.
    const patience = Math.min(5, Math.floor(settings.quote.valid_days / 5)) * 86_400_000;
    const earlier: Earlier[] = [];
    return rows.map((row): Item => {
      const opened = JSON.parse(row.opened) as Kept, reading = JSON.parse(row.reading!) as Reading;
      const choices = row.choices ? (JSON.parse(row.choices) as Choices) : NO_CHOICES;
      const d = last.get(row.id), status: Status = d?.decision === "approve" ? "ready" : d?.decision === "decline" ? "declined" : "waiting";
      const issued = status === "ready" ? (JSON.parse(d!.issued!) as Issued) : null;
      const saved = row.message ? (JSON.parse(row.message) as Saved) : null;
      const dated = issued?.date ?? (saved && saved.day <= today && Date.parse(today) - Date.parse(saved.day) <= patience ? saved.day : today);
      const quote = issued?.quote ?? buildQuote({ reading, opened, confirmed: row.confirmed as Confirmed, disagreements: JSON.parse(row.disagreements), choices }, products, settings, today, earlier, dated);
      const facts = issued?.facts ?? messageFacts(quote, reading, opened.subject, settings);
      const fits = saved?.facts_hash === hash(JSON.stringify(facts));
      const message = issued?.message ?? (saved && fits ? { subject: saved.subject, body: saved.body, by: saved.by } : { ...readyMessage(facts), by: "ready-made" });
      if (status !== "declined") earlier.push({
        id: row.id, label: number.get(row.id) ? `quote ${number.get(row.id)}` : `request ${row.id} (${row.name})`, at: row.received, who: whoKey(quote.customer.email, reading), reading,
        prices: status === "ready" ? quote.lines.filter((l) => l.state === "priced" && l.code).map((l) => ({ code: l.code, price: l.price })) : [],
      });
      return {
        id: row.id, name: row.name, status, received: row.received, opened, reading, read_by: row.read_by, confirmed: row.confirmed as Confirmed, quote, choices, facts, dated, message,
        outdated: saved && !fits && !issued ? { by: saved.by, body: saved.body } : null,
        review_hash: hash(JSON.stringify([row.reading, choices, quote, message])), number: number.get(row.id) ?? null,
        decision: d && d.decision !== "reopen" ? { decision: d.decision, person: d.person, reason: d.reason, at: d.decided_at, files: issued?.files ?? [] } : null,
      };
    }).sort((a, b) => a.id - b.id);
  }

  item(id: number): Item {
    const item = this.items().find((i) => i.id === id);
    if (!item) { this.row(id); throw new DeskError(`Request ${id} hasn't been read yet.`); }
    return item;
  }

  log(id: number): LogRow[] { return this.store.all<LogRow>("SELECT * FROM log WHERE request_id = ? ORDER BY id", id); }

  summary(items = this.items()) {
    const waiting = items.filter((i) => i.status === "waiting"), currency = this.settings.currency;
    const worth = (list: Item[]) => money(list.reduce((n, i) => n + dec(i.quote.total)!, 0n), currency);
    return { requests: items.length, waiting: waiting.length, clean: waiting.filter(isClean).length, ready: items.filter((i) => i.status === "ready").length, declined: items.filter((i) => i.status === "declined").length, waiting_worth: worth(waiting), ready_worth: worth(items.filter((i) => i.status === "ready")) };
  }

  // ---------- changing ----------

  /** The item, if it can still be changed and is the version the person was looking at. */
  private open(id: number, reviewHash: string): Item {
    const item = this.item(id);
    if (item.status !== "waiting") throw new DeskError(item.status === "ready" ? "This quote has been approved. Reopen it to make a new version." : "This request was declined. Reopen it first.");
    if (item.review_hash !== reviewHash) throw new DeskError("This quote changed since you opened it. Look at the new version first.");
    return item;
  }

  /** A person changed a product, a quantity, a price, the customer or the delivery. */
  choose(id: number, input: unknown, reviewHash: string, person: string): Item {
    const name = who(person), settings = this.settings, products = this.products;
    const given = input as Partial<Choices>;
    const amount = (what: string, value: unknown): string => {
      const text = String(value ?? "").trim();
      if (!text) return "";
      const n = dec(text);
      if (n === null || n < 0n) throw new DeskError(`${what} must be a plain number such as 1234.50.`);
      return plain(n);
    };
    return this.store.together(() => {
      const item = this.open(id, reviewHash);
      const text = (v: unknown, most = 200) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, most);
      const lines = (Array.isArray(given.lines) ? given.lines : []).slice(0, 300).map((l) => {
        const line = text(l.line, 6);
        if (!(/^\d+$/.test(line) && Number(line) >= 1 && Number(line) <= item.reading.lines.length) && !/^\+\d+$/.test(line)) throw new DeskError("That line isn't in this quote.");
        const code = text(l.code);
        if (code && !findProduct(products, code)) throw new DeskError(`${code} isn't in your price list.`);
        const quantity = amount("The quantity", l.quantity);
        if (quantity === "0") throw new DeskError("The quantity can't be 0. Leave the item out instead.");
        return { line, code: code ? findProduct(products, code)!.code : "", description: text(l.description), quantity, unit: text(l.unit, 40), price: amount("The price", l.price), left_out: l.left_out === true };
      });
      if (new Set(lines.map((l) => l.line)).size !== lines.length) throw new DeskError("A line was sent twice.");
      const customer = given.customer === null || given.customer === undefined ? null : text(given.customer);
      if (customer && !settings.customers.some((c) => c.name === customer)) throw new DeskError(`${customer} isn't in your settings.`);
      const choices: Choices = { customer, lines, delivery: given.delivery === null || given.delivery === undefined ? null : amount("The delivery price", given.delivery) };
      this.store.run("UPDATE requests SET choices = ? WHERE id = ?", JSON.stringify(choices), id);
      this.store.log(this.stamp(), id, "changed", `by ${name}`);
      return this.item(id);
    });
  }

  /** Claude's draft must stick to the facts. A person may write what they like. */
  saveMessage(id: number, message: Message, by: string, options: { person?: boolean; review_hash?: string } = {}): Item {
    const subject = String(message.subject ?? "").trim(), body = String(message.body ?? "").replace(/\r\n?/g, "\n").trim();
    const name = who(by);
    return this.store.together(() => {
      const item = options.review_hash === undefined ? this.item(id) : this.open(id, options.review_hash);
      if (item.status !== "waiting") throw new DeskError("This request has been decided. Reopen it first.");
      const problems = options.person ? (!subject || !body ? ["The subject and the message are both needed."] : subject.length > 200 || /\n/.test(subject) || body.length > 10_000 ? ["The message is too long."] : []) : messageProblems({ subject, body }, item.facts);
      if (problems.length) throw new DeskError(problems.join(" "));
      this.store.run("UPDATE requests SET message = ? WHERE id = ?", JSON.stringify({ subject, body, by: name, facts_hash: hash(JSON.stringify(item.facts)), day: item.dated } satisfies Saved), id);
      this.store.log(this.stamp(), id, "reply written", `by ${name}`);
      return this.item(id);
    });
  }

  // ---------- deciding ----------

  /** The PDF as it was approved, or a draft of it. */
  async pdf(id: number): Promise<Buffer> {
    const item = this.item(id);
    if (item.status === "ready") {
      const made = item.decision!.files.find((f) => f.endsWith(".pdf"));
      if (!made) throw new DeskError("Nothing was priced, so there is no PDF.");
      return readFileSync(join(this.folder, "ready", made));
    }
    if (!item.facts.quote_attached) throw new DeskError("Nothing is priced yet, so there is no PDF.");
    return quotePdf(item.quote, { number: null, date: this.today(), reference: item.reading.reference }, this.settings);
  }
  mail(id: number): { name: string; bytes: Buffer } {
    const file = this.item(id).decision?.files.find((f) => f.endsWith(".eml"));
    if (!file) throw new DeskError("Approve the quote first.");
    return { name: file, bytes: readFileSync(join(this.folder, "ready", file)) };
  }

  /** Gives the quote its number and writes the PDF and the email draft. A person still sends it. */
  async approve(id: number, choice: { review_hash: string; person: string; reason?: string }): Promise<Item> {
    const person = who(choice.person), reason = (choice.reason ?? "").trim();
    const item = this.open(id, choice.review_hash), settings = this.settings;
    const blocked = item.quote.findings.find((f) => f.blocks);
    if (blocked) throw new DeskError(`This can't be approved yet. ${blocked.title}${blocked.line ? ` (item ${blocked.line})` : ""}.`);
    if (item.message.body.includes(GAP)) throw new DeskError("The reply still has a gap for your answer. Fill it in or delete it, then save the reply.");
    if (item.quote.findings.some((f) => f.level === "stop") && reason.length < 5) throw new DeskError("Write down why this is fine to send.");

    const before = this.store.all<DecisionRow>("SELECT * FROM decisions WHERE number IS NOT NULL ORDER BY id");
    const mine = before.filter((d) => d.request_id === id);
    const seq = mine[0]?.seq ?? Math.max(settings.quote.first_number - 1, ...before.map((d) => d.seq ?? 0)) + 1;
    const number = `${settings.quote.prefix}${seq}${mine.length ? `-${mine.length + 1}` : ""}`;
    const date = this.today(), attached = item.facts.quote_attached;
    const pdf = attached ? await quotePdf(item.quote, { number, date, reference: item.reading.reference }, settings) : null;
    const { customer } = item.quote;
    const file = `${number} ${customer.company || customer.name || "customer"}`.normalize("NFC").replace(/[^\p{L}\p{N}. _-]/gu, "").replace(/\s+/g, " ").replace(/[. ]+$/, "").slice(0, 80);
    const mail = buildMail({
      from: { name: settings.business.name, address: settings.business.email }, to: { name: customer.name, address: customer.email }, subject: item.message.subject, body: item.message.body,
      date: this.now(), draft: true, ...(item.opened.message_id ? { reply_to_id: item.opened.message_id } : {}), files: pdf ? [{ name: `${file}.pdf`, type: "application/pdf", bytes: pdf }] : [],
    });
    const files = [...(pdf ? [[`${file}.pdf`, pdf] as const] : []), [`${file}.eml`, mail] as const];
    return this.store.together(() => {
      this.open(id, choice.review_hash);
      if (this.store.one("SELECT id FROM decisions WHERE number = ?", number)) throw new DeskError("Another quote was approved at the same moment. Try again.");
      mkdirSync(join(this.folder, "ready"), { recursive: true });
      for (const [name, content] of files) { const path = join(this.folder, "ready", name); writeFileSync(`${path}.part`, content); renameSync(`${path}.part`, path); }
      const issued: Issued = { quote: item.quote, message: item.message, facts: item.facts, date, files: files.map(([name]) => name) };
      this.store.run("INSERT INTO decisions (request_id, decision, person, reason, review_hash, seq, number, issued, decided_at) VALUES (?, 'approve', ?, ?, ?, ?, ?, ?, ?)", id, person, reason, choice.review_hash, seq, number, JSON.stringify(issued), this.stamp());
      this.store.log(this.stamp(), id, "approved", `${number} by ${person}${reason ? `: ${reason}` : ""}`);
      return this.item(id);
    });
  }

  decline(id: number, choice: { review_hash: string; person: string; reason?: string }): Item {
    const person = who(choice.person), reason = (choice.reason ?? "").trim();
    if (reason.length < 3) throw new DeskError("Write down why you're not quoting.");
    return this.store.together(() => {
      this.open(id, choice.review_hash);
      this.store.run("INSERT INTO decisions (request_id, decision, person, reason, review_hash, decided_at) VALUES (?, 'decline', ?, ?, ?, ?)", id, person, reason, choice.review_hash, this.stamp());
      this.store.log(this.stamp(), id, "declined", `by ${person}: ${reason}`);
      return this.item(id);
    });
  }

  reopen(id: number, person: string): Item {
    const name = who(person);
    return this.store.together(() => {
      const item = this.item(id);
      if (item.status === "waiting") throw new DeskError("This request is already open.");
      this.store.run("INSERT INTO decisions (request_id, decision, person, reason, review_hash, decided_at) VALUES (?, 'reopen', ?, '', ?, ?)", id, name, item.review_hash, this.stamp());
      this.store.log(this.stamp(), id, "reopened", `by ${name}`);
      return this.item(id);
    });
  }

  close() { this.store.close(); }
}

export const isClean = (item: Pick<Item, "quote">) => item.quote.findings.every((f) => f.level === "note");
