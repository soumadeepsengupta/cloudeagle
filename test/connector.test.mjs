/**
 * Acceptance tests for the GENERATED Calendly connector.
 *
 * These are the tests the sandbox gate runs. They are generated alongside the
 * connector from the same spec, and they target exactly the behaviours the
 * spec declares — pagination, rate limiting, plan gating, auth rotation —
 * rather than only the happy path.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { fixtures, loadSpec, mockFor } from "../builder/sandbox.mjs";
import { CalendlyClient } from "../generated/calendly/client.mjs";
import { CalendlyConnector } from "../generated/calendly/connector.mjs";
import { PersonalAccessTokenAuth, OAuth2Auth } from "../generated/calendly/auth.mjs";
import { AuthenticationError, ValidationError, CalendlyError } from "../generated/calendly/errors.mjs";

const quiet = { info() {}, warn() {}, error() {} };
const build = (mock, extra = {}) =>
  new CalendlyClient(new PersonalAccessTokenAuth("pat_test"),
    { transport: mock, pageSize: 2, sleepFn: mock.sleep, logger: quiet, ...extra });

test("pagination walks every page", async () => {
  const mock = fixtures({ nUsers: 5 });
  const c = build(mock);
  const seats = await new CalendlyConnector(c, { logger: quiet }).listSeats(mock.orgUri);
  assert.equal(seats.size, 5, "all rows returned across pages");
  assert.ok(c.metrics.pages >= 3, `more than one page fetched (${c.metrics.pages})`);
});

test("a repeated cursor terminates the loop", async () => {
  // A vendor that keeps handing back the same cursor must not hang the sync.
  // Built on the generic engine, then overridden to misbehave.
  const spec = loadSpec("calendly");
  const mock = mockFor(spec, { rows: {}, plan: "Enterprise", pageSize: 2 });
  mock.orgUri = "https://api.calendly.com/organizations/ORG001";
  mock.request = async (method, url) => {
    const path = new URL(url).pathname;
    mock.calls.push({ method, path, params: {}, status: 200 });
    return { status: 200, headers: {},
             body: { collection: [{ uri: "x" }],
                     pagination: { count: 1, next_page_token: "cur_stuck" } } };
  };
  const c = build(mock);
  const items = [];
  for await (const i of c.paginate("/organization_memberships", { organization: mock.orgUri })) items.push(i);
  assert.ok(items.length <= 2, `loop stopped (${items.length} items)`);
});

test("429 backoff honours X-RateLimit-Reset", async () => {
  const mock = fixtures({ nUsers: 3 });
  mock.failures["/organization_memberships"] = [429];
  const c = build(mock);
  const seats = await new CalendlyConnector(c, { logger: quiet }).listSeats(mock.orgUri);
  assert.equal(seats.size, 3, "sync completes after the retry");
  assert.ok(mock.slept.includes(3), `waited the documented 3s (slept=${mock.slept})`);
  assert.equal(c.metrics.rateLimited, 1);
});

test("5xx is retried, then succeeds", async () => {
  const mock = fixtures({ nUsers: 3 });
  mock.failures["/organization_memberships"] = [503];
  const c = build(mock);
  const seats = await new CalendlyConnector(c, { logger: quiet }).listSeats(mock.orgUri);
  assert.equal(seats.size, 3);
  assert.ok(c.metrics.retries >= 1);
});

test("401 raises and is NOT retried", async () => {
  const mock = fixtures({ nUsers: 2 });
  const c = build(mock);
  c.auth = { headers: async () => ({ Authorization: "nope" }) };
  await assert.rejects(() => c.get("/users/me"), AuthenticationError);
  assert.equal(c.metrics.retries, 0, "configuration errors never burn the retry budget");
});

test("a non-Enterprise tenant degrades instead of failing", async () => {
  const mock = fixtures({ nUsers: 5, enterprise: false });
  const c = build(mock);
  const report = await new CalendlyConnector(c, { logger: quiet }).sync({ organizationUri: mock.orgUri });
  assert.equal(report.seats.length, 5, "sync still returns seats");
  assert.equal(report.capabilityGaps.length, 1, "the gap is reported, not swallowed");
  assert.ok(report.seats.every((s) => !s.signals.includes("activity_log")));
});

test("usage attribution and seat classification", async () => {
  const mock = fixtures({ nUsers: 5 });
  const c = build(mock);
  const report = await new CalendlyConnector(c, { logger: quiet }).sync({ organizationUri: mock.orgUri });
  const by = Object.fromEntries(report.seats.map((s) => [s.email, s]));
  assert.equal(by["user1@acme.example"].status, "active");
  assert.equal(by["user2@acme.example"].status, "low_usage");
  assert.equal(by["user4@acme.example"].status, "inactive");
  assert.equal(by["user5@acme.example"].status, "inactive");
  assert.deepEqual(new Set(report.summary().reclaimable),
                   new Set(["user4@acme.example", "user5@acme.example"]));
  assert.ok(by["user1@acme.example"].lastActivityAt, "last-seen populated from the activity log");
});

test("filters carry the full resource URI, not a bare UUID", async () => {
  const mock = fixtures({ nUsers: 3 });
  const c = build(mock);
  await new CalendlyConnector(c, { logger: quiet }).listSeats(mock.orgUri);
  const orgs = mock.calls.filter((x) => x.path === "/organization_memberships").map((x) => x.params.organization);
  assert.ok(orgs.length > 0);
  assert.ok(orgs.every((o) => o?.startsWith("https://api.calendly.com/organizations/")),
            `URI convention respected (${orgs[0]})`);
});

test("a missing required param surfaces as ValidationError", async () => {
  const mock = fixtures({ nUsers: 2 });
  const c = build(mock);
  await assert.rejects(async () => {
    for await (const _ of c.paginate("/activity_log_entries", {})) { /* consume */ }
  }, ValidationError);
});

test("the egress allowlist blocks an off-vendor base URL", () => {
  assert.throws(() => new CalendlyClient(new PersonalAccessTokenAuth("pat"),
    { transport: fixtures({ nUsers: 1 }), baseUrl: "https://evil.example" }),
    /refusing to call host/);
});

test("OAuth refresh rotates the token and persists it", async () => {
  const mock = fixtures({ nUsers: 1 });
  const persisted = [];
  const auth = new OAuth2Auth({
    clientId: "cid", clientSecret: "sec", refreshToken: "rt_original",
    transport: mock, onRotate: (a, r, e) => persisted.push([a, r, e]),
  });
  const headers = await auth.headers();
  assert.match(headers.Authorization, /^Bearer at_/);
  assert.equal(persisted.length, 1, "rotation persisted before the call returns");
  assert.notEqual(persisted[0][1], "rt_original", "a NEW refresh token was stored");
});

test("OAuth refuses to construct without a persistence callback", () => {
  assert.throws(() => new OAuth2Auth({ clientId: "c", clientSecret: "s", refreshToken: "r" }),
    /single-use/);
});

test("the max-pages bound is enforced", async () => {
  const mock = fixtures({ nUsers: 10 });
  const c = build(mock, { pageSize: 1, maxPages: 2 });
  await assert.rejects(async () => {
    for await (const _ of c.paginate("/organization_memberships", { organization: mock.orgUri })) { /* consume */ }
  }, (e) => e instanceof CalendlyError && /safety bound/.test(e.message));
});
