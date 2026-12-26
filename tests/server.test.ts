import assert from "node:assert/strict";
import { request } from "node:http";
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
  for (const path of ["/", "/?key=wrong", "/app.js", "/theme.css", "/fonts/archivo-latin.woff2", "/api/requests", `/api/requests/${id}/pdf`]) assert.equal((await fetch(base + path, { redirect: "manual" })).status, 401, path);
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

test("the page brings its own look, fonts included, and loads nothing from elsewhere", async () => {
  const { base, headers } = await open();
  const page = await fetch(`${base}/`, { headers });
  assert.match(page.headers.get("content-security-policy")!, /default-src 'none';.*font-src 'self'/);
  for (const [path, type] of [["/theme.css", "text/css"], ["/style.css", "text/css"], ["/kit.js", "text/javascript"], ["/app.js", "text/javascript"], ["/fonts/archivo-latin.woff2", "font/woff2"], ["/fonts/archivo-latin-ext.woff2", "font/woff2"]] as const) {
    const file = await fetch(base + path, { headers });
    assert.equal(file.status, 200, path);
    assert.ok(file.headers.get("content-type")!.startsWith(type), path);
    if (type !== "font/woff2") assert.doesNotMatch(await file.text(), /https?:\/\/(?!www\.w3\.org)/, path);
  }
});
