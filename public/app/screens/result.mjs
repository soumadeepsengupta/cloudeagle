/**
 * Step 4: the code, what produced it, and what to do with it.
 *
 * It opens with where things stand: what ran here, what has not, and what must
 * wait. A person handing generated code to an engineer needs those three kept
 * apart before anything else.
 */
import { h, fill, when } from "../ui.mjs";
import { Button, Chip, Head, Icon, Notice, RunRow, SecHead, Section, Shell, count, secs, word } from "../chrome.mjs";
import { Gates, outcomes, says } from "../checks.mjs";
import { nature, readRow } from "./writing.mjs";
import { paint } from "../highlight.mjs";
import { approval } from "../signoff.mjs";
import { downloadText, downloadZip } from "../zip.mjs";

export function ScreenResult({ state, onRestart, onRetry }) {
  const data = state.result, node = data.language === "node";
  const files = { ".env": data.env, ...data.files };
  const names = Object.keys(files), total = word(names.length);
  const label = data.vendorLabel ?? data.vendor;

  // A connector with no entry point passes every rule about the code it has.
  const incomplete = (data.missing ?? []).length > 0 && Object.keys(data.files).length > 1
    && data.missing.some((p) => /run|main/.test(p));
  const blocked = data.blocking > 0 || incomplete;
  const bad = (data.findings ?? []).filter((f) => f.severity === "block");
  const checks = outcomes({ phase: "final", findings: bad, compiled: data.coverage.parse.length > 0, vendor: label, hosts: data.allowedHosts });
  const passed = checks.filter((c) => c.state === "passed").length;
  const failed = checks.filter((c) => c.state === "failed").length;
  const lost = (data.missing ?? []).length > 2 ? `${data.missing.length} files` : (data.missing ?? []).join(" and ");
  const survived = count(data.blocking, "problem");

  /* ---------------------------------------------------------- download */

  const folder = `${data.vendor}-${data.language}`;
  const record = JSON.stringify({ vendor: label, language: data.label, runLog: data.runLog, usage: data.usage,
    repairs: data.repairs, findings: data.findings, coverage: data.coverage, mayContact: data.allowedHosts, readFrom: data.docs }, null, 2) + "\n";
  const save = () => downloadZip(`${folder}.zip`, Object.fromEntries(
    Object.entries({ ".env": data.env, ...data.folder, "run.json": record }).map(([p, text]) => [`${folder}/${p}`, text])));

  /* ---------------------------------------------------- where it stands */

  let n = 0;
  const steps = data.runbook.map((p) => ({ ...p, steps: p.steps.map((t) => ({ ...t, n: ++n })) }));
  const verify = steps.flatMap((p) => p.steps).find((t) => /verify/.test(t.cmd ?? ""))?.n ?? 2;
  const Stand = (flat, chip, title, body) => h("div", { class: `card stand${flat ? " flat" : ""}` },
    chip, h("h3", null, title), h("p", { class: "small" }, body));
  const stands = h("div", { class: "stands" },
    blocked
      ? Stand(false, Chip("failed here", "risk"), incomplete && !failed ? "Part of it is missing" : `${word(failed)} safety check${failed === 1 ? "" : "s"} failed`,
          incomplete && !failed ? `The model left out ${lost}.`
          : data.repairs ? `It was sent back ${data.repairs === 1 ? "once" : data.repairs === 2 ? "twice" : `${data.repairs} times`} and still did not pass.` : "It could not be corrected.")
      : Stand(false, Chip("ran here", "secure"), `${word(passed)} safety checks passed`,
          data.repairs ? `${state.sentBack ? nature(state.sentBack).replace(/^1/, "One") : "A fault"} ${state.sentBack?.length > 1 ? "were" : "was"} found, sent back and rewritten before you saw it.`
                       : "Nothing had to be sent back. They read the code; they do not run it."),
    blocked ? Stand(true, Chip("do not run"), "The stand-in run", "Write it again first. Trying again costs nothing but time.")
      : node ? Stand(true, Chip("not run yet"), "The stand-in run is yours", `Step ${verify} below runs the code against a pretend ${label}.`)
             : Stand(true, Chip("not available"), "No stand-in run", `${data.label} code has not been run by anyone. Treat the first run as the test.`),
    Stand(true, Chip(blocked ? "closed" : "not yet"), "Your real tenant",
      blocked ? "Do not give this code a real key."
      : node ? "Only after a clean stand-in run. Nothing here has touched it." : "Nothing here has touched it."));

  /* ------------------------------------------------------- run record */

  // Several rounds of correction are one line: what matters is how it ended.
  const log = data.runLog ?? [], fixes = log.filter((x) => x.stage.startsWith("repair"));
  const short = (m) => m?.split("/").pop();
  const rows = [readRow(state.review),
    ...log.filter((x) => x.stage.startsWith("codegen")).map((x) => ({ state: x.ok ? "done" : "failed",
      title: x.stage === "codegen" ? "Wrote the connector" : "Asked for the files again, labelled", detail: x.detail, model: short(x.model), time: secs(x.seconds) })),
    ...(fixes.length ? [{ state: data.blocking ? "failed" : "done",
      title: data.blocking ? "Tried to correct its own work" : "Checked its own work and corrected it",
      detail: data.blocking ? `${count(fixes.length, "attempt")}, ${survived} left` : `${state.sentBack ? nature(state.sentBack) : count(fixes.length, "round")}, sent back and fixed`,
      model: short(fixes.at(-1).model), time: secs(fixes.reduce((t, x) => t + (Number(x.seconds) || 0), 0)) }] : [])];

  const t = state.review.trimmed;
  const made = Section("How it was made", "Saved beside the code as run.json. This is what you show an engineer who asks where the code came from.",
    h("div", { class: "card list" }, rows.map(RunRow)),
    h("p", { class: "small note" }, t
      ? `Only the first ${t.to.toLocaleString()} of ${t.from.toLocaleString()} tokens of the reference were read, because no available model would take it all.`
      : `The whole reference went in a single prompt: ${(state.review.tokensIn ?? data.usage.tokensIn).toLocaleString()} tokens. Splitting `
        + "documentation across prompts is where integrations usually break, because the rate limit is on one page and the paging rule on another."));

  /* ----------------------------------------------------------- checks */

  const c = data.coverage;
  const depth = [c.parse.length && `${c.parse.length} compiled`, c.text.length && `${c.text.length} scanned`, c.none.length && `${c.none.length} not code`].filter(Boolean).join(", ");
  const Fact = (k, ...v) => h("div", null, h("div", { class: "small" }, k), ...v);
  const noted = (data.findings ?? []).filter((f) => f.severity !== "block");
  const checkSec = Section("Checks",
    blocked ? (bad.some((f) => f.rule === "syntax") ? "The code does not compile, so the rest could not finish."
               : failed ? `${word(passed)} passed and ${word(failed).toLowerCase()} did not.` : "The checks passed on the files that arrived. Part of the code never did.")
    : node ? "All eight ran before this screen appeared. If any had failed, this page would say so instead."
           : `Seven of the eight ran before this screen appeared. ${data.label} is not compiled here: step ${verify} below does that on your computer.`,
    h("div", { class: "card" }, Gates(checks),
      h("div", { class: "facts" },
        Fact("Analysis depth", h("div", { class: "mid" }, depth)),
        Fact("May contact", h("div", { class: "mono" }, data.allowedHosts.length ? data.allowedHosts.map((x) => h("div", null, x)) : "nothing")),
        Fact("Repairs", h("div", { class: "mid" }, !fixes.length ? "None needed"
          : data.blocking ? `${fixes.length}, ${fixes.length === 1 ? "did not fix it" : fixes.length === 2 ? "neither fixed it" : "none fixed it"}` : `${fixes.length}, sent back and fixed`)))),
    when(noted.length, () => h("p", { class: "small note" }, `Noted, not blocking: ${noted.slice(0, 4).map(says).join("; ")}.`)));

  /* ------------------------------------------------------------ files */

  let active = names[0];
  const twice = (p) => names.filter((x) => x.split("/").pop() === p.split("/").pop()).length > 1;
  const pre = h("pre", { class: "mono" }), ln = h("div", { class: "ln mono", "aria-hidden": "true" });
  const path = h("span", { class: "path mono" }), tag = Chip("fill this in", "you");
  const copy = Button({ kind: "quiet", label: "Copy", onclick: async () => {
    try {
      await navigator.clipboard.writeText(files[active] ?? "");
      copy.lastChild.textContent = "Copied";
      setTimeout(() => { copy.lastChild.textContent = "Copy"; }, 1400);
    } catch { /* clipboard blocked; the text is on screen */ }
  } });
  const tabs = names.map((p) => h("button", { type: "button", onclick: () => show(p) }, twice(p) ? p : p.split("/").pop()));
  const src = h("div", { class: "src", tabindex: "0", role: "region", "aria-label": "File contents" }, ln, pre);
  function show(p) {
    active = p;
    const text = (files[p] ?? "").replace(/\n$/, "");
    fill(pre, paint(p, text));
    ln.textContent = text.split("\n").map((_, i) => i + 1).join("\n");
    path.textContent = p;
    tag.hidden = p !== ".env";
    src.scrollTo?.(0, 0);
    tabs.forEach((b, i) => b.setAttribute("aria-pressed", String(names[i] === p)));
  }
  show(active);
  const fileSec = Section("The files", null, h("div", { class: "viewer" }, h("div", { class: "tabs mono" }, tabs),
    h("div", { class: "code" }, h("div", { class: "bar" }, path, tag, h("span", { class: "sp" }), copy,
      Button({ kind: "quiet", label: "Download", onclick: () => downloadText(active.split("/").pop(), files[active] ?? "") })), src)));

  /* -------------------------------------------------------- the runbook */

  // Written by the server from the same source as START-HERE.md in the
  // download, so the page and the folder cannot tell people different things.
  const Step = (x) => h("div", { class: "step" },
    h("span", { class: "no micro" }, blocked ? Icon("lock", 14) : String(x.n)),
    h("div", { class: "words" }, h("h4", null, x.title), h("p", { class: "small" }, x.body)),
    when(x.cmd, () => h("code", { class: "cmd mono" }, x.cmd)));
  const TAG = { standin: ["stand-in only", "secure"], check: ["not proven", "warn"], tenant: ["touches real data", "warn"] };
  const work = h("div", { class: "stack40" },
    SecHead("Putting it to work", node
      ? "Two halves, and the order is the safeguard. Everything in the first half runs against a stand-in, so nothing you do there can reach your tenant."
      : "These steps are also in START-HERE.md in the download."),
    steps.map((p) => h("div", { class: "phase" },
      h("div", { class: "ph" }, h("h3", null, p.title), TAG[p.id] ? Chip(...TAG[p.id]) : null),
      h("p", { class: "small" }, p.lead), h("div", { class: "card list" }, p.steps.map(Step)))),
    when(!blocked, () => node
      ? Notice({ title: "The check is a gate, not a suggestion" }, "Until it has passed, npm start refuses to contact your real tenant, "
          + "and it exits non-zero so a scheduler can depend on it. Change one line of the code and it starts again from the beginning.")
      : Notice({ title: "This has not been run by anyone yet" }, `The code was scanned for unsafe patterns, but ${data.label} has no stand-in run here. Treat the first run as the test.`)));

  /* -------------------------------------------------------------- page */

  const shell = Shell({
    long: true, rows: approval(state, 5),
    note: blocked ? "Your choices were fine. The code written from them was not." : "All five lines are settled. This is what the code was written from.",
    cost: blocked ? [`${count(names.length, "file")}, not fit to run`, "Build it again, or download it to see what failed"]
      : [node ? `${count(names.length, "file")}, ready to run against a stand-in` : `${count(names.length, "file")}, scanned but not yet run`, "Start with step 1 in the notes"],
    actions: blocked
      ? [{ icon: "repeat", label: "Build it again", onclick: onRetry }, { kind: "secondary", label: "Download the folder", onclick: save }]
      : [{ icon: "download", label: "Download the folder", onclick: save }, { kind: "secondary", label: "Build another", onclick: onRestart }],
  },
    incomplete && !data.blocking
      ? Head(`The ${label} integration came back incomplete`, `The model left out ${lost}, so this cannot run. Build it again.`)
      : blocked
      ? Head(`The ${label} integration did not pass its own checks`, `${survived} survived the repair attempts. The code is here so you can `
          + "see what went wrong, but it is not fit to point at a real tenant.")
      : Head(`Your ${label} integration is ready`, `${total} files, ${node ? "nothing to install" : `nothing to install but ${data.label}`}. Two of `
          + "them matter: the keys file you fill in, and the connector that does the work."),
    when(blocked, () => Notice({ tone: "risk", title: "This one is not ready for the first half yet" },
      `${data.blocking ? `${survived} survived repair` : "Part of it is missing"}, so do not run this against a real tenant at all. Build it again: that costs you nothing but time.`)),
    stands, made, checkSec, fileSec, work);

  return { el: shell.el, close: shell.close };
}
