/**
 * The two pipeline stages, with no printing and no process exit.
 *
 * generate.mjs (CLI) and server.mjs (web) both drive the builder, and the
 * wizard has to stop between the stages so a human can read the spec before
 * any code is written. If each entry point orchestrated the model calls
 * itself there would be two implementations of the same pipeline, and the
 * tests would only ever cover one of them. So the orchestration lives here
 * and the callers only decide how to report it.
 *
 * Callers pass onLog to receive progress as it happens; the CLI prints it,
 * the server streams it to the browser.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";

import * as gates from "./gates.mjs";
import { CODEGEN_SYSTEM, buildUserPrompt } from "./codegen.mjs";
import { Stage, chain, fits, availableProviders, PROVIDERS } from "./models.mjs";
import { SPEC_EXTRACT_SYSTEM, parseFiles, readJsonReply, stageResult } from "./pipeline.mjs";
import { makeSpec, validate } from "./spec.mjs";

export const SPEC_CONFIDENCE_FLOOR = 0.7;

/** Hosts the generated code is allowed to talk to, taken from the spec. */
export function hostsFrom(spec) {
  const hosts = new Set();
  for (const u of [spec.base_url, spec.auth.token_url, spec.auth.authorize_url, spec.doc_url]) {
    if (u) { try { hosts.add(new URL(u).hostname); } catch { /* not a URL, skip */ } }
  }
  return hosts;
}

/** What the model layer can do right now — used by both UIs before any call. */
export function providerReport(preferred, docTokens) {
  const order = chain(preferred);
  return {
    order,
    present: availableProviders(),
    detail: order.map((name) => ({
      name,
      contextTokens: PROVIDERS[name].contextTokens,
      fits: fits(name, docTokens),
    })),
  };
}

/**
 * Valid JSON in a layout of the model's own is not a reading.
 *
 * makeSpec fills whatever is absent with defaults, so an OpenAPI-shaped answer
 * came out as a complete-looking spec with vendor "unknown", no rate limit and
 * nobody to report on. The first live run to finish did exactly that.
 */
function wrongShape(raw) {
  const rows = Array.isArray(raw?.endpoints) ? raw.endpoints : null;
  const missing = ["vendor", "base_url", "auth", "pagination", "rate_limit"].filter((k) => !(k in (raw ?? {})));
  if (!rows) missing.push("endpoints");
  else if (rows.length && !rows.some((e) => /^(users|usage|metadata)$/i.test(e?.purpose ?? ""))) missing.push("endpoints[].purpose");
  if (missing.length > 1 || missing.some((m) => m.startsWith("endpoints"))) {
    throw new Error(`it is not in the required layout; missing ${missing.join(", ")}`);
  }
}

/**
 * STAGE 1 — read the documentation, return a reviewable IntegrationSpec.
 *
 * Throws nothing on a bad model reply: a caller needs to show the raw text,
 * so the failure comes back as a value with `spec: null` and `raw` set.
 */
export async function extractSpec({ client, run, vendor, docs, onLog = () => {} }) {
  onLog({ stage: "spec", event: "start" });
  const t0 = Date.now();
  const ask = `Vendor: ${vendor}\n\nProduce the IntegrationSpec JSON for this API.`;
  let res = await client.complete(Stage.SPEC_EXTRACT, SPEC_EXTRACT_SYSTEM, ask, docs);

  let spec = null, parseError = null;
  const read = () => {
    try {
      const raw = readJsonReply(res.text);
      wrongShape(raw);
      spec = makeSpec(raw);
      parseError = null;
    } catch (e) { parseError = e.message; }
  };
  read();
  // One malformed reply is common and a second in a row is not. Asking again
  // costs seconds; sending the person back to the start costs them the run.
  if (!spec) {
    onLog({ stage: "spec", event: "retry", message: parseError });
    try {
      res = await client.complete(Stage.SPEC_EXTRACT, SPEC_EXTRACT_SYSTEM,
        `${ask}\n\nA previous reply could not be used (${parseError}). ` +
        "Reply with one complete JSON object in exactly the layout you were given, and nothing else.", docs);
      read();
    } catch (e) { parseError = `${parseError}; asking again failed: ${e.message.split("\n")[0]}`; }
  }

  const seconds = (Date.now() - t0) / 1000;
  if (res.trimmedDocs) {
    const t = res.trimmedDocs;
    onLog({ stage: "docs", event: "trimmed",
            from: t.from ?? null, to: t.to ?? null });
  }
  run.add(stageResult("spec_extract", spec !== null,
    spec ? `${spec.endpoints.length} endpoints` : `unparseable: ${parseError}`,
    res.tokensIn, res.tokensOut, seconds, res.model));

  if (!spec) {
    onLog({ stage: "spec", event: "unparseable", message: parseError });
    return { spec: null, raw: res.text, parseError, problems: [], model: res.model, seconds };
  }

  // Two separate reasons to refuse: the spec is malformed, or the model told
  // us it was guessing. Both are reported; the caller decides what to do.
  const problems = validate(spec);
  // Unknown fails closed, like a low score, but is reported as its own thing:
  // telling someone the model was 0% sure when it simply never said is a lie
  // that makes the gate look broken.
  const confidenceReported = spec.confidence !== null;
  const lowConfidence = !confidenceReported || spec.confidence < SPEC_CONFIDENCE_FLOOR;
  onLog({ stage: "spec", event: "done", confidence: spec.confidence,
          endpoints: spec.endpoints.length, model: res.model, seconds });

  return {
    spec, raw: res.text, parseError: null, problems, lowConfidence, confidenceReported,
    trimmedDocs: res.trimmedDocs ?? null,
    passed: problems.length === 0 && !lowConfidence,
    model: res.model, seconds,
    tokensIn: res.tokensIn, tokensOut: res.tokensOut,
  };
}

/**
 * STAGE 2 — write the connector, then gate it and send blocking findings back
 * for repair until it is clean or the attempt budget runs out.
 *
 * outDir is optional: the web app gates a candidate before deciding whether it
 * is worth writing anything to disk.
 */
export async function generateCode({
  client, run, spec, docs, target, vendor, scopes, fields, extra = {},
  maxRepair = 2, outDir = null, onLog = () => {},
}) {
  onLog({ stage: "codegen", event: "start" });
  let t0 = Date.now();
  const res = await client.complete(Stage.CODEGEN, CODEGEN_SYSTEM,
    buildUserPrompt(JSON.stringify(spec, null, 2), target, vendor, scopes, fields, extra), docs);

  let files = parseFiles(res.text);
  run.add(stageResult("codegen", Object.keys(files).length > 0,
    `${Object.keys(files).length} files`, res.tokensIn, res.tokensOut,
    (Date.now() - t0) / 1000, res.model));

  if (!Object.keys(files).length) {
    // The model wrote something; we could not tell where one file ended and the
    // next began. Enumerating every label shape models invent is a losing game,
    // so ask the model to re-emit its OWN output in the required shape. It is
    // one cheap call and it costs nothing when the first reply was already fine.
    onLog({ stage: "codegen", event: "reformatting" });
    t0 = Date.now();
    const again = await client.complete(Stage.REPAIR,
      "You reformat code that has already been written. Do not change a single " +
      "character of the code itself. Do not add, remove or rewrite anything. " +
      "Re-emit exactly the files below, each introduced by a line of the form " +
      "### FILE: <path>  followed by the file's contents in a fenced block. " +
      "No preamble, no commentary, no summary.",
      `Re-emit the following as labelled files:\n\n${res.text}`);
    files = parseFiles(again.text);
    run.add(stageResult("codegen_reformat", Object.keys(files).length > 0,
      Object.keys(files).length ? `${Object.keys(files).length} files recovered`
                                : "still unparseable",
      again.tokensIn, again.tokensOut, (Date.now() - t0) / 1000, again.model));

    if (!Object.keys(files).length) {
      onLog({ stage: "codegen", event: "unparseable" });
      return { files: {}, raw: res.text, rawReformat: again.text,
               findings: [], repairs: 0, model: res.model };
    }
    onLog({ stage: "codegen", event: "recovered", files: Object.keys(files).sort(),
            model: again.model });
  }
  onLog({ stage: "codegen", event: "done", files: Object.keys(files).sort(), model: res.model,
          seconds: (Date.now() - t0) / 1000 });

  const allowedHosts = hostsFrom(spec);
  // auth.mjs and client.mjs are where credentials and requests legitimately
  // live, so the read-only write-verb rule would fire on them by design.
  const writeExempt = new Set(Object.keys(files).filter((p) => /auth|client/i.test(p)));

  let findings = [], repairs = 0;
  for (let attempt = 0; attempt <= maxRepair; attempt++) {
    findings = gates.check(files, { allowedHosts, readOnly: true, writeExempt });
    const blockers = gates.blocking(findings);
    onLog({ stage: "gates", event: "checked", attempt, blocking: blockers.length,
            coverage: gates.coverage(files), summary: gates.summarise(findings) });
    if (!blockers.length || attempt === maxRepair) break;

    onLog({ stage: "repair", event: "start", attempt: attempt + 1, blocking: blockers.length,
            findings: blockers.slice(0, 3).map((f) => ({ file: f.file, line: f.line, message: f.message })) });
    t0 = Date.now();
    const findingText = blockers.map((f) => `- ${f.file}:${f.line} [${f.rule}] ${f.message}`).join("\n");
    const current = Object.entries(files)
      .map(([p, s]) => `### FILE: ${p}\n\`\`\`\n${s}\n\`\`\``).join("\n");
    let rep;
    try {
      rep = await client.complete(Stage.REPAIR, CODEGEN_SYSTEM,
      "Your previous output failed these automated checks. Return the COMPLETE " +
      "corrected files — every file you change, in full, in the same ### FILE: " +
      `format. Do not explain.\n\nFINDINGS:\n${findingText}\n\nCURRENT FILES:\n${current}`);
    } catch (e) {
      // The code exists and its faults are known. Losing both because the model
      // went quiet during the correction would throw away the finished part.
      if (e.kind === "cancelled") throw e;
      run.add(stageResult(`repair_${attempt + 1}`, false,
        "could not reach a model to correct it", 0, 0, (Date.now() - t0) / 1000, "none"));
      onLog({ stage: "repair", event: "unavailable", attempt: attempt + 1 });
      break;
    }
    const fixed = parseFiles(rep.text);
    run.add(stageResult(`repair_${attempt + 1}`, Object.keys(fixed).length > 0,
      `${Object.keys(fixed).length} files rewritten`, rep.tokensIn, rep.tokensOut,
      (Date.now() - t0) / 1000, rep.model));
    if (!Object.keys(fixed).length) {
      onLog({ stage: "repair", event: "unparseable", attempt: attempt + 1 });
      break;
    }
    files = { ...files, ...fixed };
    repairs = attempt + 1;
    onLog({ stage: "repair", event: "done", attempt: repairs,
            rewrote: Object.keys(fixed).sort(), model: rep.model });
  }

  if (outDir) {
    for (const [rel, src] of Object.entries(files)) {
      const dest = join(outDir, rel);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, src);
    }
  }

  return {
    files, raw: res.text, findings, repairs,
    // Named so the screen can say so: a connector with no entry point passes
    // every rule about the code it does have.
    missing: target.layout.map((p) => p.replace("{pkg}", vendor.toLowerCase()))
      .filter((p) => !/\.env\.example$|README\.md$|package\.json$/.test(p) && !files[p]),
    blocking: gates.blocking(findings).length,
    coverage: gates.coverage(files),
    allowedHosts: [...allowedHosts].sort(),
    model: res.model,
  };
}
