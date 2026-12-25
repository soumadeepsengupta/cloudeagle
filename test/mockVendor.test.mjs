/**
 * Proves the sandbox engine is spec-driven, not Calendly-shaped.
 *
 * AcmeDesk differs from Calendly on every axis the engine touches: a flat
 * `results` envelope instead of `collection`, a top-level `next_cursor`
 * instead of a nested `pagination.next_page_token`, `cursor`/`limit` instead
 * of `page_token`/`count`, a raw `X-Api-Key` header with no Bearer scheme,
 * different rate-limit header names, and a different gated plan.
 *
 * No engine code is vendor-aware. If these pass, a new vendor needs a spec
 * and fixture rows — not a new mock.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { makeSpec } from "../builder/spec.mjs";
import { MockVendor, getPath } from "../builder/mockVendor.mjs";

const spec = makeSpec(JSON.parse(readFileSync(new URL("../examples/acme-spec.json", import.meta.url))));

const members = Array.from({ length: 7 }, (_, i) => ({
  id: `usr_${i + 1}`, email: `person${i + 1}@acme.example`, role: i === 0 ? "owner" : "member",
  created_at: "2025-02-01T00:00:00Z",
}));
const sessions = Array.from({ length: 3 }, (_, i) => ({
  id: `ses_${i + 1}`, member: `usr_${i + 1}`, started_at: `2026-12-0${i + 1}T09:00:00Z`,
}));

const build = (opts = {}) => new MockVendor(spec, {
  rows: { whoami: [{ id: "acc_1", workspace: "ws_1" }], members, sessions },
  plan: "Business", pageSize: 3, ...opts,
});

const KEY = { "X-Api-Key": "k_live_test" };
const url = (path, params = {}) =>
  `${spec.base_url}${path}?${new URLSearchParams(params)}`;

test("auth uses the spec's header and no Bearer scheme", async () => {
  const mock = build();
  const bad = await mock.request("GET", url("/v1/members", { workspace: "ws_1" }), {});
  assert.equal(bad.status, 401, "a missing X-Api-Key is rejected");
  const ok = await mock.request("GET", url("/v1/members", { workspace: "ws_1" }), KEY);
  assert.equal(ok.status, 200, "a raw key with no scheme is accepted");
});

test("the envelope shape comes from the spec", async () => {
  const mock = build();
  const { body } = await mock.request("GET", url("/v1/members", { workspace: "ws_1" }), KEY);
  assert.ok(Array.isArray(body.results), "rows under `results`, not `collection`");
  assert.equal(body.collection, undefined);
  assert.equal(typeof getPath(body, "next_cursor"), "string", "cursor is top-level");
  assert.equal(getPath(body, "pagination.next_page_token"), undefined);
});

test("pagination walks the whole set using the spec's params", async () => {
  const mock = build();
  const seen = [];
  let cursor = null, pages = 0;
  do {
    const params = { workspace: "ws_1", limit: 3 };
    if (cursor) params[spec.pagination.token_param] = cursor;
    const { body } = await mock.request("GET", url("/v1/members", params), KEY);
    seen.push(...body.results);
    cursor = body.next_cursor;
    pages += 1;
  } while (cursor && pages < 10);
  assert.equal(seen.length, 7, "all seven members returned");
  assert.equal(pages, 3, "across three pages of three");
});

test("a required param declared in the spec is enforced", async () => {
  const mock = build();
  const { status, body } = await mock.request("GET", url("/v1/members"), KEY);
  assert.equal(status, 400);
  assert.equal(body.details[0].parameter, "workspace");
});

test("plan gating uses the endpoint's requires_plan", async () => {
  const gated = build({ plan: "Starter" });
  const blocked = await gated.request("GET", url("/v1/sessions"), KEY);
  assert.equal(blocked.status, 403, "a Starter tenant cannot reach a Business endpoint");
  assert.match(blocked.body.message, /AcmeDesk account to Business/);

  const allowed = await build({ plan: "Business" }).request("GET", url("/v1/sessions"), KEY);
  assert.equal(allowed.status, 200);
});

test("rate-limit headers use the spec's header names", async () => {
  const mock = build();
  mock.failures["/v1/members"] = [429];
  const limited = await mock.request("GET", url("/v1/members", { workspace: "ws_1" }), KEY);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers["ratelimit-reset"], "3", "spec's reset header, not Calendly's");
  assert.equal(limited.headers["x-ratelimit-reset"], undefined);
});

test("a single-resource endpoint skips the pagination envelope", async () => {
  const mock = build();
  const { body } = await mock.request("GET", url("/v1/me"), KEY);
  assert.deepEqual(body.account, { id: "acc_1", workspace: "ws_1" });
  assert.equal(body.results, undefined);
  assert.equal(body.next_cursor, undefined);
});

test("an endpoint absent from the spec 404s", async () => {
  const { status } = await build().request("GET", url("/v1/not-in-spec"), KEY);
  assert.equal(status, 404, "the sandbox only covers what the spec declares");
});
