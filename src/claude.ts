// The only file that talks to Claude's API: one call reads a request, one writes a reply.
// Claude has no tools here. It can't see prices while reading, and it can't approve or send anything.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { DeskError, type Desk } from "./desk.ts";
import type { Part } from "./files.ts";
import { readingPrompt, WRITING_RULES } from "./instructions.ts";
import { messageProblems, type Facts, type Message } from "./message.ts";
import { catalogue, type Product } from "./pricelist.ts";
import { parseReading, ReadingProblem, ReadingSchema, type Reading } from "./reading.ts";
import type { Settings } from "./settings.ts";

/** What to tell someone whose sign-in is missing or refused. */
export const signInHelp = (error: unknown) => (error instanceof Anthropic.AuthenticationError
  ? "Claude refused your sign-in or API key. Check that it was copied in full and is still active."
  : 'Claude isn\'t set up. Sign in with "ant auth login", or put ANTHROPIC_API_KEY=your-key in a file named .env in this project\'s folder.');
/** Reads the key from .env if there is one. A key that is already set wins. */
export function loadKey() {
  const path = fileURLToPath(new URL("../.env", import.meta.url));
  if (existsSync(path)) process.loadEnvFile(path);
}
/** The SDK raises a plain error, not a typed one, when it finds no key at all. */
export const notSignedIn = (error: unknown) => error instanceof Anthropic.AuthenticationError || (error instanceof Error && !(error instanceof Anthropic.APIError) && /authentication method|api key|apiKey/i.test(error.message));

export type Usage = { input: number; output: number };
/** A problem with this one request. Anything else, such as a refused key, stops the whole run. */
export class ClaudeFailed extends Error {
  override name = "ClaudeFailed";
  /** The API turned it down. If that happens to every request, the cause is the account or the settings. */
  readonly rejected: boolean;
  constructor(message: string, rejected = false) { super(message); this.rejected = rejected; }
}

type Ask<T> = { schema: z.ZodType<T>; system: string; content: Anthropic.Beta.BetaContentBlockParam[]; check: (value: unknown) => T };

/** Asks for one filled-in form. An answer that can't be used gets one more try, with the reason. */
async function fill<T>(client: Anthropic, settings: Settings["reading"], ask: Ask<T>, usage: Usage): Promise<{ value: T; model: string }> {
  let last = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    let message: Anthropic.Beta.BetaMessage;
    try {
      // The SDK already retries network and rate-limit errors.
      message = await client.beta.messages.stream({
        model: settings.model, max_tokens: 32000, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
        thinking: { type: "adaptive" }, output_config: { effort: settings.effort, format: zodOutputFormat(ask.schema) },
        system: [{ type: "text", text: ask.system, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: last ? [...ask.content, { type: "text", text: `An earlier answer was refused, for these reasons:\n${last}\nLook again and answer in full.` }] : ask.content }],
      }).finalMessage();
    } catch (error) {
      if (error instanceof Anthropic.BadRequestError) throw new ClaudeFailed(`Claude couldn't accept this request: ${error.message}`, true);
      // What is left is the SDK failing to parse a broken-off reply. Anything else isn't this request's fault.
      if (error instanceof Anthropic.APIError || !(error instanceof Anthropic.AnthropicError) || notSignedIn(error)) throw error;
      last = "The answer was cut short.";
      continue;
    }
    usage.input += message.usage.input_tokens + (message.usage.cache_read_input_tokens ?? 0) + (message.usage.cache_creation_input_tokens ?? 0);
    usage.output += message.usage.output_tokens;
    if (message.stop_reason === "refusal") throw new ClaudeFailed("Claude declined this one. Do it by hand.");
    if (message.stop_reason !== "end_turn") { last = message.stop_reason === "max_tokens" ? "It is too long to do in one go." : `The answer wasn't usable (${message.stop_reason}).`; continue; }
    const block = message.content.findLast((b) => b.type === "text");
    try { return { value: ask.check(JSON.parse(block?.type === "text" ? block.text : "")), model: message.model }; } catch (error) {
      if (!(error instanceof ReadingProblem) && !(error instanceof SyntaxError) && !(error instanceof DeskError) && (error as Error).name !== "ZodError") throw error;
      last = (error as Error).message;
    }
  }
  throw new ClaudeFailed(last);
}

/** The request as Claude gets it. Every part is sent as a document or a picture, never pasted into the instructions. */
export function requestBlocks(parts: Part[]): Anthropic.Beta.BetaContentBlockParam[] {
  const blocks = parts.flatMap((part): Anthropic.Beta.BetaContentBlockParam[] => {
    if (part.problem) return [{ type: "text", text: `(The attachment "${part.name}" couldn't be opened.)` }];
    if (part.type === "text/plain") return [{ type: "document", title: part.name.slice(0, 200), source: { type: "text", media_type: "text/plain", data: part.text } }];
    const data = Buffer.from(part.bytes).toString("base64");
    if (part.type === "application/pdf") return [{ type: "document", title: part.name.slice(0, 200), source: { type: "base64", media_type: "application/pdf", data } }];
    return [{ type: "image", source: { type: "base64", media_type: part.type as "image/png" | "image/jpeg" | "image/webp" | "image/gif", data } }];
  });
  return [...blocks, { type: "text", text: "Write down what this customer wants priced." }];
}

export type ReadRequest = (parts: Part[], products: Product[]) => Promise<{ value: Reading; model: string }>;
export type WriteReply = (facts: Facts) => Promise<{ value: Message; model: string }>;
export type Claude = { read: ReadRequest; write: WriteReply; usage: Usage };

const MessageSchema = z.object({ subject: z.string().describe("One line. Keep the customer's own subject with Re: in front if there is one."), body: z.string().describe("The whole reply as plain text") });

export function claude(settings: Settings["reading"], client = new Anthropic()): Claude {
  const usage: Usage = { input: 0, output: 0 };
  return {
    usage,
    read: (parts, products) => fill(client, settings, { schema: ReadingSchema, system: readingPrompt(catalogue(products)), content: requestBlocks(parts), check: (v) => parseReading(v, products) }, usage),
    write: (facts) => fill(client, settings, {
      schema: MessageSchema, system: WRITING_RULES, content: [{ type: "text", text: `The facts:\n${JSON.stringify(facts, null, 1)}` }],
      check: (v) => { const message = MessageSchema.parse(v), problems = messageProblems(message, facts); if (problems.length) throw new DeskError(problems.join("\n")); return message; },
    }, usage),
  };
}

export type Result = { id: number; name: string; error?: string };

/** Reads every waiting request, a few at a time, then writes the replies. Replies come last, so a repeated request is noticed first. */
export async function readAll(desk: Desk, api: Claude, options: { retry?: boolean; onResult?: (result: Result) => void; onReply?: (id: number, error?: string) => void } = {}): Promise<Result[]> {
  const { waiting } = await desk.scan();
  const list = options.retry ? waiting : desk.readable(waiting);
  const { at_once, read_pictures_twice, write_replies } = desk.settings.reading, products = desk.products;
  const results: Result[] = [];

  /** Runs a job for each entry. One bad request is reported and passed over; a wider failure stops everything. */
  const each = async <T, R>(entries: T[], job: (entry: T) => Promise<R>, done: (entry: T, outcome: { value?: R; error?: ClaudeFailed }) => void) => {
    for (let i = 0; i < entries.length; i += at_once) {
      const group = entries.slice(i, i + at_once);
      const outcomes = await Promise.allSettled(group.map(job));
      const rejected = outcomes.filter((o): o is PromiseRejectedResult => o.status === "rejected" && o.reason instanceof ClaudeFailed && o.reason.rejected);
      if (i === 0 && rejected.length === group.length) throw rejected[0]!.reason;
      let fatal: unknown;
      outcomes.forEach((o, n) => { if (o.status === "fulfilled") done(group[n]!, { value: o.value }); else if (o.reason instanceof ClaudeFailed) done(group[n]!, { error: o.reason }); else fatal ??= o.reason; });
      if (fatal) throw fatal;
    }
  };

  await each(list, async (w) => {
    const parts = await desk.parts(w.id);
    return Promise.all([api.read(parts, products), read_pictures_twice && w.picture ? api.read(parts, products) : null]);
  }, (w, { value, error }) => {
    if (value) desk.addReading(w.id, value[0].value, value[0].model, value[1]?.value); else desk.failed(w.id, error!.message);
    const result: Result = { id: w.id, name: w.name, ...(error ? { error: error.message } : {}) };
    results.push(result);
    options.onResult?.(result);
  });
  if (write_replies) await each(results.filter((r) => !r.error && !desk.item(r.id).quote.findings.some((f) => f.blocks)), (r) => writeReply(desk, api, r.id), (r, { error }) => options.onReply?.(r.id, error?.message));
  return results;
}

/** Claude writes the reply for one quote. If it can't, the ready-made one stays. */
export async function writeReply(desk: Desk, api: Claude, id: number) {
  const { facts } = desk.item(id);
  const { value, model } = await api.write(facts);
  return desk.saveMessage(id, value, model);
}
