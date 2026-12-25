/** Step 1: where the documentation comes from. */
import { h, fill, when } from "../ui.mjs";
import { Button, Head, Icon, Notice, RunRow, Shell, Status, count, explained } from "../chrome.mjs";
import { approval } from "../signoff.mjs";
import { describe } from "../api.mjs";

const COST = ["Reads the whole reference", "Usually about a minute"];

export function ScreenDocs({ state, onSubmit }) {
  let { url = "", vendor = "", text = "" } = state.source;
  let pasting = Boolean(text), status = null, open = false, wrong = null;

  const above = h("div", { style: { display: "contents" } });
  const fields = h("div", { style: { display: "contents" } });
  const below = h("div", { style: { display: "contents" } });

  const reachable = () => /^https?:\/\/[^\s.]+\.\S+/.test(withScheme(url));
  // Matches the server: anything shorter is not documentation, and used to be
  // sent and then quietly ignored in favour of something else.
  const ready = () => (pasting ? text.trim().length > 200 : reachable());

  const shell = Shell({
    note: "What you approve, line by line. Nothing is written until every line has a tick.",
    cost: COST,
    actions: [{ icon: "book", label: "Read the documentation", onclick: submit }],
  },
    Head("Which API should this integration talk to?",
      "Give the developer documentation and nothing else. The whole reference goes to the model in one piece, "
      + "so the rate limit on one page and the paging rule on another are read together rather than separately."),
    h("div", { class: "form" }, above, fields, below));

  function sync() {
    shell.set({
      rows: approval({ ...state, review: null, result: null, lang: null,
                       source: pasting ? { text: text.trim() } : { url: reachable() ? url : "" } }, 0),
      primary: { disabled: !ready(), busy: Boolean(status) },
    });
  }

  function submit() {
    if (!ready() || status) return;
    vendor = (vendor.trim() || guess(url)).toLowerCase().replace(/[^a-z0-9_-]/g, "") || "vendor";
    onSubmit({ url: pasting ? null : withScheme(url), text: pasting ? text.trim() : "", vendor });
  }

  /* ------------------------------------------------------------- the form */

  const hint = (t) => h("p", { class: "small" }, t);
  function Field(label, control, note, error) {
    const el = h("div", { class: "field" }, h("label", { class: "field" }, h("span", { class: "mid" }, label), control),
      error ? h("div", { class: "err", role: "alert" }, Icon("alert", 16), h("div", null, h("p", { class: "small" }, error[0]), error.slice(1)))
            : hint(note));
    if (error) el.dataset.error = "";
    return el;
  }

  function draw() {
    const name = h("input", { type: "text", value: vendor, spellcheck: "false", autocomplete: "off",
      placeholder: pasting ? "acme" : guess(url) || "calendly",
      oninput: (e) => { vendor = e.target.value; } });
    const swap = (to, label, icon) => Button({ kind: "quiet", icon, label,
      onclick: () => { pasting = to; wrong = null; draw(); sync(); } });

    let main;
    if (!pasting) {
      const ok = h("span", { class: "ok micro", hidden: !reachable() }, Icon("check", 14), "looks like an address");
      main = Field("Documentation address", h("div", { class: "input" },
        h("input", { type: "url", value: url, spellcheck: "false", autocomplete: "off",
          placeholder: "https://developer.calendly.com/api-docs",
          oninput: (e) => { url = e.target.value; ok.hidden = !reachable(); name.placeholder = guess(url) || "calendly"; sync(); },
          onkeydown: (e) => { if (e.key === "Enter") submit(); } }), when(!wrong, () => ok)),
        "A page that documents endpoints, not a documentation home page. If an OpenAPI file or an "
        + "llms.txt index is published at the same host, that is used instead.", wrong);
    } else {
      const area = h("textarea", { placeholder: "The API reference, or the contents of an OpenAPI file",
        oninput: (e) => { text = e.target.value; sync(); } });
      area.value = text;
      main = Field("Paste the reference", h("div", { class: "input" }, area),
        "At least a few paragraphs. It goes to the AI model and nowhere else.", wrong);
    }
    fill(fields, main,
      Field("Call this integration", h("div", { class: "input" }, name), "Names the output folder and the generated package."),
      when(!status, () => pasting ? swap(false, "Use an address instead")
                                  : swap(true, "The documentation needs a login. Paste it instead", "lock")));
  }

  /* ----------------------------------------------------------- the reading */

  const log = h("div", { class: "card list", hidden: true });
  let running = null;
  const line = (row) => { running?.remove(); running = null; log.append(RunRow(row)); };
  const doing = (title, detail) => {
    running?.remove();
    running = RunRow({ state: "running", title, detail });
    log.append(running);
    status?.set(title, detail);
  };

  function setBusy(busy) {
    if (busy && !status) {
      wrong = null; open = false; running = null;
      fill(above); fill(log); log.hidden = true;
      const toggle = Button({ kind: "quiet", label: "Show details", onclick: () => {
        open = !open; log.hidden = !open;
        toggle.lastChild.textContent = open ? "Hide details" : "Show details";
        toggle.setAttribute("aria-expanded", String(open));
      } });
      toggle.setAttribute("aria-expanded", "false");
      status = Status({ title: "Starting", detail: "", after: toggle,
        onSlow: () => status?.set("Still reading", "Longer than usual, but nothing has failed") });
      fill(below, status.el, log);
    } else if (!busy && status) { status.stop(); status = null; fill(below); }
    draw(); sync();
  }

  let read = "";
  function event(e) {
    if (!status) return;
    const k = `${e.stage}:${e.event}`;
    if (k === "docs:start") doing("Fetching the documentation", e.url ? new URL(e.url).hostname : "From the text you pasted");
    else if (k === "docs:done") {
      read = `Read ${count(e.files.length, "file")}, ${e.tokensEstimate.toLocaleString()} tokens`;
      line({ title: "Fetched the documentation", detail: state.source.text ? "From the text you pasted" : new URL(state.source.url).hostname });
      line({ title: read, detail: e.files.map((f) => f.replace(/\.md$/, "")).join(", ") });
    } else if (k === "spec:start") {
      doing("Asking the model to map the API", "Looking for endpoints, sign-in, paging and rate limits");
      status.set("Asking the model to map the API", `${read}, sent in one prompt`);
    } else if (k === "spec:done") line({ title: "Mapped the API", detail: `${count(e.endpoints, "endpoint")}, ${e.model}` });
    else if (k === "model:writing") status.set("The model is answering", describe(e).text);
    else {
      const said = describe(e).text;
      const was = running && [running.querySelector("h4").textContent, running.querySelector("p")?.textContent];
      line({ state: "note", title: said });
      if (was) { running = RunRow({ state: "running", title: was[0], detail: was[1] }); log.append(running); }
      status.set(said, "");
    }
  }

  function fail(message, detail, field) {
    const body = explained(detail);
    // Something wrong with the address is said at the address.
    if (field === "source") { wrong = [`${message} ${body[0] ?? ""}`, ...body.slice(1)]; draw(); }
    else fill(above, Notice({ tone: "warn", title: message, live: true }, body));
    above.scrollIntoView?.({ block: "nearest" });
  }

  draw(); sync();
  return { el: shell.el, close: () => { status?.stop(); shell.close(); }, event, fail, setBusy };
}

/** People paste addresses without the https:// their browser hides from them. */
const withScheme = (u) => {
  const t = u.trim();
  return !t || /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`;
};

function guess(url) {
  try { return new URL(withScheme(url)).hostname.split(".").slice(-2)[0] ?? ""; } catch { return ""; }
}
