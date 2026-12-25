/**
 * The Integration Builder as a local web app.
 *
 * Deliverable 3 of the assignment is a prototype a customer can actually use,
 * and the four-screen wizard only makes sense in a browser: the whole point of
 * screen 2 is that a human reads the extracted spec in plain language BEFORE
 * any code is generated. A CLI cannot stop in the middle for that.
 *
 * It drives builder/stages.mjs, the same module the CLI uses, so there is one
 * pipeline with one set of tests behind it rather than a second implementation
 * living in a web handler.
 *
 * Zero dependencies: node:http, no framework. Binds to 127.0.0.1 only -- this
 * holds a customer's API credentials in memory and has no authentication, so
 * it is a local tool, not something to expose on a network.
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, extname, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { TARGETS } from "./builder/codegen.mjs";
import { loadBundled, fetchDocs } from "./builder/docIngest.mjs";
import { availableProviders, keysFor } from "./builder/models.mjs";
import { BuildRun, Client } from "./builder/pipeline.mjs";
import { makeSpec, endpointsFor } from "./builder/spec.mjs";
import { extractSpec, generateCode, providerReport, SPEC_CONFIDENCE_FLOOR } from "./builder/stages.mjs";
import * as review from "./builder/review.mjs";
import { calendlyRows } from "./builder/sandbox.mjs";
import { load as loadEnv } from "./builder/env.mjs";
import { assemble, settings } from "./kit/assemble.mjs";

const ROOT = dirname(fileURLToPath(import.meta.url));
const WEB = join(ROOT, "public");
/**
 * Where this process may write.
 *
 * A serverless deployment is mounted read-only apart from /tmp, and every
 * write here is a by-product -- the fetched documentation, the generated
 * files, the raw model reply -- that the browser is handed anyway. Writing
 * them under /tmp there keeps the local behaviour (a real out/ you can open)
 * without the handler throwing EROFS the first time someone generates.
 */
const WRITABLE = process.env.VERCEL ? "/tmp" : ROOT;
loadEnv(join(ROOT, ".env"));

/** Running for strangers on the internet, rather than for you on this machine. */
const HOSTED = Boolean(process.env.VERCEL);

/**
 * How long one request may work before it stops itself.
 *
 * Vercel kills a function at maxDuration (300 seconds, set in vercel.json) and
 * the browser is told nothing at all. Stopping first leaves time to say what
 * happened, so this has to stay comfortably under that number.
 */
const BUDGET_MS = () => Number(process.env.RUN_BUDGET_MS) || (HOSTED ? 280_000 : 900_000);
const HEARTBEAT_MS = 10_000;

/**
 * The browser sends the reviewed documentation back when it asks for code, and
 * Vercel refuses any request body over 4.5 MB. Anything that would not survive
 * that trip is refused at step 1, where the person can still act on it.
 */
const MAX_DOC_BYTES = 3_500_000;

const PORT = Number(process.env.PORT ?? 4000);
// Defaults to loopback because this server spends your model quota and will
// fetch any URL it is given. Set HOST=0.0.0.0 to deploy it, and put auth in
// front of it when you do -- it has none of its own. See README "Deploying".
const HOST = process.env.HOST ?? "127.0.0.1";
const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
               ".mjs": "text/javascript; charset=utf-8", ".js": "text/javascript; charset=utf-8",
               ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json",
               ".woff2": "font/woff2", ".ico": "image/x-icon" };

/**
 * Documentation read during extraction, kept so generation uses exactly the
 * text the approved spec came from.
 *
 * Re-reading docs/<vendor>/ at generation time looked equivalent and is not:
 * the folder can hold a different vendor's pages, or newer ones, and then the
 * connector would be built from documentation nobody reviewed. The human
 * approves a spec AND the source it came from, so both travel together.
 *
 * Bounded, because this is a long-running server and docs are large.
 */
/**
 * Turn a provider failure into one sentence and one action.
 *
 * Decided from the recorded cause, never from the wording of the message. The
 * long message ends with general advice that mentions "unavailable" and "cut
 * off", and matching on words told everyone their model was busy, including
 * people whose key had been refused.
 */
function explain(error) {
  const kinds = (error.causes ?? []).map((c) => c.kind);
  const kind = kinds[0] ?? "unknown";
  const every = kinds.length > 1 && kinds.every((k) => k === kind);
  const kept = "Nothing you entered has been lost.";
  // On a public site the reader has no .env to edit and nothing to restart.
  const owner = (local) => HOSTED ? `${kept} If it keeps happening, tell whoever runs this site: the technical detail below says what to fix.` : local;

  switch (kind) {
    case "deadline": return ["This took longer than one run is allowed, so it was stopped.",
      `The AI model was too slow to finish in time. ${kept} Try again: it usually goes through on a second attempt. ` +
      "If it stops here twice, switch off a source or two on the review screen."];
    case "quota": return [every ? "Every AI model this uses has run out of its free allowance."
                                : "The free allowance for this model is used up.",
      (HOSTED ? "It resets on the provider's own clock, usually within a day. " + kept
              : "It resets on the provider's own clock — usually within a day. To keep working now, " +
                "add a second provider key to .env (GROQ_API_KEY or OPENROUTER_API_KEY) and restart.")];
    case "rate_limited": return ["The AI model asked us to slow down.",
      `Free allowances are counted by the minute. Wait a minute, then try again. ${kept}`];
    case "busy": return ["The AI model is busy right now.",
      `It was tried several times. This normally clears within a few minutes, so try again shortly. ${kept}`];
    case "timeout": return ["The AI model did not answer.",
      `It was asked and never replied. That is on the provider's side and usually passes. Try again. ${kept}`];
    case "network": return ["Could not reach the AI model.",
      HOSTED ? `The connection to the provider failed. Try again in a minute. ${kept}`
             : "Check your internet connection, VPN or proxy, then try again."];
    case "bad_key": return ["The AI provider refused the key this app uses.",
      owner("Check it was copied in full and has not been revoked, then restart the server. `npm run doctor` tests each key.")];
    case "model_missing": return ["The AI model this app is set to use no longer exists.",
      owner("Run `npm run doctor` — it lists the models your key can use. Put one of them in .env, " +
            "or delete the <PROVIDER>_MODEL line to use the built-in default.")];
    case "not_chat": return ["The key this app uses cannot write code.",
      owner("It only has access to speech or safety models. Run `npm run doctor` to see what each key can use.")];
    case "too_large": return ["This documentation is larger than the AI model will take in one go.",
      "Give the address of the page about listing users or members, rather than the whole reference. " +
      "Or paste just the parts on signing in, users and activity."];
    case "truncated": return ["The model ran out of room before it finished writing.",
      "Go back to the review screen, switch off a source or two, then generate again."];
    case "empty": case "bad_response": return ["The AI model answered with nothing usable.",
      `This is a fault in the reply, not in what you entered. Try again. ${kept}`];
    default: return ["The AI model could not be used.", owner("Run `npm run doctor` to see which key or model is at fault.")];
  }
}

/** The same, for documentation that could not be read. */
function explainDocs(e) {
  const paste = "You can also copy the text of the page and use “Paste it instead”.";
  switch (e.kind) {
    case "bad_url": return ["That does not look like a web address.", "It should start with https:// and open in your browser."];
    case "not_found": return ["There is no page at that address.", `Open it in your browser to check it. ${paste}`];
    case "login": return ["That page needs a login, so we cannot read it.",
      "Sign in yourself, copy the text of the page, and use “Paste it instead” below the address box."];
    case "timeout": return ["That website did not answer.", `It may be slow or down. Try again in a minute. ${paste}`];
    case "empty": return ["We opened that page but there was no text on it to read.",
      `Some documentation only appears once a browser has built it. ${paste}`];
    case "too_big": return ["That documentation is too large to read in one go.",
      "Give the address of the page about listing users or members, or paste just the parts on signing in, users and activity."];
    case "private": return ["That address is not on the public internet.", `This site can only open public pages. ${paste}`];
    default: return ["We could not open that address.", `Check it opens in your browser. ${paste}`];
  }
}

/** Provider error bodies are echoed as technical detail; a key must never be. */
function redact(text) {
  let t = String(text ?? "");
  for (const p of ["gemini", "nvidia", "openrouter", "cerebras", "groq"]) {
    for (const k of keysFor(p)) if (k.length > 5) t = t.replaceAll(k, "[key]");
  }
  return t.replace(/\b(AIza[\w-]{20,}|gsk_\w{20,}|nvapi-[\w-]{20,}|sk-[\w-]{20,})/g, "[key]");
}

const SESSIONS = new Map();
const SESSION_CAP = 24;
function keepSession(docs, names, vendor, stages = [], label = null) {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  SESSIONS.set(id, { docs, names, vendor, stages, label, at: Date.now() });
  while (SESSIONS.size > SESSION_CAP) SESSIONS.delete(SESSIONS.keys().next().value);
  return id;
}

const json = (res, code, body) => {
  const text = JSON.stringify(body);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8",
                        "Content-Length": Buffer.byteLength(text) });
  res.end(text);
};

/** Read a JSON request body, with a cap so a stray huge POST cannot exhaust memory. */
async function readJson(req, limit = 8 * 1024 * 1024) {
  // Some serverless runtimes parse the body before the handler runs and leave
  // the stream drained. Reading req first would then yield nothing and the
  // request would look empty, so take what the platform already decoded.
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === "string") return req.body ? JSON.parse(req.body) : {};
    if (Buffer.isBuffer(req.body)) return req.body.length ? JSON.parse(req.body.toString("utf8")) : {};
    if (typeof req.body === "object") return req.body;
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("request body too large"), { status: 413 });
    chunks.push(chunk);
  }
  if (!size) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/**
 * Server-sent events. Generation takes minutes across several model calls, so
 * the browser gets each stage as it happens instead of a spinner that might
 * equally mean "working" or "hung".
 *
 * A comment line goes out every few seconds while a model is thinking. It keeps
 * proxies from closing a quiet connection, and lets the browser tell "still
 * working" from "gone": without it, silence meant both.
 */
/**
 * Runs in progress, by the id the browser gave them, so that a dropped
 * connection can be picked up again instead of losing two minutes of work.
 *
 * In memory only, and only while it is useful. On a serverless host the
 * reconnect usually lands on the same process but is not promised to; when it
 * does not, the browser is told so and the person presses the button again.
 */
const RUNS = new Map();
const GRACE_MS = 20_000;        // how long a run outlives a dropped connection
const KEEP_MS = 120_000;        // how long a finished one can still be collected

const SSE_HEAD = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
};

/** Pick a dropped run up where the browser lost it. */
function resume(res, { runId, seen }) {
  const run = RUNS.get(String(runId));
  if (!run) return json(res, 410, { error: "That run is no longer here." });
  res.writeHead(200, SSE_HEAD);
  run.attach(res, Math.max(0, Number(seen) || 0));
}

function sse(res, what, runId) {
  const began = Date.now();
  const id = /^[\w-]{16,64}$/.test(runId ?? "") ? runId : null;
  const frames = [];
  let out = null, waiting = null;
  res.writeHead(200, SSE_HEAD);
  const gone = new AbortController();
  let over = false;
  const beat = setInterval(() => { if (!over) out?.write(": working\n\n"); }, HEARTBEAT_MS);
  // One line per run and how it ended. No address, name or content: enough to
  // answer "did it finish, and if not, whose end was it" and nothing more.
  const finish = (how) => {
    over = true;
    clearInterval(beat);
    clearTimeout(waiting);
    if (id) setTimeout(() => RUNS.delete(id), KEEP_MS).unref();
    console.log(`[run] ${what} ${how} after ${((Date.now() - began) / 1000).toFixed(1)}s`);
  };
  // Closed before we ended it: the tab was shut or the page reloaded. Stop
  // working, because nobody will see the answer and the quota is shared.
  // A closed tab and a dropped line look the same from here, so a run that can
  // be rejoined is given a moment first.
  const lost = () => { finish("abandoned: the browser went away"); gone.abort(); };
  const attach = (to, seen = 0) => {
    clearTimeout(waiting);
    const before = out;
    out = to;
    if (before && !before.writableEnded) before.end();
    for (const f of frames.slice(seen)) to.write(f);
    if (over) return to.end();
    to.on("close", () => {
      if (over || out !== to) return;
      out = null;
      if (id) waiting = setTimeout(lost, GRACE_MS); else lost();
    });
  };
  attach(res);
  if (id) RUNS.set(id, { attach });
  const send = (type, data) => {
    if (over) return;
    const frame = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    frames.push(frame);
    out?.write(frame);
  };
  const end = (type, data) => {
    if (over) return;
    send(type, data);
    finish(type === "done" ? "finished" : `failed: ${data.message}`);
    out?.end();
  };
  // For the handler's last-resort catch, which only has the response.
  res.failRun = (e) => {
    console.error(`[server] ${what}: ${e.stack ?? e}`);
    end("error", { message: "Something went wrong on our side.",
      detail: "Nothing you entered has been lost. Try again; if it happens twice, tell whoever runs this site.\n\n" +
              `Technical detail: ${redact(e.message)}` });
  };
  return {
    signal: gone.signal,
    log: (e) => send("log", e),
    done: (d) => end("done", d),
    fail: (message, detail) => end("error", { message, detail: redact(detail) }),
    // `field` is set when what the person typed is at fault, so the page can
    // say so beside it.
    failWith: ([plain, action], e, field) => end("error", {
      message: plain, detail: `${action}\n\nTechnical detail: ${redact(e.message)}`, field }),
  };
}

/** Resolve the documentation for a request: a pasted URL, pasted text, or a bundled vendor. */
async function resolveDocs({ url, vendor, text, signal }) {
  if (text && text.trim().length > 200) {
    return { docs: text, names: ["pasted by the user"], trust: "pasted" };
  }
  if (url) {
    // A fresh folder for every request. Two people naming their integration
    // the same thing used to share one, and the second was handed whatever the
    // first had fetched along with their own -- including, on a laptop, the
    // Calendly pages that ship with this project.
    const scratch = mkdtempSync(join(HOSTED ? "/tmp" : tmpdir(), "docs-"));
    try {
      const { trust, entryProblem } = await fetchDocs(url, vendor, scratch, { signal });
      const { text: docs, names } = loadBundled(scratch, vendor);
      return { docs, names, trust, entryProblem };
    } finally { rmSync(scratch, { recursive: true, force: true }); }
  }
  const bundled = loadBundled(ROOT, vendor);
  return { docs: bundled.text, names: bundled.names, trust: "bundled" };
}

/**
 * One request handler, two hosts.
 *
 * Locally it is wrapped in a node:http server below. On a serverless platform
 * api/index.mjs imports it directly and hands it the platform's (req, res) --
 * both are node:http objects, so nothing in here has to know the difference.
 */
export const handler = async (req, res) => {
  const { pathname } = new URL(req.url, `http://${req.headers.host}`);

  try {
    // ---------------------------------------------------------- API
    if (pathname === "/api/providers") {
      const present = availableProviders();
      return json(res, 200, {
        present,
        ready: present.length > 0,
        languages: Object.entries(TARGETS).map(([k, v]) => ({
          id: k, label: v.label, gateEngine: v.gateEngine,
        })),
        confidenceFloor: SPEC_CONFIDENCE_FLOOR,
      });
    }

    if (pathname === "/api/resume" && req.method === "POST") return resume(res, await readJson(req));

    // ---- Screen 1 -> 2 : read the docs, return a reviewable spec ----
    if (pathname === "/api/extract" && req.method === "POST") {
      const body = await readJson(req);
      const vendor = (body.vendor || "vendor").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "") || "vendor";
      const stream = sse(res, "read", body.runId);

      if (!availableProviders().length) {
        return stream.fail("No AI provider key found.", HOSTED
          ? "Whoever runs this site needs to add GEMINI_API_KEY in Vercel, under Settings, Environment Variables, and redeploy."
          : "Add GEMINI_API_KEY to .env and restart the server.");
      }

      const deadline = Date.now() + BUDGET_MS();
      let docs, names, trust, entryProblem;
      try {
        stream.log({ stage: "docs", event: "start", url: body.url ?? null });
        ({ docs, names, trust, entryProblem } =
          await resolveDocs({ url: body.url, vendor, text: body.text, signal: stream.signal }));
        if (Buffer.byteLength(JSON.stringify(docs)) > MAX_DOC_BYTES) {
          return stream.failWith(explainDocs({ kind: "too_big" }),
            new Error(`${docs.length.toLocaleString()} characters of documentation`), "source");
        }
        if (entryProblem) stream.log({ stage: "docs", event: "entry_skipped", reason: entryProblem });
        stream.log({ stage: "docs", event: "done", files: names, chars: docs.length,
                     tokensEstimate: Math.round(docs.length / 4), trust });
      } catch (e) {
        return stream.failWith(explainDocs(e), e, "source");
      }

      const client = new Client({ preferred: body.provider, deadline, signal: stream.signal, onWait: stream.log });
      const run = new BuildRun(vendor);
      let stage;
      try {
        stage = await extractSpec({ client, run, vendor, docs, onLog: stream.log });
      } catch (e) {
        return stream.failWith(explain(e), e);
      }
      if (!stage.spec) {
        return stream.failWith(["The AI model's summary came back garbled, twice.",
          "This is a fault in its reply, not in the page you gave. Try again."],
          new Error(`not valid JSON: ${stage.parseError}`));
      }

      const spec = stage.spec;
      // Nothing to review means nothing to approve. Letting this through showed
      // "It read 0 endpoints" above a button that went on to write code anyway.
      if (!spec.endpoints.length) {
        return stream.failWith(["We read that, but found no API in it.",
          "It may be a product page or a guide rather than the API reference. Look for a page that lists " +
          "addresses such as GET /users, and use that one."],
          new Error(`no endpoints in ${names.join(", ")} (${docs.length.toLocaleString()} characters)`), "source");
      }
      return stream.done({
        sessionId: keepSession(docs, names, vendor, run.results, spec.vendor),
        vendor, spec,
        docs: { names, chars: docs.length, tokensEstimate: Math.round(docs.length / 4), trust },
        // The exact text this spec was read from, echoed to the browser so the
        // next step can prove what it reviewed even when the process that read
        // it is gone. Serverless hosts give every request a fresh process, so
        // SESSIONS below is a fast path on one machine, never a guarantee.
        reviewed: { text: docs, names },
        problems: stage.problems,
        lowConfidence: stage.lowConfidence,
        passed: stage.passed,
        confidenceFloor: SPEC_CONFIDENCE_FLOOR,
        counts: {
          users: endpointsFor(spec, "users").length,
          usage: endpointsFor(spec, "usage").length,
          total: spec.endpoints.length,
        },
        model: stage.model,
        seconds: stage.seconds,
        tokensIn: stage.tokensIn,
        tokensOut: stage.tokensOut,
        // Everything screen 2 renders, derived from the spec (builder/review.mjs).
        review: {
          facts: review.facts(spec),
          scopes: review.scopes(spec),
          fields: review.fields(spec),
          questions: review.questions(spec),
          sample: sampleFor(vendor),
        },
        providers: providerReport(body.provider, Math.round(docs.length / 4)),
      });
    }

    // ---- Screen 3 -> 4 : write the connector, gate it, repair it ----
    if (pathname === "/api/generate" && req.method === "POST") {
      const body = await readJson(req);
      const stream = sse(res, "write", body.runId);
      const target = TARGETS[body.lang];
      if (!target) return stream.fail(`Unknown language '${body.lang}'.`, `Use: ${Object.keys(TARGETS).join(", ")}`);
      if (!body.spec) return stream.fail("No spec supplied.", "Run the extraction step first.");
      if (!availableProviders().length) {
        return stream.fail("No AI provider key found.", HOSTED
          ? "Whoever runs this site needs to add GEMINI_API_KEY in Vercel and redeploy."
          : "Add GEMINI_API_KEY to .env and restart.");
      }
      const deadline = Date.now() + BUDGET_MS();

      let spec;
      try { spec = makeSpec(body.spec); }
      catch (e) { return stream.fail("The spec sent back from the browser is not valid.", e.message); }

      const vendor = (body.vendor || spec.vendor || "vendor").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "") || "vendor";
      // Use the documentation the reviewed spec came from. Falling back to a
      // fresh read is a convenience for a direct API call, not for the wizard.
      const session = body.sessionId ? SESSIONS.get(body.sessionId) : null;
      let docs, names;
      if (session) {
        ({ docs, names } = session);
      } else if (typeof body.reviewed?.text === "string" && body.reviewed.text.length) {
        // The browser returning the documentation it was shown is the same
        // guarantee the session gave: this is the text the spec was approved
        // against. It is not a fresh read, which is the thing being prevented.
        docs = body.reviewed.text;
        names = body.reviewed.names ?? [];
      } else if (body.sessionId) {
        return stream.fail("That review session has expired.",
          "Read the documentation again so the code is generated from the spec you approved.");
      } else {
        try { ({ docs, names } = await resolveDocs({ vendor, text: body.text })); }
        catch (e) { return stream.failWith(explainDocs(e), e); }
      }

      const outDir = join(WRITABLE, "out", `${vendor}-${body.lang}`);
      const answers = readAnswers(body.answers, spec);

      const client = new Client({ preferred: body.provider, deadline, signal: stream.signal, onWait: stream.log });
      const run = new BuildRun(vendor);
      let code;
      try {
        code = await generateCode({
          client, run, spec, docs, target, vendor,
          scopes: body.scopes ?? ["seats", "meetings"],
          fields: body.fields ?? ["identity", "usage"],
          maxRepair: Math.min(3, Math.max(0, Number(body.maxRepair ?? 2) || 0)),
          extra: { env: settings(spec, vendor, answers.byId), answers: answers.list },
          onLog: stream.log,
        });
      } catch (e) {
        return stream.failWith(explain(e), e);
      }
      if (!Object.keys(code.files).length) {
        // Kept on disk for whoever is debugging. The person at the screen is
        // not told a path: on the deployed site it is a folder nobody can open.
        try {
          mkdirSync(outDir, { recursive: true });
          writeFileSync(join(outDir, "codegen.raw.txt"), code.raw ?? "");
        } catch { /* best effort */ }
        return stream.failWith(["The AI model replied, but not with code we could use.",
          "Your choices are still here, so generate it again. If it happens twice, switch off a source " +
          "or two on the review screen to make the job smaller."],
          new Error(`no files found in a ${(code.raw ?? "").length.toLocaleString()}-character reply from ${code.model}`));
      }

      const missingEntry = code.missing.some((p) => /run|main/.test(p));
      const blocked = code.blocking > 0 || (missingEntry && code.missing.length > 0 && Object.keys(code.files).length > 1);
      const folder = assemble({
        files: code.files, spec, vendor, language: body.lang, label: session?.label ?? spec.vendor ?? vendor,
        hosts: code.allowedHosts, answers: answers.byId, schedule: body.schedule, blocked,
      });
      try {
        for (const [rel, src] of Object.entries(folder.files)) {
          mkdirSync(dirname(join(outDir, rel)), { recursive: true });
          writeFileSync(join(outDir, rel), src);
        }
      } catch { /* the browser has everything; the copy on disk is a convenience */ }

      return stream.done({
        vendor, language: body.lang, label: target.label,
        files: code.files,
        folder: folder.files,           // what the download contains: the code plus the checks
        runbook: folder.runbook,
        missing: code.missing,
        findings: code.findings,
        blocking: code.blocking,
        repairs: code.repairs,
        coverage: code.coverage,
        allowedHosts: code.allowedHosts,
        gateEngine: target.gateEngine,
        docs: names,
        usage: run.usage(),
        model: code.model,
        // Prepend the stages from the extraction request so the audit trail on
        // the result screen covers the whole build, not just this half of it.
        runLog: [...(session?.stages ?? []), ...run.results],
        vendorLabel: session?.label ?? spec.vendor ?? vendor,
        env: folder.env,
      });
    }

    // ------------------------------------------------------- static files
    if (req.method !== "GET") return json(res, 405, { error: "method not allowed" });

    const rel = pathname === "/" ? "index.html" : pathname.slice(1);
    // normalize() then reject any climb: this serves from public/ and nowhere else.
    const safe = normalize(rel).replace(/^(\.\.[/\\])+/, "");
    const file = join(WEB, safe);
    // The separator matters: "/x/public-notes" also starts with "/x/public".
    if (!file.startsWith(WEB + sep) || !existsSync(file) || !statSync(file).isFile()) return json(res, 404, { error: "not found" });

    const data = await readFile(file);
    res.writeHead(200, { "Content-Type": MIME[extname(file)] ?? "application/octet-stream",
                         "Content-Length": data.length });
    return res.end(data);
  } catch (e) {
    // Half way through a run this used to close the connection and say nothing,
    // to the person or to the log.
    if (res.failRun) return res.failRun(e);
    if (res.headersSent) return res.end();
    const status = e.status ?? (e instanceof SyntaxError ? 400 : 500);
    // The real error goes to the log; a stranger gets a sentence, not a stack.
    if (status === 500) console.error(`[server] ${pathname}: ${e.stack ?? e}`);
    return json(res, status, { error: status === 413 ? "That is too much text to send at once."
      : status === 400 ? "The request could not be read." : "Something went wrong on the server." });
  }
};

const server = createServer(handler);

/**
 * Sample rows for the preview table, only where a sandbox fixture exists.
 *
 * Inventing plausible-looking people would make the preview a lie: it would
 * show a licence manager names and verdicts that came from nowhere. Where
 * there is no fixture the UI shows the column shape and says so.
 */
function sampleFor(vendor) {
  if (vendor !== "calendly") return null;   // the only vendor with fixture content
  try {
    const { rows } = calendlyRows({ nUsers: 5 });
    const members = rows.organization_memberships ?? [];
    const events = rows.scheduled_events ?? [];
    const now = Date.now();
    return {
      source: "sandbox fixture",
      rows: members.slice(0, 5).map((m, i) => {
        const count = Math.max(0, events.length - i * 3);
        const last = count ? new Date(now - i * 4 * 864e5).toISOString().slice(0, 10) : null;
        return {
          person: m.user?.email ?? m.uri,
          role: m.role,
          events: count,
          last: last ?? "no sign of use",
          verdict: count === 0 ? "dormant" : count < 3 ? "low usage" : "active",
        };
      }),
    };
  } catch { return null; }
}

/**
 * What the person answered on the review screen.
 *
 * The screen says the answers pin the code to their account. They were sent
 * here and never read. Now they reach the model, the settings file and the
 * stand-in, matched by id against the questions this spec actually asked.
 */
function readAnswers(raw, spec) {
  const byId = {}, list = [];
  for (const q of review.questions(spec)) {
    const a = String(raw?.[q.id] ?? "").trim().slice(0, 500);
    if (!a) continue;
    byId[q.id] = a;
    list.push({ question: q.label, answer: a });
  }
  return { byId, list };
}

// Imported by a serverless entry point, this module must not bind a port.
if (process.env.VERCEL) {
  // nothing to start: the platform calls handler() per request
} else server.listen(PORT, HOST, () => {
  const keys = availableProviders();
  console.log(`\n  CloudEagle Integration Builder`);
  console.log(`  ──────────────────────────────────────────────`);
  console.log(`  open     http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);
  console.log(`  keys     ${keys.length ? keys.join(", ") : "NONE — add GEMINI_API_KEY to .env"}`);
  console.log(`  bound    ${HOST}${HOST === "127.0.0.1" ? " (loopback only)" : "  ** reachable off this machine — no auth, put a proxy in front **"}\n`);
});
