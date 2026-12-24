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

export function ScreenLanguage({ languages, onPick, onGenerate, onBack, picked = null, schedule, onSchedule }) {
  let value = languages.some((l) => l.id === picked) ? picked : null, busy = false;
  const live = Live();
  const compiled = languages.find((l) => l.gateEngine === "parse");

  const go = Cta({ icon: BoltIcon(), label: "Generate the integration", disabled: true, onclick: () => onGenerate() });
  const actions = Actions({ back: onBack,
    state: ["Writes, checks and repairs the code", "usually one to three minutes"] }, go.el);

  const buttons = languages.map((l) => {
    const btn = h("button", {
      class: "lang", "aria-pressed": String(l.id === value),
      onclick: () => {
        if (busy) return;
        value = l.id;
        for (const b of buttons) b.setAttribute("aria-pressed", String(b === btn));
        onPick(l.id);
        sync();
      },
    },
      h("span", { class: "n" }, h("span", { class: "radio", "aria-hidden": "true" }), l.label),
      h("span", { class: "d" }, ABOUT[l.id] ?? "Same contract, written to that language's conventions."),
      h("span", { class: "g" }, l.gateEngine === "parse"
        ? "Compiled, and comes with a practice run" : "Scanned only, no practice run"));
    return btn;
  });

  function sync() {
    go.disabled = !value || busy;
    go.setBusy(busy);
    actions.setState(busy ? null : ["Writes, checks and repairs the code", "usually one to three minutes"]);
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
        `${compiled.label} code is compiled before you see it, and the download includes a pretend `
        + "version of the vendor to practise against before it touches your real account. Python and "
        + "Go get the same safety rules, matched by pattern, but there is no practice run for them: "
        + "you would be trying them on a real account first. Unless your team needs Python or Go, "
        + `choose ${compiled.label}.`))),

    Section({ icon: ClockIcon(), title: "How will this run?",
              lead: "Written into the instructions that come with the code, not into the code." },
      h("span", { class: "selectwrap" },
        h("select", { onchange: (e) => onSchedule?.(e.target.value) },
          ...[["nightly", "Every night at 02:00"], ["six_hourly", "Every six hours"],
              ["manual", "Only when someone runs it"]].map(([v, t]) =>
            h("option", { value: v, selected: v === schedule }, t))))),

    live.el, actions.el);

  sync();

  return {
    el,
    log: (line) => live.push(line),
    clearLog: () => live.clear(),
    setBusy(next) { busy = next; live.setBusy(next); sync(); },
  };
}
