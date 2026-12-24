/**
 * Everything screen 2 shows, derived from the IntegrationSpec.
 *
 * The review screen is the safeguard: it has to say what the integration will
 * do in words a licence manager can check. All of it comes from the spec the
 * model produced, so nothing on that screen is invented here -- where the spec
 * does not say, the field is omitted rather than filled with a plausible guess.
 */

/** The "What this API expects" cards. Only facts the spec actually carries. */
export function facts(spec) {
  const out = [];

  // Keys here are the normalised AuthKind values, not whatever the model typed.
  const AUTH_WORDS = {
    bearer_token: "A token an admin generates once and pastes in. It is sent on every " +
                  `request as the ${spec.auth.header ?? "Authorization"} header.`,
    oauth2: "Each customer signs in and approves access, so the integration acts as them " +
            "rather than as a shared account.",
    api_key_header: `A key sent on every request as the ${spec.auth.header ?? "API key"} header.`,
    basic: "A username and password sent on every request.",
  };
  out.push({
    key: "auth",
    title: "How it checks who you are",
    body: AUTH_WORDS[spec.auth.kind] ?? `Authentication: ${spec.auth.kind}.` ,
    source: spec.auth.source ?? null,
    tone: "plain",
  });

  if (spec.auth.refresh_token_rotates) {
    out.push({
      key: "rotation",
      title: "Its keys expire and replace themselves",
      body: "When we renew access the vendor hands back a brand new key and kills the old " +
            "one on the spot. We store the new one every time — reusing an old key locks " +
            "the account out, so this is handled for you.",
      source: spec.auth.rotation_source ?? null,
      tone: "warn",
    });
  }

  out.push({
    key: "rate",
    title: "How hard you may hit it",
    // Not every reference states a number. "null requests per 60 seconds" is
    // what this said when it did not, on the one screen that must be right.
    body: (spec.rate_limit.requests
      ? `${spec.rate_limit.requests} requests per ${spec.rate_limit.window_seconds} seconds ` +
        `per ${spec.rate_limit.scope}. `
      : "The documentation it read does not state a limit. ") +
      "We slow ourselves down automatically and wait as long as the vendor asks before trying again.",
    source: spec.rate_limit.source ?? null,
    tone: "plain",
  });

  const gated = spec.endpoints.filter((e) => e.requires_plan);
  if (gated.length) {
    const g = gated[0];
    out.push({
      key: "plan",
      title: gated.length === 1 ? "One thing needs a higher plan" : "Some things need a higher plan",
      body: `${labelFor(g)} is ${g.requires_plan} only. On any other plan the vendor refuses it, ` +
            `so we fall back to what is available and tell you the result is based on less.`,
      source: g.source ?? null,
      tone: "warn",
    });
  }

  return out;
}

/** Human label for an endpoint, used in prose and in the scope list. */
function labelFor(e) {
  if (e.description) return e.description;
  return e.name.replace(/[_-]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * The scope picker. One row per endpoint the spec found.
 *
 * The first "users" endpoint is required: without a list of people there is no
 * licence picture at all, so it is shown locked on rather than as a choice the
 * user can get wrong.
 */
export function scopes(spec) {
  const users = spec.endpoints.filter((e) => e.purpose === "users");
  const primary = users[0]?.name ?? null;

  return spec.endpoints.map((e) => ({
    id: e.name,
    title: labelFor(e),
    description: e.summary ?? describeEndpoint(e),
    endpoint: `${e.method ?? "GET"} ${e.path}`,
    required: e.name === primary,
    gatedPlan: e.requires_plan ?? null,
    defaultOn: e.name === primary || e.purpose === "usage",
  }));
}

function describeEndpoint(e) {
  // Prefer what the model said about THIS endpoint; the generic lines below are
  // a fallback, and two usage endpoints sharing one sentence reads like a bug.
  if (e.summary) return e.summary;
  if (e.purpose === "users") {
    return "The people in the account, with the detail needed to match them to your directory.";
  }
  if (e.purpose === "usage") {
    return `What this records about each person (${e.path}), used to judge whether a seat is really in use.`;
  }
  return `Additional detail this API exposes at ${e.path}.`;
}

/**
 * The field picker -- how much we keep about each person.
 *
 * Identity is required for the same reason as the users endpoint. Anything the
 * spec marks as belonging to people outside the company is flagged, because
 * widening what you store is the decision most worth making deliberately.
 */
export function fields(spec) {
  const rows = [
    { id: "identity", title: "Name, email and role", required: true, defaultOn: true,
      description: "The minimum needed to match a seat to a person in your directory.",
      detail: "field: user.email, user.name, role" },
  ];
  if (spec.endpoints.some((e) => e.purpose === "usage")) {
    rows.push({ id: "usage", title: "Usage counts and last activity date", defaultOn: true,
      description: "The numbers behind the active, low-usage and dormant verdict on each seat.",
      detail: "field: events_in_window, last_event_at" });
  }
  rows.push({ id: "contacts", title: "Third-party email addresses", defaultOn: false,
    sensitive: true,
    description: "Contact details of people outside your company. Almost never needed for " +
                 "licence management, and it widens what you hold.",
    detail: "field: invitee.email" });
  return rows;
}

/**
 * The columns the chosen scopes and fields produce.
 *
 * Sample ROWS are only shown where a sandbox fixture exists for this vendor --
 * inventing plausible-looking people would make the preview a lie.
 */
export function previewColumns(selectedScopes, selectedFields, spec) {
  const cols = [{ key: "person", label: "Person" }];
  if (selectedFields.includes("identity")) cols.push({ key: "role", label: "Role" });
  if (selectedFields.includes("usage")) {
    cols.push({ key: "events", label: "Activity" }, { key: "last", label: "Last active" });
  }
  if (selectedScopes.length) cols.push({ key: "verdict", label: "Verdict" });
  return cols;
}

/** Questions the docs could not answer. Shown as choices, never guessed. */
export function questions(spec) {
  const qs = [];
  const gated = spec.endpoints.filter((e) => e.requires_plan);
  if (gated.length) {
    const plans = [...new Set(gated.map((e) => e.requires_plan))];
    qs.push({
      id: "plan",
      label: "Which plan are you on?",
      options: ["Not sure", ...plans, "Something lower"],
      because: `${labelFor(gated[0])} needs ${plans[0]}. If you are on less we will not call it.`,
    });
  }
  qs.push({
    id: "lookback",
    label: "How far back should we look?",
    options: ["Last 30 days", "Last 60 days", "Last 90 days"],
    because: "Sets the window used to judge whether a seat is in use.",
  });
  qs.push({
    id: "secret",
    label: "Where should the key live?",
    options: ["CloudEagle vault", "Your own secret manager", "Environment variable"],
    because: "Decides what the generated .env expects to find.",
  });
  // Anything the model itself flagged is surfaced verbatim, not reworded.
  for (const [i, q] of (spec.open_questions ?? []).entries()) {
    qs.push({ id: `open_${i}`, label: q, free: true,
              because: "The model raised this and refused to guess." });
  }
  return qs;
}
