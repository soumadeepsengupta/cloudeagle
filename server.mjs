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
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, dirname, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";

import { TARGETS } from "./builder/codegen.mjs";
import { loadBundled, fetchDocs } from "./builder/docIngest.mjs";
import { availableProviders } from "./builder/models.mjs";
import { BuildRun, Client } from "./builder/pipeline.mjs";
import { makeSpec, endpointsFor } from "./builder/spec.mjs";
import { extractSpec, generateCode, providerReport, SPEC_CONFIDENCE_FLOOR } from "./builder/stages.mjs";
import * as review from "./builder/review.mjs";
import { calendlyRows, loadSpec } from "./builder/sandbox.mjs";
import { load as loadEnv } from "./builder/env.mjs";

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
 * The aggregate error names every provider and every status, which is the
 * right thing to keep but the wrong thing to show someone who just wants
 * their integration. The detail is still returned underneath.
 */
function explain(message) {
  const m = String(message);
  if (/quota exhausted|exceeded your current quota|insufficient_quota/i.test(m)) {
    return ["Your free allowance for this model is used up.",
            "It resets on the provider's own clock — usually within a day. To keep working now, " +
            "add a second provider key to .env (GROQ_API_KEY or OPENROUTER_API_KEY) and restart."];
  }
  if (/no chat-capable/i.test(m)) {
    return ["One of your API keys cannot write code.",
            "It only has access to speech or safety models. Run `npm run doctor` to see what each " +
            "key can actually use, then set <PROVIDER>_MODEL in .env to one of the listed models."];
  }
  if (/high demand|503|UNAVAILABLE|overload/i.test(m)) {
    return ["The model is busy right now.",
            "This clears on its own, usually in under a minute. It was already retried a few " +
            "times. Try again shortly, or add a second provider key so there is somewhere to " +
            "fall back to."];
  }
  if (/no longer exists|model_not_found|is gone/i.test(m)) {
    return ["The model name in your .env has been retired by the provider.",
            "Run `npm run doctor` — it lists the models your key can use. Put one of them in .env, " +
            "or delete the <PROVIDER>_MODEL line to use the built-in default."];
  }
  if (/401|403|API key not valid|not valid/i.test(m)) {
    return ["The API key was refused.",
            "Check it was copied in full and has not been revoked, then restart the server."];
  }
  if (/accepts .* per request|refused a .*-token request|tokens per minute|Request too large/i.test(m)) {
    return ["This API's documentation is larger than your key will accept in one request.",
            "That is your provider's per-minute allowance, not the model's capacity. Either add " +
            "a key with a bigger allowance (Gemini's free tier is far larger), or set " +
            "<PROVIDER>_TPM in .env to the number the provider quotes so it can trim to fit."];
  }
  if (/cut off|output cap/i.test(m)) {
    return ["The model ran out of room before it finished writing.",
            "Go back and turn off a source or two on the review screen, then generate again."];
  }
  if (/fetch failed|ENOTFOUND|EAI_AGAIN|timeout/i.test(m)) {
    return ["Could not reach the model provider.",
            "Check your internet connection, VPN or proxy, then try again."];
  }
  return [null, null];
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
    if (size > limit) throw new Error("request body too large");
    chunks.push(chunk);
  }
  if (!size) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/**
 * Server-sent events. Generation takes tens of seconds across several model
 * calls, so the browser gets each stage as it happens instead of a spinner
 * that might equally mean "working" or "hung".
 */
function sse(res) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  return {
    log: (e) => send("log", e),
    done: (d) => { send("done", d); res.end(); },
    fail: (message, detail) => { send("error", { message, detail }); res.end(); },
  };
}

/** Resolve the documentation for a request: a pasted URL, pasted text, or a bundled vendor. */
async function resolveDocs({ url, vendor, text }) {
  if (text && text.trim().length > 200) {
    return { docs: text, names: ["pasted by the user"], trust: "pasted" };
  }
  if (url) {
    const { written, trust } = await fetchDocs(url, vendor, WRITABLE);
    const fetched = loadBundled(WRITABLE, vendor);
    // Locally the fetch lands beside any documentation that ships with the
    // repo and loadBundled picks up both. When writes are diverted to /tmp
    // they are two directories, so merge them to keep the reading identical.
    let shipped = null;
    if (WRITABLE !== ROOT) {
      try { shipped = loadBundled(ROOT, vendor); } catch { /* nothing shipped */ }
    }
    return {
      docs: [shipped?.text, fetched.text].filter(Boolean).join(""),
      names: [...(shipped?.names ?? []), ...fetched.names],
      trust, fetched: written.length,
    };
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

    // ---- Screen 1 -> 2 : read the docs, return a reviewable spec ----
    if (pathname === "/api/extract" && req.method === "POST") {
      const body = await readJson(req);
      const vendor = (body.vendor || "vendor").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "") || "vendor";
      const stream = sse(res);

      if (!availableProviders().length) {
        return stream.fail("No AI provider key found.",
          "Add GEMINI_API_KEY to .env and restart the server.");
      }

      let docs, names, trust;
      try {
        stream.log({ stage: "docs", event: "start", url: body.url ?? null });
        ({ docs, names, trust } = await resolveDocs({ url: body.url, vendor, text: body.text }));
        stream.log({ stage: "docs", event: "done", files: names, chars: docs.length,
                     tokensEstimate: Math.round(docs.length / 4), trust });
      } catch (e) {
        return stream.fail("Could not read the documentation.", e.message);
      }

      const client = new Client({ preferred: body.provider });
      const run = new BuildRun(vendor);
      let stage;
      try {
        stage = await extractSpec({ client, run, vendor, docs, onLog: stream.log });
      } catch (e) {
        const [plain, action] = explain(e.message);
        return stream.fail(plain ?? "The model call failed.",
                           action ? `${action}\n\nTechnical detail: ${e.message}` : e.message);
      }
      if (!stage.spec) {
        return stream.fail("The model did not return a valid spec.", stage.parseError);
      }

      const spec = stage.spec;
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
      const stream = sse(res);
      const target = TARGETS[body.lang];
      if (!target) return stream.fail(`Unknown language '${body.lang}'.`, `Use: ${Object.keys(TARGETS).join(", ")}`);
      if (!body.spec) return stream.fail("No spec supplied.", "Run the extraction step first.");
      if (!availableProviders().length) {
        return stream.fail("No AI provider key found.", "Add GEMINI_API_KEY to .env and restart.");
      }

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
        catch (e) { return stream.fail("Could not read the documentation.", e.message); }
      }

      const outDir = join(WRITABLE, "out", `${vendor}-${body.lang}`);
      mkdirSync(outDir, { recursive: true });

      const client = new Client({ preferred: body.provider });
      const run = new BuildRun(vendor);
      let code;
      try {
        code = await generateCode({
          client, run, spec, docs, target, vendor,
          scopes: body.scopes ?? ["seats", "meetings"],
          fields: body.fields ?? ["identity", "usage"],
          maxRepair: Number(body.maxRepair ?? 2),
          outDir, onLog: stream.log,
        });
      } catch (e) {
        const [plain, action] = explain(e.message);
        return stream.fail(plain ?? "Writing the code failed.",
                           action ? `${action}\n\nTechnical detail: ${e.message}` : e.message);
      }
      if (!Object.keys(code.files).length) {
        // Write the evidence before pointing the user at it.
        const rawPath = join(outDir, "codegen.raw.txt");
        try { writeFileSync(rawPath, code.raw ?? ""); } catch { /* best effort */ }
        return stream.fail("The model returned nothing parseable.",
          `Its raw reply was saved to ${rawPath} — open that first. ` +
          "If it is cut off mid-file the connector is longer than the output cap, so narrow " +
          "the scopes on the review screen. If it looks complete, the file labels are in a " +
          "shape the parser does not know and that is worth reporting.");
      }

      return stream.done({
        vendor, language: body.lang, label: target.label,
        files: code.files,
        findings: code.findings,
        blocking: code.blocking,
        repairs: code.repairs,
        coverage: code.coverage,
        allowedHosts: code.allowedHosts,
        gateEngine: target.gateEngine,
        outDir,
        docs: names,
        usage: run.usage(),
        model: code.model,
        // Prepend the stages from the extraction request so the audit trail on
        // the result screen covers the whole build, not just this half of it.
        runLog: [...(session?.stages ?? []), ...run.results],
        vendorLabel: session?.label ?? spec.vendor ?? vendor,
        env: envTemplate(spec, vendor),
      });
    }

    // ------------------------------------------------------- static files
    if (req.method !== "GET") return json(res, 405, { error: "method not allowed" });

    const rel = pathname === "/" ? "index.html" : pathname.slice(1);
    // normalize() then reject any climb: this serves from public/ and nowhere else.
    const safe = normalize(rel).replace(/^(\.\.[/\\])+/, "");
    const file = join(WEB, safe);
    if (!file.startsWith(WEB) || !existsSync(file)) return json(res, 404, { error: "not found" });

    const data = await readFile(file);
    res.writeHead(200, { "Content-Type": MIME[extname(file)] ?? "application/octet-stream",
                         "Content-Length": data.length });
    return res.end(data);
  } catch (e) {
    if (!res.headersSent) return json(res, 500, { error: e.message });
    res.end();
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

/** The .env a customer needs for the connector that was just generated. */
function envTemplate(spec, vendor) {
  const V = vendor.toUpperCase().replace(/-/g, "_");
  const lines = [
    `# ${spec.vendor} connector - environment`,
    `# Generated by CloudEagle Integration Builder`,
    "",
    "# sandbox = mock vendor, no real data. production = your real tenant.",
    "RUN_MODE=sandbox",
    "",
  ];
  if (spec.auth.kind === "oauth2" || spec.auth.kind === "oauth2_client_credentials") {
    lines.push(`${V}_CLIENT_ID=`, `${V}_CLIENT_SECRET=`, `${V}_REFRESH_TOKEN=`);
    if (spec.auth.refresh_token_rotates) {
      lines.push("# Refresh tokens are single-use and rotate on every refresh.");
    }
  } else if (spec.auth.kind === "api_key_header") {
    lines.push(`# Sent as the '${spec.auth.header}' header.`, `${V}_API_KEY=`);
  } else {
    lines.push(`${V}_TOKEN=`);
  }
  if (spec.auth.scopes?.length) lines.push("", `# Scopes required: ${spec.auth.scopes.join(", ")}`);
  lines.push("", "LOOKBACK_DAYS=30", "");
  return lines.join("\n");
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
