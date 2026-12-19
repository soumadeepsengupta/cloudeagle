/** Step 1 — where the documentation comes from. */
import { h, fill } from "../ui.mjs";
import { Actions, BookIcon, Cta, Head, Live, LockIcon } from "../chrome.mjs";

export function ScreenDocs({ onSubmit }) {
  let url = "", vendor = "", text = "", pasting = false, busy = false;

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

  const ready = () => (pasting ? text.trim().length > 200 : url.trim().length > 8);
  const reachable = () => /^https?:\/\/\S+\.\S+/.test(url.trim());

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
    onSubmit({ url: pasting ? null : url.trim(), text: pasting ? text.trim() : "", vendor: name });
  }

  function draw() {
    if (!pasting) {
      const address = h("input", {
        type: "url", value: url, spellcheck: "false", autocomplete: "off",
        placeholder: "https://developer.calendly.com/api-docs",
        oninput: (e) => { url = e.target.value; reach.hidden = !reachable(); sync(); },
        onkeydown: (e) => { if (e.key === "Enter") submit(); },
      });
      const reach = h("span", { class: "reach" }, "looks reachable");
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
            "This goes straight into the one prompt. It is not stored anywhere else.")),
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

function guess(url) {
  try { return new URL(url).hostname.split(".").slice(-2)[0] ?? ""; } catch { return ""; }
}
