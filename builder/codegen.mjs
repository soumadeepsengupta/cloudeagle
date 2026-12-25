/**
 * Stage 2 — code generation.
 *
 * The language is a parameter, not a fork. One spec, one prompt, one set of
 * behavioural requirements; only the target's conventions change. That matters
 * because the requirements the gates enforce (bounded pagination, 429
 * handling, no credentials in logs, explicit timeouts) are
 * language-independent, and the moment each language gets its own hand-written
 * prompt they start to drift.
 */

export const TARGETS = {
  node: {
    key: "node", label: "Node.js 20", extension: ".mjs",
    // 'parse' means the file is compiled by Node's own parser before any
    // pattern rule runs. 'text' means pattern rules only.
    gateEngine: "parse",
    layout: [
      "src/errors.mjs", "src/auth.mjs", "src/client.mjs", "src/connector.mjs",
      "run-sync.mjs", "test/connector.test.mjs",
      "package.json", ".env.example", "README.md",
    ],
    conventions:
      "ESM only, with the .mjs extension on every file so Node parses each as a " +
      "module regardless of the nearest package.json. " +
      "Native global fetch with AbortSignal.timeout(ms) on every call; no axios, " +
      "no node-fetch, zero runtime dependencies. Async generators for pagination. " +
      "Error subclasses extending a base Error, with `instanceof` usable for control flow. " +
      "node:test and node:assert/strict for tests. Private class fields (#x) for anything " +
      "holding a credential. No console.log for operational output — take an injected logger.",
    installCmd: "npm install", testCmd: "node --test test/*.test.mjs",
  },
  python: {
    key: "python", label: "Python 3.11", extension: ".py", gateEngine: "text",
    layout: [
      "{pkg}/__init__.py", "{pkg}/errors.py", "{pkg}/auth.py",
      "{pkg}/client.py", "{pkg}/connector.py",
      "run_sync.py", "tests/test_connector.py", ".env.example", "README.md",
    ],
    conventions:
      "Standard library only — urllib.request, no requests/httpx. Dataclasses for records. " +
      "Type hints throughout, `from __future__ import annotations` at the top of every module. " +
      "Generators for pagination. logging.getLogger(__name__) per module, never print(). " +
      "Raise typed exceptions from a module-level taxonomy.",
    installCmd: "python3 -m venv .venv && . .venv/bin/activate",
    testCmd: "python3 tests/test_connector.py",
  },
  go: {
    key: "go", label: "Go 1.22", extension: ".go", gateEngine: "text",
    layout: [
      "errors.go", "auth.go", "client.go", "connector.go",
      "cmd/sync/main.go", "connector_test.go", "go.mod", ".env.example", "README.md",
    ],
    conventions:
      "Standard library only — net/http, encoding/json. Every request built with " +
      "http.NewRequestWithContext and a context carrying a timeout. Errors as typed structs " +
      "implementing error, with errors.Is/As support via sentinel wrapping. Pagination via an " +
      "iterator struct with a Next() method, not a callback. No global state; the client is a " +
      "struct with an injected *http.Client so tests can substitute a transport. Table-driven tests.",
    installCmd: "go mod tidy", testCmd: "go test ./...",
  },
};

export const CODEGEN_SYSTEM = `You write production integration code from a structured IntegrationSpec.

You are given the spec and the vendor's own documentation. The spec is
authoritative for behaviour; the documentation is there so you can get field
names and semantics exactly right.

HARD REQUIREMENTS - the generated code is rejected automatically if any fail:

1. Implement ONLY the endpoints listed in the spec. Do not add convenience
   calls, helper endpoints, or anything the spec does not name.
2. Honour the spec's pagination contract exactly, and bound every pagination
   loop with a maximum page count so a malformed cursor cannot spin forever.
   Follow the cursor TOKEN and rebuild the request; do not blindly follow a
   next-page URL returned in the body.
3. Handle the documented rate-limit status. Respect the documented retry-after
   or reset header before falling back to exponential backoff with jitter.
   Retry only idempotent reads. Never retry an authentication or permission
   error - those are configuration problems and retrying burns the quota.
4. Never log, print, or serialise a credential, token, cursor, or personal
   data. Log request paths, status codes, durations and counts only.
5. Read-only. No write verbs anywhere except, if the spec's auth block requires
   it, the token-refresh call in the auth module.
6. Every outbound call carries an explicit timeout.
7. Restrict outbound calls to the vendor's own hosts, enforced at runtime, not
   only by convention.
8. Degrade gracefully on an endpoint the tenant's plan does not allow: record
   the gap, return partial results, and make the partiality visible in the
   output. Never abort the whole sync.
9. Where the spec lists \`conventions\`, treat each one as a correctness
   requirement, not a style note. They are the traps in this specific API.

OUTPUT FORMAT - exactly this, nothing else, no prose before or after:

### FILE: <path>
\`\`\`<lang>
<complete file contents>
\`\`\`

Produce every file in the requested layout. Files must be complete and runnable,
not sketches or excerpts.`;

/**
 * @param extra.env      [{ name, comment }] the exact settings the shipped .env holds
 * @param extra.answers  [{ question, answer }] what the customer told us on the review screen
 */
export function buildUserPrompt(specJson, target, vendor, scopes, fields, extra = {}) {
  const { env = [], answers = [] } = extra;
  const layout = target.layout.map((p) => "  " + p.replace("{pkg}", vendor.toLowerCase())).join("\n");
  return `Vendor: ${vendor}
Target language: ${target.label}

LANGUAGE CONVENTIONS (follow these precisely):
${target.conventions}

REQUIRED FILE LAYOUT:
${layout}

SCOPES THE CUSTOMER ENABLED: ${scopes.join(", ")}
FIELDS THE CUSTOMER ENABLED: ${fields.join(", ")}

Generate only what those scopes require. A scope the customer did not enable
must not appear in the code at all.
${env.length ? `
CONFIGURATION - the customer is handed a .env with exactly these names. Read
these and no others; a name of your own is a setting they will never find:
${env.map((e) => `  ${e.name}${e.comment ? `  (${e.comment})` : ""}`).join("\n")}

THE ENTRY POINT (${target.layout.find((p) => /run|main/.test(p))}) runs one complete sync with no arguments. It prints
one line per person, starting with their email address (or name or id when the
vendor gives no email), and a final count, then exits 0. This is the program's
output, not a log. EVERY person in the people listing gets a line, including those
with no recent activity: finding unused seats is the purpose. LOOKBACK_DAYS decides
whether a person is shown as active, inactive or unknown, never whether they are
listed. If the people listing itself fails, the run fails; only usage data may be
skipped. A usage source that could not be read makes a person unknown, not inactive.
A metadata endpoint in the spec may be called to look up an identifier that was left
blank, even when it is not among the enabled scopes. It exits 1 when a
person has to fix something (a missing setting, a refused credential) and 2 when
the vendor could not be reached. It contains no mock, no sample data and no
sandbox branch: the stand-in is supplied from outside.
${target.key === "node"
    ? "Call the global fetch at request time; do not import an HTTP module.\n"
    : "At start-up it loads .env from the working directory when there is one\n(KEY=VALUE lines, # comments), without overriding variables already set.\n"}` : ""}${answers.length ? `
WHAT THE CUSTOMER TOLD US - build for this, not for an assumption:
${answers.map((a) => `  ${a.question}\n    -> ${a.answer}`).join("\n")}
` : ""}
INTEGRATION SPEC:
${specJson}
`;
}
