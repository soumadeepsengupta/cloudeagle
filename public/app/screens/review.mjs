/**
 * Step 2 — the review.
 *
 * Everything above the choices is a CLAIM: what the model says it read, set
 * behind a left rule and attributed to a source. Everything below is a
 * DECISION the user makes. The two are deliberately different objects on the
 * page, because the entire safeguard rests on a person telling them apart.
 */
import { h, fill, when } from "../ui.mjs";
import { Actions, AlertIcon, CheckIcon, GaugeIcon, Head, KeyIcon, LockIcon, PeopleIcon,
         QuestionIcon, Section, ShieldIcon, TableIcon, Verdict, secs } from "../chrome.mjs";

// One icon per kind of claim, in the system's tinted well.
const ICONS = {
  auth: KeyIcon,
  rotation: LockIcon,
  rate: GaugeIcon,
  plan: ShieldIcon,
};

const AUTH = {
  bearer_token: (a) => `A token an administrator generates once and pastes in. It is sent on every request as the ${a.header ?? "Authorization"} header.`,
  oauth2: () => "Each customer signs in and approves access, so the integration acts as them rather than as a shared account.",
  api_key_header: (a) => `A key sent on every request as the ${a.header ?? "API key"} header.`,
  basic: () => "A username and password sent on every request.",
};

export function ScreenReview({ data, onContinue, onBack, onChange, chosen = null }) {
  const { spec, review, docs, passed, model, seconds, tokensIn } = data;

  // Coming back from the next step shows what was decided, not the defaults.
  const scopes = new Set(chosen?.scopes ?? review.scopes.filter((s) => s.defaultOn).map((s) => s.id));
  const fields = new Set(chosen?.fields ?? review.fields.filter((f) => f.defaultOn).map((f) => f.id));
  const answers = { ...chosen?.answers };
  const save = () => onChange?.({ scopes: [...scopes], fields: [...fields], answers });

  // The gate is `passed`, decided on the server and failing closed. The screen
  // reports where that landed in words and never shows the model's own score:
  // a percentage reads as a mark for the integration rather than for the
  // reading, and when the model returns none it rendered as "not rated", which
  // looked like a fault in the run rather than a missing self-assessment.
  const status = passed
    ? { kind: "ok", icon: CheckIcon(), title: "Ready for you to review" }
    : { kind: "warn", icon: AlertIcon(), title: "Read this before you continue" };

  const n = spec.endpoints.length;
  const q = spec.open_questions?.length ?? 0;

  const readout = h("section", null,
    h("div", { class: "readout", "data-kind": status.kind },
      h("span", { class: "well" }, status.icon),
      h("div", { class: "says" },
        h("h2", null, status.title),
        h("p", null,
          `It read ${n} endpoint${n === 1 ? "" : "s"}, one way of signing in and one rate-limit rule`,
          q ? `, and it stopped at ${q} question${q === 1 ? "" : "s"} rather than guessing.`
            : ", and found nothing ambiguous.",
          passed ? " Read the claims below before you continue."
                 : " Nothing here is vouched for except the claims below."),
        // The checks on the reading itself. They were run and never shown.
        when(data.problems?.length > 0, () => h("p", null, "What looks wrong: ",
          data.problems.map(plainProblem).join(" "))))),
    h("div", { class: "provenance" },
      h("span", null, model),
      h("span", null, `${(tokensIn ?? 0).toLocaleString()} tokens, one prompt`),
      h("span", null, seconds != null
        ? (seconds < 1 ? "under a second" : `${seconds.toFixed(1)}s`) : "—"),
      h("span", null, `${docs.names.length} file${docs.names.length === 1 ? "" : "s"} read`)));

  /* ------------------------------------------------------------- claims */
  const claims = Section(
    { icon: ShieldIcon(), title: "What it claims about this API",
      lead: "Each of these came from the documentation. Where it could name the page it came from, it has." },
    h("div", { class: "claims" },
      ...review.facts.map((f) => h("div", { class: `claim${f.tone === "warn" ? " flagged" : ""}` },
        h("span", { class: "well" }, (ICONS[f.key] ?? ShieldIcon)()),
        h("h3", null, f.title),
        h("p", null, f.key === "auth"
          ? (AUTH[spec.auth.kind]?.(spec.auth) ?? f.body) : f.body),
        when(f.source, () => h("cite", null, f.source))))));

  /* ---------------------------------------------------------- decisions */
  const choiceRow = (item, set, locked, side) => {
    const btn = h("button", {
      class: "choice", "aria-pressed": String(set.has(item.id)),
      onclick: () => {
        if (locked) return;
        set.has(item.id) ? set.delete(item.id) : set.add(item.id);
        save();
        btn.setAttribute("aria-pressed", String(set.has(item.id)));
        refresh();
      },
    },
      h("span", { class: "tick" }, "✓"),
      h("span", null,
        h("span", { class: "t" }, item.title),
        h("span", { class: "d" }, item.description),
        h("span", { class: "m" }, item.endpoint ?? item.detail)),
      h("span", { class: "side" }, side));
    // The stylesheet matches [data-locked="true"], not merely the attribute.
    if (locked) btn.dataset.locked = "true";
    return btn;
  };

  const collect = Section(
    { icon: PeopleIcon(), title: "What it should collect",
      lead: "Every extra thing you turn on widens what you store and what a reviewer has to sign off." },
    h("div", { class: "choices" },
      ...review.scopes.map((sc) => choiceRow(sc, scopes, sc.required,
        sc.required ? "always on" : sc.gatedPlan ? `${sc.gatedPlan} plan` : ""))));

  const keep = Section(
    { icon: LockIcon(), title: "How much to keep about each person",
      lead: "Narrower is safer. You can widen it later without regenerating the code." },
    h("div", { class: "choices" },
      ...review.fields.map((f) => choiceRow(f, fields, f.required,
        f.required ? "always on" : f.sensitive ? "personal data" : ""))));

  /* -------------------------------------------------------- consequence */
  const thead = h("thead", null);
  const tbody = h("tbody", null);
  const counts = h("div", { class: "counts" });

  const outcome = Section(
    { icon: TableIcon(), title: "What you would get",
      lead: "Built from the choices above. Turn something off and a column leaves this table." },
    h("table", { class: "data" }, thead, tbody),
    h("p", { class: "tablenote" },
      "A verdict only appears where the integration actually looked and found something. "
      + "If an endpoint is not available on your plan the row reads “not enough signal” "
      + "instead — nobody loses a licence because data was missing."),
    counts);

  function columns() {
    const cols = [{ key: "person", label: "Person" }];
    if (fields.has("identity")) cols.push({ key: "role", label: "Role" });
    if (fields.has("usage")) cols.push({ key: "events", label: "Activity" },
                                       { key: "last", label: "Last seen" });
    cols.push({ key: "verdict", label: "Verdict" });
    return cols;
  }

  function refresh() {
    const cols = columns();
    fill(thead, h("tr", null, ...cols.map((c) => h("th", null, c.label))));

    if (review.sample) {
      fill(tbody, ...review.sample.rows.map((r) => h("tr", null,
        ...cols.map((c) => h("td", { class: c.key === "events" ? "num" : null },
          c.key === "verdict"
            ? Verdict(r.verdict === "active" ? "ok" : r.verdict === "dormant" ? "stop" : "warn",
                      r.verdict)
            : String(r[c.key] ?? "—"))))));
    } else {
      fill(tbody, h("tr", null, h("td", {
        colspan: String(cols.length),
        style: { fontFamily: "var(--sans)", color: "var(--ink-3)" },
      }, `These are the columns you would get. There is no sandbox sample for ${spec.vendor}, `
        + "and inventing people here would tell you nothing true.")));
    }

    const personal = review.fields.filter((f) => f.sensitive && fields.has(f.id)).length;
    fill(counts,
      h("div", null, h("b", null, review.sample ? String(review.sample.rows.length) : "—"),
        h("span", null, "people in the sample")),
      h("div", null, h("b", null, String(scopes.size)),
        h("span", null, `of ${review.scopes.length} sources on`)),
      h("div", null, h("b", null, String(personal)),
        h("span", null, "personal fields kept")));

    const answered = review.questions.filter((x) => answers[x.id]).length;
    actions.setState([
      `${scopes.size} source${scopes.size === 1 ? "" : "s"} and ` +
      `${fields.size} field${fields.size === 1 ? "" : "s"} selected`,
      review.questions.length
        ? `${answered} of ${review.questions.length} questions answered` : "",
    ]);
  }

  /* ----------------------------------------------------- open questions */
  const questions = review.questions.length
    ? Section(
        { icon: QuestionIcon(), title: "What it would not guess",
          lead: "Answer these and the generated code is pinned to your tenant instead of to an assumption." },
        ...review.questions.map((qn) => {
          const control = qn.free
            ? h("input", {
                type: "text", placeholder: "Leave blank to keep it open", value: answers[qn.id] ?? "",
                oninput: (e) => { answers[qn.id] = e.target.value; save(); refresh(); },
              })
            : h("span", { class: "selectwrap" },
                h("select", { onchange: (e) => { answers[qn.id] = e.target.value; save(); refresh(); } },
                  h("option", { value: "" }, "Choose"),
                  ...qn.options.map((o) => h("option", { value: o, selected: answers[qn.id] === o }, o))));
          return h("label", { class: "field", style: { marginTop: "18px" } },
            h("span", { class: "lab" }, qn.label), control,
            h("span", { class: "hint" }, qn.because));
        }))
    : null;

  const actions = Actions({ back: onBack, backLabel: "Start again" },
    h("button", {
      class: "btn cta",
      onclick: () => {
        save();
        onContinue();
      },
    }, CheckIcon(), h("span", null, "Confirm and choose a language")));

  const el = h("div", { class: "col" },
    Head({
      eyebrow: `${spec.vendor} · read in ${secs(seconds)}`,
      title: `What the model found in the ${spec.vendor} documentation`,
      body: "None of this is settled yet. Read it, correct what is wrong, and decide what the "
          + "integration should actually collect. Nothing is generated until you continue.",
    }),
    readout, claims, collect, keep, outcome, questions, actions.el);

  refresh();
  return { el };
}

/** The structural checks, in the reader's words. */
function plainProblem(p) {
  if (/user source/.test(p)) return "It found no way to list the people in an account, so there would be nobody to report on.";
  if (/next-token/.test(p)) return "It could not work out how to ask for the next page of results, so a long list may stop early.";
  if (/https/.test(p)) return "It did not find a secure web address for this API.";
  if (/token_url/.test(p)) return "It did not find where to renew access.";
  if (/root-relative/.test(p)) return "One of the API addresses it wrote down is incomplete.";
  return `${p}.`;
}
