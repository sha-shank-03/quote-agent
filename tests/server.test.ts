import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { request } from "node:http";
import { extname } from "node:path";
import { after, test } from "node:test";
import { startServer } from "../src/server.ts";
import { add, change, newDesk, reading } from "./helpers.ts";

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

async function open(r = reading()) {
  const desk = newDesk(), id = await add(desk, r);
  const { url, server } = await startServer(desk, { port: 0 });
  servers.push(server);
  const base = new URL(url).origin, cookie = (await fetch(url, { redirect: "manual" })).headers.get("set-cookie")!;
  const headers = { cookie: cookie.split(";")[0]!, origin: base, "content-type": "application/json" };
  const post = (path: string, data: unknown, more: Record<string, string> = {}) => fetch(base + path, { method: "POST", headers: { ...headers, ...more }, body: JSON.stringify(data) });
  return { desk, id, base, cookie, headers, post };
}

test("nothing is shown without the key", async () => {
  const { base, cookie, id } = await open();
  for (const path of ["/", "/?key=wrong", "/app.js", "/theme.css", "/vendor/three.module.min.js", "/api/requests", `/api/requests/${id}/pdf`]) assert.equal((await fetch(base + path, { redirect: "manual" })).status, 401, path);
  assert.match(cookie, /HttpOnly; SameSite=Strict/);
});
test("other sites and other host names are refused", async () => {
  const { base, headers, post, id } = await open();
  assert.equal((await post(`/api/requests/${id}/approve`, {}, { origin: "https://evil.example" })).status, 403);
  const status = await new Promise((resolve) => { const u = new URL(base); request({ host: u.hostname, port: u.port, path: "/api/requests", headers: { ...headers, host: "evil.example" } }, (r) => { r.resume(); resolve(r.statusCode); }).end(); });
  assert.equal(status, 403);
});
test("change, approve and download through the page", async () => {
  const { base, headers, post, id } = await open();
  const get = async (path: string) => fetch(base + path, { headers });
  const item = await (await get(`/api/requests/${id}`)).json() as { review_hash: string };
  assert.equal((await post(`/api/requests/${id}/approve`, { review_hash: "old", person: "Asha" })).status, 409);
  const changed = await (await post(`/api/requests/${id}/choose`, { review_hash: item.review_hash, person: "Asha", choices: { lines: [change("1", { code: "GLV-M", quantity: "30" })] } })).json() as { review_hash: string; quote: { goods: string } };
  assert.equal(changed.quote.goods, "210");
  const { requests } = await (await get("/api/requests")).json() as { requests: { review_hash: string }[] };
  assert.equal(requests[0]!.review_hash, changed.review_hash, "the list tells the page that a quote changed, even when its total did not");
  assert.equal((await get(`/api/requests/${id}/mail`)).status, 409);
  assert.equal((await post(`/api/requests/${id}/approve`, { review_hash: changed.review_hash, person: "Asha" })).status, 200);
  const pdf = await get(`/api/requests/${id}/pdf`), mail = await get(`/api/requests/${id}/mail`);
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
  assert.match(mail.headers.get("content-disposition")!, /attachment; filename="Q-1001 Sam Lee\.eml"/);
});
test("bad requests get a plain answer", async () => {
  const { base, headers, post, id } = await open();
  assert.equal((await fetch(`${base}/api/requests/999`, { headers })).status, 409);
  assert.equal((await fetch(`${base}/../settings.json`, { headers })).status, 404);
  assert.equal((await post(`/api/requests/${id}/write`, { person: "Asha" })).status, 409);
  assert.equal((await fetch(`${base}/api/requests/${id}/approve`, { method: "POST", headers: { ...headers, "content-type": "text/plain" }, body: "{}" })).status, 409);
});

/** Every file the page asks for, starting at "/": links and pictures, styles, fonts and scripts. `late` holds the ones a script loads only when it needs them. */
async function crawl(get: (path: string) => Promise<Response>) {
  const seen = new Map<string, { type: string; text: string }>(), late = new Set<string>(), queue = ["/"];
  for (let path = queue.shift(); path; path = queue.shift()) {
    if (seen.has(path)) continue;
    const answer = await get(path), type = (answer.headers.get("content-type") ?? "").split(";")[0]!;
    assert.equal(answer.status, 200, path);
    const text = type.startsWith("text/") ? await answer.text() : "";
    seen.set(path, { type, text });
    if (path.startsWith("/vendor/three")) continue; // It is one large file that asks for nothing.
    const here = `http://page${path}`, found = (pattern: RegExp) => [...text.matchAll(pattern)].map((m) => new URL(m[1]!, here)).filter((u) => u.host === "page").map((u) => u.pathname);
    const lateHere = found(/import\("([^"]+)"\)/g);
    lateHere.forEach((p) => late.add(p));
    queue.push(...lateHere, ...(type === "text/html" ? found(/(?:href|src)="([^"#][^"]*)"/g) : type === "text/css" ? found(/url\("([^"]+)"\)/g) : found(/(?:from |import )["']([^"']+)["']/g)));
  }
  return { seen, late };
}

test("the page brings everything it asks for, each file with its own type, and nothing comes from elsewhere", async () => {
  const { base, headers } = await open();
  const { seen } = await crawl((path) => fetch(base + path, { headers }));
  assert.equal((await fetch(`${base}/`, { headers })).headers.get("content-security-policy"), "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; frame-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'");
  const types: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".ttf": "font/ttf" };
  for (const [path, { type, text }] of seen) {
    if (path !== "/") assert.equal(type, types[extname(path)], path);
    if (!path.startsWith("/vendor/")) assert.doesNotMatch(text, /https?:\/\/(?!www\.w3\.org)/, path);
    assert.equal((await fetch(base + path)).status, 401, path);
  }
  const folder = new URL("../src/page/", import.meta.url), files = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((name) => extname(name) in types).map((name) => `/${name.replaceAll("\\", "/")}`);
  assert.deepEqual(files.filter((name) => !seen.has(name)), [], "a file that nothing asks for");
});

test("the 3D library waits until a scene asks for it, so reviewing starts fast", async () => {
  const { base, headers } = await open();
  const { seen, late } = await crawl((path) => fetch(base + path, { headers }));
  assert.ok(late.size > 0);
  const three = [...seen].filter(([path, { text }]) => path.startsWith("/scene/") && /from "[^"]*vendor/.test(text)).map(([path]) => path);
  assert.ok(three.length > 0);
  for (const [path, { text }] of seen) if (!path.startsWith("/scene/") && !path.startsWith("/vendor/")) for (const name of three) assert.doesNotMatch(text, new RegExp(`from "[^"]*${name}"`), path);
});
