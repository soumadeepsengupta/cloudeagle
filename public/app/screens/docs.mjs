/** Step 1 — where the documentation comes from. */
import { h, fill } from "../ui.mjs";
import { Actions, BookIcon, Cta, Head, Live, LockIcon } from "../chrome.mjs";

export function ScreenDocs({ onSubmit, initial = {} }) {
  let { url = "", vendor = "", text = "" } = initial;
  let pasting = Boolean(text), busy = false;

  const live = Live();
  // display:contents keeps this swap container out of the box tree, so the
  // fields remain direct children of .col exactly as they were under React.
  const fields = h("div", { style: { display: "contents" } });
  const go = Cta({ icon: BookIcon(), label: "Read the documentation", onclick: () => submit() });
  const actions = Actions({ state: ["Reads the whole reference", "about a minute"] }, go.el);

  const el = h("div", { class: "col" },
    Head({
      eyebrow: "New integration",
      title: "Which API should this integration talk to?",
      body: "Give the developer documentation and nothing else. The whole reference goes to the "
          + "model in one piece, so the rate limit on one page and the paging rule on another "
          + "are read together rather than separately.",
    }),
    fields, live.el, actions.el);

  // Matches the server: anything shorter is not documentation, and used to be
  // sent and then quietly ignored in favour of something else.
  const ready = () => (pasting ? text.trim().length > 200 : reachable());
  const reachable = () => /^https?:\/\/[^\s.]+\.\S+/.test(withScheme(url));

  function sync() {
    go.disabled = !ready() || busy;
    go.setBusy(busy);
    actions.setState(busy ? null : ["Reads the whole reference", "about a minute"]);
  }

  function submit() {
    if (!ready() || busy) return;
    const name = (vendor.trim() || guess(url)).toLowerCase()
      .replace(/[^a-z0-9_-]/g, "") || "vendor";
    vendor = name;
    onSubmit({ url: pasting ? null : withScheme(url), text: pasting ? text.trim() : "", vendor: name });
  }

  function draw() {
    if (!pasting) {
      const address = h("input", {
        type: "url", value: url, spellcheck: "false", autocomplete: "off",
        placeholder: "https://developer.calendly.com/api-docs",
        oninput: (e) => { url = e.target.value; reach.hidden = !reachable(); sync(); },
        onkeydown: (e) => { if (e.key === "Enter") submit(); },
      });
      const reach = h("span", { class: "reach" }, "looks like a web address");
      reach.hidden = !reachable();

      const name = h("input", {
        type: "text", value: vendor, spellcheck: "false", autocomplete: "off",
        placeholder: guess(url) || "calendly",
        oninput: (e) => { vendor = e.target.value; },
      });

      fill(fields,
        h("label", { class: "field" },
          h("span", { class: "lab" }, "Documentation address"), address,
          h("span", { class: "hint" },
            "A page that documents endpoints, not a documentation home page. If an OpenAPI "
            + "file or an llms.txt index is published at the same host, that is used instead.",
            reach)),
        h("label", { class: "field" },
          h("span", { class: "lab" }, "Call this integration"), name,
          h("span", { class: "hint" }, "Names the output folder and the generated package.")),
        h("p", { style: { marginTop: "26px", fontSize: "13.5px" } },
          h("button", {
            class: "btn bare paste", style: { padding: "0" },
            onclick: () => { pasting = true; draw(); sync(); },
          }, LockIcon(), "The documentation needs a login — paste it instead")));
    } else {
      const area = h("textarea", {
        placeholder: "The API reference, or the contents of an OpenAPI file",
        oninput: (e) => { text = e.target.value; sync(); },
      });
      area.value = text;
      const name = h("input", {
        type: "text", value: vendor, spellcheck: "false", autocomplete: "off",
        placeholder: "acme", oninput: (e) => { vendor = e.target.value; },
      });

      fill(fields,
        h("label", { class: "field" },
          h("span", { class: "lab" }, "Paste the reference"), area,
          h("span", { class: "hint" },
            "At least a few paragraphs. It goes to the AI model and nowhere else.")),
        h("label", { class: "field" },
          h("span", { class: "lab" }, "Call this integration"), name),
        h("p", { style: { marginTop: "26px", fontSize: "13.5px" } },
          h("button", {
            class: "btn bare", style: { padding: "0" },
            onclick: () => { pasting = false; draw(); sync(); },
          }, "Use an address instead")));
    }
  }

  draw();
  sync();

  return {
    el,
    log: (line) => live.push(line),
    clearLog: () => live.clear(),
    setBusy(next) { busy = next; live.setBusy(next); sync(); },
  };
}

/** People paste addresses without the https:// their browser hides from them. */
const withScheme = (u) => {
  const t = u.trim();
  return !t || /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`;
};

function guess(url) {
  try { return new URL(withScheme(url)).hostname.split(".").slice(-2)[0] ?? ""; } catch { return ""; }
}
