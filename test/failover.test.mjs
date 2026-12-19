/**
 * Provider failover.
 *
 * This exists because of a real failure: Google retired gemini-2.5-pro for new
 * API keys, the provider answered 404, and the pipeline threw instead of trying
 * the next provider in the chain. The old code reasoned that anything other
 * than a rate limit or a 5xx "will fail identically on the next provider",
 * which is wrong for the most likely failure of all -- model names are
 * per-provider, and so are keys.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

import { Client, SPEC_EXTRACT_SYSTEM } from "../builder/pipeline.mjs";
import { Stage } from "../builder/models.mjs";

/** A stub provider that answers with a fixed status and body. */
function stub(handler) {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => handler(JSON.parse(body || "{}"), res));
  });
  server.unref();
  return new Promise((r) => server.listen(0, "127.0.0.1",
    () => r({ server, port: server.address().port })));
}

const ok = (text) => (req, res) => {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ choices: [{ message: { content: text } }],
                           usage: { prompt_tokens: 10, completion_tokens: 5 } }));
};

const fail = (status, message) => (req, res) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: { code: status, message } }));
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

test("a retired model (404) fails over to the next provider", async (t) => {
  const dead = await stub(fail(404, "This model models/gemini-2.5-pro is no longer available to new users."));
  const live = await stub(ok("SECOND PROVIDER ANSWERED"));
  t.after(() => { dead.server.close(); live.server.close(); });

  const res = await withEnv({
    GEMINI_API_KEY: "k1", GROQ_API_KEY: "k2",
    GEMINI_BASE_URL: `http://127.0.0.1:${dead.port}/v1`,
    GROQ_BASE_URL: `http://127.0.0.1:${live.port}/v1`,
    OPENROUTER_API_KEY: "", CEREBRAS_API_KEY: "",
  }, () => new Client({ preferred: "gemini" })
        .complete(Stage.SPEC_EXTRACT, SPEC_EXTRACT_SYSTEM, "go"));

  assert.equal(res.text, "SECOND PROVIDER ANSWERED");
  assert.match(res.model, /^groq\//, "the answer came from the fallback provider");
});

test("a revoked key (401) also fails over rather than stopping the run", async (t) => {
  const dead = await stub(fail(401, "API key not valid"));
  const live = await stub(ok("FALLBACK OK"));
  t.after(() => { dead.server.close(); live.server.close(); });

  const res = await withEnv({
    GEMINI_API_KEY: "bad", GROQ_API_KEY: "good",
    GEMINI_BASE_URL: `http://127.0.0.1:${dead.port}/v1`,
    GROQ_BASE_URL: `http://127.0.0.1:${live.port}/v1`,
    OPENROUTER_API_KEY: "", CEREBRAS_API_KEY: "",
  }, () => new Client({ preferred: "gemini" })
        .complete(Stage.SPEC_EXTRACT, SPEC_EXTRACT_SYSTEM, "go"));

  assert.equal(res.text, "FALLBACK OK");
});

test("when every provider fails, the error says how to fix it", async (t) => {
  const dead = await stub(fail(404, "model is no longer available"));
  t.after(() => dead.server.close());

  await assert.rejects(
    withEnv({
      GEMINI_API_KEY: "k", GROQ_API_KEY: "", OPENROUTER_API_KEY: "", CEREBRAS_API_KEY: "",
      GEMINI_BASE_URL: `http://127.0.0.1:${dead.port}/v1`,
    }, () => new Client({ preferred: "gemini" })
          .complete(Stage.SPEC_EXTRACT, SPEC_EXTRACT_SYSTEM, "go")),
    (e) => {
      assert.match(e.message, /every provider failed/);
      assert.match(e.message, /GEMINI_MODEL=/, "the message names the override that fixes it");
      return true;
    },
  );
});

test("the model override is honoured for any provider", async (t) => {
  let sawModel = null;
  const srv = await stub((req, res) => {
    sawModel = req.model;
    ok("fine")(req, res);
  });
  t.after(() => srv.server.close());

  await withEnv({
    GEMINI_API_KEY: "k", GROQ_API_KEY: "", OPENROUTER_API_KEY: "", CEREBRAS_API_KEY: "",
    GEMINI_BASE_URL: `http://127.0.0.1:${srv.port}/v1`,
    GEMINI_MODEL: "gemini-9.9-experimental",
  }, () => new Client({ preferred: "gemini" })
        .complete(Stage.SPEC_EXTRACT, SPEC_EXTRACT_SYSTEM, "go"));

  assert.equal(sawModel, "gemini-9.9-experimental",
    "a user can follow a vendor's rename without editing the source");
});

/**
 * A second key for the SAME provider.
 *
 * The real failure this answers: a free Gemini key runs out mid-afternoon and
 * every later run silently drops to a weaker model on another provider. A
 * second Gemini key keeps the same model and the same quality.
 */
test("a spent quota moves to the next key of the same provider, not the next provider",
  async (t) => {
    // One endpoint, two keys: the first is out of quota, the second works.
    // The stub helper above ignores headers, and the header is the whole
    // point here, so this one is written out.
    const seen = [];
    const srv = createServer((req, res) => {
      const key = (req.headers.authorization ?? "").replace("Bearer ", "");
      seen.push(key);
      if (key === "spent") {
        res.writeHead(429, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: { message: "You exceeded your current quota." } }));
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: "SECOND KEY ANSWERED" } }],
                               usage: { prompt_tokens: 10, completion_tokens: 5 } }));
    });
    srv.unref();
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    const other = await stub(ok("WRONG PROVIDER"));
    t.after(() => { srv.close(); other.server.close(); });

    const res = await withEnv({
      GEMINI_API_KEY: "spent", GEMINI_API_KEY_2: "fresh", GROQ_API_KEY: "g",
      GEMINI_BASE_URL: `http://127.0.0.1:${srv.address().port}/v1`,
      GROQ_BASE_URL: `http://127.0.0.1:${other.port}/v1`,
      OPENROUTER_API_KEY: "", CEREBRAS_API_KEY: "", NVIDIA_API_KEY: "",
    }, () => new Client({ preferred: "gemini" })
          .complete(Stage.SPEC_EXTRACT, SPEC_EXTRACT_SYSTEM, "go"));

    assert.equal(res.text, "SECOND KEY ANSWERED");
    assert.match(res.model, /^gemini\//, "it stayed on the same provider");
    assert.deepEqual(seen, ["spent", "fresh"], "it tried each key once, in order");
  });

test("commas in one variable are several keys", async (t) => {
  const seen = [];
  const srv = createServer((req, res) => {
    const key = (req.headers.authorization ?? "").replace("Bearer ", "");
    seen.push(key);
    if (key !== "third") {
      res.writeHead(429, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: { message: "insufficient_quota" } }));
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: "THIRD KEY" } }],
                             usage: { prompt_tokens: 1, completion_tokens: 1 } }));
  });
  srv.unref();
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  t.after(() => srv.close());

  const res = await withEnv({
    GEMINI_API_KEY: "first, second", GEMINI_API_KEY_2: "third",
    GEMINI_BASE_URL: `http://127.0.0.1:${srv.address().port}/v1`,
    GROQ_API_KEY: "", OPENROUTER_API_KEY: "", CEREBRAS_API_KEY: "", NVIDIA_API_KEY: "",
  }, () => new Client({ preferred: "gemini" })
        .complete(Stage.SPEC_EXTRACT, SPEC_EXTRACT_SYSTEM, "go"));

  assert.equal(res.text, "THIRD KEY");
  assert.deepEqual(seen, ["first", "second", "third"]);
});
