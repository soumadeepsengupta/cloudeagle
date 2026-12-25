/**
 * Every way a run is known to go wrong, driven through the real server.
 *
 * The provider is a script, so each failure happens on demand. What is checked
 * is what a person would SEE: that the run ends, that the sentence names the
 * actual cause, and that it says what to do. A refused key once read "the model
 * is busy", and every test passed.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { fetchDocs, htmlToText, pickPages } from "../builder/docIngest.mjs";
import { pick } from "../builder/models.mjs";
import { parseFiles, readJsonReply } from "../builder/pipeline.mjs";
import { facts } from "../builder/review.mjs";
import { makeSpec } from "../builder/spec.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const cleanup = [];
after(() => cleanup.forEach((f) => { try { f(); } catch { /* already gone */ } }));

export const SPEC = {
  vendor: "AcmeDesk", base_url: "https://api.acmedesk.io/v2",
  auth: { kind: "bearer_token", header: "Authorization", scheme: "Bearer", scopes: ["people.read"] },
  pagination: { kind: "cursor", next_token_path: "next_cursor", token_param: "cursor", size_param: "limit", items_path: "results" },
  rate_limit: { requests: 120, window_seconds: 60, scope: "org", reset_header: "RateLimit-Reset", retry_status: 429 },
  endpoints: [
    { name: "members", path: "/orgs/{org}/members", method: "GET", purpose: "users", required_params: ["org"] },
    { name: "audit", path: "/audit", method: "GET", purpose: "usage", requires_plan: "Enterprise" }],
  open_questions: ["Is the maximum page size 100?"], confidence: 0.9,
};

/** A small connector that is actually correct, so the download can be run. */
const RUN = `const BASE = "https://api.acmedesk.io/v2", MAX_PAGES = 50;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const need = (k) => { const v = process.env[k]; if (!v) { console.error("missing " + k); process.exit(1); } return v; };
async function get(path, params, attempt = 0) {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
  const res = await fetch(url, { headers: { Authorization: "Bearer " + need("ACMEDESK_TOKEN") }, signal: AbortSignal.timeout(10000) });
  if ((res.status === 429 || res.status >= 500) && attempt < 4) { await wait(20); return get(path, params, attempt + 1); } // retry with backoff
  if (res.status === 403) return null;
  if (!res.ok) throw new Error("status " + res.status);
  return res.json();
}
async function all(path) {
  const rows = []; let cursor = "";
  for (let p = 0; p < MAX_PAGES; p++) {
    const page = await get(path, { cursor });
    if (!page) return rows;
    rows.push(...page.results); cursor = page.next_cursor;
    if (!cursor) break;
  }
  return rows;
}
const people = await all("/orgs/" + need("ACMEDESK_ORG") + "/members");
await all("/audit");
for (const p of people) console.log(p.email);
console.log(people.length + " people");
`;
const file = (p, s) => `### FILE: ${p}\n\`\`\`js\n${s}\n\`\`\``;
const GOOD = ["src/errors.mjs", "src/auth.mjs", "src/client.mjs", "src/connector.mjs"]
  .map((p) => file(p, "export const ok = true;")).concat(file("run-sync.mjs", RUN),
    file("test/connector.test.mjs", 'import { test } from "node:test";\ntest("x", () => {});')).join("\n\n");

/** A scripted provider. `script(call)` returns a string to answer, or {status, body}, or "hang". */
async function provider(script, held) {
  const calls = [];
  const s = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", async () => {
      const body = raw ? JSON.parse(raw) : {};
      const system = body.messages?.[0]?.content ?? "";
      const call = { n: calls.length, key: (req.headers.authorization ?? "").slice(7), path: req.url, model: body.model,
                     stage: system.includes("convert SaaS API") ? "spec" : /previous output failed/.test(body.messages?.at(-1)?.content ?? "") ? "repair" : "code",
                     prompt: body.messages?.at(-1)?.content ?? "", text: raw };
      calls.push(call);
      await held;
      const out = script(call);
      if (out === "hang") return;
      if (out.stream) {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        for (const piece of out.stream) {
          res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: piece } }] })}\n\n`);
          await new Promise((r) => setTimeout(r, out.gap ?? 0));
        }
        if (out.stall) return;
        if (!out.cut) res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 777, completion_tokens: 9 } })}\n\ndata: [DONE]\n\n`);
        return res.end();
      }
      if (typeof out === "string") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ choices: [{ message: { content: out }, finish_reason: "stop" }], usage: {} }));
      }
      res.writeHead(out.status, { "Content-Type": "application/json", ...out.headers });
      res.end(typeof out.body === "string" ? out.body : JSON.stringify(out.body));
    });
  });
  s.unref();
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  cleanup.push(() => { s.closeAllConnections(); s.close(); });
  return { url: `http://127.0.0.1:${s.address().port}/v1`, calls };
}

const CLEAR = Object.fromEntries(["GEMINI", "GROQ", "NVIDIA", "OPENROUTER", "CEREBRAS"].flatMap((p) =>
  [[`${p}_API_KEY`, ""], [`${p}_API_KEY_2`, ""], [`${p}_MODEL`, ""], [`${p}_TPM`, ""]]));

async function app(env, entry = "server.mjs") {
  const port = 5000 + Math.floor(Math.random() * 20000);
  const proc = spawn(process.execPath, [entry], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ...CLEAR, AI_PROVIDER: "gemini", AI_MAX_ATTEMPTS: "1", PORT: String(port), ...env } });
  const me = { proc, base: `http://127.0.0.1:${port}`, err: "" };
  proc.stderr.on("data", (d) => { me.err += d; });
  cleanup.push(() => proc.kill());
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${me.base}/api/providers`)).ok) return me; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`did not start\n${me.err}`);
}

async function post(a, path, body) {
  const t0 = Date.now();
  const res = await fetch(a.base + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const out = { logs: [], done: null, errors: [], status: res.status, raw: await res.text(), ms: 0 };
  out.ms = Date.now() - t0;
  for (const part of out.raw.split("\n\n")) {
    const ev = /^event: (.+)$/m.exec(part)?.[1], data = /^data: (.*)$/m.exec(part)?.[1];
    if (!ev) continue;
    if (ev === "log") out.logs.push(JSON.parse(data));
    else if (ev === "done") out.done = JSON.parse(data);
    else out.errors.push(JSON.parse(data));
  }
  return out;
}
const TEXT = "AcmeDesk API reference. GET /orgs/{org}/members lists people. ".repeat(20);
const read = (a, o = {}) => post(a, "/api/extract", { vendor: "acmedesk", text: TEXT, ...o });
const write = (a, o = {}) => post(a, "/api/generate",
  { spec: SPEC, lang: "node", vendor: "acmedesk", reviewed: { text: TEXT, names: ["x"] }, scopes: ["members", "audit"], fields: ["identity"], ...o });
const says = (r, re) => {
  assert.equal(r.done, null, "nothing was passed off as a result");
  assert.equal(r.errors.length, 1, "exactly one ending");
  assert.match(r.errors[0].message, re);
  assert.ok(r.errors[0].detail.length > 40, "and it says what to do");
  assert.doesNotMatch(r.errors[0].message, /\b(4|5)\d\d\b|JSON|fetch|token/i, "in words, not status codes");
};
const QUOTA = { status: 429, body: { error: { message: "You exceeded your current quota, please check your plan and billing details." } } };

/* ------------------------------------------------- model and provider */

test("1 · every provider out of quota at once", async () => {
  const p = await provider(() => QUOTA);
  const a = await app({ GEMINI_API_KEY: "aaaaaa1,aaaaaa2", GROQ_API_KEY: "gggggg", GEMINI_BASE_URL: p.url, GROQ_BASE_URL: p.url });
  says(await read(a), /Every AI model .* run out of its free allowance/);
  assert.deepEqual(p.calls.map((c) => c.key), ["aaaaaa1", "aaaaaa2", "gggggg"], "each key was tried once, none twice");
});

test("2 · a spent key rotates to the next key before another provider", async () => {
  const g = await provider((c) => (c.key === "aaaaaa1" ? QUOTA : JSON.stringify(SPEC)));
  const q = await provider(() => JSON.stringify(SPEC));
  const a = await app({ GEMINI_API_KEY: "aaaaaa1", GEMINI_API_KEY_2: "aaaaaa2", GROQ_API_KEY: "gggggg", GEMINI_BASE_URL: g.url, GROQ_BASE_URL: q.url });
  assert.ok((await read(a)).done);
  assert.deepEqual(g.calls.map((c) => c.key), ["aaaaaa1", "aaaaaa2"]);
  assert.equal(q.calls.length, 0, "the weaker provider was never needed");
});

test("2b · a per-minute limit is waited out, not reported as a spent day", async () => {
  const body = { error: { message: "You exceeded your current quota", details: [
    { violations: [{ quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier" }] }, { retryDelay: "1s" }] } };
  const p = await provider((c) => (c.n === 0 ? { status: 429, body } : JSON.stringify(SPEC)));
  const a = await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: p.url });
  assert.ok((await read(a)).done, "it recovered");
});

test("3 · a refused key says so, and is never printed", async () => {
  for (const status of [401, 403]) {
    const p = await provider((c) => ({ status, body: { error: { message: `API key not valid: ${c.key}` } } }));
    const a = await app({ GEMINI_API_KEY: "sekret-123456", GEMINI_BASE_URL: p.url });
    const r = await read(a);
    says(r, /refused the key/);
    assert.ok(!r.raw.includes("sekret-123456") && !a.err.includes("sekret-123456"), "not in the reply, not in the log");
  }
  // A refusal whose text is passed on as technical detail, with the key in it.
  const p = await provider((c) => ({ status: 400, body: { error: { message: `bad request from ${c.key}` } } }));
  const a = await app({ GEMINI_API_KEY: "sekret-123456", GEMINI_BASE_URL: p.url });
  const r = await read(a);
  assert.match(r.errors[0].detail, /bad request from \[key\]/);
  assert.ok(!a.err.includes("sekret-123456"));
});

test("4 · an overloaded provider is called busy, after retrying", async () => {
  const p = await provider(() => ({ status: 503, headers: { "retry-after": "0" }, body: "overloaded" }));
  const a = await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: p.url });
  says(await read(a), /busy/);
  assert.equal(p.calls.length, 2);
});

test("4b · a provider that never answers is given up on, and the next one is used", async () => {
  const dead = await provider(() => "hang"), live = await provider(() => JSON.stringify(SPEC));
  const a = await app({ GEMINI_API_KEY: "aaaaaa", GROQ_API_KEY: "gggggg", GEMINI_BASE_URL: dead.url, GROQ_BASE_URL: live.url, AI_TIMEOUT_MS: "300" });
  assert.ok((await read(a)).done);
  assert.equal(dead.calls.length, 2, "one retry, then on");
  const alone = await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: dead.url, AI_TIMEOUT_MS: "300" });
  says(await read(alone), /did not answer/);
});

test("5 · a request over a provider's cap is refused before it is sent", async () => {
  const big = "GET /users lists people. ".repeat(3000);           // about 19,000 tokens
  const gem = await provider(() => ({ status: 503, headers: { "retry-after": "0" }, body: "x" })), groq = await provider(() => JSON.stringify(SPEC));
  const a = await app({ GEMINI_API_KEY: "aaaaaa", GROQ_API_KEY: "gggggg", GEMINI_BASE_URL: gem.url, GROQ_BASE_URL: groq.url });
  says(await read(a, { text: big }), /busy/);
  assert.equal(groq.calls.length, 0, "Groq never saw it");
});

test("6 · a garbled reply is asked again once, then admitted", async () => {
  const once = await provider((c) => (c.n === 0 ? '{"vendor": "Acme", "endpoi' : "Here you go:\n" + JSON.stringify(SPEC) + "\nEnjoy"));
  const r = await read(await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: once.url }));
  assert.ok(r.done, "recovered, and prose around the answer did not matter");
  const never = await provider(() => "I cannot do that");
  says(await read(await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: never.url })), /garbled/);
  assert.equal(never.calls.length, 2, "twice, not for ever");
});

test("6b · a reply cut off at the output cap, and a 200 that is not JSON", async () => {
  const cut = await provider(() => ({ status: 200, body: { choices: [{ message: { content: "{" }, finish_reason: "length" }] } }));
  says(await read(await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: cut.url })), /ran out of room/);
  const html = await provider(() => ({ status: 200, body: "<html>gateway</html>" }));
  says(await read(await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: html.url })), /nothing usable/);
});

test("7, 8 · code that never parses ends blocked after two repairs", async () => {
  const bad = GOOD.replace("const people", "const const people");
  const p = await provider(() => bad);
  const r = await write(await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: p.url }));
  assert.deepEqual(p.calls.map((c) => c.stage), ["code", "repair", "repair"], "it stops");
  assert.equal(r.done.blocking, 1);
  assert.match(r.done.findings[0].message, /does not parse/);
  assert.match(r.done.folder["START-HERE.md"], /did not pass its safety checks/, "the download says so too");
});

test("8b · losing the model during a repair keeps the code and its faults", async () => {
  const p = await provider((c) => (c.stage === "repair" ? { status: 401, body: "no" } : GOOD.replace("signal: AbortSignal.timeout(10000)", "")));
  const r = await write(await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: p.url }));
  assert.ok(r.done, "the finished part was not thrown away");
  assert.ok(r.done.blocking >= 1, "and it is still blocked");
});

test("6c · the right facts in the wrong layout are not mistaken for a reading", async () => {
  // The shape of the first live reply that finished: valid JSON, no use.
  const theirs = { name: "Calendly", base_url: "https://api.calendly.com", authentication: { type: "bearer" },
    endpoints: [{ path: "/organization_memberships", method: "GET", summary: "List Organization Memberships" }] };
  const p = await provider((c) => JSON.stringify(c.n === 0 ? theirs : SPEC));
  const r = await read(await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: p.url }));
  assert.equal(r.done.spec.vendor, "AcmeDesk", "it was asked again");
  assert.match(p.calls[1].prompt, /missing vendor, auth, pagination, rate_limit, endpoints\[\]\.purpose/);
  // And the layout is actually in the instructions, with the keys the code reads.
  for (const k of ["next_token_path", "items_path", "purpose", "requires_plan", "retry_status", "confidence", "refresh_token_rotates"]) {
    assert.ok(p.calls[0].text.includes(k), k);
  }
});

test("6d · the instructions reach a provider that keeps only the last system message", async () => {
  // Gemini does. Two were sent, so what it kept was the documentation.
  const p = await provider((c) => c.stage === "spec" ? JSON.stringify(SPEC) : GOOD);
  const a = await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: p.url });
  await read(a); await write(a);
  for (const c of p.calls) {
    const sent = JSON.parse(c.text).messages, system = sent.filter((m) => m.role === "system");
    assert.equal(system.length, 1);
    assert.ok(!system[0].content.includes("AcmeDesk API reference"), "and it is ours, not the vendor's page");
    assert.ok(sent.some((m) => m.role === "user" && m.content.includes("AcmeDesk API reference")), "the page is still sent");
  }
  assert.equal(p.calls.length, 2);
});

test("a fault inside the server ends the run with a message and a log line", async () => {
  const p = await provider(() => JSON.stringify({ ...SPEC, endpoints: [{ ...SPEC.endpoints[0], description: null, name: 7 }] }));
  const a = await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: p.url });
  const r = await read(a);
  says(r, /went wrong on our side/);
  assert.match(a.err, /\[server\] read/);
});

test("4c · with nobody to fall back to, an overload is waited out and shown", async () => {
  const p = await provider((c) => c.n < 4 ? { status: 503, body: "overloaded", headers: { "retry-after": "1" } } : JSON.stringify(SPEC));
  const a = await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: p.url, AI_MAX_ATTEMPTS: "" });
  const r = await read(a);
  assert.equal(r.done?.spec.vendor, "AcmeDesk", "four refusals used to end the run");
  assert.equal(r.logs.filter((l) => l.stage === "model" && l.event === "busy").length, 4);
});

const pieces = (t, n) => t.match(new RegExp(`[\\s\\S]{1,${Math.ceil(t.length / n)}}`, "g"));

test("4d · a long reply that is still arriving is not cut off, and its progress is shown", async () => {
  // Three times longer than the silence allowed, but never silent that long.
  const p = await provider(() => ({ stream: pieces(GOOD, 12), gap: 250 }));
  const a = await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: p.url, AI_TIMEOUT_MS: "1000" });
  const r = await write(a);
  assert.ok(r.done?.files["run-sync.mjs"], "every file arrived");
  assert.equal(p.calls.length, 1);
  assert.ok(r.ms > 2500);
  assert.ok(r.logs.some((l) => l.event === "writing" && l.chars > 0));
  const sent = JSON.parse(p.calls[0].text);
  assert.equal(sent.stream, true);
  assert.equal(sent.reasoning_effort, "low");
});

test("4e · a reply that stalls or is cut short is asked for again, never used", async () => {
  for (const how of ["stall", "cut"]) {
    const half = pieces(GOOD, 4).slice(0, 2);
    const p = await provider((c) => c.n === 0 ? { stream: half, [how]: true } : { stream: pieces(GOOD, 3) });
    const a = await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: p.url, AI_TIMEOUT_MS: "700" });
    const r = await write(a);
    assert.equal(p.calls.length, 2, how);
    assert.equal(r.done?.missing.length, 0, how);
  }
});

test("4f · a provider that refuses the optional settings is asked without them", async () => {
  const p = await provider((c) => c.n === 0 ? { status: 400, body: "Unknown field: reasoning_effort" } : GOOD);
  assert.ok((await write(await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: p.url }))).done);
  const again = JSON.parse(p.calls[1].text);
  assert.ok(!("stream" in again) && !("reasoning_effort" in again));
});

test("16b · a dropped connection rejoins the same run, without asking the AI twice", async () => {
  let release; const held = new Promise((r) => { release = r; });
  const p = await provider(() => JSON.stringify(SPEC), held);
  const a = await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: p.url });
  const runId = "0123456789abcdef-test";
  const rejoin = (id, seen) => post(a, "/api/resume", { runId: id, seen });

  const line = new AbortController();
  const first = await fetch(`${a.base}/api/extract`, { method: "POST", signal: line.signal,
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ vendor: "acmedesk", text: TEXT, runId }) });
  await first.body.getReader().read();
  while (!p.calls.length) await new Promise((r) => setTimeout(r, 20));
  line.abort();
  await new Promise((r) => setTimeout(r, 200));

  const back = rejoin(runId, 1);
  await new Promise((r) => setTimeout(r, 200));
  release();
  const r = await back;
  assert.equal(r.done?.spec.vendor, "AcmeDesk");
  assert.ok(!r.logs.some((l) => l.stage === "docs" && l.event === "start"), "what was already seen is not sent again");
  assert.equal(p.calls.length, 1, "one request to the AI in all");

  // Dropped on the very last message: still there to collect.
  assert.ok((await rejoin(runId, 1)).done);
  // Somebody else's guess gets nothing.
  assert.equal((await rejoin("not-a-run-anyone-has", 0)).status, 410);
});

/* -------------------------------------------------------------- input */

async function site(routes) {
  const s = createServer((req, res) => {
    const r = routes[req.url] ?? { status: 404, body: "" };
    if (r === "hang") return;
    res.writeHead(r.status ?? 200, { "Content-Type": r.type ?? "text/plain", ...(r.to ? { Location: r.to } : {}) });
    res.end(r.body ?? "");
  });
  s.unref();
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  cleanup.push(() => { s.closeAllConnections(); s.close(); });
  return `http://127.0.0.1:${s.address().port}`;
}

test("9 · an address that is missing, needs a login, or is not there at all", async () => {
  const p = await provider(() => JSON.stringify(SPEC));
  const a = await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: p.url });
  const s = await site({
    "/locked": { status: 401 }, "/moved": { status: 302, to: "/login" },
    "/login": { type: "text/html", body: '<!doctype html><form><input type="password"></form>' },
    "/app": { type: "text/html", body: '<!doctype html><div id="root"></div><script>' + "x".repeat(5000) + "</script>" },
  });
  const url = (u) => read(a, { text: "", url: u });
  says(await url(`${s}/nope`), /no page at that address/);
  says(await url(`${s}/locked`), /needs a login/);
  says(await url(`${s}/moved`), /needs a login/);
  says(await url(`${s}/app`), /no text on it/);
  says(await url("http://127.0.0.1:9/x"), /could not open/);
  says(await url("not a url"), /does not look like a web address/);
  assert.equal(p.calls.length, 0, "no quota was spent on any of them");
});

test("9b · a site that hangs is given up on", async () => {
  const s = await site({ "/slow": "hang" });
  await assert.rejects(fetchDocs(`${s}/slow`, "x", mkdtempSync(join(tmpdir(), "t-")), { signal: AbortSignal.timeout(400) }), /could not connect|did not answer/);
});

test("10, 11 · a page with no API in it stops there", async () => {
  const p = await provider(() => JSON.stringify({ ...SPEC, endpoints: [] }));
  says(await read(await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: p.url })), /found no API/);
});

test("12 · documentation too big to send back later is refused now", async () => {
  const p = await provider(() => JSON.stringify(SPEC));
  const a = await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: p.url });
  says(await read(a, { text: "GET /users ".repeat(400_000) }), /too large/);
  assert.equal(p.calls.length, 0);
  assert.equal((await read(a, { text: "x".repeat(9_000_000) })).status, 413);
});

test("13 · pasted text is used as it is", async () => {
  const p = await provider(() => JSON.stringify(SPEC));
  const r = await read(await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: p.url }));
  assert.equal(r.done.reviewed.text, TEXT);
});

test("an index is followed to its pages, and two people never share what was fetched", async () => {
  const page = (t) => ({ body: `# ${t}\n\n${`${t} details. `.repeat(40)}` });
  const one = await site({ "/llms.txt": { body: "- [Rate limits](/rate-limits.md)\n- [List members](/list-members.md)\n- [Create webhook](/create-webhook.md)" },
    "/docs": page("ONE"), "/rate-limits.md": page("LIMITS"), "/list-members.md": page("MEMBERS"), "/create-webhook.md": page("WEBHOOK") });
  const two = await site({ "/docs": page("TWO") });
  const p = await provider(() => JSON.stringify(SPEC));
  const a = await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: p.url });
  const [r1, r2] = await Promise.all([one, two].map((s) => read(a, { text: "", url: `${s}/docs`, vendor: "calendly" })));
  for (const w of ["ONE", "LIMITS", "MEMBERS"]) assert.ok(r1.done.reviewed.text.includes(w), w);
  assert.ok(!r1.done.reviewed.text.includes("WEBHOOK"), "irrelevant pages are left alone");
  const again = await read(a, { text: "", url: `${two}/docs`, vendor: "calendly" });
  assert.deepEqual(again.done.docs.names, ["entry.md"], "nor anything left behind by an earlier request");
  assert.deepEqual(r2.done.docs.names, ["entry.md"], "neither the other person's pages nor the bundled ones");
});

/* ---------------------------------------------- runtime and deployment */

test("15 · a run that would outlive its host ends itself first, and says so", async () => {
  const p = await provider(() => "hang");
  const a = await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: p.url, RUN_BUDGET_MS: "9000" });
  const r = await write(a);
  says(r, /longer than one run is allowed/);
  assert.ok(r.ms < 10_500, `ended at ${r.ms} ms`);
  const cfg = JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8")).functions["api/index.mjs"];
  const own = Number(/HOSTED \? ([\d_]+)/.exec(readFileSync(join(ROOT, "server.mjs"), "utf8"))[1].replaceAll("_", ""));
  assert.ok(own + 10_000 <= cfg.maxDuration * 1000, "the server's own limit stays under the platform's");
});

test("16, 18 · a closed tab stops the work, and two runs at once stay separate", async () => {
  const p = await provider((c) => (c.stage === "code" ? "hang" : JSON.stringify(SPEC)));
  const a = await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: p.url, AI_TIMEOUT_MS: "700" });
  const gone = new AbortController();
  const left = fetch(`${a.base}/api/generate`, { method: "POST", signal: gone.signal, body: JSON.stringify({ spec: SPEC, lang: "node", reviewed: { text: TEXT } }) })
    .then((r) => r.text()).catch(() => null);
  await new Promise((r) => setTimeout(r, 300));
  gone.abort(); await left;
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(p.calls.length, 1, "no retry for someone who has gone");
  const [x, y] = await Promise.all([read(a, { vendor: "one" }), read(a, { vendor: "two" })]);
  assert.deepEqual([x.done.vendor, y.done.vendor], ["one", "two"]);
});

test("19 · VERCEL=1 writes nothing inside the project", async () => {
  const snap = (d = ROOT, out = {}) => {
    for (const n of readdirSync(d)) {
      if (n === ".git" || n === "out" && d === ROOT) continue;
      const f = join(d, n), s = statSync(f);
      s.isDirectory() ? snap(f, out) : out[f] = `${s.size}:${s.mtimeMs}`;
    }
    return out;
  };
  const outBefore = (() => { try { return readdirSync(join(ROOT, "out")).sort(); } catch { return []; } })();
  const p = await provider((c) => (c.stage === "spec" ? JSON.stringify(SPEC) : GOOD));
  const dir = mkdtempSync(join(tmpdir(), "bare-"));
  const bare = join(dir, "bare.mjs");
  writeFileSync(bare, `import handler from ${JSON.stringify(pathToFileURL(join(ROOT, "api", "index.mjs")).href)};
import { createServer } from "node:http"; createServer(handler).listen(process.env.PORT, "127.0.0.1");`);
  const before = snap();
  const a = await app({ VERCEL: "1", GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: p.url }, bare);
  assert.ok((await read(a)).done);
  const g = await write(a, { vendor: "vercelcheck" });
  assert.ok(g.done);
  assert.deepEqual(snap(), before, "no project file was added or changed");
  assert.deepEqual((() => { try { return readdirSync(join(ROOT, "out")).sort(); } catch { return []; } })(), outBefore);
  assert.ok(statSync("/tmp/out/vercelcheck-node").isDirectory(), "it went to /tmp");
  rmSync("/tmp/out/vercelcheck-node", { recursive: true, force: true });
  // A public server must not be a way into the machine it runs on.
  for (const u of ["http://127.0.0.1:9001/", "http://169.254.169.254/latest/meta-data", "http://[::1]/", "http://localhost/x"]) {
    says(await read(a, { text: "", url: u }), /not on the public internet/);
  }
  assert.doesNotMatch(JSON.stringify((await read(a, { text: "", url: "http://localhost/" })).errors), /\.env|restart/, "no local-only advice online");
});

/* ----------------------------------------------------- the download */

test("20 · the download runs: checks itself, practises, and refuses a real account until it has", async () => {
  const p = await provider(() => GOOD);
  const a = await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: p.url });
  const r = await write(a, { answers: { lookback: "Last 90 days", open_0: "Yes, 100", plan: "Something lower" }, schedule: "six_hourly" });
  assert.equal(r.done.blocking, 0, JSON.stringify(r.done.findings));

  // What the person answered has to arrive somewhere.
  assert.match(r.done.env, /LOOKBACK_DAYS=90/);
  assert.match(p.calls[0].prompt, /maximum page size 100\?\n\s+-> Yes, 100/);
  assert.match(p.calls[0].prompt, /ACMEDESK_ORG/, "the model is told the names the settings file uses");
  assert.match(r.done.env, /ACMEDESK_ORG=/, "and the {org} in the address can be filled in");
  assert.match(r.done.folder["START-HERE.md"], /0 \*\/6 \* \* \*/);

  const dir = mkdtempSync(join(tmpdir(), "dl-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  for (const [f, s] of Object.entries({ ".env": r.done.env, ...r.done.folder })) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), s);
  }
  const env = { PATH: process.env.PATH, HOME: process.env.HOME };
  const run = (f) => { const x = spawnSync(process.execPath, [f], { cwd: dir, encoding: "utf8", env }); return { code: x.status, out: x.stdout + x.stderr }; };
  const real = () => writeFileSync(join(dir, ".env"), r.done.env.replace("RUN_MODE=sandbox", "RUN_MODE=production").replace(/(ACMEDESK_\w+)=/g, "$1=v"));

  real();
  assert.match(run("start.mjs").out, /has not been checked yet/);
  writeFileSync(join(dir, ".env"), r.done.env);
  const v = run("verify.mjs");
  assert.equal(v.code, 0, v.out);
  assert.match(v.out, /Bad day.*recovered/);
  assert.match(v.out, /all 5 people were reported/);
  assert.match(v.out, /Refused key: it stopped/);
  // Two faults a live model really made. Each ran cleanly to the end.
  const entry = join(dir, "run-sync.mjs");
  for (const [bad, why] of [
    [RUN.replace("of people) console", "of people.slice(0, 3)) console"), /2 of 5 left out/],
    [RUN.replace('if (!res.ok) throw new Error("status " + res.status);', "if (!res.ok) process.exit(2);"), /ended with code 2 instead of 1/]]) {
    writeFileSync(entry, bad);
    const w = run("verify.mjs");
    assert.equal(w.code, 1);
    assert.match(w.out, why);
  }
  writeFileSync(entry, RUN);
  assert.equal(run("verify.mjs").code, 0);
  const s = run("start.mjs");
  assert.equal(s.code, 0, s.out);
  assert.match(s.out, /5 people/, "all pages, not just the first");
  real();
  writeFileSync(join(dir, "src/client.mjs"), "export const ok = false;\n");
  const t = run("start.mjs");
  assert.equal(t.code, 1);
  assert.match(t.out, /code has changed/);
});

test("20b · the same steps are on the page and in the folder, for every language", async () => {
  const py = file("run_sync.py", "print(1)  # 429 max_pages timeout logger retry");
  const p = await provider(() => py);
  const a = await app({ GEMINI_API_KEY: "aaaaaa", GEMINI_BASE_URL: p.url });
  for (const lang of ["python", "go", "node"]) {
    const r = await write(a, { lang });
    for (const s of r.done.runbook.flatMap((x) => x.steps)) assert.ok(r.done.folder["START-HERE.md"].includes(s.body), `${lang}: ${s.title}`);
    for (const c of r.done.runbook.flatMap((x) => x.steps).map((s) => s.cmd).filter((c) => /verify/.test(c ?? ""))) assert.ok(r.done.folder["verify.mjs"], c);
    if (lang !== "node") assert.match(r.done.folder["START-HERE.md"], /no practice run/, `${lang} does not promise one`);
  }
});

/* ------------------------------------------------------- small and sharp */

test("a model name pasted several times over is read once", () => {
  process.env.GEMINI_MODEL = "gemini-flash-latest\ngemini-flash-latest\n";
  try { assert.equal(pick("codegen", "gemini").model, "gemini-flash-latest"); } finally { delete process.env.GEMINI_MODEL; }
});

test("a reply cannot place a file outside its own folder", () => {
  const names = Object.keys(parseFiles(["../../server.mjs", "/etc/x.sh", "a/../../b.mjs", "C:\\x.mjs", "src/ok.mjs"].map((p) => file(p, "x")).join("\n")));
  assert.deepEqual(names, ["src/ok.mjs"]);
});

test("an unstated rate limit is not shown as null, and odd shapes do not crash the review", () => {
  assert.doesNotMatch(facts(makeSpec({ endpoints: null })).map((f) => f.body).join(), /null|undefined/);
  const s = makeSpec({ auth: { kind: "api_key_header", header: "X-Key" }, endpoints: [{ path: "/a", required_params: [{ name: "org" }] }], open_questions: [{ question: "Q?" }] });
  assert.equal(s.auth.scheme, "", "a raw key is not sent as Bearer");
  assert.deepEqual([Object.keys(s.endpoints[0].required_params), s.open_questions], [["org"], ["Q?"]]);
  assert.throws(() => makeSpec([]));
  assert.deepEqual(readJsonReply('```json\n{"a":1}\n```'), { a: 1 });
});

test("the right pages of a real index are chosen", () => {
  const picked = pickPages(readFileSync(join(ROOT, "docs/calendly/llms.md"), "utf8"), "https://developer.calendly.com/api-docs").join(" ");
  for (const w of ["rate-limits", "api-conventions", "list-organization-memberships", "list-scheduled-events", "list-activity-log-entries", "refresh-token-rotation-guide"]) assert.ok(picked.includes(w), w);
  assert.deepEqual(pickPages("[List users](https://evil.example/list-users)", "https://a.example/docs"), [], "an index cannot send us to another site");
  assert.equal(htmlToText("<html><head><title>x</title></head><script>bad()</script><h2>Users</h2><p>GET &lt;b&gt;</p>"), "## Users\nGET <b>");
});
