/**
 * Two worked examples, run as tests rather than written down as instructions.
 *
 * Calendly and GitHub were chosen because they disagree about almost
 * everything an integration has to get right:
 *
 *                   Calendly                    GitHub
 *   paging          cursor token in the body    offset in a Link HEADER
 *   envelope        { collection: [...] }       a bare array
 *   over-rate       429                         403 with a remaining of 0
 *   identifiers     full URIs                   logins and numeric ids
 *   gated feature   Activity Log (Enterprise)   Audit Log (Enterprise Cloud)
 *
 * If the builder only ever worked against Calendly-shaped APIs, the second
 * column is where that would show. These run offline with no key.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { makeSpec, validate } from "../builder/spec.mjs";
import { MockVendor } from "../builder/mockVendor.mjs";
import { loadSpec, mockFor, calendlyRows } from "../builder/sandbox.mjs";
import * as review from "../builder/review.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const githubSpec = makeSpec(
  JSON.parse(readFileSync(join(ROOT, "examples", "github-spec.json"), "utf8")));

/** Build the URL a connector would call, with its query string. */
function url(spec, path, params, extra = {}) {
  // Fill {placeholders} in the path first; whatever is left is query string.
  const rest = { ...params, ...extra };
  const filled = path.replace(/\{([^}]+)\}/g, (_, name) => {
    const v = rest[name] ?? "org_1";
    delete rest[name];
    return encodeURIComponent(v);
  });
  const u = new URL(spec.base_url + filled);
  for (const [k, v] of Object.entries(rest)) {
    if (v != null) u.searchParams.set(k, String(v));
  }
  return u.toString();
}

/** Credentials the mock will accept, derived from the spec's auth block. */
function authFor(spec) {
  const h = spec.auth.header ?? "Authorization";
  const scheme = spec.auth.scheme ? `${spec.auth.scheme} ` : "";
  return { [h]: `${scheme}test-token` };
}

/** Drain every page the way a generated connector would. */
async function drainCursor(mock, endpoint, spec, required = {}) {
  const p = spec.pagination;
  const seen = [];
  let token = null;
  for (let guard = 0; guard < 50; guard++) {
    const params = { [p.size_param]: 2, ...required,
                     ...(token ? { [p.token_param]: token } : {}) };
    const res = await mock.request("GET", url(spec, endpoint.path, params), authFor(spec));
    assert.equal(res.status, 200, `page ${guard + 1} returned ${res.status}`);
    const itemsPath = endpoint.items_path || p.items_path;
    const rows = itemsPath
      ? itemsPath.split(".").reduce((o, k) => o?.[k], res.body)
      : res.body;
    seen.push(...(rows ?? []));
    token = p.next_token_path
      ? p.next_token_path.split(".").reduce((o, k) => o?.[k], res.body)
      : null;
    if (!token) return { seen, pages: guard + 1 };
  }
  throw new Error("pagination did not terminate");
}

/** Drain by following rel="next" in the Link header, as GitHub requires. */
async function drainLinkHeader(mock, endpoint, spec, required = {}) {
  const p = spec.pagination;
  const seen = [];
  let token = null;
  for (let guard = 0; guard < 50; guard++) {
    const params = { [p.size_param]: 2, ...required,
                     ...(token ? { [p.token_param]: token } : {}) };
    const res = await mock.request("GET", url(spec, endpoint.path, params), authFor(spec));
    assert.equal(res.status, 200, `page ${guard + 1} returned ${res.status}`);
    seen.push(...(Array.isArray(res.body) ? res.body : []));

    const link = res.headers.link ?? "";
    const next = /<([^>]+)>;\s*rel="next"/.exec(link);
    if (!next) return { seen, pages: guard + 1, lastLink: link };
    token = new URL(next[1]).searchParams.get(p.token_param);
  }
  throw new Error("pagination did not terminate");
}

const rowsFor = (n, make) => Array.from({ length: n }, (_, i) => make(i));

test("EXAMPLE 1 — Calendly: cursor paging inside an envelope", async () => {
  const spec = loadSpec("calendly");
  const { rows } = calendlyRows({ nUsers: 5 });
  const mock = mockFor(spec, { rows, pageSize: 2 });

  const endpoint = spec.endpoints.find((e) => e.purpose === "users");
  const { seen, pages } = await drainCursor(mock, endpoint, spec,
    Object.fromEntries(Object.keys(endpoint.required_params ?? {}).map((k) => [k, "org_1"])));

  assert.equal(spec.pagination.kind, "cursor");
  assert.equal(seen.length, 5, "every member came back exactly once");
  assert.equal(pages, 3, "5 rows at 2 a page is 3 requests");
  assert.equal(new Set(seen.map((m) => m.uri)).size, 5, "no row was served twice");
});

test("EXAMPLE 2 — GitHub: Link-header paging over a bare array", async () => {
  assert.deepEqual(validate(githubSpec), [], "the spec is well formed");

  const members = rowsFor(7, (i) => ({ login: `user${i + 1}`, id: 1000 + i, type: "User" }));
  const mock = new MockVendor(githubSpec, {
    rows: { org_members: members },
    pageSize: 2,
  });

  const endpoint = githubSpec.endpoints.find((e) => e.name === "org_members");
  const { seen, pages, lastLink } = await drainLinkHeader(mock, endpoint, githubSpec,
    { org: "acme" });

  assert.equal(githubSpec.pagination.kind, "link_header");
  assert.equal(seen.length, 7, "every member came back exactly once");
  assert.equal(pages, 4, "7 rows at 2 a page is 4 requests");
  assert.equal(new Set(seen.map((m) => m.login)).size, 7, "no row was served twice");
  assert.ok(!/rel="next"/.test(lastLink), "the final page advertises no next link");
  assert.match(lastLink, /rel="last"/, "but it still carries a last link");
});

test("the two examples really are shaped differently", () => {
  const calendly = loadSpec("calendly");
  assert.notEqual(calendly.pagination.kind, githubSpec.pagination.kind);
  assert.notEqual(calendly.rate_limit.retry_status, githubSpec.rate_limit.retry_status);
  assert.ok(calendly.endpoints[0].items_path, "Calendly wraps rows in an envelope");
  assert.equal(githubSpec.endpoints[0].items_path, "", "GitHub returns a bare array");
});

test("GitHub's review screen reads from its own spec, not Calendly's", () => {
  const facts = review.facts(githubSpec);
  const rate = facts.find((f) => f.key === "rate");
  assert.match(rate.body, /5000 requests per 3600 seconds/);
  assert.equal(facts.find((f) => f.key === "rotation"), undefined,
    "no token-rotation card: GitHub tokens do not rotate");

  const plan = facts.find((f) => f.key === "plan");
  assert.match(plan.body, /Enterprise Cloud only/, "the gated endpoint is named with its real plan");

  const scopes = review.scopes(githubSpec);
  assert.equal(scopes.length, 3);
  assert.ok(scopes[0].required, "the org members endpoint is locked on");
  assert.match(scopes[0].endpoint, /GET \/orgs\/\{org\}\/members/);
  assert.equal(scopes.find((s) => s.id === "audit_log").gatedPlan, "Enterprise Cloud");
});

test("a page_number API pages correctly too", async () => {
  // The third shape, included because the mock used to assume cursors for
  // every spec and silently re-served page one for anything else.
  const raw = JSON.parse(readFileSync(join(ROOT, "examples", "github-spec.json"), "utf8"));
  const spec = makeSpec({
    ...raw,
    // The mock reads items_path off the endpoint it resolves, so it has to be
    // set on the spec itself, not patched onto a copy at the call site.
    endpoints: raw.endpoints.map((e) => ({ ...e, items_path: "results" })),
    pagination: { kind: "page_number", token_param: "page", size_param: "per_page",
                  next_token_path: "next_page", items_path: "results" },
  });
  const rows = rowsFor(5, (i) => ({ login: `p${i}` }));
  const mock = new MockVendor(spec, { rows: { org_members: rows }, pageSize: 2 });
  const endpoint = spec.endpoints[0];

  const { seen, pages } = await drainCursor(mock, endpoint, spec, { org: "acme" });
  assert.equal(seen.length, 5, "page_number paging returns each row once");
  assert.equal(pages, 3);
});

test("a missing confidence is reported as unknown, never as zero", () => {
  // The symptom that found this: a spec with 5 endpoints and no open questions
  // rendered as "0% understood". The model had simply omitted the field, and
  // Number(undefined ?? 0) turned that into a damning score it never gave.
  const raw = JSON.parse(readFileSync(join(ROOT, "examples", "github-spec.json"), "utf8"));
  delete raw.confidence;
  const spec = makeSpec(raw);

  assert.equal(spec.confidence, null, "absent is null, not 0");
  assert.notEqual(spec.confidence, 0, "an omission is not a zero rating");
  assert.deepEqual(validate(spec), [], "the rest of the spec is still usable");
});

test("a non-numeric confidence cannot slip past the gate", () => {
  // NaN < 0.7 is false, so the old code let "high" through the one check that
  // existed to catch exactly this.
  const raw = JSON.parse(readFileSync(join(ROOT, "examples", "github-spec.json"), "utf8"));
  for (const bad of ["high", "very confident", {}, [], -1, 150]) {
    const spec = makeSpec({ ...raw, confidence: bad });
    assert.equal(spec.confidence, null, `${JSON.stringify(bad)} is not a usable score`);
  }
});

test("a percentage is understood, because models answer 93 when asked for 0-1", () => {
  const raw = JSON.parse(readFileSync(join(ROOT, "examples", "github-spec.json"), "utf8"));
  assert.equal(makeSpec({ ...raw, confidence: 93 }).confidence, 0.93);
  assert.equal(makeSpec({ ...raw, confidence: "93%" }).confidence, 0.93);
  assert.equal(makeSpec({ ...raw, confidence: 0.93 }).confidence, 0.93, "0-1 still works");
});
