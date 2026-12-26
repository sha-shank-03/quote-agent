// Builds the reply as an .eml file with the PDF attached. Mail programs open it; nothing is sent from here.
import { randomBytes } from "node:crypto";

const wrap = (text: string) => text.match(/.{1,76}/g)?.join("\r\n") ?? "";
const base64 = (data: string | Uint8Array) => wrap(Buffer.from(data as Uint8Array).toString("base64"));
const line = (text: string) => text.replace(/[\r\n\u0000-\u001f\u007f]+/g, " ").trim();

/** A header value. Anything outside plain ASCII is encoded in pieces no longer than the standard allows. */
export function headerText(text: string): string {
  const clean = line(text);
  if (/^[\x20-\x7e]*$/.test(clean) && !clean.includes("=?")) return clean;
  const pieces: string[] = [];
  let piece = "";
  for (const c of clean) { if (Buffer.byteLength(piece + c) > 42) { pieces.push(piece); piece = ""; } piece += c; }
  return [...pieces, piece].map((p) => `=?UTF-8?B?${Buffer.from(p).toString("base64")}?=`).join("\r\n ");
}
const isAddress = (text: string) => /^[^\s<>,;:"@]+@[^\s<>,;:"@]+$/.test(text);
const mailbox = (name: string, address: string) => (name && isAddress(address) ? `${/^[\x20-\x7e]*$/.test(name) ? `"${line(name).replace(/["\\]/g, "")}"` : headerText(name)} <${address}>` : isAddress(address) ? address : "");

export type Outgoing = {
  from: { name: string; address: string }; to: { name: string; address: string }; subject: string; body: string; date: Date;
  reply_to_id?: string; draft?: boolean; html?: string; message_id?: string; reply_to?: string;
  files?: { name: string; type: string; bytes: Uint8Array; inline?: boolean }[];
};

export function buildMail(mail: Outgoing): string {
  const edge = `=_${randomBytes(12).toString("hex")}`;
  const headers = [
    mailbox(mail.from.name, mail.from.address) && `From: ${mailbox(mail.from.name, mail.from.address)}`,
    mailbox(mail.to.name, mail.to.address) && `To: ${mailbox(mail.to.name, mail.to.address)}`,
    mail.reply_to && isAddress(mail.reply_to) && `Reply-To: ${mail.reply_to}`,
    `Subject: ${headerText(mail.subject)}`, `Date: ${mail.date.toUTCString().replace("GMT", "+0000")}`,
    mail.message_id && `Message-ID: ${mail.message_id}`,
    mail.reply_to_id && `In-Reply-To: ${mail.reply_to_id}`, mail.reply_to_id && `References: ${mail.reply_to_id}`,
    mail.draft && "X-Unsent: 1", "MIME-Version: 1.0", `Content-Type: multipart/mixed; boundary="${edge}"`,
  ].filter(Boolean);
  const text = (type: string, body: string) => `Content-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${base64(body)}`;
  const parts = [
    mail.html !== undefined ? text("text/html", mail.html) : text("text/plain", mail.body.replace(/\r?\n/g, "\r\n")),
    ...(mail.files ?? []).map((f) => {
      const name = line(f.name).replace(/["\\]/g, "");
      const ascii = name.normalize("NFKD").replace(/[^\x20-\x7e]/g, "") || "file";
      return `Content-Type: ${f.type}; name="${ascii}"\r\nContent-Disposition: ${f.inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}\r\nContent-Transfer-Encoding: base64\r\n\r\n${base64(f.bytes)}`;
    }),
  ];
  return `${headers.join("\r\n")}\r\n\r\n${parts.map((p) => `--${edge}\r\n${p}\r\n`).join("")}--${edge}--\r\n`;
}
