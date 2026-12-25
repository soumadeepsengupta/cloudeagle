/**
 * The IntegrationSpec is the contract between Stage 1 (read the docs) and
 * Stage 2 (write the code).
 *
 * Why a spec at all, instead of docs -> code in one shot:
 *
 *   - A human can review a spec in 60 seconds. Nobody reviews 800 lines of
 *     generated code carefully, so a one-shot pipeline gets rubber-stamped.
 *   - It is the audit record. When a sync returns wrong numbers six months
 *     later, the spec says what the generator believed the API was.
 *   - It is diffable. When the vendor changes their API we re-extract and
 *     diff; only a changed spec triggers regeneration.
 *   - It localises hallucination. A made-up field name is visible in 40 lines
 *     of JSON and nearly invisible inside working-looking code.
 */

export const AuthKind = Object.freeze({
  BEARER_TOKEN: "bearer_token", OAUTH2: "oauth2",
  API_KEY_HEADER: "api_key_header", BASIC: "basic",
});

export const PaginationKind = Object.freeze({
  CURSOR: "cursor", PAGE_NUMBER: "page_number",
  OFFSET_LIMIT: "offset_limit", LINK_HEADER: "link_header", NONE: "none",
});

const asEnum = (allowed, value, fallback) =>
  Object.values(allowed).includes(String(value ?? "").toLowerCase())
    ? String(value).toLowerCase() : fallback;

/**
 * The model's self-rating, or null when it did not give one.
 *
 * This used to be `Number(raw.confidence ?? 0)`, which had two faults. A spec
 * with no confidence field became 0, so a perfectly good extraction was shown
 * as "0% understood" and failed the review gate for a reason that was never
 * true. And a non-numeric answer ("high") became NaN, where `NaN < 0.7` is
 * false -- so the one case we most wanted to catch sailed through the gate.
 *
 * Unknown is now its own state: callers fail closed on it, but say so honestly
 * rather than reporting a number the model never produced. Percentages are
 * accepted because models commonly answer 93 when asked for 0-1.
 */
export function readConfidence(value) {
  // Only a number or a numeric string counts. Number([]) is 0 and Number({})
  // is NaN, so coercing anything else would turn junk into a score.
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const n = typeof value === "string" ? Number(value.replace(/[%\s]/g, "")) : Number(value);
  if (!Number.isFinite(n)) return null;
  if (n > 1 && n <= 100) return Math.round(n) / 100;   // "93" means 93%
  if (n < 0 || n > 1) return null;
  return n;
}

/** Models sometimes answer a list of sentences with a list of objects. */
const asTexts = (v) => (Array.isArray(v) ? v : v ? [v] : []).map((x) =>
  typeof x === "string" ? x : x?.question ?? x?.text ?? x?.description ?? JSON.stringify(x)).filter(Boolean);

/** {org: "string"} from any of the shapes models give: an object, names, or {name} records. */
function asParams(v) {
  if (!v) return {};
  if (!Array.isArray(v)) return typeof v === "object" ? v : {};
  return Object.fromEntries(v.map((p) =>
    typeof p === "string" ? [p, "string"] : [p?.name ?? "", p?.type ?? "string"]).filter(([k]) => k));
}

/** What goes in front of the credential when the documentation did not say. */
const DEFAULT_SCHEME = { bearer_token: "Bearer", oauth2: "Bearer", basic: "Basic", api_key_header: "" };

export function makeSpec(raw = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("the reply was not a JSON object");
  }
  const authKind = asEnum(AuthKind, raw.auth?.kind, AuthKind.BEARER_TOKEN);
  const a = raw.auth ?? {};
  const p = raw.pagination ?? {};
  const r = raw.rate_limit ?? {};

  return {
    vendor: raw.vendor ?? "unknown",
    base_url: String(raw.base_url ?? ""),
    doc_url: raw.doc_url ?? "",
    auth: {
      kind: authKind,
      header: a.header ?? "Authorization",
      // An API key sent raw is not "Bearer <key>"; defaulting it that way made
      // the generated connector and its stand-in agree on the wrong header.
      scheme: a.scheme ?? DEFAULT_SCHEME[authKind],
      scopes: a.scopes ?? [],
      token_url: a.token_url ?? null,
      authorize_url: a.authorize_url ?? null,
      // Calendly rotates refresh tokens single-use. Getting this wrong locks
      // the customer out of their own integration, so it is a first-class field.
      refresh_token_rotates: Boolean(a.refresh_token_rotates),
      notes: a.notes ?? "",
      source: a.source ?? null,
      rotation_source: a.rotation_source ?? null,
    },
    pagination: {
      kind: asEnum(PaginationKind, p.kind, PaginationKind.CURSOR),
      next_token_path: p.next_token_path ?? null,
      next_url_path: p.next_url_path ?? null,
      token_param: p.token_param ?? null,
      size_param: p.size_param ?? null,
      default_size: Number(p.default_size ?? 20),
      max_size: p.max_size ?? null,
      items_path: p.items_path ?? "data",
    },
    rate_limit: {
      requests: r.requests ?? null,
      window_seconds: Number(r.window_seconds ?? 60),
      scope: r.scope ?? "user",
      limit_header: r.limit_header ?? null,
      remaining_header: r.remaining_header ?? null,
      reset_header: r.reset_header ?? null,
      retry_after_header: r.retry_after_header ?? null,
      retry_status: Number(r.retry_status ?? 429),
      source: r.source ?? null,
    },
    endpoints: (Array.isArray(raw.endpoints) ? raw.endpoints : []).filter(Boolean).map((e, i) => ({
      name: e.name ?? `endpoint_${i}`,
      path: String(e.path ?? ""),
      method: String(e.method ?? "GET").toUpperCase(),
      purpose: String(e.purpose ?? "metadata").toLowerCase(),
      // Human-facing text for the review screen. Carried through rather than
      // regenerated, so what a person approves is what the model actually said.
      description: e.description ?? null,
      summary: e.summary ?? null,
      source: e.source ?? null,
      // Said once for the whole API is said for every endpoint.
      items_path: e.items_path ?? p.items_path ?? "data",
      required_params: asParams(e.required_params),
      optional_params: e.optional_params ?? [],
      scopes: e.scopes ?? [],
      // Set when an endpoint is gated behind a plan tier. Generated code must
      // degrade gracefully rather than crash the whole sync.
      requires_plan: e.requires_plan ?? null,
      field_map: e.field_map ?? {},
    })),
    // Things the model could not determine. Surfaced as explicit unknowns
    // instead of being silently guessed.
    open_questions: asTexts(raw.open_questions),
    // Vendor-specific traps worth stating out loud for the codegen stage.
    conventions: asTexts(raw.conventions),
    confidence: readConfidence(raw.confidence),
  };
}

export const endpointsFor = (spec, purpose) =>
  spec.endpoints.filter((e) => e.purpose === purpose);

/** Structural gate. Runs before any code is generated. */
export function validate(spec) {
  const problems = [];
  if (!spec.base_url.startsWith("https://")) problems.push("base_url must be https");
  if (spec.pagination.kind === PaginationKind.CURSOR &&
      !spec.pagination.next_token_path && !spec.pagination.next_url_path) {
    problems.push("cursor pagination declared with no next-token path");
  }
  if (spec.auth.kind === AuthKind.OAUTH2 && !spec.auth.token_url) {
    problems.push("oauth2 declared with no token_url");
  }
  if (!spec.endpoints.length) problems.push("no endpoints extracted");
  if (!endpointsFor(spec, "users").length) problems.push("no endpoint classified as a user source");
  for (const e of spec.endpoints) {
    if (!e.path.startsWith("/")) problems.push(`endpoint ${e.name}: path must be root-relative`);
  }
  return problems;
}
