import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Client } from "../builder/pipeline.mjs";
import { Stage } from "../builder/models.mjs";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Run one completion against a stub that streams `parts`, `gap` ms apart. */
async function ask(t, { parts, gap = 0, hang = false }) {
  let calls = 0;
  const server = createServer(async (req, res) => {
    calls++;
    req.resume();
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const p of parts) { await wait(gap); res.write(`data: ${typeof p === "string" ? p : JSON.stringify(p)}\n\n`); }
    if (!hang) res.end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const saved = { ...process.env };
  for (const k of Object.keys(process.env)) if (/_API_KEY(_\d)?$/.test(k)) delete process.env[k];
  Object.assign(process.env, {
    GEMINI_API_KEY: "stub", GEMINI_BASE_URL: `http://127.0.0.1:${server.address().port}`, AI_TIMEOUT_MS: "500", AI_MAX_ATTEMPTS: "0",
  });
  t.after(() => {
    server.closeAllConnections(); server.close();
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  });
  const reply = new Client().complete(Stage.CODEGEN, "s", "u");
  return { reply, calls: () => calls };
}
const delta = (content, finish_reason = null) => ({ choices: [{ delta: { content }, finish_reason }] });

test("a slow model that keeps writing outlives the timeout", async (t) => {
  const parts = [..."abcdefgh"].map((c) => delta(c));
  parts.push(delta("", "stop"), { choices: [], usage: { prompt_tokens: 3, completion_tokens: 8 } }, "[DONE]");
  const { reply, calls } = await ask(t, { parts, gap: 100 });   // ~1.1s against a 0.5s limit
  const r = await reply;
  assert.equal(r.text, "abcdefgh");
  assert.equal(r.tokensOut, 8);
  assert.equal(calls(), 1);
});

test("a model that goes silent part way is still given up on", async (t) => {
  const { reply } = await ask(t, { parts: [delta("half")], hang: true });
  await assert.rejects(reply, (e) => e.kind === "timeout");
});

test("a stream that ends early is never passed off as a finished reply", async (t) => {
  const { reply } = await ask(t, { parts: [delta("half")] });
  await assert.rejects(reply, (e) => e.kind === "busy");
});

