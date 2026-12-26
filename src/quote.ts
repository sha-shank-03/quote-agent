// Turns a reading into a quote. Everything here is plain arithmetic and comparison: no AI, the same request always gets the same quote.
import { isPicture, type Opened, type Part } from "./files.ts";
import { dec, div, max, minorDigits, money, mul, percentOf, plain, round, sum, type Dec } from "./money.ts";
import { codeKey, findProduct, type Product } from "./pricelist.ts";
import type { Line, Reading } from "./reading.ts";
import { customerByAddress, customerByName, type CustomerSettings, type Settings } from "./settings.ts";
import { missingWords, numbersIn, sizesThatDiffer } from "./text.ts";

/** What a person changed. It always wins over the reading. */
export type LineChoice = { line: string; code: string; description: string; quantity: string; unit: string; price: string; left_out: boolean };
export type Choices = { customer: string | null; lines: LineChoice[]; delivery: string | null };
export const NO_CHOICES: Choices = { customer: null, lines: [], delivery: null };

export type Level = "stop" | "check" | "note";
export type Finding = { code: string; level: Level; line: string | null; title: string; detail: string; /** Can't be approved until this is dealt with, whatever the reason. */ blocks?: true };
export type QuoteLine = {
  id: string; asked: string; state: "priced" | "open" | "left_out"; by_person: boolean;
  code: string; name: string; unit: string; quantity: string; how: string;
  list_price: string; price: string; amount: string; tax_rate: string; lead_days: number | null;
  options: string[];
};
export type Question = { line: string | null; text: string };
export type Quote = {
  currency: string; lines: QuoteLine[];
  delivery: { amount: string } | null; taxes: { name: string; rate: string; taxable: string; amount: string }[];
  goods: string; total: string; valid_until: string; payment_terms: string;
  customer: { known: string | null; name: string; company: string; email: string; address: string; discount_percent: string };
  findings: Finding[]; questions: Question[]; mention: string[];
};
export type Confirmed = "text" | "second reading" | "no";
export type Earlier = { id: number; label: string; at: string; who: string; reading: Reading; prices: { code: string; price: string }[] };
export type Input = { reading: Reading; opened: Omit<Opened, "parts"> & { parts: Pick<Part, "name" | "type" | "text" | "problem">[] }; confirmed: Confirmed; disagreements: { field: string; why: string }[]; choices: Choices };

const MEASURES = /^(kg|g|t|lb|lbs|oz|m|cm|mm|km|ft|foot|feet|yd|yard|m2|m²|sq\.? ?(m|ft)|m3|m³|l|litre|liter|ml|gal|gallon|hour|hours|h|day|days|metre|meter|metres|meters)$/i;
const ATTACHED = /\b(attached|attachment|enclosed|adjunt[oa]s?|anexo|anhang|angehängt|beigefügt|beiliegend|pi[eè]ces? jointes?|ci-joint|allegat[oi]|bijlage|bijgevoegd)\b/i;
const isWhole = (n: Dec) => n % dec("1")! === 0n;
const ceil = (n: Dec) => { const one = dec("1")!; return n % one === 0n ? n : n - (n % one) + one; };
const many = (n: string | Dec, word: string) => { const text = typeof n === "string" ? n : plain(n); return word.toLowerCase() === "each" ? text : `${text} ${MEASURES.test(word) || text === "1" ? word : plural(word)}`; };
function plural(word: string): string {
  const [first, ...rest] = word.split(/(?<=^\S+)\s(?=(?:of|with|x)\b)/);
  const made = /(s|x|ch|sh)$/i.test(first!) ? (/ss|x|ch|sh$/i.test(first!.slice(-2)) ? `${first}es` : first!) : /[^aeiou]y$/i.test(first!) ? `${first!.slice(0, -1)}ies` : `${first}s`;
  return [made, ...rest].join(" ");
}
export const quantityText = (line: Pick<QuoteLine, "quantity" | "unit">) => many(line.quantity, line.unit);

/** The list price for a quantity, after price breaks. */
export function listPrice(product: Product, quantity: Dec): string {
  return product.breaks.findLast((b) => quantity >= dec(b.from)!)?.price ?? product.price;
}

/** Takes a percentage off, keeping as many decimals as the list price has, so quantity times price is exactly the amount shown. */
function less(price: string, percent: string, currency: string): Dec {
  const value = dec(price)!, places = Math.max(minorDigits(currency), price.split(".")[1]?.length ?? 0);
  const step = 10n ** BigInt(8 - places), off = value - percentOf(value, dec(percent)!);
  return ((off + step / 2n) / step) * step;
}

type Counted = { quantity: Dec; how: string; mention?: string; finding?: Omit<Finding, "line"> };

/** From what the customer counted to what the price is for. */
export function countUnits(product: Product, asked: Dec, counts: Line["counts"]): Counted {
  const { unit, holds, pack } = product;
  let wanted = asked, how = "";
  if (counts === "contents" && holds) {
    wanted = div(asked, dec(holds.number)!);
    how = `${many(asked, holds.what)}, ${holds.number} in a ${unit}`;
  } else if (counts === "packs" && pack) {
    wanted = mul(asked, dec(pack.holds)!);
    how = `${many(asked, pack.name)} of ${pack.holds}`;
  }
  let quantity = MEASURES.test(unit) ? wanted : ceil(wanted);
  if (product.full_packs_only && pack) quantity = mul(ceil(div(quantity, dec(pack.holds)!)), dec(pack.holds)!);
  const result: Counted = { quantity, how };
  const least = product.minimum ? dec(product.minimum)! : 0n;
  if (quantity < least) {
    result.quantity = product.full_packs_only && pack ? mul(ceil(div(least, dec(pack.holds)!)), dec(pack.holds)!) : least;
    result.mention = `The smallest quantity we sell of ${product.name} is ${many(least, unit)}, so the quote is for ${many(result.quantity, unit)}.`;
    result.finding = { code: "below_minimum", level: "check", title: "Below your minimum", detail: `They want ${many(plain(wanted), unit)}. Your minimum is ${plain(least)}, so ${plain(result.quantity)} is quoted.` };
  } else if (quantity !== wanted) {
    const packs = product.full_packs_only && pack;
    const got = holds && counts === "contents" ? ` (${many(mul(quantity, dec(holds.number)!), holds.what)})` : "";
    result.mention = `We sell ${product.name} in full ${plural(packs ? pack.name : unit)}, so the quote is for ${many(quantity, unit)}${got}.`;
    const muchMore = quantity * 4n > wanted * 5n;
    result.finding = { code: "rounded_up", level: muchMore ? "check" : "note", title: `Rounded up to full ${plural(packs ? pack.name : unit)}`, detail: `They want ${plain(wanted)}. ${plain(quantity)} ${muchMore ? "is a lot more, so check they want it." : "is quoted."}` };
  }
  return result;
}

export function buildQuote(input: Input, products: Product[], settings: Settings, today: string, earlier: Earlier[] = [], validFrom = today): Quote {
  const { reading, opened, choices } = input;
  const currency = settings.currency;
  const findings: Finding[] = [], questions: Question[] = [], mention: string[] = [];
  const add = (code: string, level: Level, title: string, detail: string, line: string | null = null, blocks?: true) => { findings.push({ code, level, line, title, detail, ...(blocks ? { blocks } : {}) }); };
  const ask = (line: string | null, text: string) => { questions.push({ line, text }); };

  // ---------- who ----------
  const sender = opened.reply_to ?? opened.from;
  const email = sender?.address || reading.customer.email.toLowerCase();
  const byName = customerByName(settings, reading.customer.company, reading.customer.name);
  let known: CustomerSettings | undefined;
  if (choices.customer !== null) known = settings.customers.find((c) => c.name === choices.customer);
  else {
    known = opened.from ? customerByAddress(settings, opened.from.address) : undefined;
    if (!known && byName) add("customer_not_sure", "check", `Says they are ${byName.name}`, opened.from ? `This came from ${opened.from.address}, which isn't an address you have for them. Their discount and terms were left out. If it is them, choose the customer below.` : "A file can't show who sent it. Their discount and terms were left out. If it is them, choose the customer below.");
  }
  if (opened.from && opened.reply_to && opened.reply_to.address.split("@")[1] !== opened.from.address.split("@")[1]) add("reply_elsewhere", "stop", "Replies go somewhere else", `The email came from ${opened.from.address}, but a reply would go to ${opened.reply_to.address}. This is a common trick. Check it is really them.`);
  if (!email) add("no_address", "check", "No email address to reply to", "Add one when you send the quote.");
  const discount = known?.discount_percent ?? "0";

  // ---------- each item ----------
  const fileText = input.opened.parts.map((p) => p.text).join("\n");
  const allText = !opened.parts.some(isPicture);
  const build = (id: string, line: Line | null, choice: LineChoice | undefined): QuoteLine => {
    const index = line ? reading.lines.indexOf(line) : -1;
    const base: QuoteLine = { id, asked: line?.asked ?? "", state: "open", by_person: Boolean(choice), code: "", name: "", unit: "", quantity: "", how: "", list_price: "", price: "", amount: "", tax_rate: "", lead_days: null, options: line?.other_codes ?? [] };
    const say = (code: string, level: Level, title: string, detail: string, blocks?: true) => add(code, level, title, detail, id, blocks);
    if (choice?.left_out) return { ...base, state: "left_out" };
    const product = findProduct(products, choice ? choice.code : line!.product_code);

    if (choice && !product && !choice.code) { // written in by a person, with no product behind it
      const count = choice.quantity || line?.quantity;
      if (!choice.description || !choice.price || !count) { say("not_finished", "stop", "This line isn't finished", "Choose a product, or write a name, a quantity and a price.", true); return base; }
      const price = dec(choice.price)!, quantity = dec(count)!;
      return { ...base, state: "priced", name: choice.description, unit: choice.unit || "each", quantity: plain(quantity), price: plain(price), amount: plain(round(mul(quantity, price), currency)), tax_rate: known?.tax_rate ?? settings.tax.rate };
    }
    if (!product && choice) { say("not_in_list", "stop", "Not in your price list", `${choice.code} is no longer in your price list. Choose another product.`, true); return base; }

    if (!product) {
      const names = line!.other_codes.map((c) => findProduct(products, c)).filter((p): p is Product => Boolean(p));
      const differs = line!.differs.length ? ` ${line!.differs.map((d) => d.replace(/[.\s]*$/, ".")).join(" ")}` : "";
      if (line!.fit === "choice") {
        say("which_one", "check", "More than one product fits", `${names.map((p) => `${p.name} (${p.code})`).join(", or ")}. The reply asks which one.${differs}`);
        ask(id, `For “${line!.asked}”: which one do you need, ${names.map((p) => p.name).join(", or ")}?`);
      } else if (line!.fit === "close") {
        say("close_only", "check", "You don't have exactly this", `Nearest: ${names.map((p) => `${p.name} (${p.code})`).join("; ")}.${differs} The reply asks if that would do.`);
        ask(id, `We don't have “${line!.asked}” exactly. Would ${names.length > 1 ? `one of these work instead: ${names.map((p) => p.name).join(", or ")}` : `${names[0]!.name} work instead`}?`);
      } else say("not_in_list", "stop", "Not in your price list", "Give it a price yourself, or leave it out and the reply will say you don't supply it.", true);
      if (line!.fit !== "none" && !line!.quantity) ask(id, `How many do you need of “${line!.asked}”?`);
      return base;
    }

    const filled: QuoteLine = { ...base, code: product.code, name: product.name, unit: product.unit, tax_rate: known?.tax_rate ?? (product.tax_rate || settings.tax.rate), lead_days: product.lead_days };

    // ---------- was the right product picked? ----------
    if (!choice) {
      const written = line!.code_written && codeKey(line!.code_written);
      if (written && written !== codeKey(product.code) && !product.also.some((a) => codeKey(a) === written)) {
        const other = findProduct(products, line!.code_written);
        if (other) say("other_code", "stop", "Their code is for another product", `They wrote ${line!.code_written}, which is ${other.name}, but the description was matched to ${product.name}.`);
        else say("unknown_code", "check", "Their code isn't in your list", `They wrote ${line!.code_written}. It was matched by the description to ${product.name} (${product.code}).`);
      }
      const sizes = sizesThatDiffer(line!.asked, [product.name, product.code, ...product.also, product.holds ? `${product.holds.number} ${product.holds.what}` : "", product.pack ? `${product.pack.name} of ${product.pack.holds}` : "", ...line!.details.map((d) => d.value)].join(" ; "), [line!.quantity, line!.code_written]);
      if (sizes.length) say("size_differs", "check", "A number doesn't match the product", `They wrote ${sizes.join(", ")}. The product is ${product.name}.`);
      if (line!.differs.length) say("differs", "check", "Not everything matches", line!.differs.map((d) => d.replace(/[.\s]*$/, ".")).join(" "));
      if (allText && missingWords(line!.asked, fileText)) say("not_their_words", "check", "Check this item against the request", `These words weren't found in it: “${line!.asked}”.`);
      const repeat = reading.lines.findIndex((l) => l.product_code && l.product_code === line!.product_code);
      if (repeat < index) say("same_item_twice", "check", "The same product twice", `It is also item ${repeat + 1}. Check they want both.`);
    }
    if (!product.available) {
      const next = findProduct(products, product.replaced_by);
      if (choice) say("not_available", "stop", "Marked as not available", `${product.name} isn't available in your price list.`);
      else {
        say("not_available", "check", "No longer available", next ? `${product.name} was replaced by ${next.name} (${next.code}). The reply asks if that would do.` : `${product.name} is marked as not available. The reply says so.`);
        if (next) ask(id, `${product.name} is no longer available. Would ${next.name} work instead?`); else mention.push(`${product.name} is not available at the moment.`);
        return { ...filled, options: next ? [next.code] : [] };
      }
    }

    // ---------- how many? ----------
    let counted: Counted;
    if (choice && (choice.quantity || !line)) {
      const quantity = dec(choice.quantity);
      if (!quantity) { say("not_finished", "stop", "This line isn't finished", "Enter a quantity.", true); return filled; }
      counted = { quantity, how: "" };
      if (product.minimum && quantity < dec(product.minimum)!) say("below_minimum", "check", "Below your minimum", `Your minimum is ${product.minimum}. The quantity you typed was kept.`);
    } else { // what the customer counted, also when a person only chose another product
      const { quantity, counts } = line!;
      const missing = product.ask_for.filter((need) => !line!.details.some((d) => codeKey(d.name) === codeKey(need) && d.value));
      if (missing.length) {
        say("details_missing", "check", `Need to know: ${missing.join(", ")}`, "The reply asks for it. This item isn't priced yet.");
        ask(id, `For ${product.name}, please tell us: ${missing.join(", ")}.`);
      }
      if (!quantity) { say("no_quantity", "check", "No quantity", "The reply asks how many they need."); ask(id, `How many of ${product.name} do you need?`); return filled; }
      const impossible = (counts === "contents" && !product.holds) || (counts === "packs" && !product.pack);
      if (counts === "unclear" || impossible) {
        const ways = [`${many(quantity, product.unit)}${product.holds ? ` (${product.holds.number} ${product.holds.what} in each)` : ""}`, product.holds && `${many(quantity, product.holds.what)}`, product.pack && `${many(quantity, product.pack.name)} of ${product.pack.holds}`].filter(Boolean);
        say("unit_unclear", "check", "Not clear what they're counting", `They wrote “${line!.asked}”. The reply asks.`);
        ask(id, ways.length > 1 ? `For ${product.name}: do you mean ${ways.join(", or ")}?` : `For ${product.name}: we sell ${product.unit === "each" ? "it by the piece" : `it per ${product.unit}`}. How many do you need?`);
        return filled;
      }
      if (missing.length) return { ...filled, quantity };
      if (allText && !numbersIn(fileText).has(quantity)) say("quantity_in_words", "check", "Check the quantity", `${quantity} doesn't appear as a figure in the request. They wrote “${line!.asked}”.`);
      const forms = (word: string) => { const key = codeKey(word); return [key, key.replace(/S$/, ""), key.replace(/ES$/, "")]; };
      const theirs = line!.unit ? forms(line!.unit) : [];
      const is = (word: string | undefined) => Boolean(word && forms(word.split(" ")[0]!).some((f) => theirs.includes(f)));
      const should = is(product.unit) ? "units" : is(product.pack?.name) ? "packs" : is(product.holds?.what) ? "contents" : null;
      if (should && should !== counts) say("unit_mismatch", "stop", "Check what they're counting", `They wrote “${line!.unit}”, but the number was taken as ${counts === "units" ? plural(product.unit) : counts === "packs" ? plural(product.pack!.name) : product.holds!.what}.`);
      counted = countUnits(product, dec(quantity)!, counts);
      if (counted.finding) { const { code, level, title, detail } = counted.finding; say(code, level, title, detail); }
      if (counted.mention) mention.push(counted.mention);
    }
    if (choice && !MEASURES.test(product.unit) && !isWhole(counted.quantity)) say("part_unit", "check", "Not a whole number", `You sell this per ${product.unit}.`);
    const { quantity, how } = counted;
    const list = listPrice(product, quantity);
    const done = { ...filled, quantity: plain(quantity), how };

    // ---------- for how much? ----------
    if (!list && !choice?.price) { say("no_price", "stop", "No price in your list", `Add a price for ${plain(quantity)} yourself, or leave it out.`, true); return done; }
    const price = choice?.price ? dec(choice.price)! : less(list, discount, currency);
    if (choice?.price && list) {
      const off = dec(list)! ? div(max(dec(list)! - price, 0n) * 100n, dec(list)!) : 0n;
      if (off > dec(settings.rules.largest_discount_percent)!) say("big_discount", "stop", "A big discount", `${money(price, currency)} is ${plain(round(off, "USD"))}% below your list price of ${money(dec(list)!, currency)}.`);
    }
    if (price === 0n) say("free", "stop", "The price is zero", "Check that you want to give this away.");
    if (product.cost) {
      const margin = price ? div((price - dec(product.cost)!) * 100n, price) : -1n;
      if (price < dec(product.cost)!) say("below_cost", "stop", "You would lose money", `The price is ${money(price, currency)} and it costs you ${money(dec(product.cost)!, currency)}.`);
      else if (margin < dec(settings.rules.minimum_margin_percent)!) say("low_margin", "stop", "Margin below your limit", `${plain(round(margin, "USD"))}% is left. Your limit is ${settings.rules.minimum_margin_percent}%.`);
    }
    const next = product.breaks.find((b) => dec(b.from)! > quantity);
    const amount = round(mul(quantity, price), currency);
    if (next && !choice?.price) {
      const better = round(mul(dec(next.from)!, less(next.price, discount, currency)), currency);
      if (better <= amount) say("cheaper_by_more", "note", "More would cost less", `${many(next.from, product.unit)} would come to ${money(better, currency)}, which is less than ${money(amount, currency)}. You could offer it.`);
    }
    if (reading.needed_by && product.lead_days !== null) {
      const ready = new Date(Date.parse(`${today}T00:00:00Z`) + product.lead_days * 86_400_000).toISOString().slice(0, 10);
      if (ready > reading.needed_by) say("too_late", "check", "It may not be ready in time", `They need it by ${reading.needed_by}. It takes ${product.lead_days} days, so ${ready} at the earliest.`);
    }
    const before = earlier.findLast((e) => e.who === whoKey(email, reading) && e.prices.some((p) => p.code === product.code));
    const last = before?.prices.find((p) => p.code === product.code)?.price;
    if (before && last && dec(last) !== price) say("price_changed", "note", "A different price than last time", `${before.label} gave them ${money(dec(last)!, currency)}. This is ${money(price, currency)}.`);
    return { ...done, state: "priced", list_price: list, price: plain(price), amount: plain(amount) };
  };

  const choiceFor = (id: string) => choices.lines.find((c) => c.line === id);
  const lines = [...reading.lines.map((line, i) => build(String(i + 1), line, choiceFor(String(i + 1)))), ...choices.lines.filter((c) => c.line.startsWith("+")).map((c) => build(c.line, null, c))];
  const priced = lines.filter((l) => l.state === "priced");

  // ---------- the sums ----------
  const goods = sum(priced.map((l) => dec(l.amount)!));
  const abroad = Boolean(settings.business.country && reading.customer.country && reading.customer.country !== settings.business.country);
  const { charge, free_from } = settings.delivery;
  let delivery: Quote["delivery"] = null;
  if (choices.delivery !== null) delivery = choices.delivery ? { amount: plain(dec(choices.delivery)!) } : null;
  else if (priced.length && abroad) add("abroad", "stop", "Delivery abroad", `They want delivery to ${reading.customer.country}. Your usual delivery price doesn't cover that. Enter one, or leave it empty and the quote will say delivery isn't included.`);
  else if (priced.length && charge) delivery = { amount: free_from && goods >= dec(free_from)! ? "0" : charge };
  else if (priced.length) add("delivery_open", "check", "No delivery price", "The quote says delivery isn't included. Add a price if you want it in.");
  const rates = new Map<string, Dec>();
  const taxable = (rate: string, amount: Dec) => { const key = plain(dec(rate)!); rates.set(key, (rates.get(key) ?? 0n) + amount); };
  for (const l of priced) taxable(l.tax_rate, dec(l.amount)!);
  if (delivery && delivery.amount !== "0") taxable(known?.tax_rate ?? settings.tax.rate, dec(delivery.amount)!);
  const taxes = [...rates].filter(([rate]) => rate !== "0").sort(([a], [b]) => (dec(a)! < dec(b)! ? 1 : -1)).map(([rate, base]) => ({ name: settings.tax.name, rate, taxable: plain(base), amount: plain(round(percentOf(base, dec(rate)!), currency)) }));
  const total = goods + (delivery ? dec(delivery.amount)! : 0n) + sum(taxes.map((t) => dec(t.amount)!));

  // ---------- the request as a whole ----------
  if (reading.text_aimed_at_software.length) add("orders_in_request", "stop", "Text that gives orders to an AI", `The request says: “${reading.text_aimed_at_software.join("” “")}”. It was ignored. Be careful with this one.`);
  if (reading.kind !== "price_request") add("not_a_request", "stop", reading.kind === "order" ? "This looks like an order" : "This doesn't look like a price request", reading.kind === "order" ? "They may be accepting an earlier quote. Check before you send a new one." : "Check if it needs a quote at all.");
  if (!reading.lines.length && !lines.length) add("nothing_asked", "stop", "Nothing to quote", "No items were found in this request.", null, true);
  for (const p of opened.parts.filter((p) => p.problem)) add("cannot_open", "stop", `${p.name} wasn't read`, `${p.problem} Open it yourself: it may change the quote.`);
  if (opened.from && opened.parts.length === 1 && ATTACHED.test(opened.parts[0]!.text)) {
    add("no_attachment", "check", "An attachment is missing", "The email mentions one, but nothing came with it. The reply asks for it.");
    ask(null, "You mentioned an attachment, but nothing came through. Could you send it again?");
  }
  for (const { field, why } of [...reading.unclear, ...input.disagreements]) {
    const n = /^lines\[(\d+)\]/.exec(field)?.[1];
    const id = n === undefined || !reading.lines[Number(n)] ? null : String(Number(n) + 1);
    if (id && choiceFor(id)) continue; // a person has settled this line
    add("unclear", "check", `Hard to read: ${field.replace(/^lines\[\d+\]\.?/, "").replace(/^customer\./, "").replace(/_/g, " ") || "this item"}`, `${why.replace(/[.\s]*$/, ".")} Look at the request.`, id);
  }
  if (input.confirmed === "no") add("read_once", "check", "Read only once", "There is no text in this file to check the reading against. Compare it with the picture.");
  if (reading.currency && reading.currency !== currency) add("other_currency", "check", `They want prices in ${reading.currency}`, `Your price list is in ${currency}, so the quote is too. Tell them, or work out the prices yourself.`);
  for (const a of reading.also_asked) add("also_asked", "check", "They also ask", `“${a.words}”`);
  if (reading.needed_by && reading.needed_by < today) add("date_passed", "check", "The date they gave has passed", `They need it by ${reading.needed_by}.`);
  const items = itemKey(reading);
  const recent = (at: string) => Math.abs(Date.parse(opened.sent || today) - Date.parse(at)) <= settings.rules.repeat_days * 86_400_000;
  const twin = earlier.findLast((e) => items && recent(e.at) && itemKey(e.reading) === items && (e.who === whoKey(email, reading) || (reading.reference && codeKey(e.reading.reference) === codeKey(reading.reference))));
  if (twin) add("asked_before", "check", "They asked for this before", `The same items are in ${twin.label}. Check you don't quote it twice.`);
  if (settings.rules.approval_limit && total > dec(settings.rules.approval_limit)!) add("over_limit", "stop", "Above your limit", `The total is ${money(total, currency)}. Quotes above ${money(dec(settings.rules.approval_limit)!, currency)} need a reason.`);
  if (lines.length && !priced.length && !questions.length && !lines.some((l) => l.state === "left_out") && !mention.length) add("nothing_to_send", "stop", "Nothing to send yet", "Price at least one item first.", null, true);

  const order: Record<Level, number> = { stop: 0, check: 1, note: 2 };
  findings.sort((a, b) => order[a.level] - order[b.level]);
  return {
    currency, lines, delivery, taxes, goods: plain(goods), total: plain(total),
    valid_until: new Date(Date.parse(`${validFrom}T00:00:00Z`) + settings.quote.valid_days * 86_400_000).toISOString().slice(0, 10),
    payment_terms: known?.payment_terms || settings.quote.payment_terms,
    customer: { known: known?.name ?? null, name: reading.customer.name || opened.from?.name || "", company: reading.customer.company || known?.name || "", email, address: reading.customer.delivery_address, discount_percent: discount },
    findings, questions, mention,
  };
}

export const whoKey = (email: string, reading: Reading) => email || codeKey(reading.customer.company || reading.customer.name);
const itemKey = (r: Reading) => r.lines.map((l) => `${l.product_code || codeKey(l.asked)}:${l.quantity}:${l.counts}`).sort().join("|");
