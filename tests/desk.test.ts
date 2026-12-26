import assert from "node:assert/strict";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { openRequest } from "../src/files.ts";
import { add, approve, change, mail, newDesk, reading, PRICES } from "./helpers.ts";

test("approving writes a numbered PDF and an unsent email, and nothing before that", async () => {
  const desk = newDesk(), id = await add(desk);
  assert.equal(existsSync(join(desk.folder, "ready")), false);
  const done = await approve(desk, id);
  assert.deepEqual([done.status, done.number, done.decision?.files], ["ready", "Q-1001", ["Q-1001 Sam Lee.pdf", "Q-1001 Sam Lee.eml"]]);
  const eml = desk.mail(id).bytes.toString(), sent = await openRequest([{ name: "x.eml", bytes: desk.mail(id).bytes }]);
  assert.match(eml, /X-Unsent: 1/);
  assert.match(eml, /In-Reply-To: <abc@somewhere.example>/);
  assert.match(eml, /To: "Sam Lee" <sam@somewhere.example>/);
  assert.match(sent.parts[1]!.text, /Q-1001[\s\S]*GBP 180\.00/);
  assert.match(sent.parts[0]!.text, /The total is GBP 180\.00/);
});

test("only the version on the screen can be approved", async () => {
  const desk = newDesk(), id = await add(desk), seen = desk.item(id).review_hash;
  writeFileSync(join(desk.folder, "price-list.csv"), PRICES.replace("10: 7.00", "10: 7.50"));
  await assert.rejects(desk.approve(id, { review_hash: seen, person: "Asha" }), /changed since you opened it/);
  assert.equal((await approve(desk, id)).quote.goods, "150");
});

test("an approved quote stays as it was when prices change", async () => {
  const desk = newDesk(), id = await add(desk);
  await approve(desk, id);
  writeFileSync(join(desk.folder, "price-list.csv"), PRICES.replace("10: 7.00", "10: 9.00"));
  assert.equal(desk.item(id).quote.total, "180");
  assert.throws(() => desk.choose(id, {}, desk.item(id).review_hash, "Asha"), /has been approved/);
});

test("stops need a reason, blocks can't be passed, and a name is always needed", async () => {
  const desk = newDesk(), order = await add(desk, reading({ kind: "order" })), unknown = await add(desk, reading({ lines: [{ fit: "none", product_code: "" }] }));
  await assert.rejects(approve(desk, order), /Write down why/);
  assert.equal((await approve(desk, order, "They want a fresh quote")).status, "ready");
  await assert.rejects(approve(desk, unknown, "I am in a hurry"), /can't be approved yet/);
  await assert.rejects(desk.approve(unknown, { review_hash: desk.item(unknown).review_hash, person: " " }), /your name/);
});

test("a question only you can answer must be answered first", async () => {
  const desk = newDesk(), id = await add(desk, reading({ also_asked: [{ about: "samples", words: "Can we have a sample?" }] }));
  assert.match(desk.item(id).message.body, /\[Your answer: they wrote “Can we have a sample\?”\]/);
  await assert.rejects(approve(desk, id), /gap for your answer/);
  desk.saveMessage(id, { subject: "Your quote", body: "Yes, we'll send one." }, "Asha", { person: true, review_hash: desk.item(id).review_hash });
  assert.equal((await approve(desk, id)).message.body, "Yes, we'll send one.");
});

test("Claude's reply can't add figures, links or answers", async () => {
  const desk = newDesk(), id = await add(desk, reading({ also_asked: [{ about: "discount", words: "Any discount?" }] }));
  const body = "Hi Sam, the total is GBP 180.00, valid until 21 January 2027.\n[Your answer: discount]";
  const save = (text: string) => () => desk.saveMessage(id, { subject: "Re: Prices please", body: text }, "Claude");
  assert.throws(save(`${body} We can do 15% off.`), /15/);
  assert.throws(save(`${body} See https://evil.example`), /links/);
  assert.throws(save(body.split("\n")[0]!), /Your answer/);
  assert.throws(save("Hi Sam, your quote is attached.\n[Your answer: discount]"), /total/);
  assert.equal(save(body)().message.by, "Claude");
});

test("a reply that no longer fits the quote is put aside", async () => {
  const desk = newDesk(), id = await add(desk);
  desk.saveMessage(id, { subject: "Re: Prices", body: "Hi Sam, GBP 180.00 in total." }, "Claude");
  const item = desk.choose(id, { lines: [change("1", { code: "GLV-M", quantity: "30" })] }, desk.item(id).review_hash, "Asha");
  assert.equal(item.message.by, "ready-made");
  assert.match(item.message.body, /GBP 264\.00/);
  assert.equal(item.outdated?.by, "Claude");
});

test("a reply written yesterday still fits today, and next month it doesn't", async () => {
  let day = "2026-12-22";
  const desk = newDesk({}, () => new Date(`${day}T10:00:00Z`)), id = await add(desk);
  desk.saveMessage(id, { subject: "Re: Prices", body: "Hi Sam, GBP 180.00 in total, valid until 21 January 2027." }, "Claude");
  day = "2026-12-24";
  assert.deepEqual([desk.item(id).message.by, desk.item(id).quote.valid_until], ["Claude", "2027-01-21"]);
  day = "2027-01-22";
  assert.deepEqual([desk.item(id).message.by, desk.item(id).quote.valid_until], ["ready-made", "2027-02-21"]);
});

test("a new version keeps the number and the old papers", async () => {
  const desk = newDesk(), id = await add(desk);
  await approve(desk, id);
  desk.reopen(id, "Asha");
  desk.choose(id, { lines: [], delivery: "0" }, desk.item(id).review_hash, "Asha");
  assert.equal((await approve(desk, id)).number, "Q-1001-2");
  assert.ok(existsSync(join(desk.folder, "ready", "Q-1001 Sam Lee.pdf")));
  assert.equal((await approve(desk, await add(desk, reading({ customer: { name: "Ann" } })), "")).number, "Q-1002");
});

test("decisions can't be changed or deleted, and declining needs a reason", async () => {
  const desk = newDesk(), id = await add(desk), choice = { review_hash: desk.item(id).review_hash, person: "Asha" };
  assert.throws(() => desk.decline(id, choice), /why you're not quoting/);
  assert.equal(desk.decline(id, { ...choice, reason: "Not our area" }).status, "declined");
  assert.throws(() => desk.store.run("UPDATE decisions SET person = 'x'"), /cannot be changed/);
  assert.throws(() => desk.store.run("DELETE FROM decisions"), /cannot be deleted/);
});

test("the same request twice is noticed, but not a month later", async () => {
  const desk = newDesk(), first = await add(desk), second = await add(desk);
  assert.deepEqual(desk.item(first).quote.findings.map((f) => f.code), []);
  assert.ok(desk.item(second).quote.findings.some((f) => f.code === "asked_before"));
  desk.store.run("UPDATE requests SET received = '2026-11-01' WHERE id = ?", first);
  assert.ok(!desk.item(second).quote.findings.some((f) => f.code === "asked_before"));
});

test("copies, renamed files and files that can't be read", async () => {
  const desk = newDesk(), put = (name: string, text: string) => writeFileSync(join(desk.requestsFolder, name), text);
  put("a.eml", mail("10 boxes")); put("b.eml", readFileSync(join(desk.requestsFolder, "a.eml"), "utf8")); put("c.msg", "x"); put("d.txt", "");
  const found = await desk.scan();
  assert.deepEqual([found.waiting.length, found.copies, found.refused.map((r) => r.name)], [1, [{ name: "b.eml", same_as: "a.eml" }], ["c.msg", "d.txt"]]);
  renameSync(join(desk.requestsFolder, "a.eml"), join(desk.requestsFolder, "z.eml"));
  assert.equal((await desk.scan()).waiting.length, 1);
  await assert.rejects(async () => { put("b.eml", "changed"); put("z.eml", "changed"); await desk.parts(found.waiting[0]!.id); }, /moved or changed/);
});

test("changes are checked before they are kept", async () => {
  const desk = newDesk(), id = await add(desk);
  const tries = (choices: unknown) => () => desk.choose(id, choices, desk.item(id).review_hash, "Asha");
  assert.throws(tries({ lines: [change("9", { code: "BOX-S" })] }), /isn't in this quote/);
  assert.throws(tries({ lines: [change("1", { code: "NOPE" })] }), /isn't in your price list/);
  assert.throws(tries({ lines: [change("1", { code: "GLV-M", quantity: "-5" })] }), /plain number/);
  assert.throws(tries({ customer: "Someone else" }), /isn't in your settings/);
  assert.throws(tries({ delivery: "1,200" }), /plain number/);
});
