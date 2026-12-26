// Makes the sample requests. Only for changing the samples. It needs two things that aren't installed with the agent:
// npm install --no-save playwright @fontsource/kalam && npx playwright install chromium
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildMail } from "../src/mail.ts";
import { workbook, wordFile } from "./office.ts";
import { SAMPLES, type Sample } from "./samples.ts";

const need = createRequire(import.meta.url);
const { chromium } = need("playwright") as { chromium: { launch(): Promise<any> } };
const hand = readFileSync(need.resolve("@fontsource/kalam/files/kalam-latin-400-normal.woff2")).toString("base64");
const out = fileURLToPath(new URL("../samples", import.meta.url));
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const GRAIN = '<svg class="grain" width="100%" height="100%"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="3"/><feColorMatrix type="saturate" values="0"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>';

const NOTE = `<style>@font-face{font-family:Hand;src:url(data:font/woff2;base64,${hand})}
  *{box-sizing:border-box;margin:0} body{width:900px;height:1100px;overflow:hidden;background:radial-gradient(circle at 30% 20%,#8a7560,#51402f)}
  .page{position:absolute;left:90px;top:70px;width:700px;height:930px;padding:70px 50px 0 90px;transform:rotate(-2.2deg) perspective(1500px) rotateX(6deg);box-shadow:0 18px 44px #0009;color:#1d2c63;font:36px/60px Hand;background:repeating-linear-gradient(#0000 0 58px,#9db4d066 58px 60px),linear-gradient(115deg,#fffdf4,#ece6d6 60%,#cfc7b6)}
  .page:before{content:"";position:absolute;left:66px;top:0;bottom:0;border-left:2px solid #d9889066} p{position:relative} .n{position:absolute;right:40px}
  .stain{position:absolute;right:24px;top:-20px;width:120px;height:112px;border-radius:50%;background:radial-gradient(ellipse,#4a2a12 0 55%,#3a1f0c 62%,#6b4122e6 74%,#6b412200 82%)}
  .grain{position:fixed;inset:0;opacity:.2;mix-blend-mode:multiply}.shade{position:fixed;inset:0;background:linear-gradient(70deg,#0000 55%,#0005)}</style>
  <div class="page"><p>Stock room, we need</p><p>&nbsp;</p><p>Black markers <span class="n">24</span></p><p>Bubble wrap, BIG bubbles <span class="n">4 rolls</span></p><p>Zip bags 6x8 thin ones</p><p>(2 mil) <span class="n">2 cases</span></p><p>FRAGILE tape <span class="n">30 rolls</span><span class="stain" style="right:110px"></span></p></div>${GRAIN}<div class="shade"></div>`;

const FORM = (() => {
  const rows = [["1", "LB-46F", "Thermal labels 4 x 6 fanfold", "4", "stacks"], ["2", "SW-18C", "Stretch wrap clear 18 in", "8", "rolls"], ["3", "TPC2", "Clear packing tape 2 in", "40", "rolls"], ["4", "SP-12", "Poly strapping 1/2 in", "5", "coils"]];
  return `<style>*{box-sizing:border-box;margin:0}body{font:13px/1.55 "DejaVu Sans",sans-serif;color:#1c2430;padding:18mm}h1{font-size:24px;font-weight:600}.top{display:flex;justify-content:space-between;border-bottom:2px solid #1c2430;padding-bottom:6mm;margin-bottom:7mm}
  .meta{display:grid;grid-template-columns:1fr 1fr;gap:3mm 12mm;margin-bottom:9mm}.meta b{display:block;font-size:11px;color:#5a6472;font-weight:400}table{width:100%;border-collapse:collapse;margin-bottom:9mm}th,td{border:1px solid #9aa3ad;padding:7px 9px;text-align:left}th{background:#eef1f4;font-weight:600}</style>
  <div class="top"><div><b style="font-size:17px">Northgate Fulfillment LLC</b><br>2200 Commerce Way, Tacoma, WA 98421</div><h1>Request for quotation</h1></div>
  <div class="meta"><div><b>RFQ number</b>RFQ-55012</div><div><b>Delivery needed by</b>January 8, 2027</div><div><b>Contact</b>Alan Reyes, a.reyes@northgatefulfillment.example, +1 555 010 7781</div><div><b>Ship to</b>2200 Commerce Way, Tacoma, WA 98421</div></div>
  <table><tr><th>Line</th><th>Your part no.</th><th>Description</th><th>Qty</th><th>UoM</th></tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</table>
  <p>Please quote unit prices in US dollars. Quotes are accepted by email only.</p>`;
})();

const FAX = `<style>*{box-sizing:border-box;margin:0}body{width:850px;height:1100px;background:#f4f3ef;overflow:hidden}.page{padding:90px;transform:rotate(1.6deg);font:21px/1.7 "DejaVu Sans Mono",monospace;color:#262626}h1{font-size:27px;margin-bottom:26px}.grain{position:fixed;inset:0;opacity:.42;mix-blend-mode:multiply}.fold{position:fixed;left:0;right:0;top:548px;height:3px;background:#0002}</style>
  <div class="page"><h1>WHITCOMBE STONE &amp; TILE</h1><p>To: Brightwater Packing<br>Re: price wanted</p><br><p>Please send us your price for:</p><br><p>60 wooden pallets 48 x 40<br>300 corner protectors 2 x 2 x 48</p><br><p>Reply to yard@whitcombestone.example<br>or call 555 010 3390</p><br><p>H. Whitcombe</p></div><div class="fold"></div>${GRAIN}`;

const browser = await chromium.launch();
const TYPES = { xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", photo: "image/jpeg", form: "application/pdf", scan: "application/pdf" };
async function make(kind: NonNullable<Sample["file"]>["kind"]): Promise<Uint8Array> {
  if (kind === "xlsx") return workbook([
    ["Coastline Outdoor Co", null, null, null], ["RFQ", "CO-1187", null, null], ["Needed by", new Date("2027-01-15T00:00:00Z"), null, null], [null], ["No.", "Item", "Qty", "Unit"],
    ...([["Carton 8x6x4 in", 1000, "pcs"], ["Carton 12x10x9 in", 500, "pcs"], ["Carton 24x18x18 in", 150, "pcs"], ['Tape brown 2"', 144, "rolls"], ['Tape gun, 2"', 10, "pcs"], ["Bubble wrap small bubble (3/16)", 12, "rolls"], ["Kraft void fill paper", 10, "rolls"], ["Padded mailer #2", 1000, "pcs"], ["Courier bag white 14.5x19", 5000, "pcs"], ["Safety knife", 12, "pcs"], ["Spare blades for safety knife", 10, "packs"], ["Mailing tube 3x24 w/ caps", 240, "pcs"]] as [string, number, string][]).map((r, i) => [i + 1, ...r]),
  ], "Order list");
  if (kind === "docx") return wordFile(["Millbrook Community Pantry", "For our cold boxes we need:", [["Item", "How many"], ["Gel ice packs, 32 oz", "108"], ["Insulated liners for 12 x 10 x 9 boxes", "50"]]]);
  const page = await browser.newPage({ viewport: kind === "photo" ? { width: 900, height: 1100 } : { width: 850, height: 1100 }, deviceScaleFactor: 1.3 });
  try {
    await page.setContent(`<!doctype html><meta charset="utf-8">${kind === "photo" ? NOTE : kind === "scan" ? FAX : FORM}`);
    await page.evaluate("document.fonts.ready");
    if (kind === "photo") return await page.screenshot({ type: "jpeg", quality: 64 });
    if (kind === "form") return await page.pdf({ format: "Letter", printBackground: true });
    const shot = (await page.screenshot({ type: "jpeg", quality: 55 })) as Buffer;
    await page.setContent(`<style>@page{margin:0}*{margin:0}img{width:100%;display:block}</style><img src="data:image/jpeg;base64,${shot.toString("base64")}">`);
    return await page.pdf({ width: "8.5in", height: "11in", printBackground: true });
  } finally { await page.close(); }
}

for (const folder of ["requests", "truth"]) { rmSync(join(out, folder), { recursive: true, force: true }); mkdirSync(join(out, folder), { recursive: true }); }
for (const sample of SAMPLES) {
  const { name, mail, file, folder } = sample, bytes = file ? await make(file.kind) : null, home = join(out, "requests");
  if (mail) {
    const eml = buildMail({
      from: { name: mail.from[0], address: mail.from[1] }, to: { name: "Brightwater Packing Supply", address: "sales@brightwaterpacking.example" }, subject: mail.subject, body: mail.body, date: new Date(mail.date),
      message_id: `<${name.slice(0, 2)}.sample@${mail.from[1].split("@")[1]}>`, ...(mail.reply_to ? { reply_to: mail.reply_to } : {}), ...(mail.html ? { html: mail.html } : {}),
      files: file && bytes && !folder ? [{ name: file.name, type: TYPES[file.kind], bytes }] : [],
    });
    if (folder) { mkdirSync(join(home, name)); writeFileSync(join(home, name, "email.eml"), eml); writeFileSync(join(home, name, file!.name), bytes!); } else writeFileSync(join(home, name), eml);
  } else writeFileSync(join(home, name), bytes!);
  writeFileSync(join(out, "truth", `${name}.json`), `${JSON.stringify({ about: sample.about, expect: sample.expect, optional: sample.optional ?? [], priced: sample.priced, total: sample.total, reading: sample.reading }, null, 1)}\n`);
}
await browser.close();
console.log(`Made ${SAMPLES.length} requests.`);
