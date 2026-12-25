/**
 * The wizard: four steps, one state object, no framework.
 *
 * A screen is built once and keeps its own state. This module owns only what
 * crosses screens — which step we are on, what the server gave back, and the
 * theme — and swaps the screen element when the step changes.
 */
import { h, fill } from "./ui.mjs";
import { streamPost } from "./api.mjs";
import { Backdrop, Progress, TopBar } from "./chrome.mjs";
import { ScreenDocs } from "./screens/docs.mjs";
import { ScreenReview } from "./screens/review.mjs";
import { ScreenLanguage } from "./screens/language.mjs";
import { ScreenWriting } from "./screens/writing.mjs";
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
  writing: false,             // the page between steps 3 and 4
  sentBack: null,             // what the first round of checks found, if anything
  site: null,                 // something wrong with the site itself
  running: null,              // "read" or "write" while a request is out
  theme: document.documentElement.dataset.theme === "dark" ? "dark" : "light",
};

/**
 * This tab's work, so a refresh does not throw away a run that took minutes.
 * Session storage: gone when the tab closes, and never shared with another.
 */
function persist() {
  const { step, review, result, lang, choices, source, schedule, running, sentBack } = state;
  const put = (v) => sessionStorage.setItem(SAVED, JSON.stringify(v));
  try { put({ step, review, result, lang, choices, source, schedule, running, sentBack }); }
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

/**
 * Move to a step and give it a place in the browser's history, so Back means
 * back. The page shown while the code is being written has a place too, and the
 * result takes it over: Back from either goes to the choice of language.
 */
function go(step, { writing = false, replace = false } = {}) {
  notice = null;
  state.step = step;
  state.writing = writing;
  history[replace ? "replaceState" : "pushState"]({ step }, "");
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

const progress = Progress();
const work = h("main", null);

document.getElementById("root").append(
  h("div", { class: "app" }, topbar.el,
    h("div", { class: "stage" }, Backdrop(), h("div", { class: "body" }, progress.el, work))));

/* ------------------------------------------------------------ plumbing */

function render() {
  progress.setStep(state.writing ? 4 : state.step);
  screen?.close?.();

  if (state.writing) screen = ScreenWriting({ state, onGenerate: generate });
  else if (state.step === 1) screen = ScreenDocs({ state, onSubmit: readDocs });
  else if (state.step === 2) {
    screen = ScreenReview({ state, onChange: (c) => { state.choices = c; persist(); }, onContinue: () => go(3), onBack: restart });
  } else if (state.step === 3) {
    screen = ScreenLanguage({
      state, onGenerate: generate, onBack: () => go(2),
      onPick: (id) => { state.lang = id; persist(); },
      onSchedule: (id) => { state.schedule = id; persist(); },
    });
  } else screen = ScreenResult({ state, onRestart: restart, onRetry: () => go(3) });

  persist();
  fill(work, screen.el);
  document.title = `${work.querySelector("h1").textContent} · CloudEagle`;
  if (notice) screen.fail?.(...notice);
  else if (state.step === 1 && state.site) screen.fail(...state.site);
  window.scrollTo({ top: 0 });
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
  const here = screen, extra = {};
  here.setBusy?.(true);
  const settle = () => { state.running = null; abort = null; here.setBusy?.(false); persist(); };

  await streamPost(url, body, {
    signal: mine.signal,
    onLog: (e) => {
      if (mine.signal.aborted) return;
      if (e.stage === "docs" && e.event === "trimmed" && e.from && e.to) extra.trimmed = { from: e.from, to: e.to };
      here.event?.(e);
    },
    onError: (message, detail, field) => {
      if (mine.signal.aborted) return;
      settle();
      here.fail?.(message, detail, field);
    },
    onDone: (data) => {
      if (mine.signal.aborted) return;
      settle();
      onDone({ ...data, ...extra }, here);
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

function generate() {
  if (state.running) return;
  notice = null;                         // it was about the last run, not this one
  if (state.writing) render(); else go(3, { writing: true });
  return run("write", "/api/generate", {
    spec: state.review.spec, sessionId: state.review.sessionId, vendor: state.review.vendor,
    // Carried so a deployed instance that never saw step 1 still generates from
    // the documentation this browser actually reviewed.
    reviewed: state.review.reviewed,
    lang: state.lang, scopes: state.choices.scopes, fields: state.choices.fields,
    answers: state.choices.answers, schedule: state.schedule,
  }, (data, here) => {
    state.result = data;
    state.sentBack = here.first?.map(({ rule }) => ({ rule })) ?? null;
    go(4, { replace: true });
  });
}

function restart() {
  stop();
  Object.assign(state, { review: null, result: null, lang: null, source: {} });
  go(1);
}

window.addEventListener("popstate", (e) => {
  const step = e.state?.step ?? 1;
  notice = null;
  stop();
  state.writing = false;
  // Forward to a step whose data is gone would be an empty page.
  state.step = canShow(step) ? step : 1;
  render();
});

/* --------------------------------------------------------------- start */

restore();
const interrupted = state.running;
state.running = null;
history.replaceState({ step: state.step }, "");
if (interrupted) {
  notice = [`The page was reloaded while the AI was ${interrupted === "read" ? "reading" : "writing"}, so that run was stopped`,
    "What you entered is still here. Press the button to start it again."];
}
render();

function trouble(title, body) {
  state.site = [title, body];
  if (state.step === 1 && !state.running && !notice) screen.fail(title, body);
}

fetch("/api/providers")
  .then((r) => r.json())
  .then((info) => {
    state.info = info;
    // Arrived on step 3 by refresh, before the list of languages was known.
    if (state.step === 3 && !state.running) render();
    if (!info.ready) {
      trouble("This site has no AI key set up yet", "So it cannot read or write anything. Whoever runs it needs to add one.");
    }
  })
  .catch(() => {
    state.info = { ready: false, unreachable: true, languages: [] };
    trouble("The server cannot be reached", "Check your internet connection, then reload this page.");
  });
