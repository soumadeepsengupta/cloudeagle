/**
 * Sandbox harness.
 *
 * The promotion rule the product enforces: generated code runs against a mock
 * vendor BEFORE it is allowed to see a real credential.
 *
 * The mock itself is vendor-neutral — see mockVendor.mjs. It reads the
 * envelope shape, pagination mechanics, rate-limit headers, auth scheme and
 * plan gating off the IntegrationSpec, so the same engine serves any API the
 * spec describes. This file only supplies FIXTURE ROWS: the content a given
 * vendor's endpoints return.
 *
 * That split is deliberate. Protocol behaviour belongs to the spec and is
 * therefore free for every new vendor; business content is the only thing a
 * human has to write, and only when they want realistic rows.
 *
 * The reproduced failure modes a happy-path test never reaches:
 *   - multi-page cursor pagination, including a terminal page
 *   - the documented retry status with its reset header, to prove backoff waits
 *   - a 5xx that recovers on retry
 *   - a plan-gated endpoint returning 403, to prove graceful degradation
 *   - a cursor that repeats, to prove the loop terminates
 */
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { MockVendor } from "./mockVendor.mjs";
import { makeSpec } from "./spec.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Load a vendor's extracted spec from its generated manifest. */
export function loadSpec(vendor = "calendly") {
  const path = join(ROOT, "generated", vendor, "manifest.json");
  return makeSpec(JSON.parse(readFileSync(path, "utf8")));
}

/**
 * Build a mock for any vendor from its spec plus fixture rows.
 *
 *   const mock = mockFor(loadSpec("stripe"), { rows: { customers: [...] } });
 */
export function mockFor(spec, opts = {}) {
  return new MockVendor(spec, opts);
}

/* ----------------------- Calendly fixture content ----------------------- */
/* The only Calendly-specific thing left in the harness: what its rows look
   like. Swap this function out per vendor; the engine above does not change. */

export function calendlyRows({ nUsers = 5 } = {}) {
  const ORG = "https://api.calendly.com/organizations/ORG001";
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString().replace("Z", "000Z");

  const memberships = [];
  for (let i = 1; i <= nUsers; i++) {
    const n = String(i).padStart(3, "0");
    memberships.push({
      uri: `https://api.calendly.com/organization_memberships/M${n}`,
      role: i === 1 ? "owner" : i === 2 ? "admin" : "user",
      organization: ORG,
      created_at: "2024-03-01T10:00:00.000000Z",
      updated_at: "2026-01-01T10:00:00.000000Z",
      user: {
        uri: `https://api.calendly.com/users/U${n}`,
        name: `User ${i}`, email: `user${i}@acme.example`, slug: `user-${i}`,
        scheduling_url: `https://calendly.com/user-${i}`, timezone: "America/New_York",
        locale: "en", avatar_url: null,
        created_at: "2024-03-01T10:00:00.000000Z", updated_at: "2026-01-01T10:00:00.000000Z",
      },
    });
  }

  // U001 busy, U002 light, U003 light, U004/U005 dormant.
  const events = [];
  for (const [uid, count] of Object.entries({ U001: 6, U002: 2, U003: 1 })) {
    for (let k = 0; k < count; k++) {
      const when = iso(now - (k + 1) * 86_400_000);
      events.push({
        uri: `https://api.calendly.com/scheduled_events/E${uid}${k}`,
        name: "Intro call", status: "active", start_time: when, end_time: when,
        event_memberships: [{ user: `https://api.calendly.com/users/${uid}`,
                              user_email: `user${Number(uid.slice(1))}@acme.example` }],
        invitees_counter: { total: 1, active: 1, limit: 1 },
      });
    }
  }

  // Activity only for U001 and U002, so U003 shows events but no activity and
  // U004/U005 show neither.
  const activity = ["U001", "U002"].map((uid, i) => ({
    occurred_at: new Date(now - (i + 1) * 86_400_000).toISOString().replace(/\.\d+Z$/, ".000Z"),
    namespace: "User", action: "Login", fully_qualified_name: "User.Login",
    uri: `https://api.calendly.com/activity_log_entries/A${i + 1}`,
    organization: ORG, details: {},
    actor: { type: "User", uri: `https://api.calendly.com/users/${uid}`, display_name: `User ${i + 1}`,
             alternative_identifier: `user${i + 1}@acme.example` },
  }));

  const currentUser = {
    uri: "https://api.calendly.com/users/ADMIN001",
    name: "Admin User", email: "admin@acme.example",
    current_organization: ORG, timezone: "America/New_York",
  };

  return {
    orgUri: ORG,
    rows: {
      current_user: [currentUser],
      organization_memberships: memberships,
      scheduled_events: events,
      activity_log_entries: activity,
    },
  };
}

/**
 * A small Calendly tenant, assembled generically: spec drives the protocol,
 * calendlyRows() supplies the content.
 */
export function fixtures({ nUsers = 5, enterprise = true, vendor = "calendly" } = {}) {
  const spec = loadSpec(vendor);
  const { orgUri, rows } = calendlyRows({ nUsers });
  const mock = mockFor(spec, { rows, plan: enterprise ? "Enterprise" : "Teams", pageSize: 2 });
  mock.orgUri = orgUri;
  return mock;
}

// Back-compat alias: the generic engine now serves this name.
export { MockVendor, MockVendor as MockCalendly } from "./mockVendor.mjs";
