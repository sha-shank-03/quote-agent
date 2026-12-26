// One file per business: who you are, who gets a discount, and when a person must look twice.
import { readFileSync } from "node:fs";
import { z } from "zod";

const amount = z.string().regex(/^\d{1,15}(\.\d{1,8})?$/, 'write amounts in quotes as plain numbers, such as "1234.50"');
const percent = amount.refine((v) => Number(v) <= 100, "must be between 0 and 100");
const country = z.string().regex(/^[A-Z]{2}$/, "use a two-letter country code such as US");

const Customer = z.strictObject({
  name: z.string().min(1),
  also_known_as: z.array(z.string().min(1)).default([]),
  /** Full addresses, or a domain such as "acme.example". A discount is only given when the sender matches. */
  emails: z.array(z.string().min(3)).default([]),
  discount_percent: percent.default("0"),
  /** For a customer who pays a different tax rate, such as "0" for an exempt one. */
  tax_rate: percent.optional(),
  payment_terms: z.string().default(""),
  note: z.string().default(""),
});

export const SettingsSchema = z.strictObject({
  business: z.strictObject({
    name: z.string().min(1), address: z.string().default(""), email: z.string().default(""), phone: z.string().default(""),
    tax_id: z.string().default(""), country: country.optional(),
    /** Who signs the replies. */
    signed_by: z.string().default(""),
  }),
  currency: z.string().regex(/^[A-Z]{3}$/, "use a three-letter currency code such as USD"),
  tax: z.strictObject({ name: z.string().default("Tax"), rate: percent.default("0") }).prefault({}),
  delivery: z.strictObject({
    /** Leave empty to be asked for the delivery price on every quote. */
    charge: amount.or(z.literal("")).default(""), free_from: amount.or(z.literal("")).default(""),
  }).prefault({}),
  quote: z.strictObject({
    prefix: z.string().max(12).default("Q-"), first_number: z.number().int().min(1).default(1001), valid_days: z.number().int().min(1).max(365).default(30),
    payment_terms: z.string().default(""), notes: z.array(z.string()).default([]),
    /** Language of the headings on the PDF. */
    language: z.enum(["en", "de", "fr", "es"]).default("en"),
    /** A .ttf or .otf file, for writing that the built-in font can't show, such as Japanese or Arabic. */
    font: z.string().default(""),
  }).prefault({}),
  customers: z.array(Customer).default([]),
  rules: z.strictObject({
    /** Quotes above this need a written reason to approve. */
    approval_limit: amount.or(z.literal("")).default(""),
    minimum_margin_percent: percent.default("0"),
    largest_discount_percent: percent.default("10"),
    repeat_days: z.number().int().min(0).max(90).default(14),
  }).prefault({}),
  reading: z.strictObject({
    model: z.string().default("claude-opus-5-6"),
    effort: z.enum(["low", "medium", "high", "xhigh", "max"]).default("medium"),
    /** Pictures have no text to check against, so they are read a second time and compared. */
    read_pictures_twice: z.boolean().default(true),
    /** Claude writes the reply in the customer's language. Turn off to use the ready-made English one. */
    write_replies: z.boolean().default(true),
    at_once: z.number().int().min(1).max(10).default(4),
  }).prefault({}),
});

export type Settings = z.infer<typeof SettingsSchema>;
export type CustomerSettings = Settings["customers"][number];

export function parseSettings(input: unknown): Settings {
  const result = SettingsSchema.safeParse(input);
  if (!result.success) throw new Error(`settings.json needs fixing:\n${result.error.issues.map((i) => `- ${i.path.join(".") || "file"}: ${i.message}`).join("\n")}`);
  return result.data;
}

export function loadSettings(path: string): Settings {
  let raw: string;
  try { raw = readFileSync(path, "utf8"); } catch { throw new Error(`No settings file at ${path}. Run "init" first.`); }
  try { return parseSettings(JSON.parse(raw)); } catch (error) {
    if (error instanceof SyntaxError) throw new Error(`settings.json is not valid JSON: ${error.message}`);
    throw error;
  }
}

export const STARTER = {
  business: { name: "Your Business Name", address: "", email: "", phone: "", signed_by: "" },
  currency: "USD",
  tax: { name: "Tax", rate: "0" },
  delivery: { charge: "", free_from: "" },
  quote: { valid_days: 30, payment_terms: "" },
  customers: [],
};
export const STARTER_PRICES = `code,name,also called,unit,price,unit holds,pack,full packs only,minimum,price breaks,ask for
EXAMPLE-1,Example gloves medium,work gloves M,box,8.50,100 gloves,carton of 10,no,1,10: 7.90; 50: 7.20,
EXAMPLE-2,Example printed mug,custom mug,each,6.00,,,no,24,100: 5.10,print colour; artwork
`;

const words = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\b(ltd|limited|inc|llc|gmbh|sarl|sas|sa|srl|bv|ag|co|corp|company|pty|pvt|plc|kg)\b\.?/g, " ").replace(/[^\p{L}\p{N}]/gu, "");

export function customerByAddress(settings: Settings, address: string): CustomerSettings | undefined {
  const full = address.trim().toLowerCase(), domain = full.split("@")[1];
  if (!domain) return undefined;
  return settings.customers.find((c) => c.emails.some((e) => { const known = e.trim().toLowerCase().replace(/^@/, ""); return known.includes("@") ? known === full : known === domain; }));
}
export function customerByName(settings: Settings, ...names: string[]): CustomerSettings | undefined {
  const given = names.map(words).filter((n) => n.length > 2);
  return settings.customers.find((c) => [c.name, ...c.also_known_as].some((n) => given.includes(words(n))));
}
