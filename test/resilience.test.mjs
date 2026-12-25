/**
 * Keeping a free-tier chain alive.
 *
 * Both behaviours here come from one observed run: Gemini answered 503 "this
 * model is currently experiencing high demand", the chain gave up on it
 * instantly, and the fallback answered 404 because its model ID had been
 * retired. One transient condition and one stale constant ended a build that
 * should have completed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

import { Client, SPEC_EXTRACT_SYSTEM } from "../builder/pipeline.mjs";
import { Stage } from "../builder/models.mjs";
import { backoffMs, chooseModel, isChatModel, isModelMissing, isQuotaExhausted, isTooLarge, parseTokenLimit } from "../builder/resilience.mjs";

function server(handler) {
  const s = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => handler(req, res, body ? JSON.parse(body) : {}));
  });
  s.unref();
  return new Promise((r) => s.listen(0, "127.0.0.1", () => r({ s, port: s.address().port })));
}

const reply = (res, text) => {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ choices: [{ message: { content: text }, finish_reason: "stop" }],
                           usage: { prompt_tokens: 9, completion_tokens: 4 } }));
};

function withEnv(vars, fn) {
  const saved = {};
  for (const [k, v] of Object.entries(vars)) { saved[k] = process.env[k]; process.env[k] = v; }
  return (async () => { try { return await fn(); } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  } })();
}

const soloGemini = (port, extra = {}) => ({
  GEMINI_API_KEY: "k", GROQ_API_KEY: "", OPENROUTER_API_KEY: "", CEREBRAS_API_KEY: "",
  GEMINI_BASE_URL: `http://127.0.0.1:${port}/v1`, AI_MAX_ATTEMPTS: "3", ...extra,
});

test("an overloaded provider is retried, not abandoned", async (t) => {
  let hits = 0;
  const { s, port } = await server((req, res) => {
    hits++;
    if (hits < 3) {
      res.writeHead(503, { "retry-after": "0", "content-type": "application/json" });
      return res.end(JSON.stringify({ error: { code: 503,
        message: "This model is currently experiencing high demand." } }));
    }
    reply(res, "RECOVERED");
  });
  t.after(() => s.close());

  const out = await withEnv(soloGemini(port), () =>
    new Client({ preferred: "gemini" }).complete(Stage.SPEC_EXTRACT, SPEC_EXTRACT_SYSTEM, "go"));

  assert.equal(out.text, "RECOVERED");
  assert.equal(hits, 3, "it kept trying the provider the user actually wants");
});

test("a retired model ID is replaced from the provider's own listing", async (t) => {
  const seen = [];
  const { s, port } = await server((req, res, body) => {
    if (req.url.endsWith("/models")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ data: [
        { id: "whisper-large-v3" },            // not a chat model
        { id: "llama-4-70b-versatile" },       // the family we asked for
        { id: "some-unrelated-model" },
      ] }));
    }
    seen.push(body.model);
    if (body.model === "llama-3.3-70b-versatile") {
      res.writeHead(404, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: {
        message: "The model `llama-3.3-70b-versatile` does not exist or you do not have access to it.",
        code: "model_not_found" } }));
    }
    reply(res, "ANSWERED BY THE REPLACEMENT");
  });
  t.after(() => s.close());

  const out = await withEnv({
    GEMINI_API_KEY: "", GROQ_API_KEY: "k", OPENROUTER_API_KEY: "", CEREBRAS_API_KEY: "",
    GROQ_BASE_URL: `http://127.0.0.1:${port}/v1`,
    GROQ_MODEL: "llama-3.3-70b-versatile", AI_MAX_ATTEMPTS: "3",
  }, () => new Client({ preferred: "groq" }).complete(Stage.SPEC_EXTRACT, SPEC_EXTRACT_SYSTEM, "go"));

  assert.equal(out.text, "ANSWERED BY THE REPLACEMENT");
  assert.equal(seen[0], "llama-3.3-70b-versatile", "it tried what was configured first");
  assert.equal(seen[1], "llama-4-70b-versatile", "then the closest thing actually served");
});

test("retries are bounded, then it moves on", async (t) => {
  let hits = 0;
  const { s, port } = await server((req, res) => {
    hits++;
    res.writeHead(503, { "retry-after": "0" });
    res.end(JSON.stringify({ error: { message: "high demand" } }));
  });
  t.after(() => s.close());

  await assert.rejects(
    withEnv(soloGemini(port, { AI_MAX_ATTEMPTS: "2" }), () =>
      new Client({ preferred: "gemini" }).complete(Stage.SPEC_EXTRACT, SPEC_EXTRACT_SYSTEM, "go")),
    /every provider failed/);
  assert.equal(hits, 3, "initial attempt plus two retries, then it gives up");
});

test("backoff honours Retry-After and otherwise grows", () => {
  assert.equal(backoffMs(0, "5"), 5000, "the vendor's own figure wins");
  assert.equal(backoffMs(0, "9999"), 30_000, "but is capped");
  assert.ok(backoffMs(2, null) > backoffMs(0, null), "otherwise it grows with attempts");
  assert.ok(backoffMs(9, null) <= 16_400, "and is bounded");
});

test("only model-shaped 404s trigger a lookup", () => {
  assert.ok(isModelMissing(404, "The model `x` does not exist"));
  assert.ok(isModelMissing(400, "model_not_found"));
  assert.ok(!isModelMissing(404, "organization not found"), "an unrelated 404 is not a model problem");
  assert.ok(!isModelMissing(503, "The model is experiencing high demand"), "503 is transient, not missing");
});

test("model choice prefers the same family and skips non-chat models", () => {
  const available = ["whisper-large-v3", "text-embedding-3", "llama-4-70b", "qwen-3-coder"];
  assert.equal(chooseModel(available, "llama-3.3-70b-versatile"), "llama-4-70b");
  assert.equal(chooseModel(available, "qwen-2.5-coder-32b"), "qwen-3-coder");
  assert.equal(chooseModel(["whisper-large-v3"], "llama-3"), null, "nothing usable is honest");
  assert.equal(chooseModel(available, "llama-4-70b"), "llama-4-70b", "an exact match is kept");
});

test("a speech model is never substituted for a chat model", () => {
  // Observed: a Groq key serving only guard, speech and whisper models had
  // canopylabs/orpheus-arabic-saudi chosen to write a connector.
  const groqReality = [
    "meta-llama/llama-prompt-guard-2-86m",
    "canopylabs/orpheus-v1-english",
    "meta-llama/llama-prompt-guard-2-22m",
    "whisper-large-v3-turbo",
    "whisper-large-v3",
  ];
  assert.equal(chooseModel(groqReality, "groq/compound"), null,
    "no chat model means no substitution, not a bad one");

  assert.equal(isChatModel("canopylabs/orpheus-arabic-saudi"), false, "text to speech");
  assert.equal(isChatModel("meta-llama/llama-prompt-guard-2-86m"), false, "a guard model");
  assert.equal(isChatModel("whisper-large-v3-turbo"), false, "speech to text");
  assert.equal(isChatModel("text-embedding-3-large"), false, "embeddings");
});

test("real chat models are still recognised", () => {
  for (const id of ["gemini-3.8-flash", "models/gemini-pro-latest", "llama-4-70b-versatile",
                    "qwen-3-coder", "groq/compound", "deepseek-chat", "gpt-5-mini",
                    "mistral-large-latest", "gemma-3-27b-it"]) {
    assert.equal(isChatModel(id), true, `${id} should be usable`);
  }
});

test("an unfamiliar model type is refused rather than guessed at", () => {
  // The denylist cannot know every future model type, so a positive signal is
  // required: something with no recognisable chat family is not chosen.
  assert.equal(chooseModel(["acme/holographic-renderer-v2"], "llama-3"), null);
});

test("a spent quota is told apart from a transient rate limit", () => {
  assert.ok(isQuotaExhausted(429,
    "You exceeded your current quota, please check your plan and billing details."));
  assert.ok(isQuotaExhausted(429, '{"code":"insufficient_quota"}'));
  assert.ok(!isQuotaExhausted(429, "Too many requests, slow down"),
    "an ordinary rate limit still gets retried");
  assert.ok(!isQuotaExhausted(503, "exceeded your current quota"),
    "only 429 counts");
});

test("a spent quota does not burn the retry budget", async (t) => {
  let hits = 0;
  const { s, port } = await server((req, res) => {
    hits++;
    res.writeHead(429, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: { code: 429,
      message: "You exceeded your current quota, please check your plan and billing details." } }));
  });
  t.after(() => s.close());

  await assert.rejects(
    withEnv(soloGemini(port), () =>
      new Client({ preferred: "gemini" }).complete(Stage.SPEC_EXTRACT, SPEC_EXTRACT_SYSTEM, "go")),
    (e) => {
      assert.match(e.message, /quota exhausted/, "it says what actually happened");
      return true;
    });
  assert.equal(hits, 1, "no point retrying a quota that resets tomorrow");
});

test("a per-request size cap is told apart from a context window", () => {
  const groq413 = "Request too large for model `openai/gpt-oss-20b` ... on tokens per minute " +
                  "(TPM): Limit 8000, Requested 32175, please reduce your message size";
  assert.ok(isTooLarge(413, groq413), "413 with a TPM message is a size refusal");
  assert.equal(parseTokenLimit(groq413), 8000, "the accepted size is read from the message");
  assert.ok(!isTooLarge(503, "high demand"), "a busy model is not a size problem");
  assert.ok(!isTooLarge(429, "Too many requests, slow down"),
    "an ordinary rate limit is not a size problem either");
});

test("an oversized payload is trimmed to what the key accepts, not abandoned", async (t) => {
  // Observed: Groq's free tier serves a 131k-context model behind an 8k
  // per-minute cap and refuses a 32k prompt with 413. Sending the whole
  // reference in one prompt is the preferred path, not a requirement — a
  // smaller excerpt read by a model that will accept it beats no integration.
  const seen = [];
  const { s, port } = await server((req, res, body) => {
    seen.push((body.messages ?? []).reduce((n, m) => n + (m.content?.length ?? 0), 0));
    reply(res, "READ THE EXCERPT");
  });
  t.after(() => s.close());

  const out = await withEnv({
    GEMINI_API_KEY: "", GROQ_API_KEY: "k", OPENROUTER_API_KEY: "", CEREBRAS_API_KEY: "",
    GROQ_BASE_URL: `http://127.0.0.1:${port}/v1`, GROQ_TPM: "8000",
  }, () => new Client({ preferred: "groq" })
        .complete(Stage.SPEC_EXTRACT, SPEC_EXTRACT_SYSTEM, "go", "x".repeat(200_000)));

  assert.equal(out.text, "READ THE EXCERPT");
  assert.equal(seen.length, 1, "the oversized request was never sent");
  assert.ok(seen[0] / 4 < 8000, `the request that WAS sent fits the cap (~${Math.round(seen[0] / 4)} tokens)`);
  assert.ok(out.trimmedDocs, "and the caller is told the reading was partial");
  assert.equal(out.trimmedDocs.from, 50_000, "it reports what the documentation was");
  assert.ok(out.trimmedDocs.to < 8000, "and what it had to cut to");
});

test("nothing is trimmed when the provider can take the whole thing", async (t) => {
  const { s, port } = await server((req, res) => reply(res, "WHOLE THING"));
  t.after(() => s.close());

  const out = await withEnv(soloGemini(port), () =>
    new Client({ preferred: "gemini" })
      .complete(Stage.SPEC_EXTRACT, SPEC_EXTRACT_SYSTEM, "go", "x".repeat(40_000)));

  assert.equal(out.text, "WHOLE THING");
  assert.equal(out.trimmedDocs, null, "a reading that was complete says so");
});
