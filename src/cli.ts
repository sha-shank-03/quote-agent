#!/usr/bin/env -S node --disable-warning=ExperimentalWarning
import { cpSync, existsSync, readFileSync, rmSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { claude, loadKey, notSignedIn, readAll, signInHelp, writeReply } from "./claude.ts";
import { Desk, DeskError, isClean, type Item } from "./desk.ts";
import { READING_RULES, WRITING_RULES } from "./instructions.ts";
import { dec, money } from "./money.ts";
import { catalogue } from "./pricelist.ts";
import { quantityText } from "./quote.ts";
import { ReadingSchema } from "./reading.ts";
import { startServer } from "./server.ts";

const HELP = `Turns price requests into quotes and waits for your yes.

  init                      Set up a folder for your requests, price list and settings
  demo                      Try it with sample requests. No account needed
  read [--retry]            Read new requests with Claude (needs an Anthropic account)
  list                      Every request and what was found
  show <request>            One request in full
  review [--port 4646]      Open the page where you check, change and approve
  write <request>           Claude writes the reply again

For Claude Code, which reads the requests itself:
  rules                     How to read a request, and the form to fill in
  products                  Your price list, without the prices
  todo                      Requests that still need reading
  save <request> <reading.json> [second.json]
                            Record what was read
  reply <request> [reply.json]
                            Show the facts and the rules for a reply, or save one

Options: --folder <path> (default: my-quotes)   --json

There is no approve or send command. A person approves on the review page and sends the email.`;

const print = (text: string) => process.stdout.write(`${text}\n`);
const root = fileURLToPath(new URL("..", import.meta.url));
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { folder: { type: "string" }, json: { type: "boolean", default: false }, retry: { type: "boolean", default: false }, port: { type: "string" }, help: { type: "boolean", short: "h", default: false } },
});
const [command = "help", ...args] = positionals;
const folder = resolve(values.folder ?? process.env.QUOTES_FOLDER ?? "my-quotes");
const say = (data: unknown, text: string) => print(values.json ? JSON.stringify(data, null, 2) : text);

const MARK = { stop: "STOP ", check: "CHECK", note: "note " } as const;
const cash = (item: Item, amount = item.quote.total) => money(dec(amount)!, item.quote.currency);

function line(item: Item): string {
  const priced = item.quote.lines.some((l) => l.state === "priced");
  const state = item.status === "ready" ? `approved as ${item.number}` : item.status === "declined" ? "declined" : isClean(item) ? "looks fine" : [...new Set(item.quote.findings.filter((f) => f.level !== "note").map((f) => f.title))].join("; ");
  return `${String(item.id).padStart(3)}  ${(item.quote.customer.company || item.quote.customer.name || item.name).slice(0, 28).padEnd(28)}  ${(priced ? cash(item) : "not priced yet").padStart(16)}  ${state}`;
}
function overview(desk: Desk): string {
  const items = desk.items(), s = desk.summary(items);
  return [...items.map(line), "", `${s.requests} request${s.requests === 1 ? "" : "s"}: ${s.waiting} waiting for you (${s.clean} look fine), ${s.ready} approved, ${s.declined} declined.`, `Worth of the quotes waiting: ${s.waiting_worth}`].join("\n");
}
function number(value: string | undefined): number {
  if (!value || !/^\d+$/.test(value)) throw new DeskError('Give the request\'s number, as shown by "list" or "todo".');
  return Number(value);
}
const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8")) as unknown;

async function openPage(desk: Desk, canWrite = true) {
  const { url } = await startServer(desk, { port: values.port ? Number(values.port) : 4646, ...(canWrite ? { claude: () => claude(desk.settings.reading) } : {}) });
  print(`Open this link to review your quotes:\n\n  ${url}\n\nIt only works on this computer. Press Ctrl+C to stop.`);
}

async function main() {
  if (values.help || command === "help") return print(HELP);
  if (command === "rules") return print(`${READING_RULES}\n\nFill in this form as one JSON object, with every field present:\n\n${JSON.stringify(z.toJSONSchema(ReadingSchema), null, 1)}`);
  if (command === "init") {
    const home = Desk.init(folder);
    return print(`Ready.\n\n1. Put your price list in ${join(home, "price-list.csv")} (or save it there as price-list.xlsx)\n2. Add your business name, currency, tax and customers to ${join(home, "settings.json")}\n3. Put customers' emails and files in ${join(home, "requests")}\n4. Run "read", then "review".`);
  }
  if (command === "demo") {
    const home = values.folder ? folder : resolve("demo-quotes");
    if (existsSync(home) && !existsSync(join(home, "records.db"))) throw new DeskError(`${home} wasn't made by the demo, so it was left alone. Use --folder to pick another place.`);
    if (basename(home) !== "demo-quotes" && existsSync(home)) throw new DeskError(`${home} already exists. Choose a new folder for the demo.`);
    rmSync(home, { recursive: true, force: true });
    for (const name of ["settings.json", "price-list.csv", "requests"]) cpSync(join(root, "samples", name), join(home, name), { recursive: true });
    const desk = new Desk(home, { now: () => new Date("2026-12-22T09:00:00Z") });
    for (const w of (await desk.scan()).waiting) {
      const at = (kind: string) => join(root, "samples/readings", `${w.name}.${kind}.json`);
      desk.addReading(w.id, readJson(at("first")), "Claude (recorded)", existsSync(at("second")) ? readJson(at("second")) : undefined);
    }
    for (const item of desk.items()) {
      const reply = join(root, "samples/replies", `${item.name}.json`);
      if (existsSync(reply)) desk.saveMessage(item.id, readJson(reply) as { subject: string; body: string }, "Claude (recorded)");
    }
    print(`${overview(desk)}\n\nThese requests are made up. Claude's work on them was recorded earlier, so nothing is sent anywhere.\n`);
    return openPage(desk, false);
  }

  const desk = new Desk(folder);
  const skipped = (found: Awaited<ReturnType<Desk["scan"]>>) => [...found.copies.map((c) => `Skipped ${c.name}: the same as ${c.same_as}.`), ...found.refused.map((r) => `Skipped ${r.name}: ${r.why}`)];
  switch (command) {
    case "products": return print(catalogue(desk.products));
    case "todo": {
      const found = await desk.scan(), twice = desk.settings.reading.read_pictures_twice;
      const requests = await Promise.all(found.waiting.map(async (w) => ({ request: w.id, name: w.name, read_twice: twice && w.picture, open: (await desk.unpack(w.id)).map((p) => p.path), could_not_open: w.parts.filter((p) => p.problem).map((p) => `${p.name}: ${p.problem}`) })));
      return say({ status: requests.length ? "waiting" : "nothing_to_read", requests, copies: found.copies, refused: found.refused, next: requests.length ? "Open every file of a request, then run save. Read the ones marked read_twice two separate times." : "Run list." },
        [requests.length ? "To read:" : "Nothing new to read.", ...requests.flatMap((r) => [`  ${r.request}  ${r.name}${r.read_twice ? "  (picture: read it twice)" : ""}`, ...r.open.map((p) => `       ${relative(process.cwd(), p)}`)]), ...skipped(found)].join("\n"));
    }
    case "save": {
      const [id, first, second] = args;
      if (!first) throw new DeskError("Use: save <request> <reading.json> [second.json]");
      const item = desk.addReading(number(id), readJson(first), "Claude Code", second ? readJson(second) : undefined);
      return say({ status: "saved", request: item.id, quote: item.quote }, line(item));
    }
    case "read": {
      const found = await desk.scan();
      for (const s of skipped(found)) print(s);
      const list = values.retry ? found.waiting : desk.readable(found.waiting);
      if (found.waiting.length > list.length) print(`${found.waiting.length - list.length} failed three times and were left alone. Use --retry to try them again.`);
      if (!list.length) return print("Nothing new to read.");
      print(`Reading ${list.length} request${list.length === 1 ? "" : "s"} with Claude...`);
      const api = claude(desk.settings.reading);
      const results = await readAll(desk, api, { retry: values.retry, onResult: (r) => print(r.error ? `     ${r.name}: ${r.error}` : line(desk.item(r.id))), onReply: (id, error) => print(error ? `     Reply to ${id}: the ready-made one was kept. ${error}` : `     Reply to ${id} written.`) });
      const failed = results.filter((r) => r.error).length;
      print(`\n${results.length - failed} read${failed ? `, ${failed} failed` : ""}. Tokens used: ${api.usage.input.toLocaleString("en")} in, ${api.usage.output.toLocaleString("en")} out.\nRun "review" to check and approve the quotes.`);
      if (failed) process.exitCode = 1;
      return;
    }
    case "list": { const items = desk.items(); return say({ summary: desk.summary(items), requests: items.map((i) => ({ request: i.id, name: i.name, status: i.status, number: i.number, customer: i.quote.customer, total: i.quote.total, currency: i.quote.currency, findings: i.quote.findings, questions: i.quote.questions })) }, overview(desk)); }
    case "show": {
      const item = desk.item(number(args[0]));
      return say(item, [line(item), "", ...item.quote.lines.map((l) => `  ${l.id.padEnd(3)} ${l.state === "priced" ? `${l.name}: ${quantityText(l)} at ${cash(item, l.price)} = ${cash(item, l.amount)}` : `${l.state === "open" ? "open" : "left out"}: ${l.asked}`}`), "", ...item.quote.findings.map((f) => `${MARK[f.level]}  ${f.line ? `Item ${f.line}: ` : ""}${f.title}\n       ${f.detail}`), "", `Subject: ${item.message.subject}\n\n${item.message.body}`].join("\n"));
    }
    case "reply": {
      const id = number(args[0]);
      if (!args[1]) return print(`${WRITING_RULES}\n\nThe facts:\n${JSON.stringify(desk.item(id).facts, null, 1)}\n\nWrite {"subject": "...", "body": "..."} to a file and run: reply ${id} <file>`);
      const { message } = desk.saveMessage(id, readJson(args[1]) as { subject: string; body: string }, "Claude Code");
      return say({ status: "saved", ...message }, `Subject: ${message.subject}\n\n${message.body}\n\nSaved as a draft. Nothing was sent.`);
    }
    case "write": { const { message } = await writeReply(desk, claude(desk.settings.reading), number(args[0])); return say(message, `Subject: ${message.subject}\n\n${message.body}\n\nSaved as a draft. Nothing was sent.`); }
    case "review": return openPage(desk);
    default: throw new DeskError(`Unknown command "${command}". Run "help" to see them all.`);
  }
}

loadKey();
main().catch((error: unknown) => {
  let message = (error as Error).message;
  if (notSignedIn(error)) message = `${signInHelp(error)} Or open this folder in Claude Code and ask it to quote your requests.`;
  else if (error instanceof Anthropic.APIError) message = `Claude's API said: ${message}`;
  else if ((error as Error).name === "ZodError") message = `This form is missing fields or has the wrong shape:\n${message}`;
  else if (error instanceof SyntaxError) message = `That file isn't valid JSON: ${message}`;
  if (values.json) print(JSON.stringify({ status: "error", error: message })); else process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
