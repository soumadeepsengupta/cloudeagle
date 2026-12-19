/**
 * Step 3 — language.
 *
 * The honest part of this screen is that the safety checks are not equally
 * deep in every language, so that sits with each option rather than in a
 * footnote nobody reads.
 */
import { h, when } from "../ui.mjs";
import { Actions, BoltIcon, ClockIcon, Cta, Head, Live, Notice, Section } from "../chrome.mjs";

const ABOUT = {
  node: "ESM with native fetch and a deadline on every call. No runtime dependencies, async generators for paging, tests on node:test.",
  python: "Standard library only, nothing to pip install. Dataclasses, type hints, generators for paging. Drops into an existing data job.",
  go: "One static binary. Every request carries a context deadline, errors are typed, paging is an iterator you can range over.",
};

export function ScreenLanguage({ languages, onPick, onGenerate, onBack }) {
  let value = null, busy = false;
  const live = Live();
  const compiled = languages.find((l) => l.gateEngine === "parse");

  const go = Cta({ icon: BoltIcon(), label: "Generate the integration", disabled: true, onclick: () => onGenerate() });
  const actions = Actions({ back: onBack,
    state: ["Writes, checks and repairs the code", "a minute or two"] }, go.el);

  const buttons = languages.map((l) => {
    const btn = h("button", {
      class: "lang", "aria-pressed": "false",
      onclick: () => {
        value = l.id;
        for (const b of buttons) b.setAttribute("aria-pressed", String(b === btn));
        onPick(l.id);
        sync();
      },
    },
      h("span", { class: "n" }, h("span", { class: "radio", "aria-hidden": "true" }), l.label),
      h("span", { class: "d" }, ABOUT[l.id] ?? "Same contract, written to that language's conventions."),
      h("span", { class: "g" }, l.gateEngine === "parse"
        ? "Compiled before you see it" : "Scanned, not compiled"));
    return btn;
  });

  function sync() {
    go.disabled = !value || busy;
    go.setBusy(busy);
    actions.setState(busy ? null : ["Writes, checks and repairs the code", "a minute or two"]);
  }

  const el = h("div", { class: "col" },
    Head({
      eyebrow: "Step 3 of 4",
      title: "Which language should it be written in?",
      body: "The integration behaves identically either way. This changes the shape of the files "
          + "you get and the package manager your team already runs.",
    }),

    Section({}, h("div", { class: "langs" }, ...buttons)),

    when(compiled, () => h("section", null,
      Notice({ title: `The checks go deepest on ${compiled.label}` },
        `${compiled.label} output is parsed before it is allowed near the sandbox, so a `
        + "syntax error cannot reach you. The others get the same rules — where it may call "
        + "out to, credentials in logs, write access, missing deadlines, rate limits, "
        + "runaway paging — but matched by pattern rather than by compiling the code. "
        + "Everything still has to survive a sandbox run. We would rather say this than let "
        + "you assume the three are equivalent."))),

    Section({ icon: ClockIcon(), title: "How will this run?",
              lead: "Written into the handover notes on the next screen, not into the code." },
      h("span", { class: "selectwrap" },
        h("select", null,
          h("option", null, "Every night at 02:00"),
          h("option", null, "Every six hours"),
          h("option", null, "Only when someone runs it")))),

    live.el, actions.el);

  sync();

  return {
    el,
    log: (line) => live.push(line),
    clearLog: () => live.clear(),
    setBusy(next) { busy = next; live.setBusy(next); sync(); },
  };
}
