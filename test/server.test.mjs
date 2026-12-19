/**
 * Drives the web app the way a browser does.
 *
 * The UI is the deliverable a customer touches, so "it works" should not rest
 * on me having clicked it once. This boots server.mjs as a subprocess with the
 * model provider pointed at a local stub, then walks the wizard's two API
 * calls in order and checks what comes back.
 *
 * Note the stub lives in THIS process and the server in another: a stub and a
 * blocking client in one process deadlock, which is exactly how the e2e test
 * first failed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const SPEC = {
  vendor: "AcmeDesk", base_url: "https://api.acmedesk.io",
  doc_url: "https://developers.acmedesk.io/reference",
  auth: { kind: "api_key_header", header: "X-Api-Key", scheme: "", scopes: ["directory.read"] },
  pagination: { kind: "cursor", next_token_path: "next_cursor", token_param: "cursor",
                size_param: "limit", default_size: 25, items_path: "results" },
  rate_limit: { requests: 120, window_seconds: 60, scope: "org",
                reset_header: "RateLimit-Reset", retry_status: 429 },
  endpoints: [{ name: "members", path: "/v1/members", method: "GET", purpose: "users",
                items_path: "results", required_params: {} }],
  conventions: ["Identifiers are opaque strings."],
  open_questions: ["Maximum limit is not documented."],
  confidence: 0.88,
};

const GOOD_CODE = `### FILE: src/connector.mjs
\`\`\`js
const MAX_PAGES = 500;
export async function sync(key) {
  const res = await fetch("https://api.acmedesk.io/v1/members", {
    headers: { "X-Api-Key": key },
    signal: AbortSignal.timeout(30000),
  });
  if (res.status === 429) { /* back off */ }
  return res.json();
}
\`\`\``;

/** OpenAI-compatible stub. Discriminates on a line unique to the spec prompt. */
function startStub() {
  const seen = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      const p = JSON.parse(body || "{}");
      const system = p.messages?.[0]?.content ?? "";
      seen.push({ docChars: p.messages?.[1]?.content?.length ?? 0 });
      const content = system.includes("convert SaaS API documentation")
        ? JSON.stringify(SPEC) : GOOD_CODE;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content } }],
                               usage: { prompt_tokens: 24000, completion_tokens: 800 } }));
    });
  });
  server.unref();
  return new Promise((r) => server.listen(0, "127.0.0.1",
    () => r({ server, port: server.address().port, seen })));
}

/** Boot server.mjs and wait until it answers. */
async function startApp(stubPort) {
  const port = 4100 + Math.floor(Math.random() * 400);
  const proc = spawn(process.execPath, ["server.mjs"], {
    cwd: ROOT, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, PORT: String(port), GEMINI_API_KEY: "stub-key",
           GEMINI_BASE_URL: `http://127.0.0.1:${stubPort}/v1`, AI_PROVIDER: "gemini" },
  });
  let err = "";
  proc.stderr.on("data", (d) => { err += d; });
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/providers`);
      if (r.ok) return { proc, port };
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  proc.kill();
  throw new Error(`server did not start\n${err}`);
}

/** Collect an SSE response into its log events and its terminal event. */
async function sse(url, body) {
  const res = await fetch(url, { method: "POST",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const text = await res.text();
  const logs = [], errors = [];
  let done = null;
  for (const part of text.split("\n\n")) {
    const ev = /^event: (.+)$/m.exec(part)?.[1];
    const raw = part.split("\n").filter((l) => l.startsWith("data: "))
                    .map((l) => l.slice(6)).join("\n");
    if (!ev || !raw) continue;
    const data = JSON.parse(raw);
    if (ev === "log") logs.push(data);
    else if (ev === "done") done = data;
    else if (ev === "error") errors.push(data);
  }
  return { logs, done, errors };
}

test("the web app walks the whole wizard and returns a gated connector", async (t) => {
  const stub = await startStub();
  const app = await startApp(stub.port);
  t.after(() => { app.proc.kill(); stub.server.closeAllConnections?.(); stub.server.close(); });
  const base = `http://127.0.0.1:${app.port}`;

  // --- the page itself is served ---
  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Integration Builder/);
  assert.match(html, /<div id="root">/, "the mount point is served");

  // Nothing is bundled, so every file the page names has to exist on disk as
  // written. Assert the real names out of the HTML rather than a guess: a
  // stale guess would pass while the app 404s.
  const assets = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(assets.some((a) => a.endsWith(".mjs")), "a module entry point is referenced");
  assert.ok(assets.some((a) => a.endsWith(".css")), "a stylesheet is referenced");
  for (const asset of assets) {
    assert.equal((await fetch(base + asset)).status, 200, `${asset} is served`);
  }

  // Without a bundler nothing resolves the import graph ahead of time, so a
  // mistyped path is a blank page at runtime rather than a build failure.
  // Walk the graph the way the browser does and insist every hop is served.
  const seen = new Set();
  const queue = ["/app/main.mjs"];
  while (queue.length) {
    const url = queue.shift();
    if (seen.has(url)) continue;
    seen.add(url);
    const res = await fetch(base + url);
    assert.equal(res.status, 200, `${url} is served`);
    const src = await res.text();
    for (const m of src.matchAll(/^\s*(?:import|export)[^"']*from\s+["'](\.[^"']+)["']/gm)) {
      queue.push(new URL(m[1], `http://x${url}`).pathname);
    }
  }
  assert.ok(seen.size >= 8, `the whole module graph is reachable (${seen.size} files)`);

  // --- it refuses to serve anything outside public/ ---
  const climb = await fetch(`${base}/../.env`);
  assert.notEqual(climb.status, 200, "a path climb does not reach the project root");

  // --- screen 1: provider state drives the UI badge ---
  const providers = await (await fetch(`${base}/api/providers`)).json();
  assert.ok(providers.ready, "a key is detected");
  assert.deepEqual(providers.languages.map((l) => l.id), ["node", "python", "go"]);

  // --- screen 1 -> 2: extraction ---
  const ex = await sse(`${base}/api/extract`, { vendor: "calendly" });
  assert.deepEqual(ex.errors, [], "extraction reported no error");
  assert.ok(ex.done, "extraction finished");
  assert.equal(ex.done.spec.vendor, "AcmeDesk");
  assert.ok(ex.done.passed, "spec cleared the confidence floor");
  assert.equal(ex.done.counts.users, 1, "the users endpoint was identified");
  assert.ok(ex.done.docs.chars > 50_000,
    `the whole doc set went in one prompt (${ex.done.docs.chars} chars)`);
  assert.ok(ex.logs.some((l) => l.stage === "docs"), "progress was streamed, not just the result");

  // --- screen 3 -> 4: generation ---
  assert.ok(ex.done.sessionId, "a review session was returned");

  // --- screen 2 is driven entirely by the spec, never by invented content ---
  const r = ex.done.review;
  assert.ok(r.facts.some((f) => f.key === "auth"), "the auth fact is derived");
  assert.ok(r.facts.some((f) => f.key === "rate"), "the rate-limit fact is derived");
  assert.equal(r.facts.find((f) => f.key === "rotation"), undefined,
    "no rotation card when the spec does not say tokens rotate");
  assert.equal(r.scopes.length, SPEC.endpoints.length, "one scope row per endpoint");
  assert.ok(r.scopes[0].required, "the primary users endpoint is locked on");
  assert.match(r.scopes[0].endpoint, /GET \/v1\/members/, "the real path is shown");
  assert.ok(r.fields.some((f) => f.id === "identity" && f.required),
    "identity is required and cannot be unticked");
  assert.ok(r.fields.some((f) => f.sensitive), "personal data is flagged as such");
  assert.ok(r.questions.some((q) => q.label === SPEC.open_questions[0]),
    "the model's own open question is surfaced verbatim");
  // This run used the bundled calendly docs, which DO have a sandbox fixture,
  // so real sample rows are expected and must be labelled as fixture content.
  assert.equal(r.sample.source, "sandbox fixture", "sample rows are labelled, not passed off as live");
  assert.ok(r.sample.rows.length > 0 && r.sample.rows[0].person.includes("@"),
    "sample rows come from the fixture");
  const gen = await sse(`${base}/api/generate`,
    { spec: ex.done.spec, lang: "node", vendor: "acmedesk", sessionId: ex.done.sessionId });
  assert.deepEqual(gen.errors, [], "generation reported no error");
  assert.ok(gen.done, "generation finished");
  assert.equal(gen.done.blocking, 0, "the generated code passed the gates");
  assert.ok(Object.keys(gen.done.files).length > 0, "files came back");
  assert.match(gen.done.env, /RUN_MODE=sandbox/, "the .env defaults to sandbox");
  assert.match(gen.done.env, /ACMEDESK_API_KEY/, "the .env matches the spec's auth scheme");
  assert.ok(gen.done.allowedHosts.includes("api.acmedesk.io"), "allowlist came from the spec");

  // The audit trail must cover the whole build. Extraction happened in the
  // previous request, so it only appears if the session carried it across.
  const stages = gen.done.runLog.map((r) => r.stage);
  assert.ok(stages.includes("spec_extract"),
    `run log includes the documentation-reading stage (${stages.join(", ")})`);
  assert.ok(stages.includes("codegen"), "run log includes the codegen stage");
  assert.equal(gen.done.vendorLabel, "AcmeDesk",
    "the vendor keeps its own capitalisation, not the folder slug");
});

test("no sample rows are invented for a vendor with no sandbox fixture", async (t) => {
  const stub = await startStub();
  const app = await startApp(stub.port);
  t.after(() => { app.proc.kill(); stub.server.closeAllConnections?.(); stub.server.close(); });

  // Pasted docs for a vendor we hold no fixture for: the preview must show the
  // column shape only. Showing invented people would make the preview a lie.
  const ex = await sse(`http://127.0.0.1:${app.port}/api/extract`, {
    vendor: "acmedesk",
    text: "ACME Desk API reference. ".repeat(40),
  });
  assert.deepEqual(ex.errors, []);
  assert.equal(ex.done.review.sample, null, "no rows invented for an unknown vendor");
});

test("generation refuses an expired review session rather than re-reading docs", async (t) => {
  const stub = await startStub();
  const app = await startApp(stub.port);
  t.after(() => { app.proc.kill(); stub.server.closeAllConnections?.(); stub.server.close(); });

  const r = await sse(`http://127.0.0.1:${app.port}/api/generate`,
    { spec: SPEC, lang: "node", vendor: "acmedesk", sessionId: "no-such-session" });
  assert.equal(r.done, null, "nothing was generated from unreviewed docs");
  assert.match(r.errors[0].message, /expired/);
});

test("generation works with no live session when the browser echoes the reviewed docs",
  async (t) => {
    // This is the serverless case: step 1 and step 3 can land on different
    // processes, so SESSIONS is empty by the time generate runs. The browser
    // sends back the documentation it reviewed, which is the same guarantee
    // the session gave -- and still not a fresh read of the vendor's site.
    const stub = await startStub();
    const app = await startApp(stub.port);
    t.after(() => { app.proc.kill(); stub.server.closeAllConnections?.(); stub.server.close(); });

    const r = await sse(`http://127.0.0.1:${app.port}/api/generate`, {
      spec: SPEC, lang: "node", vendor: "acmedesk",
      sessionId: "no-such-session",
      reviewed: { text: "ACME Desk API reference. ".repeat(40), names: ["pasted"] },
    });
    assert.deepEqual(r.errors, [], "the echoed documentation was accepted");
    assert.ok(r.done, "code was generated");
    assert.ok(Object.keys(r.done.files).length > 0, "files came back");
  });

test("the wizard refuses a bad language instead of generating something", async (t) => {
  const stub = await startStub();
  const app = await startApp(stub.port);
  t.after(() => { app.proc.kill(); stub.server.closeAllConnections?.(); stub.server.close(); });

  const r = await sse(`http://127.0.0.1:${app.port}/api/generate`,
    { spec: SPEC, lang: "cobol", vendor: "acmedesk" });
  assert.equal(r.done, null, "nothing was generated");
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].message, /Unknown language/);
});

test("a provider failure is explained in plain language, with the detail kept", async (t) => {
  // Someone with no technical background should get one sentence and one
  // action, not an aggregate of provider statuses.
  const dead = await new Promise((r) => {
    const s = createServer((req, res) => {
      res.writeHead(429, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 429,
        message: "You exceeded your current quota, please check your plan and billing details." } }));
    });
    s.unref();
    s.listen(0, "127.0.0.1", () => r({ s, port: s.address().port }));
  });
  const app = await startApp(dead.port);
  t.after(() => { app.proc.kill(); dead.s.close(); });

  const r = await sse(`http://127.0.0.1:${app.port}/api/extract`, { vendor: "calendly" });
  assert.equal(r.done, null);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].message, /free allowance .* is used up/,
    "the headline is a sentence, not a status code");
  assert.match(r.errors[0].detail, /add a second provider key/,
    "and it says what to do about it");
  assert.match(r.errors[0].detail, /Technical detail:/,
    "the original error is still available underneath");
});
