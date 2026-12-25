/**
 * The shared furniture, one function per component on the Figma page: icons,
 * buttons, chips, notices, the top bar, the progress rule, and the shell that
 * puts "Your sign-off" beside every step.
 */
import { h, s, fill, when } from "./ui.mjs";

const STEPS = ["Read the documentation", "Confirm what it found",
               "Choose a language", "Take the code"];

/* ------------------------------------------------------------------ icons */

/** Exported from Figma as drawn, on a 20px box. */
const PATHS = {
  key: "M13.75 5.417L12.083 7.083L8.75 10.417M12.083 7.083L13.75 8.75M13.75 5.417L15.417 3.75M13.75 5.417L15.417 7.083M9.583 12.917C9.583 14.758 8.091 16.25 6.25 16.25C4.409 16.25 2.917 14.758 2.917 12.917C2.917 11.076 4.409 9.583 6.25 9.583C8.091 9.583 9.583 11.076 9.583 12.917Z",
  gauge: "M11.167 8.833L15.833 4.167M17.083 13.333C17.477 12.203 17.594 10.995 17.425 9.81C17.256 8.626 16.806 7.498 16.113 6.523C15.42 5.548 14.503 4.752 13.44 4.203C12.376 3.655 11.197 3.368 10 3.368C8.803 3.368 7.624 3.655 6.56 4.203C5.497 4.752 4.58 5.548 3.887 6.523C3.194 7.498 2.744 8.626 2.575 9.81C2.406 10.995 2.523 12.203 2.917 13.333M10 11.667C10.442 11.667 10.866 11.491 11.178 11.178C11.491 10.866 11.667 10.442 11.667 10C11.667 9.558 11.491 9.134 11.178 8.821C10.866 8.509 10.442 8.333 10 8.333C9.558 8.333 9.134 8.509 8.821 8.821C8.509 9.134 8.333 9.558 8.333 10C8.333 10.442 8.509 10.866 8.821 11.178C9.134 11.491 9.558 11.667 10 11.667Z",
  shield: "M7.5 10L9.167 11.667L12.5 8.333M10 2.083L16.667 5V10C16.667 14.167 13.833 17 10 17.917C6.167 17 3.333 14.167 3.333 10V5L10 2.083Z",
  check: "M16.667 5L7.5 14.167L3.333 10",
  alert: "M10 6.667V10.833M10 14.167H10.008M17.5 10C17.5 14.142 14.142 17.5 10 17.5C5.858 17.5 2.5 14.142 2.5 10C2.5 5.858 5.858 2.5 10 2.5C14.142 2.5 17.5 5.858 17.5 10Z",
  people: "M2.083 16.667C2.083 15.23 2.654 13.852 3.67 12.836C4.686 11.821 6.063 11.25 7.5 11.25C8.937 11.25 10.314 11.821 11.33 12.836C12.346 13.852 12.917 15.23 12.917 16.667M13.75 4.417C14.096 4.681 14.376 5.022 14.568 5.412C14.761 5.802 14.861 6.232 14.861 6.667C14.861 7.102 14.761 7.531 14.568 7.921C14.376 8.312 14.096 8.652 13.75 8.917M15 11.833C15.883 12.293 16.623 12.987 17.138 13.84C17.652 14.693 17.922 15.671 17.917 16.667M10.333 6.667C10.333 8.232 9.065 9.5 7.5 9.5C5.935 9.5 4.667 8.232 4.667 6.667C4.667 5.102 5.935 3.833 7.5 3.833C9.065 3.833 10.333 5.102 10.333 6.667Z",
  question: "M7.917 7.917C7.918 7.541 8.021 7.173 8.214 6.852C8.407 6.53 8.683 6.266 9.014 6.089C9.345 5.911 9.717 5.826 10.092 5.843C10.467 5.859 10.831 5.977 11.144 6.183C11.458 6.389 11.71 6.676 11.874 7.014C12.038 7.351 12.108 7.727 12.076 8.101C12.044 8.475 11.912 8.833 11.693 9.138C11.474 9.443 11.177 9.683 10.833 9.833C10.333 10.083 10 10.583 10 11.167V11.417M10 14.167H10.008M17.5 10C17.5 14.142 14.142 17.5 10 17.5C5.858 17.5 2.5 14.142 2.5 10C2.5 5.858 5.858 2.5 10 2.5C14.142 2.5 17.5 5.858 17.5 10Z",
  clock: "M10 5.833V10L12.5 11.667M17.5 10C17.5 14.142 14.142 17.5 10 17.5C5.858 17.5 2.5 14.142 2.5 10C2.5 5.858 5.858 2.5 10 2.5C14.142 2.5 17.5 5.858 17.5 10Z",
  file: "M11.667 1.667V5.833H15.833M7.5 10.833H12.5M7.5 14.167H10.833M12.5 1.667H6.667C6.225 1.667 5.801 1.842 5.488 2.155C5.176 2.467 5 2.891 5 3.333V16.667C5 17.109 5.176 17.533 5.488 17.845C5.801 18.158 6.225 18.333 6.667 18.333H13.333C13.775 18.333 14.199 18.158 14.512 17.845C14.824 17.533 15 17.109 15 16.667V4.167L12.5 1.667Z",
  rocket: "M4.167 10.833C2.917 12.083 2.5 15 2.5 15C2.5 15 5.417 14.583 6.667 13.333M10 12.5L7.5 10M7.5 10C7.977 8.426 8.835 6.995 9.998 5.832C11.161 4.669 12.593 3.811 14.167 3.333C13.689 4.907 12.831 6.339 11.668 7.502C10.505 8.665 9.074 9.523 7.5 10ZM12.5 7.5H12.508",
  lock: "M6.667 8.333V5.833C6.667 4.949 7.018 4.101 7.643 3.476C8.268 2.851 9.116 2.5 10 2.5C10.884 2.5 11.732 2.851 12.357 3.476C12.982 4.101 13.333 4.949 13.333 5.833V8.333M5 8.333H15C15.921 8.333 16.667 9.08 16.667 10V15.833C16.667 16.754 15.921 17.5 15 17.5H5C4.08 17.5 3.333 16.754 3.333 15.833V10C3.333 9.08 4.08 8.333 5 8.333Z",
  bolt: "M10.833 1.667L3.333 11.667H9.167L8.333 18.333L15.833 8.333H10L10.833 1.667Z",
  book: "M16.667 15V2.5H5C4.558 2.5 4.134 2.676 3.822 2.988C3.509 3.301 3.333 3.725 3.333 4.167V16.25C3.268 16.501 3.263 16.763 3.317 17.016C3.371 17.269 3.484 17.506 3.645 17.709C3.807 17.911 4.014 18.073 4.249 18.181C4.484 18.289 4.741 18.342 5 18.333H16.667L16.667 15ZM16.667 15H5C4.558 15 4.134 15.176 3.822 15.488C3.509 15.801 3.333 16.225 3.333 16.667",
  download: "M10 2.5V12.5M14.167 8.333L10 12.5L5.833 8.333M4.167 17.5H15.833",
  sun: "M10 3.333V1.667M10 18.333V16.667M3.333 10H1.667M18.333 10H16.667M5.25 5.25L4.083 4.083M15.917 15.917L14.75 14.75M5.25 14.75L4.083 15.917M15.917 4.083L14.75 5.25M13.333 10C13.333 11.841 11.841 13.333 10 13.333C8.159 13.333 6.667 11.841 6.667 10C6.667 8.159 8.159 6.667 10 6.667C11.841 6.667 13.333 8.159 13.333 10Z",
  moon: "M16.667 12.083C15.453 12.428 14.17 12.443 12.949 12.126C11.728 11.808 10.614 11.171 9.721 10.279C8.829 9.387 8.192 8.272 7.874 7.051C7.557 5.83 7.572 4.547 7.917 3.333C6.729 3.671 5.651 4.313 4.788 5.195C3.925 6.078 3.308 7.171 2.998 8.365C2.687 9.56 2.694 10.815 3.018 12.006C3.342 13.197 3.972 14.283 4.845 15.155C5.717 16.028 6.803 16.658 7.994 16.982C9.185 17.306 10.44 17.313 11.635 17.003C12.829 16.692 13.922 16.075 14.805 15.212C15.687 14.349 16.329 13.271 16.667 12.083Z",
  chevron: "M5 7.5L10 12.5L15 7.5",
  cross: "M15 5L10 10M10 10L5 15M10 10L5 5M10 10L15 15",
  minus: "M5 10H15",
  repeat: "M16.667 9.167C16.522 7.843 15.985 6.594 15.123 5.579C14.262 4.564 13.117 3.829 11.835 3.471C10.553 3.112 9.194 3.146 7.931 3.567C6.668 3.988 5.56 4.777 4.75 5.833L2.5 7.917M6.667 7.917H2.5V3.75M3.333 10.833C3.478 12.157 4.015 13.406 4.876 14.421C5.738 15.436 6.883 16.171 8.165 16.529C9.447 16.888 10.806 16.854 12.069 16.433C13.332 16.012 14.44 15.223 15.25 14.167L17.5 12.083M13.333 12.083H17.5V16.25",
  circle: "M16.667 10C16.667 13.682 13.682 16.667 10 16.667C6.318 16.667 3.333 13.682 3.333 10C3.333 6.318 6.318 3.333 10 3.333C13.682 3.333 16.667 6.318 16.667 10Z",
};

/** The stroke stays 1.5px whatever size the icon is shown at. */
export const Icon = (name, size = 20, tone = "") =>
  s("svg", { class: `i i-${name} ${tone}`.trim(), width: size, height: size, viewBox: "0 0 20 20",
             fill: "none", stroke: "currentColor", "stroke-width": String(30 / size),
             "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" },
    s("path", { d: PATHS[name] }));

/** Eight ticks, turning. Work is going on; it claims nothing about how much is left. */
export const Glyph = (size = 20) =>
  s("svg", { class: "glyph", width: size, height: size, viewBox: "0 0 20 20", fill: "none",
             stroke: "currentColor", "stroke-width": "1.5", "stroke-linecap": "round", "aria-hidden": "true" },
    [1, .23, .34, .45, .56, .67, .78, .89].map((o, i) =>
      s("path", { d: "M10 2.5v3.33", opacity: String(o), transform: `rotate(${i * 45} 10 10)` })));

/* ------------------------------------------------------------ small parts */

/** kind: primary, secondary or quiet. Busy keeps the label, size and place. */
export function Button({ kind = "primary", icon, label, onclick, disabled, busy }) {
  const el = h("button", { class: `btn ${kind}`, type: "button", onclick },
    when(icon, () => Icon(icon, 18)), when(kind === "primary", () => Glyph(18)), h("span", null, label));
  el.set = ({ disabled: d = false, busy: b = false } = {}) => {
    el.disabled = d || b;
    if (b) el.setAttribute("aria-busy", "true"); else el.removeAttribute("aria-busy");
  };
  el.set({ disabled, busy });
  return el;
}

const CHIP_ICON = { secure: "check", warn: "alert", risk: "cross" };
export const Chip = (text, tone = "") =>
  h("span", { class: `chip micro ${tone}`.trim() }, when(CHIP_ICON[tone], () => Icon(CHIP_ICON[tone], 14)), text);

const NOTICE_ICON = { secure: "check", warn: "alert", risk: "cross" };
export const Notice = ({ tone = "", title, live = false }, ...body) =>
  h("div", { class: `notice ${tone}`.trim(), role: live ? "alert" : null },
    Icon(NOTICE_ICON[tone] ?? "shield"),
    h("div", { class: "words" }, h("h4", null, title),
      ...body.flat().filter(Boolean).map((b) => b instanceof Node ? b : h("p", { class: "small" }, b))));

/**
 * A failure as the server sends it: what happened, what to do, and then a
 * technical line that is for whoever runs the site and not for the reader.
 */
export function explained(detail = "") {
  const [plain, tech] = String(detail ?? "").split(/\n\nTechnical detail: /);
  return [...plain.split("\n").filter(Boolean), tech && h("details", { class: "tech small" },
    h("summary", null, "Technical detail"), h("p", { class: "mono" }, tech))];
}

export const Head = (title, body) =>
  h("header", { class: "head" }, h("h1", null, title), when(body, () => h("p", null, body)));

export const SecHead = (title, lead, level = "h2") =>
  h("div", { class: "sechead" }, h(level, null, title), when(lead, () => h("p", { class: "small" }, lead)));

export const Section = (title, lead, ...kids) => h("section", null, SecHead(title, lead), ...kids);

/** One line of the run record. state: done, running, waiting, failed or skipped. */
export function RunRow({ state = "done", title, detail, model, time }) {
  const icon = { done: ["check", "t-secure"], waiting: ["circle", "t-3"], failed: ["cross", "t-risk"],
                 skipped: ["minus", "t-3"], note: ["alert", "t-warn"] }[state];
  return h("div", { class: "run", "data-state": state },
    icon ? Icon(icon[0], 18, icon[1]) : Glyph(18),
    h("div", { class: "words" }, h("h4", null, title), when(detail, () => h("p", { class: "small" }, detail))),
    when(model || time, () => h("div", { class: "meta mono" }, h("div", null, model ?? ""), h("div", null, time ?? ""))));
}

/** "12.3s", and never "0.0s". */
export const secs = (n) => n == null ? "" : n < 1 ? "<1s" : `${Number(n).toFixed(1)}s`;

const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];
export const word = (n) => WORDS[n] ?? String(n);
export const count = (n, thing) => `${n} ${thing}${n === 1 ? "" : "s"}`;

/**
 * The line that says what is happening, with how long it has been. There is no
 * percentage because there is no honest one.
 */
export function Status({ title, detail, after, onSlow }) {
  const t = h("div", { class: "mid" }, title), d = h("div", { class: "small" }, detail ?? "");
  const clock = h("span", { class: "elapsed mono", "aria-hidden": "true" }, "0:00");
  const since = Date.now();
  let slow = false;
  const timer = setInterval(() => {
    const n = Math.round((Date.now() - since) / 1000);
    clock.textContent = mmss(n);
    if (n >= 90 && !slow) { slow = true; onSlow?.(); }
  }, 1000);
  return {
    el: h("div", { class: "status" }, Glyph(20), h("div", { class: "words", role: "status" }, t, d), clock, after),
    set(title, detail) { t.textContent = title; d.textContent = detail ?? ""; },
    stop() { clearInterval(timer); },
  };
}
export const mmss = (n) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;

/* ------------------------------------------------------------ page frame */

export function TopBar({ theme, onToggleTheme }) {
  const logo = h("img", { src: `/assets/logo-${theme}.png`, alt: "cloudeagle.ai", width: 98, height: 18 });
  const toggle = h("button", {
    class: "mode", type: "button", role: "switch",
    "aria-checked": String(theme === "dark"), "aria-label": "Dark theme", onclick: onToggleTheme,
  }, h("span", { class: "knob" }), Icon("sun", 14), Icon("moon", 14));
  return {
    el: h("header", { class: "topbar" }, h("div", { class: "in" }, logo, h("span", { class: "sep" }),
      h("span", { class: "small" }, "Integration Builder"), h("span", { class: "sp" }), toggle)),
    setTheme(next) {
      logo.src = `/assets/logo-${next}.png`;
      toggle.setAttribute("aria-checked", String(next === "dark"));
    },
  };
}

export const Backdrop = () =>
  h("div", { class: "backdrop", "aria-hidden": "true" },
    h("div", { class: "frame" }, h("div", { class: "g g1" }), h("div", { class: "g g2" })),
    h("div", { class: "lines" }),
    h("div", { class: "frame" }, h("div", { class: "v", style: { left: "32px" } }),
      h("div", { class: "v gutter", style: { left: "980px" } }), h("div", { class: "v", style: { left: "1407px" } })));

export function Progress() {
  const bars = STEPS.map(() => h("i", null));
  const n = h("span", { class: "micro t-2" }), name = h("span", { class: "mid" });
  return {
    el: h("nav", { class: "progress", "aria-label": "Progress" },
      h("div", { class: "rule", "aria-hidden": "true" }, bars), h("div", { class: "label" }, n, name)),
    setStep(step) {
      bars.forEach((b, i) => { b.dataset.state = i + 1 < step ? "done" : i + 1 === step ? "active" : "todo"; });
      n.textContent = `Step ${step} of 4`;
      name.textContent = STEPS[step - 1];
    },
  };
}

/* --------------------------------------------------------------- sign-off */

/**
 * Every step sits beside the same card: the five things the person is
 * approving, ticked off as they are settled, and the button that moves on.
 *
 * On a long page that button scrolls away, so a bar at the foot of the window
 * carries it whenever the card's own copy is out of sight. They are built from
 * the same description, so they cannot disagree.
 */
export function Shell({ long = false, note, rows, cost, actions }, ...content) {
  const lead = h("p", { class: "small" });
  const list = h("ul", null);
  const both = (make) => [make(), make()];
  const costs = both(() => ({ a: h("div", { class: "mid" }), b: h("div", { class: "small" }) }));
  const buttons = actions.map((a) => both(() => Button(a)));

  const does = h("div", { class: "do" }, h("div", null, costs[0].a, costs[0].b), ...buttons.map((b) => b[0]));
  const dock = h("div", { class: "dock", hidden: true }, h("div", { class: "in" },
    h("div", { class: "cost" }, costs[1].a, costs[1].b), ...buttons.map((b) => b[1]).reverse()));
  const main = h("div", { class: `main${long ? " long" : ""}` },
    h("div", { class: "content" }, ...content),
    h("aside", { class: "signoff", "aria-label": "Your sign-off" },
      h("div", { class: "top" }, h("h3", null, "Your sign-off"), lead), list, does));

  const seen = new IntersectionObserver(([e]) => { dock.hidden = e.isIntersecting; }, { threshold: 0.6 });
  seen.observe(does);

  const api = {
    el: h("div", null, main, dock),
    set({ note, rows, cost, primary }) {
      if (note) lead.textContent = note;
      if (rows) fill(list, rows.map((r) => {
        const li = h("li", null, Icon(r.done ? "check" : "circle", 18),
          h("span", { class: "k small" }, r.label), h("span", { class: "val small" }, r.value ?? "—"));
        if (r.done) li.dataset.done = "";
        return li;
      }));
      if (cost) for (const c of costs) { c.a.textContent = cost[0]; c.b.textContent = cost[1] ?? ""; }
      if (primary) buttons[0].forEach((b) => b.set(primary));
    },
    close() { seen.disconnect(); },
  };
  api.set({ note, rows, cost });
  return api;
}
