#!/usr/bin/env node
/**
 * The generator. Docs in, connector out.
 *
 *   export GEMINI_API_KEY=...
 *   node generate.mjs --vendor calendly --lang node
 *   node generate.mjs --vendor stripe --url https://docs.stripe.com/api --lang node
 *
 * What it actually does:
 *
 *   1. load the vendor's documentation from docs/<vendor>/
 *   2. Gemini reads ALL of it in one prompt and returns an IntegrationSpec
 *   3. the spec is structurally validated and written to disk for review
 *   4. Gemini writes the connector from the spec, in the requested language
 *   5. static gates run on the result
 *   6. blocking findings go back to the model as a repair instruction
 *
 * Nothing here is pre-baked. `generated/calendly/` in this repo is the output
 * of a previous run, kept so the tests and verifier work without an API key;
 * this script is what produced that shape and writes a fresh one to out/.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { CODEGEN_SYSTEM, TARGETS, buildUserPrompt } from "./builder/codegen.mjs";
import { loadBundled, fetchDocs } from "./builder/docIngest.mjs";
import { PROVIDERS, chain, fits, availableProviders } from "./builder/models.mjs";
import { BuildRun, Client } from "./builder/pipeline.mjs";
import { endpointsFor } from "./builder/spec.mjs";
import { extractSpec, generateCode, SPEC_CONFIDENCE_FLOOR } from "./builder/stages.mjs";
import { load as loadEnv } from "./builder/env.mjs";

const ROOT = dirname(fileURLToPath(import.meta.url));
const RULE = "─".repeat(74);

async function main() {
  const { values } = parseArgs({ options: {
    vendor: { type: "string", default: "calendly" },
    url: { type: "string" },
    lang: { type: "string", default: "node" },
    out: { type: "string" },
    scopes: { type: "string", default: "seats,meetings" },
    fields: { type: "string", default: "identity,usage" },
    provider: { type: "string" },
    "max-repair": { type: "string", default: "2" },
    plan: { type: "boolean", default: false },
  }, allowPositionals: true });

  loadEnv(join(ROOT, ".env"));

  const target = TARGETS[values.lang];
  if (!target) { console.log(`unknown --lang '${values.lang}'. Use: ${Object.keys(TARGETS).join(", ")}`); return 2; }
  // resolve(), not join(): an absolute --out must stay absolute.
  const outDir = values.out ? resolve(process.cwd(), values.out)
                            : join(ROOT, "out", `${values.vendor}-${values.lang}`);
  const scopes = values.scopes.split(",").map((s) => s.trim()).filter(Boolean);
  const fields = values.fields.split(",").map((s) => s.trim()).filter(Boolean);
  const maxRepair = Number(values["max-repair"]);

  // --url points the builder at a vendor it has never seen. The pages are
  // written into docs/<vendor>/ so every later run is offline and reproducible.
  if (values.url) {
    console.log(`\n  fetching documentation from ${values.url} …`);
    try {
      const { written, trust } = await fetchDocs(values.url, values.vendor, ROOT);
      console.log(`  saved ${written.length} file(s) to docs/${values.vendor}/  [trust: ${trust}]`);
    } catch (e) { console.log(`  ${e.message}`); return 2; }
  }

  let docs, docNames;
  try { ({ text: docs, names: docNames } = loadBundled(ROOT, values.vendor)); }
  catch (e) {
    console.log(e.message);
    console.log(`  tip: node generate.mjs --vendor ${values.vendor} --url https://their-docs.example/reference`);
    return 2;
  }
  const docTokens = Math.round(docs.length / 4);

  console.log(`\n${RULE}\n  Integration Builder — ${values.vendor} → ${target.label}\n${RULE}`);
  console.log(`  documentation   ${docNames.length} files, ${docs.length.toLocaleString()} chars (~${docTokens.toLocaleString()} tokens)`);
  for (const n of docNames) console.log(`                    ${n}`);
  console.log(`  scopes          ${scopes.join(", ")}`);
  console.log(`  fields          ${fields.join(", ")}`);
  console.log(`  output          ${outDir}`);
  console.log(`  gate engine     ${target.gateEngine}${target.gateEngine === "parse" ? "  (parsed by Node, then pattern rules)" : "  (pattern rules only)"}`);

  const order = chain(values.provider);
  const have = availableProviders();
  console.log(`\n  provider chain  ${order.join(" → ")}`);
  console.log(`  keys present    ${have.length ? have.join(", ") : "NONE"}`);
  for (const name of order) {
    const p = PROVIDERS[name];
    console.log(`                    ${name.padEnd(11)} ${p.contextTokens.toLocaleString().padStart(9)} ctx   ${fits(name, docTokens) ? "fits" : "TOO SMALL for this doc set"}`);
  }

  if (values.plan) { console.log(`\n  --plan given, nothing called.\n${RULE}\n`); return 0; }
  if (!have.length) {
    console.log(`\n  No provider key found. Set one and re-run:\n    export GEMINI_API_KEY=...     # aistudio.google.com/apikey\n${RULE}\n`);
    return 2;
  }

  const client = new Client({ preferred: values.provider });
  const run = new BuildRun(values.vendor);
  mkdirSync(outDir, { recursive: true });

  // ------------------------------------------------------------------ spec
  console.log(`\n${RULE}\n  STAGE 1  READING THE DOCUMENTATION\n${RULE}`);
  const specStage = await extractSpec({ client, run, vendor: values.vendor, docs });
  if (!specStage.spec) {
    writeFileSync(join(outDir, "spec.raw.txt"), specStage.raw);
    console.log(`  model did not return valid JSON: ${specStage.parseError}`);
    console.log(`  raw response saved to ${join(outDir, "spec.raw.txt")}`);
    return 1;
  }
  const spec = specStage.spec;
  const specRes = { model: specStage.model, tokensIn: specStage.tokensIn, tokensOut: specStage.tokensOut };
  const problems = specStage.problems;
  let t0 = Date.now() - specStage.seconds * 1000;
  writeFileSync(join(outDir, "spec.json"), JSON.stringify(spec, null, 2));
  console.log(`  model           ${specRes.model}`);
  console.log(`  took            ${((Date.now() - t0) / 1000).toFixed(1)}s   in ${specRes.tokensIn.toLocaleString()} tok / out ${specRes.tokensOut.toLocaleString()} tok`);
  console.log(`  auth            ${spec.auth.kind}${spec.auth.refresh_token_rotates ? "  [refresh rotates]" : ""}`);
  console.log(`  pagination      ${spec.pagination.kind} via ${spec.pagination.token_param}`);
  console.log(`  rate limit      ${spec.rate_limit.requests}/${spec.rate_limit.window_seconds}s per ${spec.rate_limit.scope}`);
  console.log(`  endpoints       ${spec.endpoints.length} (users=${endpointsFor(spec, "users").length}, usage=${endpointsFor(spec, "usage").length})`);
  console.log(`  confidence      ${spec.confidence ?? "not reported by the model"}`);
  console.log(`  spec written    ${join(outDir, "spec.json")}`);
  if (spec.conventions.length) {
    console.log(`\n  conventions the model extracted:`);
    for (const c of spec.conventions.slice(0, 5)) console.log(`    • ${c.slice(0, 92)}`);
  }
  if (spec.open_questions.length) {
    console.log(`\n  open questions (asked, not guessed):`);
    for (const q of spec.open_questions.slice(0, 5)) console.log(`    ? ${q.slice(0, 92)}`);
  }
  if (problems.length) { console.log(`\n  SPEC GATE FAILED: ${problems.join("; ")}`); return 1; }
  if (specStage.lowConfidence) {
    console.log(specStage.confidenceReported
      ? `\n  SPEC GATE FAILED: confidence ${spec.confidence} below ${SPEC_CONFIDENCE_FLOOR.toFixed(2)} — needs human review`
      : "\n  SPEC GATE FAILED: the model returned no confidence score, so this cannot clear " +
        "automatically — needs human review");
    return 1;
  }
  console.log(`\n  spec gate       PASS`);

  // --------------------------------------------------------------- codegen
  // Stage 2, the gates and the repair loop all live in builder/stages.mjs so
  // the web app drives exactly this pipeline rather than a second copy of it.
  console.log(`\n${RULE}\n  STAGE 2  WRITING THE CONNECTOR\n${RULE}`);

  const onLog = (e) => {
    if (e.stage === "codegen" && e.event === "done") {
      console.log(`  model           ${e.model}`);
      console.log(`  took            ${e.seconds.toFixed(1)}s`);
      for (const f of e.files) console.log(`                    ${f}`);
    }
    if (e.stage === "gates" && e.event === "checked") {
      console.log(`\n${RULE}\n  STAGE 3  STATIC GATES${e.attempt ? `  (after repair ${e.attempt})` : ""}\n${RULE}`);
      console.log(`  analysed        ${e.coverage.parse.length} parsed, ${e.coverage.text.length} by text rules, ${e.coverage.none.length} not analysed`);
      console.log(`\n  ${e.summary.split("\n").join("\n  ")}`);
    }
    if (e.stage === "repair" && e.event === "start") {
      console.log(`\n  sending ${e.blocking} blocking findings back for repair…`);
    }
    if (e.stage === "repair" && e.event === "done") {
      console.log(`  rewrote         ${e.rewrote.join(", ")}  (${e.model})`);
    }
    if (e.event === "unparseable" && e.stage === "repair") {
      console.log("  repair produced nothing parseable; stopping.");
    }
  };

  const code = await generateCode({
    client, run, spec, docs, target, vendor: values.vendor,
    scopes, fields, maxRepair, outDir, onLog,
  });

  if (!Object.keys(code.files).length) {
    writeFileSync(join(outDir, "codegen.raw.txt"), code.raw);
    console.log(`  model returned no parseable files; raw saved to ${join(outDir, "codegen.raw.txt")}`);
    return 1;
  }
  const files = code.files;
  const findings = code.findings;
  console.log(`  allowlist       ${code.allowedHosts.join(", ")}`);

  const usage = run.usage();
  writeFileSync(join(outDir, "run.json"), JSON.stringify({
    vendor: values.vendor, language: values.lang, generatedAt: new Date().toISOString(),
    docs: docNames, docTokensEstimate: docTokens, scopes, fields,
    specConfidence: spec.confidence, gateEngine: target.gateEngine,
    gateCoverage: code.coverage, findings,
    blocking: code.blocking, stages: run.results, usage,
    files: Object.keys(files).sort(),
  }, null, 2));

  console.log(`\n${RULE}\n  RESULT\n${RULE}`);
  console.log(`  files written   ${Object.keys(files).length} → ${outDir}`);
  console.log(`  run record      ${join(outDir, "run.json")}`);
  console.log(`  tokens          in ${usage.tokensIn.toLocaleString()} / out ${usage.tokensOut.toLocaleString()}   cost $0.00 (free tier)`);
  for (const [prov, s] of Object.entries(usage.byProvider)) console.log(`                    ${prov.padEnd(12)} ${s.calls} calls`);
  if (code.blocking) {
    console.log(`\n  BLOCKED — ${code.blocking} finding(s) survived repair.`);
    console.log(`  Not eligible for a sandbox run, let alone a production credential.`);
    return 1;
  }
  console.log(`\n  gates           PASS`);
  console.log(`  next            node verify.js ${outDir}`);
  console.log(`${RULE}\n`);
  return 0;
}

process.exitCode = await main();
