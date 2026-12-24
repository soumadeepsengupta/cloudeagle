/**
 * Step 4 — the code, what produced it, and what to do with it.
 *
 * The run record comes first. A person handing generated code to an engineer
 * needs to be able to say how it was made before they talk about what it does.
 */
import { h, fill, when } from "../ui.mjs";
import { Actions, CheckIcon, DownloadIcon, FileIcon, Head, Notice, RocketIcon, Section, ShieldIcon,
         Verdict } from "../chrome.mjs";
import { downloadZip } from "../zip.mjs";

export function ScreenResult({ data, onRestart, onRetry }) {
  const files = { ".env": data.env, ...data.files };
  const names = Object.keys(files);
  let active = names[0];

  // A connector with no entry point passes every rule about the code it has.
  const incomplete = (data.missing ?? []).length > 0 && Object.keys(data.files).length > 1
    && data.missing.some((p) => /run|main/.test(p));
  const blocked = data.blocking > 0 || incomplete;
  const label = data.vendorLabel ?? data.vendor;
  const total = (data.runLog ?? []).reduce((n, s) => n + (Number(s.seconds) || 0), 0);
  const folder = `${data.vendor}-${data.language}`;
  const zipName = `${folder}.zip`;
  const save = () => downloadZip(zipName, Object.fromEntries(
    Object.entries({ ".env": data.env, ...data.folder }).map(([p, text]) => [`${folder}/${p}`, text])));

  /* ------------------------------------------------------- run record */
  const record = h("div", { class: "record" },
    ...(data.runLog ?? []).map((s) => {
      const row = h("div", { class: "row" },
        h("span", { class: "mk" }, s.ok ? "✓" : "✕"),
        h("span", { class: "what" }, titleFor(s.stage), h("span", null, s.detail)),
        h("span", { class: "meta" }, s.model, h("br"),
          s.seconds != null
            ? (Number(s.seconds) < 1 ? "<1s" : `${Number(s.seconds).toFixed(1)}s`) : ""));
      if (!s.ok) row.dataset.skipped = "true";
      return row;
    }));

  const made = Section(
    { icon: ShieldIcon(), title: "How it was made",
      lead: "This is what you show an engineer who asks where the code came from." },
    record,
    h("p", { class: "tablenote" },
      `The whole reference went in a single prompt (${data.usage.tokensIn.toLocaleString()} `
      + `tokens in, ${data.usage.tokensOut.toLocaleString()} out, `
      + `${total < 1 ? "under a second" : `${Math.round(total)} seconds`}). `
      + "Splitting documentation across prompts is where integrations usually break — the "
      + "rate limit is on one page and the paging rule on another."));

  /* ----------------------------------------------------------- checks */
  const sans = { fontFamily: "var(--sans)" };
  const checks = Section(
    { icon: CheckIcon(), title: "Checks", lead: "All of these ran before this screen appeared. None of them ran the code: that is the first half of the steps below." },
    h("table", { class: "data" },
      h("tbody", null,
        h("tr", null, h("td", { style: sans }, "Static rules"),
          h("td", null,
            blocked ? Verdict("stop", `${data.blocking} blocking`) : Verdict("ok", "passed"),
            data.findings?.length
              ? ` · ${data.findings.length} finding${data.findings.length === 1 ? "" : "s"} noted` : "")),
        h("tr", null, h("td", { style: sans }, "Analysis depth"),
          h("td", null, `${data.coverage.parse.length} compiled, `
            + `${data.coverage.text.length} pattern-matched, `
            + `${data.coverage.none.length} not analysed`)),
        h("tr", null, h("td", { style: sans }, "May contact"),
          h("td", { class: "mono" }, data.allowedHosts.join(", ") || "nothing")),
        h("tr", null, h("td", { style: sans }, "Repairs"),
          h("td", null, data.repairs
            ? `${data.repairs} — its first attempt failed a check and was sent back`
            : "none needed")))),
    when(data.findings?.length > 0, () => h("p", { class: "tablenote" },
      data.findings.slice(0, 4).map((f) => `${f.file}:${f.line} ${f.message}`).join(" · "))));

  /* ------------------------------------------------------------ files */
  const pre = h("pre", null, files[active]);
  const barName = h("span", { class: "name" }, active);
  const envTag = h("span", null, "fill this in");
  const copyBtn = h("button", { class: "btn bare tiny", onclick: copy }, "Copy");

  const tabs = names.map((n) => {
    const b = h("button", { "aria-pressed": String(n === active), onclick: () => show(n) }, n);
    return b;
  });

  function show(n) {
    active = n;
    pre.textContent = files[n] ?? "";
    barName.textContent = n;
    envTag.hidden = n !== ".env";
    tabs.forEach((b, i) => b.setAttribute("aria-pressed", String(names[i] === n)));
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(files[active] ?? "");
      copyBtn.textContent = "Copied";
      setTimeout(() => { copyBtn.textContent = "Copy"; }, 1400);
    } catch { /* clipboard blocked; the text is on screen */ }
  }

  const fileSec = Section({ icon: FileIcon(), title: "The files" },
    h("div", { class: "filebar" }, ...tabs),
    h("div", { class: "machine", style: { marginTop: "14px" } },
      h("div", { class: "bar" }, barName, envTag, h("span", { class: "sp" }), copyBtn,
        h("button", { class: "btn bare tiny", onclick: save },
          "Download all")),
      pre));

  envTag.hidden = active !== ".env";

  /* -------------------------------------------------------- the runbook */
  // Written by the server from the same source as START-HERE.md in the
  // download, so the page and the folder cannot tell people different things.
  let n = 0;
  const task = (t) =>
    h("div", { class: "task" },
      h("span", { class: "no" }, String(++n)),
      h("div", null, h("h4", null, t.title), h("p", null, t.body),
        when(t.cmd, () => h("pre", null, t.cmd))));

  const practised = data.runbook.some((p) => p.id === "standin");
  const work = Section(
    { icon: RocketIcon(), title: "Putting it to work",
      lead: practised
        ? "Two halves, and the order is the safeguard. Everything in the first half runs against a stand-in, so nothing you do there can reach your account. These steps are also in START-HERE.md in the download."
        : "These steps are also in START-HERE.md in the download." },
    ...data.runbook.map((p) => h("div", { class: "phase" },
      h("h3", null, h("span", { class: `pw ${p.tone}` }, p.tone === "safe" ? ShieldIcon() : RocketIcon()), p.title),
      h("p", null, p.lead), ...p.steps.map(task))),
    h("div", { style: { marginTop: "28px" } },
      blocked
        ? Notice({ kind: "stop", title: "Do not use this one" },
            (data.blocking
              ? `${data.blocking} problem${data.blocking === 1 ? "" : "s"} survived repair, so `
              : "Part of it is missing, so ")
            + "do not run this against a real account at all. Generate it again: that costs you nothing but time.")
        : practised
          ? Notice({ title: "The check is a gate, not a suggestion" },
              "Until the check has passed, npm start refuses to contact your real account. Change one line of the code and it has to pass again.")
          : Notice({ title: "This has not been run by anyone yet" },
              `The code was scanned for unsafe patterns, but ${data.label} has no practice run here. Treat the first run as the test.`)));

  const actions = Actions({
    back: blocked ? onRetry : onRestart, backLabel: blocked ? "Go back and try again" : "Build another",
    state: blocked ? ["Not fit to use", "your choices are kept"]
      : [practised ? "Ready to run against a stand-in" : "Scanned, not yet run",
         "start with step 1 in the notes above"],
  },
    h("button", { class: blocked ? "btn quiet" : "btn cta", onclick: save },
      DownloadIcon(), h("span", null, blocked ? "Download it anyway" : "Download the folder")));

  const el = h("div", { class: "col" },
    Head({
      eyebrow: `Generated by ${data.model}`,
      title: incomplete && !data.blocking ? `The ${label} integration came back incomplete`
           : blocked ? `The ${label} integration did not pass its own checks`
                     : `Your ${label} integration is ready`,
      body: incomplete && !data.blocking
        ? `The model left out ${data.missing.join(" and ")}, so this cannot run. Go back and generate it again.`
        : blocked
        ? `${data.blocking} problem${data.blocking === 1 ? "" : "s"} survived the repair attempts. `
          + "The code is here so you can see what went wrong, but it is not fit to point at a "
          + "real tenant."
        : "Nothing to install beyond " + (data.language === "node" ? "Node.js" : data.label)
          + ". You will only ever edit one file: .env, where the key goes.",
    }),
    made, checks, fileSec, work, actions.el);

  return { el };
}

const TITLES = {
  spec_extract: "Read the documentation and worked out how the API behaves",
  codegen: "Wrote the connector",
};
function titleFor(stage) {
  if (TITLES[stage]) return TITLES[stage];
  if (stage.startsWith("repair")) return "Checked its own work and corrected it";
  return stage.replace(/_/g, " ");
}
