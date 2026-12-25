/**
 * Static gates. Run on generated code BEFORE it is allowed near a sandbox,
 * and again before promotion to production.
 *
 * This file is the answer to "we are asking customers to be developers".
 * They are not reading the code — these gates read it for them. Every rule
 * exists because a model plausibly violates it while producing code that
 * looks correct and passes a happy-path test.
 *
 * Two engines, and the report always says which one ran:
 *
 *   parse  Node's own parser compiles the file (`node --check` on a .mjs
 *          copy), so a syntax error is a real parse failure rather than a
 *          regex guess. JavaScript only.
 *   text   pattern rules. Language-independent, deliberately conservative:
 *          fewer rules than a full AST pass, every one of them precise.
 *
 * A gate that cries wolf gets switched off, which is strictly worse than no
 * gate — so specificity here is a safety property, not a nicety.
 */
import { execFileSync } from "node:child_process";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const Severity = Object.freeze({ BLOCK: "block", WARN: "warn", INFO: "info" });

const finding = (rule, severity, message, file = "", line = 0) =>
  ({ rule, severity, message, file, line });

const URL_RE = /https?:\/\/([a-zA-Z0-9.\-]+)/g;

// Bare constructs that execute code or shell out, whatever they are called on.
const FORBIDDEN = [
  [/\beval\s*\(/, "calls eval(): arbitrary code execution"],
  [/\bnew\s+Function\s*\(/, "uses new Function(): arbitrary code execution"],
  [/\bchild_process\b/, "imports child_process: a data connector has no reason to"],
  [/\bexecSync\s*\(|\bspawnSync\s*\(/, "shells out"],
  [/\bos\/exec\b/, "shells out"],
  [/\bvm\.runIn/, "evaluates code in a VM context"],
  [/\bdeserialize\s*\(|\bunserialize\s*\(/, "unsafe deserialisation"],
];

// Credential-shaped VALUES reaching a logger.
//
// The subtlety that makes or breaks this rule: a log message may legitimately
// contain the word "token" ("refreshed access token in 40ms"). Flagging that
// is a false positive, and a gate that cries wolf gets switched off — which
// is strictly worse than no gate. So string literals are stripped from the
// argument list before we look for a credential-shaped identifier. The
// message is prose; only an identifier can carry the actual secret.
const LOGGER_CALL = new RegExp(
  "(?:\\b[\\w.]*(?:log|logger|console)[\\w.]*\\s*\\.\\s*" +
  "(?:log|info|warn|warning|error|debug|trace|print|Print[a-zA-Z]*|Fatal[a-zA-Z]*)" +
  "|fmt\\.(?:Print[a-zA-Z]*|Sprint[a-zA-Z]*))\\s*\\(", "i");

const SECRET_IDENT = /\b\w*(?:token|secret|password|passwd|apikey|api_key|credential|bearer|authorization|refresh)\w*\b/i;

const STRING_LITERAL = /(['"`])(?:\\.|(?!\1)[^\\])*\1/g;

/** True when a logger call passes a credential-shaped identifier, not just prose. */
function logsASecret(line) {
  const m = LOGGER_CALL.exec(line);
  if (!m) return false;
  const args = line.slice(m.index + m[0].length);
  // Strip quoted text: a message mentioning "token" is not a leak.
  const withoutStrings = args.replace(STRING_LITERAL, '""');
  return SECRET_IDENT.test(withoutStrings);
}

const WRITE_VERB = /["'`](POST|PUT|PATCH|DELETE)["'`]/g;
const FETCH_CALL = /\bfetch\s*\(/;
const TIMEOUT_HINT = /(AbortSignal\.timeout|AbortController|signal\s*:|context\.WithTimeout|http\.Client\{[^}]*Timeout)/s;

const lineOf = (src, index) => src.slice(0, index).split("\n").length;

/**
 * Real syntax check, using the same parser that will run the code.
 * Written to a .mjs temp file so Node parses it as a module — compiling a
 * module as a classic script reports every `import` as a syntax error, which
 * would fail every correct file we generate.
 * Returns the message, or null when the file parses.
 */
function parseError(src) {
  const dir = mkdtempSync(join(tmpdir(), "ib-gate-"));
  const file = join(dir, "candidate.mjs");
  try {
    writeFileSync(file, src);
    execFileSync(process.execPath, ["--check", file], { stdio: ["ignore", "ignore", "pipe"] });
    return null;
  } catch (e) {
    const stderr = String(e.stderr ?? e.message);
    const line = stderr.split("\n").find((l) => /SyntaxError/.test(l));
    return (line ?? stderr.split("\n")[0] ?? "syntax error").trim();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const engineFor = (path) =>
  /\.(m?js|cjs)$/.test(path) ? "parse" : /\.(ts|go|py)$/.test(path) ? "text" : "none";

export function coverage(files) {
  const cov = { parse: [], text: [], none: [] };
  for (const p of Object.keys(files)) cov[engineFor(p)].push(p);
  return cov;
}

/**
 * @param files        { path: source }
 * @param allowedHosts Set of hosts the connector may call
 * @param readOnly     reject write verbs
 * @param writeExempt  files allowed write verbs even when read-only — in
 *                     practice only auth, because an OAuth refresh is a POST
 */
export function check(files, { allowedHosts = new Set(), readOnly = true, writeExempt = new Set() } = {}) {
  const out = [];
  for (const [path, src] of Object.entries(files)) {
    const engine = engineFor(path);
    if (engine === "none") continue;

    if (engine === "parse") {
      const err = parseError(src);
      if (err) {
        out.push(finding("syntax", Severity.BLOCK, `does not parse: ${err}`, path));
        continue;
      }
    }

    for (const [re, msg] of FORBIDDEN) {
      const m = re.exec(src);
      if (m) out.push(finding("forbidden_call", Severity.BLOCK, msg, path, lineOf(src, m.index)));
    }

    for (const [i, line] of src.split("\n").entries()) {
      if (logsASecret(line)) {
        out.push(finding("secret_in_log", Severity.BLOCK,
          "logs a credential-shaped value", path, i + 1));
      }
    }

    if (readOnly && !writeExempt.has(path)) {
      for (const m of src.matchAll(WRITE_VERB)) {
        out.push(finding("write_in_readonly", Severity.BLOCK,
          `uses HTTP ${m[1]} in a read-only integration`, path, lineOf(src, m.index)));
      }
    }

    if (FETCH_CALL.test(src) && !TIMEOUT_HINT.test(src)) {
      out.push(finding("no_timeout", Severity.BLOCK,
        "fetch() with no AbortSignal timeout anywhere in the file — can hang a sync", path));
    }

    out.push(...egress(src, path, allowedHosts));
  }
  out.push(...requiredBehaviour(files));
  return out;
}

function egress(src, path, allowed) {
  const out = [];
  const seen = new Set();
  for (const m of src.matchAll(URL_RE)) {
    const host = m[1];
    if (seen.has(host)) continue;
    seen.add(host);
    if (allowed.has(host)) continue;
    if ([...allowed].some((a) => host === a || host.endsWith("." + a))) continue;
    const sev = onlyInComment(src, host) ? Severity.WARN : Severity.BLOCK;
    out.push(finding("egress", sev,
      `references host '${host}' outside the allowlist ${[...allowed].sort().join(", ")}`, path));
  }
  return out;
}

function onlyInComment(src, host) {
  for (const line of src.split("\n")) {
    if (!line.includes(host)) continue;
    const t = line.trim();
    if (!(t.startsWith("//") || t.startsWith("*") || t.startsWith("/*") || t.startsWith("#"))) return false;
  }
  return true;
}

/** Positive checks: things that must be PRESENT, not merely absent. */
function requiredBehaviour(files) {
  const out = [];
  const blob = Object.values(files).join("\n");
  if (!/\b429\b/.test(blob)) {
    out.push(finding("no_rate_limit_handling", Severity.BLOCK,
      "no handling for HTTP 429 anywhere in the connector"));
  }
  if (!/(maxPages|MAX_PAGES|pageLimit|max_pages)/.test(blob)) {
    out.push(finding("unbounded_pagination", Severity.BLOCK,
      "pagination loop has no maximum page bound"));
  }
  if (!/(logger|console\.|log\()/.test(blob)) {
    out.push(finding("no_logging", Severity.WARN, "connector emits no structured logs"));
  }
  if (!/(retry|backoff)/i.test(blob)) {
    out.push(finding("no_retry", Severity.WARN, "no retry logic found"));
  }
  return out;
}

export const blocking = (findings) => findings.filter((f) => f.severity === Severity.BLOCK);

export function summarise(findings) {
  if (!findings.length) return "PASS — no findings";
  const b = blocking(findings).length;
  const w = findings.filter((f) => f.severity === Severity.WARN).length;
  const lines = [`${b ? "BLOCKED" : "PASS with warnings"} — ${b} blocking, ${w} warnings`];
  for (const f of findings) {
    const loc = f.line ? `${f.file}:${f.line}` : f.file;
    lines.push(`  [${f.severity.toUpperCase().padEnd(5)}] ${f.rule.padEnd(24)} ${loc.padEnd(30)} ${f.message}`);
  }
  return lines.join("\n");
}
