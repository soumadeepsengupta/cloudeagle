/**
 * Step 3: language.
 *
 * The honest part of this screen is that the safety checks are not equally deep
 * in every language, so that sits with each option and not in a footnote.
 */
import { h, fill, when } from "../ui.mjs";
import { Chip, Head, Icon, Notice, Section, Shell, explained } from "../chrome.mjs";
import { approval } from "../signoff.mjs";

export const COST = ["Writes, checks and repairs the code", "Usually one to three minutes"];

const ABOUT = {
  node: "ESM with native fetch and a deadline on every call. No runtime dependencies, async generators for paging, tests on node:test.",
  python: "Standard library only, nothing to pip install. Dataclasses, type hints, generators for paging. Drops into an existing data job.",
  go: "One static binary. Every request carries a context deadline, errors are typed, paging is an iterator you can range over.",
};
const SCHEDULES = [["nightly", "Every night at 02:00"], ["six_hourly", "Every six hours"], ["manual", "Only when someone runs it"]];

export function ScreenLanguage({ state, onPick, onGenerate, onBack, onSchedule }) {
  const languages = state.info?.languages ?? [];
  let value = languages.some((l) => l.id === state.lang) ? state.lang : null;
  const above = h("div", { hidden: true });
  const compiled = languages.find((l) => l.gateEngine === "parse");

  const buttons = languages.map((l) => {
    const btn = h("button", { class: "lang", type: "button", "aria-pressed": String(l.id === value),
      onclick: () => {
        value = l.id;
        for (const b of buttons) b.setAttribute("aria-pressed", String(b === btn));
        onPick(l.id);
        sync();
      } },
      h("span", { class: "n" }, h("span", { class: "radio" }), l.label),
      h("span", { class: "small" }, ABOUT[l.id] ?? "Same contract, written to that language's conventions."),
      Chip(l.gateEngine === "parse" ? "Compiled before you see it" : "Scanned, not compiled"));
    return btn;
  });

  const shell = Shell({
    note: "Four of five lines are settled. Choosing a language settles the last.", cost: COST,
    actions: [{ icon: "bolt", label: "Generate the integration", onclick: () => value && onGenerate(), disabled: true },
              { kind: "secondary", label: "Back", onclick: onBack }],
  },
    Head("Which language should it be written in?",
      "The integration behaves identically either way. This changes the shape of the files you get and the package "
      + "manager your team already runs."),
    above,
    h("div", { class: "langs" }, buttons),
    when(compiled, () => Notice({ title: `The checks go deepest on ${compiled.label}` },
      `${compiled.label} output is compiled before you see it, so a syntax error cannot reach you, and it comes with a `
      + "stand-in to practise on. Python and Go get the same rules, but matched by pattern rather than by compiling the "
      + "code, and they have no stand-in run. We would rather say this than let you assume the three are equivalent.")),
    h("section", { style: { maxWidth: "640px" } }, h("h2", null, "How will this run?"),
      h("label", { class: "field" }, h("span", { class: "mid" }, "Schedule"),
        h("div", { class: "input" }, h("select", { onchange: (e) => onSchedule(e.target.value) },
          SCHEDULES.map(([v, t]) => h("option", { value: v, selected: v === state.schedule }, t))), Icon("chevron", 18)),
        h("p", { class: "small" }, "Written into the handover notes on the next screen, not into the code."))));

  function sync() {
    shell.set({ rows: approval({ ...state, lang: value, result: null }, 4), primary: { disabled: !value } });
  }
  sync();

  return {
    el: shell.el, close: shell.close,
    fail(message, detail) { above.hidden = false; fill(above, Notice({ tone: "warn", title: message, live: true }, explained(detail))); },
  };
}
