/**
 * Step 2: the review.
 *
 * Everything in the grey well is a CLAIM: what the model says it read, and
 * where. Everything under "What you decide" is a DECISION the person makes, and
 * turns blue when it is switched on. The two are different objects on the page
 * because the whole safeguard rests on a person telling them apart.
 */
import { h, fill, when } from "../ui.mjs";
import { Chip, Head, Icon, Notice, SecHead, Section, Shell, count, secs, word } from "../chrome.mjs";
import { approval } from "../signoff.mjs";

/** The page's own wording for claims that read the same whoever the vendor is. */
const SAYS = {
  auth: (s) => s.auth.kind === "bearer_token" && "A token an administrator generates once and pastes in. It is sent on "
    + `every request as the ${s.auth.header ?? "Authorization"} header.`,
  rotation: () => "When we renew access the vendor hands back a brand new key and kills the old one on the spot. We store "
    + "the new one every time. Reusing an old key locks the account out.",
};
const ICONS = { auth: "key", rotation: "lock", rate: "gauge", plan: "shield" };

export function ScreenReview({ state, onContinue, onBack, onChange }) {
  const { spec, review, docs, passed, model, seconds, tokensIn, trimmed, problems = [] } = state.review;
  const scopes = new Set(state.choices.scopes), fields = new Set(state.choices.fields);
  const answers = { ...state.choices.answers };

  const save = () => { onChange({ scopes: [...scopes], fields: [...fields], answers }); refresh(); };

  /* ------------------------------------------------------------- claims */

  const facts = review.facts.length;
  const read = `It read ${count(spec.endpoints.length, "endpoint")}, one way of signing in and `
    + (spec.rate_limit?.requests ? "one rate-limit rule. " : "no stated rate limit. ");
  const body = trimmed
    ? `No available model would take all ${trimmed.from.toLocaleString()} tokens in one request, so only the first `
      + `${trimmed.to.toLocaleString()} were read. A rule on a page it did not reach would be missing from the claims `
      + "below, and from the code."
    : passed ? `${read}Read the ${word(facts).toLowerCase()} claims, then make your choices.`
             : `${read}Nothing here is vouched for except the claims below.`;

  const readout = h("div", { class: "readout" },
    Notice({ tone: passed && !trimmed ? "secure" : "warn",
             title: passed && !trimmed ? "Ready for you to review" : "Read this before you continue" },
      body, problems.length ? `What looks wrong: ${problems.map(plainProblem).join(" ")}` : null),
    h("div", { class: "provenance mono" },
      h("span", null, model.split("/").pop()),
      h("span", null, trimmed ? `${trimmed.to.toLocaleString()} of ${trimmed.from.toLocaleString()} tokens`
                              : `${(tokensIn ?? 0).toLocaleString()} tokens, one prompt`),
      h("span", null, secs(seconds)),
      h("span", null, trimmed ? `${count(docs.names.length, "file")} fetched, read in part` : `${count(docs.names.length, "file")} read`)));

  const claims = h("section", { class: "claims" },
    SecHead("What it claims about this API", "Each of these came from the documentation. Where it could name the "
      + "page, it has. You cannot change these, only decide whether you believe them."),
    h("div", { class: "grid" }, review.facts.map((f) =>
      h("div", { class: `claim${f.tone === "warn" ? " flagged" : ""}` },
        Icon(ICONS[f.key] ?? "shield"),
        h("div", { class: "words" }, h("h4", null, f.title), h("p", { class: "small" }, SAYS[f.key]?.(spec) || f.body),
          when(f.source, () => h("div", { class: "src mono" }, Icon("file", 14), h("span", null, f.source))),
          when(f.tone === "warn", () => Chip("Read this one twice", "warn")))))));

  /* ---------------------------------------------------------- decisions */

  const row = (item, set, tag) => {
    const btn = h("button", { class: "choice", type: "button", "aria-pressed": String(set.has(item.id)),
      "aria-disabled": item.required ? "true" : null,
      onclick: () => {
        if (item.required) return;
        set.has(item.id) ? set.delete(item.id) : set.add(item.id);
        btn.setAttribute("aria-pressed", String(set.has(item.id)));
        save();
      } },
      h("span", { class: "tick" }, item.required ? Icon("lock", 12) : Icon("check", 14)),
      h("span", { class: "words" }, h("span", { class: "mid" }, item.title), h("span", { class: "small" }, item.description),
        h("span", { class: "mono t-2" }, item.endpoint ?? item.detail)),
      tag);
    return btn;
  };

  const collect = h("section", null,
    SecHead("What it should collect", "Every extra thing you turn on widens what you store and what a reviewer has to sign off.", "h3"),
    h("div", { class: "card list" }, review.scopes.map((x) => row(x, scopes,
      x.required ? Chip("always on") : x.gatedPlan ? Chip(`${x.gatedPlan} plan`) : null))));

  const keep = h("section", null,
    SecHead("How much to keep about each person", "Narrower is safer. Widening it later means writing the code again.", "h3"),
    h("div", { class: "card list" }, review.fields.map((x) => row(x, fields,
      x.required ? Chip("always on") : x.sensitive ? Chip("personal data", "warn") : null))));

  const questions = review.questions.length ? h("section", null,
    SecHead("What it would not guess", "Answer these and the generated code is pinned to your tenant instead of to an assumption.", "h3"),
    h("div", { class: "questions" }, review.questions.map((q) => {
      const set = (e) => { answers[q.id] = e.target.value; save(); };
      return h("label", { class: "field" }, h("span", { class: "mid" }, q.label),
        h("div", { class: "input" }, q.free
          ? h("input", { type: "text", placeholder: "Leave blank to keep it open", value: answers[q.id] ?? "", oninput: set })
          : [h("select", { onchange: set }, h("option", { value: "" }, "Choose"),
              q.options.map((o) => h("option", { value: o, selected: answers[q.id] === o }, o))), Icon("chevron", 18)]),
        h("p", { class: "small" }, q.because));
    }))) : null;

  /* -------------------------------------------------------- consequence */

  const table = h("table", null);
  const TONE = { active: "secure", dormant: "risk", "low usage": "warn" };
  const date = (d) => /^\d{4}-\d\d-\d\d$/.test(d)
    ? new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : d;

  function refresh() {
    const cols = [["person", "Person"]];
    if (fields.has("identity")) cols.push(["role", "Role"]);
    if (fields.has("usage")) cols.push(["events", "Activity"], ["last", "Last seen"]);
    cols.push(["verdict", "Verdict"]);
    const has = (k) => cols.some(([c]) => c === k);

    fill(table, h("thead", null, h("tr", null, cols.map(([k, l]) => h("th", { class: `micro c-${k}`, scope: "col" }, l)))),
      h("tbody", null, review.sample ? review.sample.rows.map((r) => h("tr", null, cols.map(([k]) => h("td", { class: `c-${k}` },
          k === "verdict" ? Chip(r.verdict, TONE[r.verdict] ?? "")
          : k === "last" ? date(r.last)
          : k === "person" ? [r.person, h("div", { class: "brief small" }, [has("role") && r.role,
              has("events") && count(r.events, "meeting"), has("last") && date(r.last)].filter(Boolean).join(" · "))]
          : String(r[k] ?? "—")))))
        : h("tr", null, h("td", { colspan: String(cols.length), style: { fontWeight: "400", color: "var(--ink-2)" } },
            `These are the columns you would get. There is no made-up sample for ${spec.vendor}, and inventing people here `
            + "would tell you nothing true."))));

    const asked = review.questions.length, answered = review.questions.filter((q) => answers[q.id]).length;
    shell.set({
      rows: approval({ ...state, choices: { scopes: [...scopes], fields: [...fields], answers }, lang: null, result: null }, 1),
      cost: [trimmed ? "Based on a partial reading" : `${count(scopes.size, "source")} and ${count(fields.size, "field")} selected`,
             asked ? `${answered} of ${asked} questions answered` : "Nothing left to answer"],
    });
  }

  const shell = Shell({
    long: true,
    note: "These lines fill in as you choose. They get their ticks when you confirm.",
    actions: [{ icon: "check", label: "Confirm and choose a language", onclick: onContinue },
              { kind: "secondary", label: "Start again", onclick: onBack }],
  },
    Head(`What the model found in the ${spec.vendor} documentation`,
      "None of this is settled yet. Read it, correct what is wrong, and decide what the integration should actually "
      + "collect. Nothing is generated until you continue."),
    readout, claims,
    h("div", { class: "stack40" }, SecHead("What you decide", "Everything from here down is yours. Blue means you have switched it on."),
      questions, collect, keep),
    Section("What you would get", "Built from the choices above. Turn something off and a column leaves this table.",
      h("div", { class: "card people" }, table),
      h("p", { class: "small note" }, (review.sample ? `These ${word(review.sample.rows.length).toLowerCase()} people come from the stand-in, not your account. ` : "")
        + "A verdict only appears where the integration looked and found something. If an endpoint is not on your plan the "
        + "row reads “not enough signal” instead, so nobody loses a licence because data was missing.")));

  refresh();
  return { el: shell.el, close: shell.close };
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
