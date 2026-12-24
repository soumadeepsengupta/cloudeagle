/**
 * The shared furniture: top bar, stepper, section heads, notices, actions, the
 * live log, and the icon set. Same markup and the same class names as before,
 * so one stylesheet dresses both.
 */
import { h, s, fill, when } from "./ui.mjs";

const STEPS = ["Read the documentation", "Confirm what it found",
               "Choose a language", "Take the code"];

/* ------------------------------------------------------------------ icons */

/** System icon: 1.75px stroke, rounded caps, 20px box. */
const icon = (...paths) =>
  s("svg", {
    width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", "aria-hidden": "true",
    stroke: "currentColor", "stroke-width": "1.75",
    "stroke-linecap": "round", "stroke-linejoin": "round",
  }, ...paths);

const p = (d) => s("path", { d });
const circle = (cx, cy, r) => s("circle", { cx, cy, r });

export const KeyIcon = () => icon(circle(7.5, 15.5, 4), p("m10.5 12.5 8-8m-2 2 2 2m-4 0 2 2"));
export const GaugeIcon = () => icon(p("M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z"),
  p("M13.4 10.6 19 5"), p("M20.5 16a9 9 0 1 0-17 0"));
export const ShieldIcon = () => icon(p("M12 2.5 20 6v6c0 5-3.4 8.4-8 9.5-4.6-1.1-8-4.5-8-9.5V6Z"),
  p("m9 12 2 2 4-4"));
export const CheckIcon = () => icon(p("M20 6 9 17l-5-5"));
export const AlertIcon = () => icon(p("M12 8v5M12 17h.01"), circle(12, 12, 9));
export const PeopleIcon = () => icon(circle(9, 8, 3.4), p("M2.5 20a6.5 6.5 0 0 1 13 0"),
  p("M16.5 5.3a3.4 3.4 0 0 1 0 5.4M18 14.2a6.5 6.5 0 0 1 3.5 5.8"));
export const TableIcon = () => icon(s("rect", { x: 3, y: 5, width: 18, height: 14, rx: 1.5 }),
  p("M3 10h18M9 10v9"));
export const QuestionIcon = () => icon(circle(12, 12, 9),
  p("M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.3M12 17h.01"));
export const ClockIcon = () => icon(circle(12, 12, 9), p("M12 7v5l3 2"));
export const FileIcon = () => icon(p("M15 2H8a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V5Z"),
  p("M14 2v5h5M9 13h6M9 17h4"));
export const RocketIcon = () => icon(p("M5 13c-1.5 1.5-2 5-2 5s3.5-.5 5-2"),
  p("M12 15l-3-3a12 12 0 0 1 8-8 12 12 0 0 1-8 8Z"), p("M15 9h.01"));
export const LockIcon = () => icon(s("rect", { x: 4, y: 10, width: 16, height: 11, rx: 2 }),
  p("M8 10V7a4 4 0 1 1 8 0v3"));
export const BoltIcon = () => icon(p("M13 2 4 14h7l-1 8 9-12h-7l1-8Z"));
export const BookIcon = () => icon(p("M4 19.5V5a2 2 0 0 1 2-2h14v15H6a2 2 0 0 0-2 2"),
  p("M4 19.5A2 2 0 0 0 6 22h14v-4"));
export const DownloadIcon = () => icon(p("M12 3v12"), p("m7 10 5 5 5-5"), p("M5 21h14"));

/* ------------------------------------------------------------------ cta */

/**
 * Primary button with a leading icon. While the model is reading or writing,
 * the button keeps its exact label, size and place; only a gradient sweeps
 * across it. The live log beside it says what is happening.
 */
export function Cta({ icon: ic, label, onclick, disabled = false }) {
  const text = h("span", null, label);
  const el = h("button", { class: "btn cta", onclick, disabled }, ic, text);
  return {
    el,
    set disabled(v) { el.disabled = v; },
    get disabled() { return el.disabled; },
    setBusy(busy) {
      if (busy) el.setAttribute("aria-busy", "true");
      else el.removeAttribute("aria-busy");
    },
  };
}

/* ------------------------------------------------------------- top bar */

export function TopBar({ theme, onToggleTheme }) {
  const logo = h("img", { src: `/assets/logo-${theme}.png`, alt: "cloudeagle.ai" });
  const warn = h("span", { class: "warn" });
  warn.hidden = true;

  const knob = h("span", { class: "knob" });
  const sun = s("svg", { class: "sun", viewBox: "0 0 24 24", "aria-hidden": "true" },
    p("M12 4V2M12 22v-2M4 12H2M22 12h-2M6.3 6.3 4.9 4.9M19.1 19.1l-1.4-1.4"
      + "M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z"));
  const moon = s("svg", { class: "moon", viewBox: "0 0 24 24", "aria-hidden": "true" },
    p("M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z"));

  const toggle = h("button", {
    class: "mode", type: "button", role: "switch",
    "aria-checked": String(theme === "dark"), "aria-label": "Dark theme",
    onclick: onToggleTheme,
  }, knob, sun, moon);

  const el = h("header", { class: "topbar" },
    logo,
    h("span", { class: "sep" }),
    h("span", { class: "product" }, "Integration Builder"),
    h("span", { class: "sp" }),
    warn,
    toggle,
  );

  return {
    el,
    setTheme(next) {
      logo.src = `/assets/logo-${next}.png`;
      toggle.setAttribute("aria-checked", String(next === "dark"));
    },
    setWarning(text) {
      warn.textContent = text ?? "";
      warn.hidden = !text;
    },
  };
}

/* ------------------------------------------------------------- stepper */

/**
 * Progress drawn as one rule divided into four. The filled part is what is
 * done — the shape itself carries the information, so the steps need no
 * numbered badges on top of it.
 */
export function Stepper() {
  const items = STEPS.map((name, i) => {
    const n = i + 1;
    const kicker = h("span", { class: "n" });
    const item = h("div", { class: "stepitem" },
      h("div", { class: "bar" }), kicker, h("span", { class: "name" }, name));
    return { n, item, kicker };
  });

  const el = h("nav", { class: "stepper", "aria-label": "Progress" },
    ...items.map((i) => i.item));

  return {
    el,
    setStep(step) {
      for (const { n, item, kicker } of items) {
        item.dataset.state = n === step ? "active" : n < step ? "done" : "todo";
        kicker.textContent = n < step ? "done" : `step ${n}`;
        if (n === step) item.setAttribute("aria-current", "step");
        else item.removeAttribute("aria-current");
      }
    },
  };
}

/** What the build has established so far, on one line. */
export function Established() {
  const el = h("div", { class: "established" });
  return {
    el,
    set(items) {
      el.hidden = !items.length;
      fill(el, ...items.map(({ label, value }) =>
        h("span", null, h("i", null, label), String(value))));
    },
  };
}

/* --------------------------------------------------------------- blocks */

/** Human duration. Sub-second reads as "under a second", never "0 seconds". */
export function secs(n, { long = false } = {}) {
  if (n == null) return long ? "—" : "";
  if (n < 1) return long ? "under a second" : "<1s";
  return long ? `${Math.round(n)} seconds` : `${n.toFixed(1)}s`;
}

export const Eyebrow = (text) => h("span", { class: "eyebrow" }, text);

export const Head = ({ eyebrow, title, body }) =>
  h("header", { class: "hdr" },
    when(eyebrow, () => Eyebrow(eyebrow)),
    h("h1", null, title),
    when(body, () => h("p", null, body)));

export const Section = ({ title, lead, icon: ic } = {}, ...children) =>
  h("section", null,
    when(title, () => h("div", { class: "sechead" },
      when(ic, () => h("span", { class: "well" }, ic)),
      h("div", null, h("h2", null, title), when(lead, () => h("p", null, lead))))),
    when(!title && lead, () => h("p", null, lead)),
    h("div", { class: "b" }, ...children));

export const Notice = ({ kind = "", title } = {}, ...body) =>
  h("div", { class: `notice ${kind}`.trim() },
    when(title, () => h("h3", null, title)),
    h("p", null, ...body));

/** A status word, set as a word inside its sentence rather than as a pill. */
export const Verdict = (kind, text) => h("span", { class: `v ${kind}` }, text);

/**
  * `state` is the line of context beside the button. The frames set it as two
  * lines -- what the button is about to do, then what it costs -- so it is a
  * pair, not a string with a separator in it.
  */
export function Actions({ back, backLabel = "Back", state } = {}, ...children) {
  const main = h("b", null);
  const sub = h("span", null);
  const stateEl = h("span", { class: "state" }, main, sub);
  stateEl.hidden = true;
  const el = h("div", { class: "actions" },
    h("div", { class: "inner" },
      when(back, () => h("button", { class: "btn quiet", onclick: back }, backLabel)),
      stateEl,
      ...children));
  const api = {
    el,
    setState(text) {
      const [a, b] = Array.isArray(text) ? text : [text, ""];
      main.textContent = a ?? "";
      sub.textContent = b ?? "";
      sub.hidden = !b;
      stateEl.hidden = !a;
    },
  };
  api.setState(state);
  return api;
}

/** Progress, one line per real event. */
export function Live() {
  const list = h("ol", null);
  const clock = h("span", null, "working");
  const working = h("div", { class: "working" }, h("i", null), " ", clock);
  const el = h("div", { class: "live", role: "status", "aria-live": "polite" }, list, working);
  let count = 0, timer = null;

  /** Elapsed time and nothing more: there is no honest percentage to show. */
  const tick = (since) => {
    const s = Math.round((Date.now() - since) / 1000);
    clock.textContent = `working · ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
      + (s >= 90 ? " · slower than usual, but nothing has failed" : "");
  };
  clock.setAttribute("aria-hidden", "true");   // a clock read aloud every second is noise

  const sync = (busy) => {
    el.hidden = !count && !busy;
    working.hidden = !busy;
    working.style.marginTop = count ? "12px" : "0";
  };
  sync(false);

  return {
    el,
    push(line) {
      count++;
      list.append(h("li", { class: line.tone ?? "" },
        h("span", { class: "m" }, line.tone === "er" ? "✕" : line.tone === "hi" ? "✓" : "·"),
        h("span", { style: { whiteSpace: "pre-line" } }, line.text)));
      sync(!working.hidden);
    },
    clear() { fill(list); count = 0; sync(false); },
    setBusy(busy) {
      clearInterval(timer);
      if (busy) { const since = Date.now(); tick(since); timer = setInterval(() => tick(since), 1000); }
      sync(busy);
    },
  };
}
