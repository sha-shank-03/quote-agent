// The review page. It listens on this computer only and needs the key from the link that "review" prints.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import Anthropic from "@anthropic-ai/sdk";
import { ClaudeFailed, notSignedIn, signInHelp, writeReply, type Claude } from "./claude.ts";
import { DeskError, isClean, type Desk, type Item } from "./desk.ts";
import { PdfProblem } from "./pdf.ts";

const page = (name: string) => readFileSync(new URL(`./page/${name}`, import.meta.url));
const SCRIPTS = ["app", "kit", "home", "filter", "story", "beats", "scene/math", "scene/stage", "scene/shapes", "scene/dots", "scene/flat", "scene/field", "scene/button", "vendor/three.module.min", "vendor/RoundedBoxGeometry", "vendor/RoomEnvironment"];
const STYLES = ["theme", "home", "style"], FONTS = ["Outfit-Regular", "Outfit-Bold"];
const files = (names: string[], ending: string, type: string): [string, [string, string]][] => names.map((name) => [`/${name}${ending}`, [`${name}${ending}`, type]]);
/** Everything the page may ask for, by name, so no other file can be reached. */
const STATIC: Record<string, [string, string]> = {
  "/": ["index.html", "text/html; charset=utf-8"],
  ...Object.fromEntries([...files(SCRIPTS, ".js", "text/javascript; charset=utf-8"), ...files(STYLES, ".css", "text/css; charset=utf-8"), ...files(FONTS.map((name) => `fonts/${name}`), ".ttf", "font/ttf")]),
};
const SAFE = {
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; frame-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'",
  "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cache-control": "no-store",
};
const MAX_BODY = 1024 * 1024;

const short = (i: Item) => ({
  id: i.id, name: i.name, status: i.status, review_hash: i.review_hash, clean: isClean(i), number: i.number, who: i.quote.customer.company || i.quote.customer.name || i.quote.customer.email || i.name, subject: i.opened.subject, received: i.received,
  currency: i.quote.currency, total: i.quote.total, priced: i.quote.lines.filter((l) => l.state === "priced").length, items: i.quote.lines.length, questions: i.quote.questions.length,
  stops: i.quote.findings.filter((f) => f.level === "stop").length, checks: i.quote.findings.filter((f) => f.level === "check").length, first: i.quote.findings[0]?.title ?? "",
});

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!req.headers["content-type"]?.startsWith("application/json")) throw new DeskError("Send JSON.");
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    size += (part as Buffer).length;
    if (size > MAX_BODY) throw new DeskError("That is too large.");
    parts.push(part as Buffer);
  }
  const value: unknown = JSON.parse(Buffer.concat(parts).toString("utf8") || "{}");
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new DeskError("Send a JSON object.");
  return value as Record<string, unknown>;
}
const text = (value: unknown) => (typeof value === "string" ? value : "");
const fileName = (name: string) => `filename="${name.normalize("NFKD").replace(/[^\x20-\x7e]|["\\]/g, "")}"; filename*=UTF-8''${encodeURIComponent(name)}`;

export function startServer(desk: Desk, options: { port?: number; key?: string; claude?: () => Claude } = {}): Promise<{ url: string; server: Server }> {
  const key = options.key ?? randomBytes(24).toString("base64url");
  const allowed = (given: string) => { const a = Buffer.from(given), b = Buffer.from(key); return a.length === b.length && timingSafeEqual(a, b); };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const port = (server.address() as { port: number }).port;
    const send = (status: number, value: unknown) => { res.writeHead(status, { ...SAFE, "content-type": "application/json; charset=utf-8" }); res.end(JSON.stringify(value)); };
    const sendFile = (type: string, bytes: Uint8Array, disposition: string) => { res.writeHead(200, { ...SAFE, "content-security-policy": "default-src 'none'; frame-ancestors 'self'; style-src 'unsafe-inline'; img-src 'self'", "content-type": type, "content-disposition": disposition }); res.end(bytes); };
    // Refuses requests that reach this computer through another site's name.
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host ?? "")) return send(403, { error: "Open the link that was printed in your terminal." });
    const url = new URL(req.url ?? "/", `http://${req.headers.host}`), path = url.pathname, given = url.searchParams.get("key");
    if (path === "/" && given && allowed(given)) { res.writeHead(303, { ...SAFE, location: "/", "set-cookie": `quotes_${port}=${key}; HttpOnly; SameSite=Strict; Path=/` }); return res.end(); }
    const cookie = (req.headers.cookie ?? "").split(/;\s*/).find((c) => c.startsWith(`quotes_${port}=`))?.slice(`quotes_${port}=`.length) ?? "";
    if (!allowed(cookie)) return send(401, { error: "Open the link that was printed in your terminal." });
    if (req.method === "POST" && req.headers.origin !== `http://${req.headers.host}`) return send(403, { error: "This request came from another site." });

    const asset = req.method === "GET" ? STATIC[path] : undefined;
    if (asset) { res.writeHead(200, { ...SAFE, "content-type": asset[1] }); return res.end(page(asset[0])); }

    const full = (item: Item) => ({ ...item, clean: isClean(item), log: desk.log(item.id), can_write: Boolean(options.claude) });
    if (req.method === "GET" && path === "/api/requests") {
      const items = desk.items(), settings = desk.settings;
      return send(200, { business: settings.business.name, currency: settings.currency, summary: desk.summary(items), requests: items.map(short), customers: settings.customers.map((c) => c.name), products: desk.products.map(({ code, name, unit, price }) => ({ code, name, unit, price })) });
    }
    const match = /^\/api\/requests\/(\d+)(?:\/(\w+)(?:\/(\d+))?)?$/.exec(path);
    if (match) {
      const id = Number(match[1]), action = match[2];
      if (req.method === "GET") {
        if (!action) return send(200, full(desk.item(id)));
        if (action === "part") {
          const part = (await desk.parts(id))[Number(match[3])];
          if (!part || part.problem || part.type === "text/plain") return send(404, { error: "Not found." });
          return sendFile(part.type, part.bytes, "inline");
        }
        if (action === "pdf") return sendFile("application/pdf", await desk.pdf(id), `inline; ${fileName(`${desk.item(id).number ?? "draft"}.pdf`)}`);
        if (action === "mail") { const mail = desk.mail(id); return sendFile("message/rfc822", mail.bytes, `attachment; ${fileName(mail.name)}`); }
      }
      if (req.method === "POST") {
        const data = await body(req), person = text(data.person), review_hash = text(data.review_hash), reason = text(data.reason);
        if (action === "choose") return send(200, full(desk.choose(id, data.choices, review_hash, person)));
        if (action === "message") return send(200, full(desk.saveMessage(id, { subject: text(data.subject), body: text(data.body) }, person, { person: true, review_hash })));
        if (action === "approve") return send(200, full(await desk.approve(id, { review_hash, person, reason })));
        if (action === "decline") return send(200, full(desk.decline(id, { review_hash, person, reason })));
        if (action === "reopen") return send(200, full(desk.reopen(id, person)));
        if (action === "write") {
          if (!options.claude) throw new DeskError("Claude isn't set up here. Use the ready-made reply.");
          return send(200, full(await writeReply(desk, options.claude(), id)));
        }
      }
    }
    return send(404, { error: "Not found." });
  };

  const server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      const problem = /^(The price list|settings\.json|There are two price lists)/.test((error as Error).message);
      const expected = problem || notSignedIn(error) || [DeskError, PdfProblem, ClaudeFailed, SyntaxError, Anthropic.APIError].some((kind) => error instanceof kind);
      if (!expected) console.error(error);
      const message = notSignedIn(error) ? signInHelp(error) : error instanceof SyntaxError ? "That wasn't valid JSON." : expected ? (error as Error).message : "Something went wrong. The details are in the terminal.";
      if (!res.headersSent) res.writeHead(expected ? 409 : 500, { ...SAFE, "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: message }));
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 4646, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}/?key=${key}`, server }));
  });
}
