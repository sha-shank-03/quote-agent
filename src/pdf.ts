// The quote as a PDF, ready to attach.
import { createRequire } from "node:module";
import PDFDocument from "pdfkit";
import { dec, money } from "./money.ts";
import { quantityText, type Quote } from "./quote.ts";
import type { Settings } from "./settings.ts";

const require = createRequire(import.meta.url);
const FONT = require.resolve("@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf");
const BOLD = require.resolve("@expo-google-fonts/noto-sans/600SemiBold/NotoSans_600SemiBold.ttf");

const WORDS = {
  en: { quote: "Quote", draft: "Draft", for: "For", date: "Date", until: "Valid until", yours: "Your reference", item: "Item", qty: "Quantity", price: "Price", amount: "Amount", goods: "Goods", delivery: "Delivery", free: "Free", total: "Total", not_included: "Delivery is not included.", still: "Not priced yet", terms: "Payment", per: "per", tax_id: "Tax number", page: "Page" },
  de: { quote: "Angebot", draft: "Entwurf", for: "Für", date: "Datum", until: "Gültig bis", yours: "Ihre Referenz", item: "Artikel", qty: "Menge", price: "Preis", amount: "Betrag", goods: "Waren", delivery: "Lieferung", free: "Kostenlos", total: "Gesamt", not_included: "Die Lieferung ist nicht enthalten.", still: "Noch ohne Preis", terms: "Zahlung", per: "pro", tax_id: "Steuernummer", page: "Seite" },
  fr: { quote: "Devis", draft: "Brouillon", for: "Pour", date: "Date", until: "Valable jusqu'au", yours: "Votre référence", item: "Article", qty: "Quantité", price: "Prix", amount: "Montant", goods: "Marchandises", delivery: "Livraison", free: "Offerte", total: "Total", not_included: "La livraison n'est pas comprise.", still: "Pas encore chiffré", terms: "Paiement", per: "par", tax_id: "Numéro fiscal", page: "Page" },
  es: { quote: "Presupuesto", draft: "Borrador", for: "Para", date: "Fecha", until: "Válido hasta", yours: "Su referencia", item: "Artículo", qty: "Cantidad", price: "Precio", amount: "Importe", goods: "Mercancía", delivery: "Envío", free: "Gratis", total: "Total", not_included: "El envío no está incluido.", still: "Sin precio todavía", terms: "Pago", per: "por", tax_id: "Número fiscal", page: "Página" },
};
export class PdfProblem extends Error { override name = "PdfProblem"; }

export async function quotePdf(quote: Quote, about: { number: string | null; date: string; reference: string }, settings: Settings): Promise<Buffer> {
  const w = WORDS[settings.quote.language], b = settings.business;
  const doc = new PDFDocument({ size: ["USD", "CAD", "MXN"].includes(quote.currency) ? "LETTER" : "A4", margin: 50, bufferPages: true, info: { Title: `${w.quote} ${about.number ?? w.draft}`, Author: b.name } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((resolve, reject) => { doc.on("end", resolve); doc.on("error", reject); });
  try {
    doc.registerFont("body", settings.quote.font || FONT);
    doc.registerFont("bold", settings.quote.font || BOLD);
    doc.font("bold").font("body");
  } catch (error) { throw new PdfProblem(`The font in settings.json can't be used: ${(error as Error).message}`); }

  // A box instead of a letter would go out to a customer, so writing the font can't show stops the PDF.
  const face = (doc as unknown as { _font: { font: { hasGlyphForCodePoint(code: number): boolean } } })._font.font;
  const missing = new Set<string>();
  const t = (text: string) => { for (const c of text.normalize("NFC")) if (!/\s/.test(c) && !face.hasGlyphForCodePoint(c.codePointAt(0)!)) missing.add(c); return text.normalize("NFC"); };

  const left = 50, right = doc.page.width - 50, width = right - left, bottom = () => doc.page.height - 70;
  const cash = (amount: string) => money(dec(amount)!, quote.currency);
  const bare = (amount: string) => cash(amount).slice(quote.currency.length + 1);
  const ink = "#15222c", soft = "#52626e", rule = "#cfd8dd";
  const space = (height: number) => { if (doc.y + height > bottom()) { doc.addPage(); return true; } return false; };

  doc.fillColor(ink).font("bold").fontSize(17).text(t(b.name), left, 50, { width: width * 0.6 });
  doc.font("body").fontSize(9).fillColor(soft).text(t([b.address, [b.email, b.phone].filter(Boolean).join("  ·  "), b.tax_id && `${w.tax_id}: ${b.tax_id}`].filter(Boolean).join("\n")), { width: width * 0.6 });
  const under = doc.y;
  doc.font("bold").fontSize(17).fillColor(ink).text(t(w.quote), left + width * 0.6, 50, { width: width * 0.4, align: "right" });
  doc.font("body").fontSize(11).text(t(about.number ?? w.draft), { width: width * 0.4, align: "right" });
  doc.y = Math.max(under, doc.y) + 24;

  const top = doc.y;
  const who = [quote.customer.company, quote.customer.name, quote.customer.address, quote.customer.email].filter((v, i, all) => v && all.indexOf(v) === i);
  doc.fontSize(9).fillColor(soft).text(t(w.for), left, top);
  doc.fontSize(10).fillColor(ink).text(t(who.join("\n")), left, top + 14, { width: width * 0.5 });
  const afterWho = doc.y;
  let y = top;
  for (const [label, value] of [[w.date, about.date], [w.until, quote.valid_until], [w.yours, about.reference]] as const) {
    if (!value) continue;
    doc.fontSize(9).fillColor(soft).text(t(label), left + width * 0.55, y, { width: width * 0.22 });
    doc.fontSize(10).fillColor(ink).text(t(value), left + width * 0.77, y - 1, { width: width * 0.23, align: "right" });
    y = doc.y + 4;
  }
  doc.y = Math.max(afterWho, y) + 22;

  const cols = [left, left + width * 0.46, left + width * 0.66, left + width * 0.84] as const;
  const wide = [width * 0.44, width * 0.18, width * 0.16, width * 0.16] as const;
  const head = () => {
    const at = doc.y;
    [w.item, w.qty, w.price, `${w.amount} (${quote.currency})`].forEach((title, i) => doc.fontSize(9).fillColor(soft).text(t(title), cols[i]!, at, { width: wide[i]!, align: i ? "right" : "left" }));
    doc.y = at + 15;
    doc.moveTo(left, doc.y).lineTo(right, doc.y).lineWidth(0.7).strokeColor(ink).stroke();
    doc.y += 7;
  };
  const priced = quote.lines.filter((l) => l.state === "priced");
  const totals = (1 + Number(Boolean(quote.delivery)) + quote.taxes.length) * 17 + 44;
  // Short terms and notes sit to the left of the total, so they don't need a page of their own.
  const last = [...(priced.length && !quote.delivery ? [w.not_included] : []), ...settings.quote.notes];
  const aside = { width: width * 0.4 };
  const asideHeight = (quote.payment_terms ? doc.font("body").fontSize(9).heightOfString(t(w.terms), aside) + doc.fontSize(10).heightOfString(t(quote.payment_terms), aside) + 10 : 0)
    + last.reduce((sum, note) => sum + doc.fontSize(9).heightOfString(t(note), aside) + 1, 0);
  const beside = priced.length > 0 && asideHeight <= totals;
  if (priced.length) head();
  for (const line of priced) {
    const small = [line.code, line.how].filter(Boolean).join("  ·  ");
    const height = doc.font("body").fontSize(10).heightOfString(t(line.name), { width: wide[0] }) + (small ? doc.fontSize(8.5).heightOfString(t(small), { width: wide[0] }) : 0);
    // The last item stays on the same page as the total.
    if (space(height + 14 + (line === priced.at(-1) ? totals : 0))) head();
    const at = doc.y;
    doc.fontSize(10).fillColor(ink).text(line.name, cols[0], at, { width: wide[0] });
    if (small) doc.fontSize(8.5).fillColor(soft).text(small, cols[0], doc.y, { width: wide[0] });
    const low = doc.y;
    doc.fontSize(10).fillColor(ink).text(t(quantityText(line)), cols[1], at, { width: wide[1], align: "right" });
    const lowest = Math.max(low, doc.y);
    doc.text(bare(line.price), cols[2], at, { width: wide[2], align: "right" }).text(bare(line.amount), cols[3], at, { width: wide[3], align: "right" });
    doc.y = lowest + 3;
    doc.moveTo(left, doc.y).lineTo(right, doc.y).lineWidth(0.5).strokeColor(rule).stroke();
    doc.y += 5;
  }

  if (priced.length) {
    const sums: [string, string][] = [[w.goods, bare(quote.goods)]];
    if (quote.delivery) sums.push([w.delivery, quote.delivery.amount === "0" ? w.free : bare(quote.delivery.amount)]);
    for (const tax of quote.taxes) sums.push([quote.taxes.length > 1 ? `${tax.name} ${tax.rate}% (${bare(tax.taxable)})` : `${tax.name} ${tax.rate}%`, bare(tax.amount)]);
    doc.y += 4;
    const top = doc.y;
    if (beside) {
      if (quote.payment_terms) {
        doc.fontSize(9).fillColor(soft).text(t(w.terms), left, top, aside);
        doc.fontSize(10).fillColor(ink).text(t(quote.payment_terms), left, doc.y + 1, aside);
        doc.y += 9;
      }
      for (const note of last) doc.fontSize(9).fillColor(soft).text(t(note), left, doc.y + 1, aside);
    }
    const under = doc.y;
    doc.y = top;
    for (const [label, value] of sums) {
      const at = doc.y;
      doc.fontSize(10).fillColor(soft).text(t(label), left + width * 0.45, at, { width: width * 0.33, align: "right" });
      doc.fillColor(ink).text(t(value), cols[3], at, { width: wide[3], align: "right" });
      doc.y = at + 17;
    }
    const at = doc.y + 3;
    doc.font("bold").fontSize(13).fillColor(ink).text(t(w.total), left + width * 0.3, at, { width: width * 0.36, align: "right" }).text(cash(quote.total), left + width * 0.68, at, { width: width * 0.32, align: "right" });
    doc.font("body");
    doc.y = Math.max(at + 34, under + 10);
  }

  const notes = (title: string, list: string[]) => {
    if (!list.length) return;
    space(40);
    doc.fontSize(9).fillColor(soft).text(t(title), left, doc.y, { width });
    for (const item of list) { space(16); doc.fontSize(10).fillColor(ink).text(t(item), left, doc.y + 1, { width }); }
    doc.y += 10;
  };
  notes(w.still, quote.lines.filter((l) => l.state === "open").map((l) => l.asked || l.name));
  if (quote.payment_terms && !beside) notes(w.terms, [quote.payment_terms]);
  if (!beside) for (const note of last) { space(16); doc.fontSize(9).fillColor(soft).text(t(note), left, doc.y + 1, { width }); }

  const pages = doc.bufferedPageRange();
  if (pages.count > 1) for (let i = 0; i < pages.count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0;
    doc.fontSize(8.5).fillColor(soft).text(`${w.page} ${i + 1} / ${pages.count}`, left, doc.page.height - 40, { width, align: "right", lineBreak: false });
  }
  if (missing.size) { doc.end(); await done; throw new PdfProblem(`The PDF's font can't show ${[...missing].slice(0, 8).join(" ")}. Put a font that can in settings.json, under quote.font.`); }
  doc.end();
  await done;
  return Buffer.concat(chunks);
}
