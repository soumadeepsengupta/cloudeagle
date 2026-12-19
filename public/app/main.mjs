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

const state = {
  step: 1,
  info: null,
  review: null,
  result: null,
  lang: null,
  choices: { scopes: [], fields: [], answers: {} },
  theme: document.documentElement.dataset.theme === "dark" ? "dark" : "light",
};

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
    screen = ScreenDocs({ onSubmit: readDocs });
  } else if (state.step === 2 && state.review) {
    screen = ScreenReview({
      data: state.review,
      onChange: (c) => { state.choices = c; },
      onContinue: () => { state.step = 3; render(); },
      onBack: restart,
    });
  } else if (state.step === 3) {
    screen = ScreenLanguage({
      languages: state.info?.languages ?? [],
      onPick: (id) => { state.lang = id; },
      onGenerate: generate,
      onBack: () => { state.step = 2; render(); },
    });
  } else if (state.step === 4 && state.result) {
    screen = ScreenResult({ data: state.result, onRestart: restart });
  }

  fill(work, screen.el);
  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function run(url, body, onDone) {
  abort?.abort();
  abort = new AbortController();
  screen.clearLog?.();
  screen.setBusy?.(true);

  await streamPost(url, body, {
    signal: abort.signal,
    onLog: (e) => screen.log?.(describe(e)),
    onError: (message, detail) => {
      screen.log?.({ tone: "er", text: message });
      if (detail) screen.log?.({ tone: "er", text: detail });
      screen.setBusy?.(false);
    },
    onDone: (data) => { screen.setBusy?.(false); onDone(data); },
  });
}

const readDocs = (body) => run("/api/extract", body, (data) => {
  state.review = data;
  state.choices = {
    scopes: data.review.scopes.filter((s) => s.defaultOn).map((s) => s.id),
    fields: data.review.fields.filter((f) => f.defaultOn).map((f) => f.id),
    answers: {},
  };
  state.step = 2;
  render();
});

const generate = () => run("/api/generate", {
  spec: state.review.spec, sessionId: state.review.sessionId, vendor: state.review.vendor,
  // Carried so a deployed instance that never saw step 1 still generates from
  // the documentation this browser actually reviewed.
  reviewed: state.review.reviewed,
  lang: state.lang, scopes: state.choices.scopes, fields: state.choices.fields,
  answers: state.choices.answers,
}, (data) => { state.result = data; state.step = 4; render(); });

function restart() {
  abort?.abort();
  state.review = null; state.result = null; state.lang = null; state.step = 1;
  render();
}

const SIGN_IN = {
  bearer_token: "A pasted token",
  oauth2: "Customer signs in",
  api_key_header: "An API key",
  basic: "User and password",
};
const signIn = (kind) => SIGN_IN[kind] ?? kind;

/* --------------------------------------------------------------- start */

render();

fetch("/api/providers")
  .then((r) => r.json())
  .then((info) => {
    state.info = info;
    if (!info.ready) {
      topbar.setWarning("No model key found. Add GEMINI_API_KEY to .env and restart.");
    }
  })
  .catch(() => {
    state.info = { ready: false, unreachable: true, languages: [] };
    topbar.setWarning("Server unreachable.");
  });
