/**
 * The wizard: four steps, one state object, no framework.
 *
 * A screen is built once and keeps its own state. This module owns only what
 * crosses screens — which step we are on, what the server gave back, and the
 * theme — and swaps the screen element when the step changes.
 */
import { h, fill } from "./ui.mjs";
import { describe, streamPost } from "./api.mjs";
import { Established, Stepper, TopBar } from "./chrome.mjs";
import { ScreenDocs } from "./screens/docs.mjs";
import { ScreenReview } from "./screens/review.mjs";
import { ScreenLanguage } from "./screens/language.mjs";
import { ScreenResult } from "./screens/result.mjs";

const KEY = "ce-ib-theme";
const SAVED = "ce-ib-run";

const state = {
  step: 1,
  info: null,
  review: null,
  result: null,
  lang: null,
  choices: { scopes: [], fields: [], answers: {} },
  source: {},                 // what was typed on step 1
  schedule: "nightly",
  running: null,              // "read" or "write" while a request is out
  theme: document.documentElement.dataset.theme === "dark" ? "dark" : "light",
};

/**
 * This tab's work, so a refresh does not throw away a run that took minutes.
 * Session storage: gone when the tab closes, and never shared with another.
 */
function persist() {
  const { step, review, result, lang, choices, source, schedule, running } = state;
  const put = (v) => sessionStorage.setItem(SAVED, JSON.stringify(v));
  try { put({ step, review, result, lang, choices, source, schedule, running }); }
  catch {
    // Too big to keep whole. The typed address alone is still worth having.
    try { put({ step: 1, source: { ...source, text: "" }, running }); } catch { /* storage unavailable */ }
  }
}

function restore() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(SAVED) ?? "null");
    if (saved) Object.assign(state, saved);
  } catch { /* unreadable: start clean */ }
  if (!canShow(state.step)) state.step = 1;
}

const canShow = (step) => step === 1 || (step <= 3 && Boolean(state.review)) || (step === 4 && Boolean(state.result));

/** Something to say on arrival. Cleared by the first thing the person starts. */
let notice = null;

/** Move to a step and give it a place in the browser's history, so Back means back. */
function go(step) {
  state.step = step;
  history.pushState({ step }, "");
  render();
}

let abort = null;
let screen = null;

const topbar = TopBar({
  theme: state.theme,
  onToggleTheme: () => {
    state.theme = state.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = state.theme;
    try { localStorage.setItem(KEY, state.theme); } catch { /* storage unavailable */ }
    topbar.setTheme(state.theme);
  },
});

const stepper = Stepper();
const established = Established();
const work = h("main", { class: "work" });

document.getElementById("root").append(
  h("div", { class: "app" },
    topbar.el,
    h("div", { class: "glow" }, stepper.el, established.el, work)));

/* ------------------------------------------------------------ plumbing */

/** Only settled facts appear here; nothing provisional is promoted to it. */
function known() {
  const items = [];
  if (state.review) {
    items.push({ label: "API", value: state.review.spec.vendor });
    items.push({ label: "Endpoints", value: state.review.spec.endpoints.length });
    items.push({ label: "Sign-in", value: signIn(state.review.spec.auth.kind) });
  }
  if (state.step >= 3 && state.choices.scopes.length) {
    const n = state.choices.scopes.length;
    items.push({ label: "Collecting", value: `${n} source${n === 1 ? "" : "s"}` });
  }
  if (state.result) {
    items.push({ label: "Written in", value: state.result.label });
    items.push({ label: "Checks",
                 value: state.result.blocking ? `${state.result.blocking} blocking` : "passed" });
  }
  return items;
}

function render() {
  stepper.setStep(state.step);
  established.set(known());

  if (state.step === 1) {
    screen = ScreenDocs({ onSubmit: readDocs, initial: state.source });
  } else if (state.step === 2 && state.review) {
    screen = ScreenReview({
      data: state.review, chosen: state.choices,
      onChange: (c) => { state.choices = c; persist(); },
      onContinue: () => go(3),
      onBack: restart,
    });
  } else if (state.step === 3) {
    screen = ScreenLanguage({
      languages: state.info?.languages ?? [],
      picked: state.lang, schedule: state.schedule,
      onPick: (id) => { state.lang = id; persist(); },
      onSchedule: (id) => { state.schedule = id; persist(); },
      onGenerate: generate,
      onBack: () => { stop(); go(2); },
    });
  } else if (state.step === 4 && state.result) {
    screen = ScreenResult({ data: state.result, onRestart: restart, onRetry: () => go(3) });
  }

  persist();
  fill(work, screen.el);
  if (notice) screen.log?.({ tone: "er", text: notice });
  window.scrollTo({ top: 0, behavior: "smooth" });
}

/** Give up on a request that is still out: the person has moved on. */
function stop() {
  abort?.abort();
  abort = null;
  state.running = null;
}

async function run(kind, url, body, onDone) {
  if (state.running) return;              // a second click while the first is out
  const mine = new AbortController();
  abort = mine;
  state.running = kind;
  notice = null;
  persist();
  const here = screen;
  here.clearLog?.();
  here.setBusy?.(true);
  const settle = () => { state.running = null; abort = null; here.setBusy?.(false); persist(); };

  await streamPost(url, body, {
    signal: mine.signal,
    onLog: (e) => here.log?.(describe(e)),
    onError: (message, detail) => {
      if (mine.signal.aborted) return;
      settle();
      here.log?.({ tone: "er", text: detail ? `${message}\n${detail}` : message });
    },
    onDone: (data) => {
      if (mine.signal.aborted) return;
      settle();
      onDone(data);
    },
  });
}

const readDocs = (body) => {
  state.source = { url: body.url ?? "", vendor: body.vendor, text: body.text ?? "" };
  return run("read", "/api/extract", body, (data) => {
    state.review = data;
    state.result = null;
    state.choices = {
      scopes: data.review.scopes.filter((s) => s.defaultOn).map((s) => s.id),
      fields: data.review.fields.filter((f) => f.defaultOn).map((f) => f.id),
      answers: {},
    };
    go(2);
  });
};

const generate = () => run("write", "/api/generate", {
  spec: state.review.spec, sessionId: state.review.sessionId, vendor: state.review.vendor,
  // Carried so a deployed instance that never saw step 1 still generates from
  // the documentation this browser actually reviewed.
  reviewed: state.review.reviewed,
  lang: state.lang, scopes: state.choices.scopes, fields: state.choices.fields,
  answers: state.choices.answers, schedule: state.schedule,
}, (data) => { state.result = data; go(4); });

function restart() {
  stop();
  Object.assign(state, { review: null, result: null, lang: null, source: {} });
  go(1);
}

window.addEventListener("popstate", (e) => {
  const step = e.state?.step ?? 1;
  notice = null;
  stop();
  // Forward to a step whose data is gone would be an empty page.
  state.step = canShow(step) ? step : 1;
  render();
});

const SIGN_IN = {
  bearer_token: "A pasted token",
  oauth2: "Customer signs in",
  api_key_header: "An API key",
  basic: "User and password",
};
const signIn = (kind) => SIGN_IN[kind] ?? kind;

/* --------------------------------------------------------------- start */

restore();
const interrupted = state.running;
state.running = null;
history.replaceState({ step: state.step }, "");
if (interrupted) {
  notice = `The page was reloaded while the AI was ${interrupted === "read" ? "reading" : "writing"}, ` +
    "so that run was stopped.\nWhat you entered is still here. Press the button to start it again.";
}
render();

fetch("/api/providers")
  .then((r) => r.json())
  .then((info) => {
    state.info = info;
    // Arrived on step 3 by refresh, before the list of languages was known.
    if (state.step === 3 && !state.running) render();
    if (!info.ready) {
      topbar.setWarning("This site has no AI key set up yet, so it cannot read or write anything.");
    }
  })
  .catch(() => {
    state.info = { ready: false, unreachable: true, languages: [] };
    topbar.setWarning("Server unreachable.");
  });
