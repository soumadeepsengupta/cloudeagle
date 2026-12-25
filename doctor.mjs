#!/usr/bin/env node
/**
 * Checks the model providers and says precisely what is wrong.
 *
 * "The model call failed" is a true statement that helps nobody. This asks
 * each configured provider three questions in order -- is there a key, what
 * models do you actually serve, and will you answer a one-token request --
 * and prints the first answer that explains the failure.
 *
 *   node doctor.mjs
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { load as loadEnv } from "./builder/env.mjs";
import { PROVIDERS, Stage, availableProviders, baseUrlFor, chain, keysFor, pick } from "./builder/models.mjs";
import { chooseModel, isChatModel, listModels } from "./builder/resilience.mjs";

const ROOT = dirname(fileURLToPath(import.meta.url));
loadEnv(join(ROOT, ".env"));

const RULE = "─".repeat(66);
const ok = (m) => console.log(`  \x1b[32m✓\x1b[0m ${m}`);
const bad = (m) => console.log(`  \x1b[31m✕\x1b[0m ${m}`);
const info = (m) => console.log(`    ${m}`);

console.log(`\n${RULE}\n  PROVIDER DOCTOR\n${RULE}`);

// ---------------------------------------------------------------- build check
// A fix that is not in the copy being run explains more failures than any
// provider problem does. Check the files, not the memory of having fixed them.
const { existsSync, readFileSync } = await import("node:fs");
const checks = [
  ["retry + model discovery", () => existsSync(join(ROOT, "builder", "resilience.mjs"))],
  ["confidence unknown-state", () =>
    readFileSync(join(ROOT, "builder", "spec.mjs"), "utf8").includes("readConfidence")],
  ["multi-format codegen parser", () =>
    readFileSync(join(ROOT, "builder", "pipeline.mjs"), "utf8").includes("fromFences")],
  ["truncation detection", () =>
    readFileSync(join(ROOT, "builder", "pipeline.mjs"), "utf8").includes("finish_reason")],
];
const missing = [];
for (const [label, test] of checks) {
  let passed = false;
  try { passed = test(); } catch { passed = false; }
  if (passed) ok(`build has: ${label}`);
  else { bad(`build is MISSING: ${label}`); missing.push(label); }
}
if (missing.length) {
  console.log("");
  bad("This copy predates fixes that address known failures.");
  info("Replace the folder with the latest zip (keep your .env), or re-apply");
  info("the fixes, before debugging anything below.");
}
console.log("");

const present = availableProviders();
if (!present.length) {
  bad("No provider key found in .env");
  info("Add GEMINI_API_KEY=... (get one at aistudio.google.com/apikey)");
  info("The .env must sit next to this file, not inside app/");
  process.exit(1);
}
ok(`keys present: ${present.join(", ")}`);

let anyWorking = false;

for (const name of chain(process.env.AI_PROVIDER)) {
  const provider = PROVIDERS[name];
  const keys = keysFor(name);
  const key = keys[0];
  console.log(`\n${RULE}\n  ${provider.name}\n${RULE}`);

  if (!key) {
    info(`no ${provider.apiKeyEnv} set — skipped`);
    continue;
  }

  const baseUrl = baseUrlFor(name);
  info(`endpoint  ${baseUrl}`);
  keys.forEach((k, i) => info(
    `key ${i + 1}     ${k.slice(0, 6)}…${k.slice(-4)} (${k.length} chars)`));
  if (keys.length > 1) {
    ok(`${keys.length} keys: if one runs out of quota the run continues on the next, ` +
       "same provider and same model");
  } else {
    info(`one key. Add ${provider.apiKeyEnv}_2 for a fallback that keeps the same model ` +
         "when this one's quota runs out");
  }

  // ---- 1. what does it serve? ----
  let models = null;
  try {
    models = await listModels(baseUrl, key, { timeoutMs: 20_000 });
    const chat = models.filter(isChatModel);
    ok(`serves ${models.length} model(s), ${chat.length} of them chat-capable`);
    if (chat.length) {
      info("chat-capable models this key can use:");
      for (const id of chat.slice(0, 20)) info(`  ${id}`);
      if (chat.length > 20) info(`  … and ${chat.length - 20} more`);
      info(`pin one with ${name.toUpperCase()}_MODEL=<id> in .env if you want to choose`);
    }
    if (!chat.length) {
      bad("None of them can hold a conversation.");
      info(`serves: ${models.slice(0, 6).join(", ")}`);
      info("Those are speech, guard or embedding models. This key is scoped to");
      info("the wrong product — create one with chat/completions access.");
      continue;
    }
  } catch (e) {
    bad(`cannot list models: ${e.message}`);
    if (/401|403/.test(e.message)) {
      info("That is an authentication failure — the key is wrong, revoked,");
      info("or belongs to a different project. Generate a fresh one.");
    } else if (/fetch failed|ENOTFOUND|EAI_AGAIN|timeout/i.test(e.message)) {
      info("The endpoint was unreachable. Check your network, proxy or VPN.");
    }
    continue;
  }

  // ---- 2. is the routed model among them? ----
  for (const stage of [Stage.SPEC_EXTRACT, Stage.CODEGEN]) {
    const choice = pick(stage, name);
    if (models.includes(choice.model)) {
      ok(`${stage}: ${choice.model}`);
      continue;
    }
    const alt = chooseModel(models, choice.model);
    bad(`${stage}: ${choice.model} is NOT served`);
    const overrideVar = `${name.toUpperCase()}_MODEL`;
    if (process.env[overrideVar] === choice.model) {
      info(`${overrideVar}=${choice.model} in your .env is pinning this.`);
      info(`Delete that line to use the built-in default, or set a served model.`);
    }
    if (alt) {
      info(`the builder will substitute ${alt} automatically`);
      info(`to pin it instead, set ${name.toUpperCase()}_MODEL=${alt} in .env`);
    } else {
      info("and nothing comparable is offered by this provider");
    }
    info(`available: ${models.slice(0, 8).join(", ")}${models.length > 8 ? " …" : ""}`);
  }

  // ---- 3. will it actually answer? ----
  const choice = pick(Stage.SPEC_EXTRACT, name);
  const model = models.includes(choice.model) ? choice.model : chooseModel(models, choice.model);
  if (!model) continue;

  const started = Date.now();
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model, max_tokens: 16, temperature: 0,
        messages: [{ role: "user", content: "Reply with the single word: ready" }],
      }),
      signal: AbortSignal.timeout(60_000),
    });
    const secs = ((Date.now() - started) / 1000).toFixed(1);

    if (res.ok) {
      const data = await res.json();
      const text = (data.choices?.[0]?.message?.content ?? "").trim();
      if (text) { ok(`live call OK in ${secs}s — "${text.slice(0, 40)}"`); anyWorking = true; }
      else bad(`answered in ${secs}s but the content was empty`);
      continue;
    }

    const body = (await res.text()).slice(0, 220);
    bad(`live call returned ${res.status} after ${secs}s`);
    info(body);
    if (res.status === 429) {
      info("Free-tier quota is spent. Wait for the window to reset, or add a");
      info("second provider key so the chain has somewhere to fall back to.");
    } else if (res.status === 503) {
      info("Transient overload. The builder retries this automatically;");
      info("raise AI_MAX_ATTEMPTS if you see it often.");
    } else if (res.status === 401 || res.status === 403) {
      info("The key is not valid for this endpoint.");
    }
  } catch (e) {
    bad(`live call threw: ${e.message}`);
    if (/timeout/i.test(e.message)) info("The provider did not answer within 60s.");
  }
}

console.log(`\n${RULE}`);
if (anyWorking) {
  ok("At least one provider answered. Generation should work.");
  process.exit(0);
}
bad("No provider answered a live call. The detail above says why.");
process.exit(1);
