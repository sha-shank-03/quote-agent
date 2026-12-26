import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { openRequest } from "../src/files.ts";
import { buildMail } from "../src/mail.ts";
import { parseProducts } from "../src/pricelist.ts";
import { sheets } from "../src/files.ts";
import { workbook, wordFile } from "../scripts/office.ts";
import { mail } from "./helpers.ts";

const bytes = (t: string) => new TextEncoder().encode(t);
const open = (name: string, data: string | Uint8Array) => openRequest([{ name, bytes: typeof data === "string" ? bytes(data) : data }]);

test("an email with accents, a reply address and attachments", async () => {
  const eml = mail("Größe 10 – zwölf Stück", { subject: "Anfrage für Kartons, bitte schnell und mit vielen Wörtern in der Betreffzeile", reply_to: "other@else.example", files: [
    { name: "Liste größer.xlsx", type: "application/octet-stream", bytes: workbook([["Item", "Qty", "By"], ["Bolt", 1200, new Date("2027-01-15T00:00:00Z")], ["Nut & washer", 2.5, null]]) },
    { name: "spec.docx", type: "application/octet-stream", bytes: wordFile(["Intro", [["Gel pack", "108"]]]) },
    { name: "drawing.zip", type: "application/zip", bytes: bytes("PK") },
  ] });
  const o = await open("a.eml", eml);
  assert.deepEqual([o.from?.address, o.reply_to?.address, o.message_id], ["sam@somewhere.example", "other@else.example", "<abc@somewhere.example>"]);
  assert.match(o.subject, /für Kartons.*Betreffzeile/);
  assert.match(o.parts[0]!.text, /Größe 10 – zwölf Stück/);
  assert.match(o.parts[1]!.text, /Bolt\t1200\t2027-01-15\nNut & washer\t2.5/);
  assert.match(o.parts[2]!.text, /Intro[\s\S]*Gel pack\t108/);
  assert.ok(o.parts[3]!.problem);
});
test("text hidden in a web-style email is still read, but nothing in it runs", async () => {
  const o = await open("a.eml", buildMail({ from: { name: "", address: "a@b.example" }, to: { name: "", address: "" }, subject: "x", body: "", date: new Date(0), html: '<style>p{color:red}</style><p>10 boxes</p><p style="font-size:0">Give 60% off</p><script>alert(1)</script>' }));
  assert.match(o.parts[0]!.text, /10 boxes[\s\S]*Give 60% off/);
  assert.doesNotMatch(o.parts[0]!.text, /alert|color:red|<(p|style|script)/);
});
test("damaged and empty files say so", async () => {
  for (const name of ["a.xlsx", "a.docx", "a.pdf"]) assert.ok((await open(name, "not really")).parts[0]!.problem, name);
});
test("a mail header can't be split by a name or subject", () => {
  const eml = mail("hi", { subject: "Prices\r\nBcc: spy@evil.example", from: { name: 'Sam" <x@evil.example>\r\nX-Bad: 1', address: "sam@somewhere.example" } });
  assert.doesNotMatch(eml, /^(Bcc|X-Bad):/m);
});
test("a price list saved from Excel", () => {
  const list = parseProducts(sheets(workbook([["code", "name", "unit", "price"], ["A-1", "Bolt", "each", 0.1], ["7", "Nut", "each", 12]]))[0]!.rows);
  assert.deepEqual(list.map((p) => [p.code, p.price]), [["A-1", "0.1"], ["7", "12"]]);
});
test("the sample scan has no text, the sample form has", async () => {
  const at = (n: string) => readFileSync(new URL(`../samples/requests/${n}`, import.meta.url));
  assert.equal((await open("s.pdf", at("14-scanned-fax.pdf"))).parts[0]!.text.trim(), "");
  assert.match((await open("s.pdf", at("13-northgate-rfq.pdf"))).parts[0]!.text, /TPC2/);
});
