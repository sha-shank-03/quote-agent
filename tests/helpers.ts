import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Desk } from "../src/desk.ts";
import { buildMail } from "../src/mail.ts";
import { parseProducts, csvRows, type Product } from "../src/pricelist.ts";
import { buildQuote, NO_CHOICES, type Choices, type Input, type LineChoice, type Quote } from "../src/quote.ts";
import type { Line, Reading } from "../src/reading.ts";
import { parseSettings, type Settings } from "../src/settings.ts";

export const PRICES = `code,name,also called,unit,price,unit holds,pack,full packs only,minimum,price breaks,tax rate,lead days,available,replaced by,ask for,cost
BOX-S,Box 10 x 10 x 10 in,carton,each,1.00,,bundle of 25,yes,,100: 0.80,,2,yes,,,0.40
GLV-M,"Gloves, medium",,box,8.00,100 gloves,case of 10,no,,10: 7.00,,1,yes,,,5.00
GLV-L,"Gloves, large",,box,8.00,100 gloves,case of 10,no,,10: 7.00,,1,yes,,,5.00
ROPE,Rope 8 mm,,m,0.335,,,no,5,,,1,yes,,,0.10
MUG,Printed mug,,each,6.00,,,no,24,,,10,yes,,print colour,2.00
OLD,Old lamp,,each,20.00,,,no,,,,1,no,NEW,,
NEW,New lamp,,each,22.00,,,no,,,,1,yes,,,
ASK,Price on request,,each,,,,no,,,,,yes,,,
FOOD,Biscuits,,tin,10.00,,,no,,,5,1,yes,,,
`;
export const products = (text = PRICES): Product[] => { const { rows, separator } = csvRows(text); return parseProducts(rows, { decimalComma: separator !== "," }); };

export const settings = (change: Record<string, unknown> = {}): Settings => parseSettings({
  business: { name: "Test Supplies", email: "sales@test.example", country: "GB", signed_by: "Asha" }, currency: "GBP", tax: { name: "VAT", rate: "20" }, delivery: { charge: "10.00", free_from: "500.00" },
  customers: [{ name: "Good Cafe", emails: ["goodcafe.example"], discount_percent: "10", payment_terms: "30 days" }], rules: { approval_limit: "1000", minimum_margin_percent: "20" }, ...change,
});

export const item = (change: Partial<Line> = {}): Line => ({ asked: "20 boxes of gloves, medium", code_written: "", fit: "exact", product_code: "GLV-M", other_codes: [], differs: [], quantity: "20", unit: "boxes", counts: "units", details: [], ...change });
export type Rough = Partial<Omit<Reading, "customer" | "lines">> & { customer?: Partial<Reading["customer"]>; lines?: Partial<Line>[] };
export function reading({ customer, lines, ...rest }: Rough = {}): Reading {
  return {
    kind: "price_request", language: "en", reference: "", needed_by: "", currency: "", also_asked: [], unclear: [], text_aimed_at_software: [], ...rest,
    customer: { name: "Sam Lee", company: "", email: "", phone: "", delivery_address: "", country: "", ...customer }, lines: (lines ?? [{}]).map(item),
  };
}
export const change = (line: string, more: Partial<LineChoice> = {}): LineChoice => ({ line, code: "", description: "", quantity: "", unit: "", price: "", left_out: false, ...more });

export type Setup = { from?: string; reply_to?: string; text?: string; settings?: Record<string, unknown>; choices?: Partial<Choices>; confirmed?: Input["confirmed"]; parts?: Input["opened"]["parts"] };
export function quote(r: Reading, { from = "sam@somewhere.example", reply_to, text, choices, confirmed = "text", parts, ...more }: Setup = {}): Quote {
  const opened: Input["opened"] = {
    from: { name: "Sam Lee", address: from }, reply_to: reply_to ? { name: "", address: reply_to } : null, subject: "Prices", sent: "2026-12-20", message_id: "",
    parts: parts ?? [{ name: "request.eml", type: "text/plain", problem: "", text: text ?? r.lines.map((l) => `${l.asked} ${l.quantity}`).join("\n") }],
  };
  return buildQuote({ reading: r, opened, confirmed, disagreements: [], choices: { ...NO_CHOICES, ...choices } }, products(), settings(more.settings), "2026-12-22");
}
export const codes = (q: Quote) => q.findings.filter((f) => f.level !== "note").map((f) => f.code);

export function newDesk(change: Record<string, unknown> = {}, now = () => new Date("2026-12-22T10:00:00Z")): Desk {
  const folder = Desk.init(mkdtempSync(join(tmpdir(), "quotes-")));
  writeFileSync(join(folder, "settings.json"), JSON.stringify(settings(change)));
  writeFileSync(join(folder, "price-list.csv"), PRICES);
  return new Desk(folder, { now });
}
export const mail = (body: string, more: Partial<Parameters<typeof buildMail>[0]> = {}) => buildMail({ from: { name: "Sam Lee", address: "sam@somewhere.example" }, to: { name: "", address: "sales@test.example" }, subject: "Prices please", body, date: new Date("2026-12-20T09:00:00Z"), message_id: "<abc@somewhere.example>", ...more });

let count = 0;
/** Puts an email in the requests folder and records a reading of it. Returns its number. */
export async function add(desk: Desk, r = reading(), body = `Hello, ${r.lines.map((l) => `${l.asked} ${l.quantity}`).join(", ")}. Request ${++count}.`): Promise<number> {
  writeFileSync(join(desk.requestsFolder, `request-${count}.eml`), mail(body));
  const { waiting } = await desk.scan();
  return desk.addReading(waiting.at(-1)!.id, r, "test").id;
}
export const approve = (desk: Desk, id: number, reason = "") => desk.approve(id, { review_hash: desk.item(id).review_hash, person: "Asha", reason });
