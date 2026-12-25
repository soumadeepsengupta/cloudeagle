/**
 * Between steps 3 and 4: the result page, filling in as the work happens.
 *
 * Nothing on it is decoration. A line appears when that piece of work has
 * really finished, a check changes when it has really run, and when one fails
 * the page says which line and that it has gone back to be rewritten.
 */
import { h, fill } from "../ui.mjs";
import { Head, Notice, RunRow, SecHead, Shell, Status, count, explained, mmss, secs, word } from "../chrome.mjs";
import { Gates, SECURITY, fromSummary, outcomes, says } from "../checks.mjs";
import { approval } from "../signoff.mjs";
import { describe } from "../api.mjs";
import { COST } from "./language.mjs";

export const readRow = (review) => ({
  title: "Read the documentation and worked out how the API behaves",
  detail: `${count(review.spec.endpoints.length, "endpoint")}, 1 way of signing in, `
    + (review.spec.rate_limit?.requests ? "1 rate-limit rule" : "no stated rate limit"),
  model: review.model?.split("/").pop(), time: secs(review.seconds),
});
/** "1 unsafe pattern", or "2 faults" when they are not all about safety. */
export const nature = (list) => count(list.length, list.every((f) => SECURITY.has(f.rule)) ? "unsafe pattern" : "fault");

export function ScreenWriting({ state, onGenerate }) {
  const vendor = state.review.spec.vendor;
  const hosts = (() => { try { return [new URL(state.review.spec.base_url).host]; } catch { return []; } })();
  const model = state.review.model?.split("/").pop();
  const slot = () => h("div", { style: { display: "contents" } });

  const head = slot(), notice = slot(), checks = h("section", null), made = h("section", null), files = h("section", null);
  const status = Status({ title: "Starting", onSlow: () => {
    if (!sentBack) fill(notice, Notice({ title: "This is taking longer than usual" },
      "Nothing has failed, the model is slow to answer. Your choices are kept either way, so you can wait or come back to it."));
  } });

  const shell = Shell({
    long: true, note: "What you approved. The code is being written from exactly this.", cost: COST,
    rows: approval(state, 5),
    actions: [{ icon: "bolt", label: "Generate the integration", onclick: onGenerate, busy: true }],
  }, head, status.el, notice, checks, made, files);

  let names = [], phase = "waiting", findings = [], sentBack = 0, rows = [], since = Date.now(), tick = null, first = null;

  fill(head, Head(`Writing your ${vendor} integration`,
    "This page is the result, filling in as the work happens. You can read what you approved beside it while you wait."));

  const failed = () => new Set(findings.map((f) => f.rule)).size;
  function drawChecks() {
    const lead = phase === "waiting" ? "These run together, in a second or so, as soon as the files exist."
      : phase === "never" ? "None of these ran, because no files arrived to check."
      : findings.some((f) => f.rule === "syntax") ? "The code does not compile, so the rest could not finish. You never receive code that is still failing without being told."
      : failed() ? `${word(8 - failed())} passed, ${word(failed()).toLowerCase()} did not. You never receive code that is still failing without being told.`
      : "All of them passed.";
    fill(checks, SecHead("Checks", lead), h("div", { class: "card" }, Gates(outcomes({
      phase, findings, vendor, hosts, detail: true, compiled: state.lang === "node" }))));
  }
  function drawMade() {
    fill(made, SecHead("How it was made", "Each line is added when that piece of work really finishes."),
      h("div", { class: "card list" }, [readRow(state.review), ...rows].map((r) => {
        const el = RunRow({ ...r, model: r.state === "waiting" ? null : r.model ?? model });
        if (r.state === "running") r.clock = el.querySelector(".meta div:last-child");
        return el;
      })));
  }
  function drawFiles(ended) {
    fill(files, SecHead("The files", ended ? "No files were produced."
      : names.length ? `${word(names.length)} files so far. You can open them once the checks are clean.`
                     : "File names appear when the model has finished writing."),
      names.length && !ended ? h("div", { class: "tabs mono" }, names.map((n) => h("span", null, n.split("/").pop()))) : null);
  }
  const start = (title, detail) => {
    since = Date.now();
    rows = [...rows.filter((r) => !["running", "waiting"].includes(r.state)), { state: "running", title, detail, time: "0:00" }];
    drawMade();
  };
  const finish = (row) => { rows = [...rows.filter((r) => !["running", "waiting"].includes(r.state)), row]; drawMade(); };
  const took = () => secs((Date.now() - since) / 1000);
  tick = setInterval(() => {
    const r = rows.find((x) => x.state === "running");
    if (r?.clock) r.clock.textContent = mmss(Math.round((Date.now() - since) / 1000));
  }, 1000);

  function event(e) {
    switch (`${e.stage}:${e.event}`) {
      case "codegen:start":
        status.set("Writing the connector", "The model is writing every file in one go");
        start("Writing the connector", "Usually the longest part");
        rows.push({ state: "waiting", title: "Check the work and correct it", detail: "Starts when the files arrive" });
        return drawMade();
      case "codegen:done": case "codegen:recovered":
        names = e.files;
        finish({ title: "Wrote the connector", detail: count(names.length, "file"), model: e.model?.split("/").pop(), time: took() });
        status.set("Checking the code", "Eight safety checks");
        return drawFiles();
      case "gates:checked":
        findings = fromSummary(e.summary);
        phase = "final";
        return drawChecks();
      case "repair:start": {
        sentBack = e.attempt; first ??= findings; phase = "rewriting";
        const f = findings[0] ?? e.findings?.[0];
        fill(notice, Notice({ tone: "warn", title: SECURITY.has(f?.rule) ? "An unsafe pattern was found, so it is being rewritten"
                                                                          : "A check failed, so it is being rewritten" },
          `${f ? `${says(f)}. ` : ""}The model has been told which file and why. All eight checks run again on what comes back.`));
        status.set("Sending it back to be rewritten", `Round ${e.attempt} of 2`);
        start("Correcting its own work", `${nature(findings)}, sent back`);
        shell.set({ note: "What you approved. The rewrite has to match this too." });
        return drawChecks();
      }
      case "repair:done":
        fill(notice);
        finish({ title: "Checked its own work and corrected it", detail: `${nature(findings)}, sent back`,
                 model: e.model?.split("/").pop(), time: took() });
        return status.set("Checking it again", "Eight safety checks");
      case "model:writing":
        return status.set(sentBack ? "Rewriting the connector" : "Writing the connector", describe(e).text);
      default: return status.set(describe(e).text, "");
    }
  }

  function fail(message, detail) {
    end();
    phase = "never"; findings = [];
    rows = rows.filter((r) => r.state !== "waiting").map((r) => r.state === "running"
      ? { ...r, state: "failed", detail: "Stopped before it finished", time: took() } : r);
    fill(head, Head("The integration was not finished",
      "No code was produced, so there is nothing to download and nothing to clean up."));
    status.el.hidden = true;
    fill(notice, Notice({ tone: "warn", title: message, live: true }, explained(detail)));
    drawChecks(); drawMade(); drawFiles(true);
    shell.set({ note: "What you approved is kept. You do not need to choose again.", primary: {} });
    window.scrollTo({ top: 0 });
  }
  function end() { status.stop(); clearInterval(tick); }

  drawChecks(); drawMade(); drawFiles();
  return { el: shell.el, event, fail, close() { end(); shell.close(); }, get first() { return first; } };
}
