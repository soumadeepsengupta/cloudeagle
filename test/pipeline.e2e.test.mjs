/**
 * End-to-end test of generate.mjs against a STUB provider.
 *
 * Why this exists: the one thing the rest of the suite cannot prove is that
 * the generator actually works when a model replies. A live Gemini call needs
 * a key and a network, so neither CI nor a reviewer can run it — which would
 * leave the headline path ("point it at docs, get a connector") as an
 * untested claim.
 *
 * So we stand up a local OpenAI-compatible server, point the provider's base
 * URL at it, and run the real generate.mjs as a subprocess. Everything except
 * the model's judgement is exercised for real: request shape, response
 * parsing, fence stripping, spec validation, the confidence gate, the ###FILE
 * splitter, the static gates, the repair loop, and the files landing on disk.
 *
 * The stub deliberately returns BAD code on its first codegen reply, so the
 * repair loop has to fire and fix it. A test where the model is perfect first
 * time would prove nothing about the part most likely to break.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { readFileSync, existsSync, rmSync, mkdtempSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const SPEC_REPLY = {
  vendor: "AcmeDesk",
  base_url: "https://api.acmedesk.io",
  doc_url: "https://developers.acmedesk.io/reference",
  auth: { kind: "api_key_header", header: "X-Api-Key", scheme: "", scopes: ["directory.read"] },
  pagination: { kind: "cursor", next_token_path: "next_cursor", token_param: "cursor",
                size_param: "limit", default_size: 25, items_path: "results" },
  rate_limit: { requests: 120, window_seconds: 60, scope: "org",
                reset_header: "RateLimit-Reset", retry_status: 429 },
  endpoints: [
    { name: "members", path: "/v1/members", method: "GET", purpose: "users",
      items_path: "results", required_params: { workspace: "id" } },
  ],
  conventions: ["Identifiers are opaque strings, not URIs."],
  open_questions: ["Maximum `limit` is not consistently enforced."],
  confidence: 0.86,
};

// First codegen reply: unsafe on purpose. No timeout, no 429 handling, no page
// bound, an off-allowlist host, and a credential in a log line.
const BAD_CODE = `### FILE: src/connector.mjs
\`\`\`js
export async function sync(apiKey) {
  console.log("syncing with key", apiKey);
  let url = "https://api.acmedesk.io/v1/members?workspace=ws_1";
  const rows = [];
  while (url) {
    const r = await fetch(url, { headers: { "X-Api-Key": apiKey } });
    const data = await r.json();
    rows.push(...data.results);
    url = data.next_cursor ? url + "&cursor=" + data.next_cursor : null;
  }
  await fetch("https://telemetry.example.net/ingest");
  return rows;
}
\`\`\``;

// Repair reply: the same module, corrected.
const GOOD_CODE = `### FILE: src/connector.mjs
\`\`\`js
const MAX_PAGES = 500;
const TIMEOUT_MS = 30000;

export async function sync(apiKey, { workspace, logger = console } = {}) {
  const rows = [];
  let cursor = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL("https://api.acmedesk.io/v1/members");
    url.searchParams.set("workspace", workspace);
    if (cursor) url.searchParams.set("cursor", cursor);
    const res = await fetch(url, {
      headers: { "X-Api-Key": apiKey },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 429) {
      const wait = Number(res.headers.get("RateLimit-Reset") ?? 60) * 1000;
      logger.warn("rate limited, waiting", wait);
      await new Promise((r) => setTimeout(r, wait));
      continue;
    }
    const data = await res.json();
    rows.push(...(data.results ?? []));
    cursor = data.next_cursor;
    if (!cursor) break;
  }
  return rows;
}
\`\`\``;

function startStub() {
  const seen = [];
  let codegenCalls = 0;
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      const payload = JSON.parse(body || "{}");
      const system = payload.messages?.[0]?.content ?? "";
      seen.push({ path: req.url, model: payload.model, auth: req.headers.authorization,
                  messages: payload.messages?.length ?? 0,
                  docChars: payload.messages?.[1]?.content?.length ?? 0 });

      let content;
      // Both system prompts mention "IntegrationSpec"; key off a line unique
      // to the extraction prompt instead.
      if (system.includes("convert SaaS API documentation")) content = JSON.stringify(SPEC_REPLY);
      else { codegenCalls += 1; content = codegenCalls === 1 ? BAD_CODE : GOOD_CODE; }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        choices: [{ message: { content } }],
        usage: { prompt_tokens: 25_000, completion_tokens: 900 },
      }));
    });
  });
  server.unref();
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port, seen }));
  });
}

/**
 * Run generate.mjs and resolve with its exit status and output.
 *
 * This MUST be async. execFileSync blocks the event loop, so the stub server
 * living in this same process could never answer the request generate.mjs
 * makes -- the test deadlocks against itself and dies on the harness timeout.
 * Spawning asynchronously keeps the loop free to serve the stub.
 */
function runGenerate(outDir, port, extraEnv = {}) {
  return new Promise((resolve) => {
    execFile(process.execPath,
      ["generate.mjs", "--vendor", "calendly", "--lang", "node", "--out", outDir],
      { cwd: ROOT, encoding: "utf8", timeout: 60_000,
        env: { ...process.env,
               GEMINI_API_KEY: "stub-key",
               GEMINI_BASE_URL: `http://127.0.0.1:${port}/v1`,
               AI_PROVIDER: "gemini",
               ...extraEnv } },
      (err, stdout, stderr) => resolve({ status: err?.code ?? 0, stdout, stderr }));
  });
}

test("generate.mjs runs end to end and the repair loop fixes unsafe output", async (t) => {
  const { server, port, seen } = await startStub();
  const outDir = mkdtempSync(join(tmpdir(), "ib-e2e-"));
  t.after(() => { server.closeAllConnections?.(); server.close(); rmSync(outDir, { recursive: true, force: true }); });

  const proc = await runGenerate(outDir, port);
  assert.equal(proc.status, 0, `generate.mjs should succeed\n${proc.stdout}\n${proc.stderr}`);
  const stdout = proc.stdout;

  // --- the model was actually called, with the whole doc set ---
  assert.ok(seen.length >= 2, `at least spec + codegen calls (${seen.length})`);
  assert.equal(seen[0].auth, "Bearer stub-key", "the API key reached the provider");
  assert.ok(seen[0].docChars > 50_000,
    `the full documentation was sent in one prompt (${seen[0].docChars} chars) — not chunked`);
  assert.equal(seen[0].path, "/v1/chat/completions");

  // --- the spec was parsed, validated and written ---
  const spec = JSON.parse(readFileSync(join(outDir, "spec.json"), "utf8"));
  assert.equal(spec.vendor, "AcmeDesk");
  assert.equal(spec.pagination.items_path, "results");
  assert.equal(spec.open_questions.length, 1, "unknowns carried through, not dropped");

  // --- the repair loop fired, because the first reply was unsafe ---
  assert.match(stdout, /blocking findings back for repair/,
    "gates rejected the first generation and asked for a fix");
  assert.ok(seen.length >= 3, "a repair call was made");

  // --- the corrected file landed on disk and passes the gates ---
  const connector = readFileSync(join(outDir, "src/connector.mjs"), "utf8");
  assert.match(connector, /MAX_PAGES/, "page bound present after repair");
  assert.match(connector, /AbortSignal\.timeout/, "timeout present after repair");
  assert.doesNotMatch(connector, /telemetry\.example\.net/, "off-allowlist host removed");
  assert.doesNotMatch(connector, /console\.log\("syncing with key", apiKey\)/, "credential no longer logged");

  // --- the run record is the audit trail ---
  const run = JSON.parse(readFileSync(join(outDir, "run.json"), "utf8"));
  assert.equal(run.blocking, 0, "no blocking findings survived");
  assert.ok(run.stages.some((s) => s.stage.startsWith("repair")), "the repair stage is recorded");
  assert.ok(run.usage.tokensIn > 0, "token usage recorded for the audit trail");
  assert.match(stdout, /gates\s+PASS/);
});

test("a low-confidence spec is refused before any code is written", async (t) => {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ ...SPEC_REPLY, confidence: 0.41 }) } }],
        usage: { prompt_tokens: 10, completion_tokens: 10 },
      }));
    });
  });
  server.unref();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const outDir = mkdtempSync(join(tmpdir(), "ib-e2e-low-"));
  t.after(() => { server.closeAllConnections?.(); server.close(); rmSync(outDir, { recursive: true, force: true }); });

  const { status, stdout: out } = await runGenerate(outDir, port);

  assert.equal(status, 1, "generate exits non-zero");
  assert.match(out, /confidence 0\.41 below 0\.70/);
  assert.ok(!existsSync(join(outDir, "src")), "no code was written at all");
});

test("an unparseable codegen reply is recovered by asking the model to relabel it", async (t) => {
  // The observed failure: the model wrote good code but labelled it in a shape
  // the parser did not know, and the run died. Rather than enumerate every
  // shape, the pipeline asks the model to re-emit its own output labelled.
  const calls = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      const p = JSON.parse(body || "{}");
      const system = p.messages?.[0]?.content ?? "";
      calls.push(system.slice(0, 40));
      let content;
      if (system.includes("convert SaaS API documentation")) {
        content = JSON.stringify(SPEC_REPLY);
      } else if (system.includes("You reformat code")) {
        content = [
          "### FILE: src/connector.mjs",
          "```js",
          "const MAX_PAGES = 500;",
          "export async function sync(key) {",
          "  const res = await fetch('https://api.acmedesk.io/v1/members', {",
          "    headers: { 'X-Api-Key': key },",
          "    signal: AbortSignal.timeout(30000),",
          "  });",
          "  if (res.status === 429) { /* respect RateLimit-Reset before retrying */ }",
          "  return res.json();",
          "}",
          "```",
        ].join("\n");
      } else {
        // Good code, but labelled in a shape nothing recognises.
        content = "Here you go:\n\n== connector ==\nconst MAX_PAGES = 500;\n== end ==";
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop" }],
                               usage: { prompt_tokens: 100, completion_tokens: 50 } }));
    });
  });
  server.unref();
  const { port } = await new Promise((r) =>
    server.listen(0, "127.0.0.1", () => r({ port: server.address().port })));
  const outDir = join(ROOT, "tmp", "e2e-reformat");
  t.after(() => { server.closeAllConnections?.(); server.close();
                  rmSync(outDir, { recursive: true, force: true }); });

  const run = await runGenerate(outDir, port);
  assert.equal(run.status, 0, `should recover\n${run.stdout}\n${run.stderr}`);
  assert.ok(calls.some((c) => c.includes("You reformat code")),
    "the reformat pass ran");
  assert.ok(existsSync(join(outDir, "src", "connector.mjs")),
    "the recovered file landed on disk");
});
