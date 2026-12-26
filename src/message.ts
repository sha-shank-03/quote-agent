// The reply that goes with a quote. Nothing here sends anything: a person opens the draft in their own mail program.
import { dec, money, plain } from "./money.ts";
import { quantityText, type Quote } from "./quote.ts";
import type { Reading } from "./reading.ts";
import type { Settings } from "./settings.ts";
import { numbersIn } from "./text.ts";

export type Message = { subject: string; body: string };
/** Marks what only a person can answer. A quote can't be approved while one of these is left. */
export const GAP = "[Your answer:";

/** Everything the reply may say. */
export function messageFacts(quote: Quote, reading: Reading, subject: string, settings: Settings) {
  const cash = (amount: string) => money(dec(amount)!, quote.currency);
  const priced = quote.lines.filter((l) => l.state === "priced");
  return {
    language: reading.language || "en", greet: quote.customer.name, signed_by: settings.business.signed_by, business: settings.business.name,
    their_subject: subject, their_reference: reading.reference,
    quote_attached: priced.length > 0,
    items: priced.map((l) => ({ name: l.name, quantity: quantityText(l), price: `${cash(l.price)} ${l.unit === "each" ? "each" : `per ${l.unit}`}`, amount: cash(l.amount) })),
    total: priced.length ? cash(quote.total) : "", total_includes: priced.length ? [...quote.taxes.map((t) => `${t.name} ${t.rate}%`), ...(quote.delivery ? ["delivery"] : [])] : [],
    delivery: !priced.length ? "" : quote.delivery ? (quote.delivery.amount === "0" ? "free" : cash(quote.delivery.amount)) : "not included",
    valid_until: priced.length ? quote.valid_until : "",
    please_mention: quote.mention, questions: quote.questions.map((q) => q.text), not_quoted: quote.lines.filter((l) => l.state === "left_out").map((l) => l.asked).filter(Boolean),
    needs_your_answer: reading.also_asked.map((a) => a.words),
  };
}
export type Facts = ReturnType<typeof messageFacts>;

export function readyMessage(facts: Facts): Message {
  const re = facts.their_subject.replace(/^((re|aw|sv|rv|tr|fwd?|wg)\s*:\s*)+/i, "");
  const questions = facts.questions.length === 1 ? [facts.questions[0]!] : facts.questions.map((q, i) => `${i + 1}. ${q}`);
  const about = facts.total_includes.length ? `, including ${facts.total_includes.join(" and ")}` : "";
  const parts = [
    `Hello${facts.greet ? ` ${facts.greet.split(" ")[0]}` : ""},`,
    facts.quote_attached
      ? `Thank you for your request${facts.their_reference ? ` ${facts.their_reference}` : ""}. Our quote is attached. The total is ${facts.total}${about}, and it is valid until ${facts.valid_until}.${facts.delivery === "not included" ? " Delivery isn't included yet." : ""}`
      : `Thank you for your request${facts.their_reference ? ` ${facts.their_reference}` : ""}.${facts.questions.length ? ` We need ${facts.questions.length === 1 ? "one thing" : "a few things"} from you before we can give you prices.` : ""}`,
    facts.please_mention.join(" "),
    facts.not_quoted.length ? `We don't supply this, so it isn't in the quote: ${facts.not_quoted.join("; ")}.` : "",
    questions.length ? `${facts.quote_attached ? `${facts.questions.length === 1 ? "One question" : "A few questions"} so we can price the rest:\n` : ""}${questions.join("\n")}` : "",
    ...facts.needs_your_answer.map((words) => `${GAP} they wrote “${words}”]`),
    `Best regards,\n${[facts.signed_by, facts.business].filter(Boolean).join("\n")}`,
  ];
  return { subject: re ? `Re: ${re}` : "Your quote", body: parts.filter(Boolean).join("\n\n") };
}

/** Problems that stop a draft Claude wrote from being saved. Every figure must come from the quote or the request. */
export function messageProblems(message: Message, facts: Facts): string[] {
  const problems: string[] = [];
  if (!message.subject.trim() || !message.body.trim()) problems.push("The subject and the message are both needed.");
  if (message.subject.length > 200 || /[\r\n]/.test(message.subject)) problems.push("The subject must be one line of up to 200 characters.");
  if (message.body.length > 6000) problems.push("The message must be under 6,000 characters.");
  if (/https?:\/\/|www\./i.test(`${message.subject} ${message.body}`)) problems.push("Don't include links.");
  const gaps = message.body.split(GAP).length - 1;
  if (gaps < facts.needs_your_answer.length) problems.push(`Leave a line that starts with "${GAP}" for each of the ${facts.needs_your_answer.length} things in needs_your_answer.`);
  if (facts.quote_attached && ![...numbersIn(message.body)].some((n) => numbersIn(facts.total).has(n))) problems.push(`Give the total, ${facts.total}.`);
  const known = numbersIn(JSON.stringify(facts));
  for (let i = 1; i <= facts.questions.length; i++) known.add(String(i)); // numbered questions
  const unknown = [...new Set(`${message.subject}\n${message.body}`.match(/\d(?:[\d.,'’/-]*\d)?/g) ?? [])].filter((figure) => {
    if (/^\d{1,4}([./-])\d{1,2}\1\d{1,4}$/.test(figure)) return figure.split(/[./-]/).some((piece) => !known.has(plain(dec(piece)!))); // a date
    return ![...numbersIn(figure)].some((n) => known.has(n));
  });
  if (unknown.length) problems.push(`These figures aren't in the facts: ${unknown.join(", ")}. Use only figures you were given.`);
  return problems;
}
