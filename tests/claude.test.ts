// The real SDK against a stand-in for the API, so the requests and every kind of answer are covered without an account.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { claude, notSignedIn, readAll } from "../src/claude.ts";
import { mail, newDesk, reading } from "./helpers.ts";

type Reply = { status?: number; stop_reason?: string; content?: unknown[]; error?: string };
type Sent = Record<string, any>;

function fake(answer: (body: Sent, call: number) => Reply): { client: Anthropic; sent: { body: Sent; beta: string }[] } {
  const sent: { body: Sent; beta: string }[] = [];
  const fetch = async (_url: unknown, init?: { body?: unknown; headers?: unknown }) => {
    const body = JSON.parse(String(init?.body)) as Sent;
    sent.push({ body, beta: new Headers(init?.headers as HeadersInit).get("anthropic-beta") ?? "" });
    const reply = answer(body, sent.length);
    if (reply.status) return new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: reply.error ?? "no" } }), { status: reply.status, headers: { "content-type": "application/json" } });
    const message = { id: "msg_1", type: "message", role: "assistant", model: body.model, content: reply.content ?? [], stop_reason: reply.stop_reason ?? "end_turn", stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 } };
    if (!body.stream) return new Response(JSON.stringify(message), { headers: { "content-type": "application/json" } });
    const events: Sent[] = [{ type: "message_start", message: { ...message, content: [], stop_reason: null } }];
    (message.content as Sent[]).forEach((block, index) => events.push({ type: "content_block_start", index, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index, delta: { type: "text_delta", text: block.text } }, { type: "content_block_stop", index }));
    events.push({ type: "message_delta", delta: { stop_reason: message.stop_reason, stop_sequence: null }, usage: { output_tokens: 5 } }, { type: "message_stop" });
    return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
  };
  return { client: new Anthropic({ apiKey: "test", fetch: fetch as never, maxRetries: 0 }), sent };
}

const says = (value: unknown): Reply => ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }] });
const REPLY = { subject: "Re: Prices please", body: "Hi Sam, your quote is attached. The total is GBP 180.00." };
const isReply = (body: Sent) => !JSON.stringify(body.output_config.format).includes("price_request");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
function deskWith(...names: string[]) {
  const desk = newDesk();
  for (const name of names) writeFileSync(join(desk.requestsFolder, name), name.endsWith(".png") ? Buffer.concat([PNG, Buffer.from(name)]) : mail(`20 boxes of gloves, medium. ${name}`));
  return desk;
}
const run = (desk: ReturnType<typeof newDesk>, client: Anthropic, onReply?: (id: number, error?: string) => void) => readAll(desk, claude(desk.settings.reading, client), onReply ? { onReply } : {});

test("one call reads, one writes, and prices aren't in the first", async () => {
  const desk = deskWith("a.eml"), { client, sent } = fake((b) => says(isReply(b) ? REPLY : reading()));
  assert.deepEqual(await run(desk, client), [{ id: 1, name: "a.eml" }]);
  assert.equal(sent.length, 2);
  const [first, second] = sent.map((s) => s.body);
  assert.equal(first!.messages[0].content[0].type, "document");
  assert.match(first!.system[0].text, /GLV-M/);
  assert.doesNotMatch(JSON.stringify(first), /8\.00|7\.00|0\.335/);
  assert.equal(first!.fallbacks, "default");
  assert.match(sent[0]!.beta, /server-side-fallback/);
  assert.match(second!.messages[0].content[0].text, /GBP 180\.00/);
  assert.equal(desk.item(1).message.body, REPLY.body);
});
test("a picture is read twice, and readings that disagree are flagged", async () => {
  const desk = deskWith("a.png"), { client, sent } = fake((b, call) => (isReply(b) ? says("no") : says(reading({ lines: [{ quantity: call === 1 ? "20" : "26" }] }))));
  await run(desk, client);
  assert.equal(sent[0]!.body.messages[0].content[0].source.media_type, "image/png");
  assert.ok(desk.item(1).quote.findings.some((f) => f.code === "unclear" && f.line === "1"));
});
test("an answer that can't be used is asked for once more, with the reason", async () => {
  const desk = deskWith("a.eml"), { client, sent } = fake((b, call) => (isReply(b) ? says(REPLY) : says(reading({ lines: [{ product_code: call === 1 ? "MADE-UP" : "GLV-M" }] }))));
  await run(desk, client);
  assert.match(sent[1]!.body.messages[0].content.at(-1).text, /MADE-UP/);
  assert.equal(desk.item(1).quote.total, "180");
});
test("a reply with an invented figure is refused and the ready-made one stays", async () => {
  const desk = deskWith("a.eml"), told: unknown[] = [], { client, sent } = fake((b) => says(isReply(b) ? { ...REPLY, body: `${REPLY.body} You get 15% off.` } : reading()));
  await run(desk, client, (_id, error) => told.push(error));
  assert.equal(sent.length, 3);
  assert.match(String(told[0]), /15/);
  assert.equal(desk.item(1).message.by, "ready-made");
});
test("a refusal or a cut-off answer is reported for that request only", async () => {
  const desk = deskWith("a.eml", "b.eml", "c.eml");
  const { client } = fake((b) => { const t = JSON.stringify(b.messages); return isReply(b) ? says(REPLY) : t.includes("a.eml") ? { stop_reason: "refusal" } : t.includes("b.eml") ? { stop_reason: "max_tokens", content: [{ type: "text", text: "{" }] } : says(reading()); });
  const results = await run(desk, client);
  assert.deepEqual(results.map((r) => Boolean(r.error)), [true, true, false]);
  assert.equal(desk.items().length, 1);
});
test("a refused key stops the run", async () => {
  const desk = deskWith("a.eml"), { client } = fake(() => ({ status: 401 }));
  await assert.rejects(run(desk, client), (error) => notSignedIn(error));
});
test("if every request is turned down, the cause is told once", async () => {
  const desk = deskWith("a.eml", "b.eml"), { client } = fake(() => ({ status: 400, error: "Your organization's data retention setting doesn't allow this model" }));
  await assert.rejects(run(desk, client), /data retention/);
  assert.equal((await desk.scan()).waiting[0]!.tries, 0);
});
test("after three failures a request is left alone until you ask", async () => {
  const desk = deskWith("a.eml"), { client, sent } = fake(() => ({ stop_reason: "refusal" }));
  for (let i = 0; i < 4; i++) await run(desk, client);
  assert.equal(sent.length, 3);
});
