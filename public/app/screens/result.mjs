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

export function ScreenResult({ data, onRestart }) {
  const files = { ".env": data.env, ...data.files };
  const names = Object.keys(files);
  let active = names[0];

  const blocked = data.blocking > 0;
  const label = data.vendorLabel ?? data.vendor;
  const total = (data.runLog ?? []).reduce((n, s) => n + (Number(s.seconds) || 0), 0);
  const zipName = `${data.vendor}-${data.language}.zip`;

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
    }),
    when(!data.repairs, () => {
      const row = h("div", { class: "row" },
        h("span", { class: "mk" }, "—"),
        h("span", { class: "what" }, "Escalate to a second model",
          h("span", null, "Only runs when the repair loop stalls twice. It did not.")),
        h("span", { class: "meta" }, "not needed"));
      row.dataset.skipped = "true";
      return row;
    }));

  const made = Section(
    { icon: ShieldIcon(), title: "How it was made",
      lead: "Saved beside the code as run.json. This is what you show an engineer who asks where the code came from." },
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
    { icon: CheckIcon(), title: "Checks", lead: "All of these ran before this screen appeared." },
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
        h("button", { class: "btn bare tiny", onclick: () => downloadZip(zipName, files) },
          "Download")),
      pre));

  envTag.hidden = active !== ".env";

  /* -------------------------------------------------------- the runbook */
  const task = (n, title, body, cmd) =>
    h("div", { class: "task" },
      h("span", { class: "no" }, n),
      h("div", null, h("h4", null, title), h("p", null, body),
        when(cmd, () => h("pre", null, cmd))));

  const work = Section(
    { icon: RocketIcon(), title: "Putting it to work",
      lead: "Two halves, and the order is the safeguard. Everything in the first half runs against a stand-in, so nothing you do there can reach your tenant." },

    h("div", { class: "phase" },
      h("h3", null, h("span", { class: "pw safe" }, ShieldIcon()), "First, prove it against a stand-in"),
      h("p", null, "Nothing here can touch real data or real people."),
      task("1", "Open the folder",
        `${Object.keys(data.files).length + 1} files. You will only ever edit one of them.`,
        `unzip ${zipName} && cd ${data.vendor}-${data.language}`),
      task("2", "Put your token in the keys file",
        "Open .env, fill in the credential line, save. Leave RUN_MODE on sandbox — the rest is already filled in from your answers."),
      task("3", "Let it check itself",
        "Reads the code for unsafe patterns, runs it against a stand-in vendor, runs the tests. It never touches your tenant. If this is not clean, stop here.",
        "node verify.mjs"),
      task("4", "Run it and read the result",
        "You should see a list that looks like your company, and a line saying how it judged each person. If the names look wrong, that is a collection problem, not a code problem.",
        "RUN_MODE=sandbox npm start"),
      task("5", "If it looks wrong, go back a step",
        "Change what you chose on the review screen and write it again. Do not hand-edit the code — the next run overwrites it, and the checks only cover code the builder wrote.")),

    h("div", { class: "phase" },
      h("h3", null, h("span", { class: "pw warn" }, RocketIcon()), "Then point it at your tenant"),
      h("p", null, "One line changes. Nothing else does."),
      task("6", "Change one line",
        "Set RUN_MODE to production in .env. That is the only edit between the two environments.",
        "RUN_MODE=production"),
      task("7", "Run it by hand first and watch",
        "Do not schedule it yet. Run it once while you are sitting there and compare the count against what you expect.",
        "RUN_MODE=production npm start"),
      task("8", "Move the token somewhere safe",
        "Hand it to whoever looks after secrets and let them put it in your vault. Then delete it from the .env on your laptop."),
      task("9", "Put it on a schedule",
        "Once a few runs have been clean, let it refresh the licence picture on its own. It exits non-zero when a person needs to look, so your scheduler can depend on it.",
        "0 2 * * *  npm start")),

    h("div", { style: { marginTop: "28px" } },
      Notice({ kind: blocked ? "stop" : "plain",
               title: blocked ? "This one is not ready for the first half yet"
                              : "verify is a gate, not a suggestion" },
        blocked
          ? `${data.blocking} problem${data.blocking === 1 ? "" : "s"} survived repair, so do not `
            + "run this against a real tenant at all. Fix the findings or write it again — the "
            + "stand-in exists so that costs you nothing but time."
          : "It exits non-zero when the connector is not fit for a real key, so a scheduler or "
            + "CI can depend on it. Change what you collect later and it starts again from the "
            + "beginning. A connector that has never been proven against a stand-in never gets a "
            + "real key.")));

  const actions = Actions({
    back: onRestart, backLabel: "Build another",
    state: [`${Object.keys(data.files).length} files, ready to run against a stand-in`,
            "start with step 1 in the notes above"],
  },
    h("button", { class: "btn cta", onclick: () => downloadZip(zipName, files) },
      DownloadIcon(), h("span", null, "Download the folder")));

  const el = h("div", { class: "col" },
    Head({
      eyebrow: `Generated by ${data.model}`,
      title: blocked ? `The ${label} integration did not pass its own checks`
                     : `Your ${label} integration is ready`,
      body: blocked
        ? `${data.blocking} problem${data.blocking === 1 ? "" : "s"} survived the repair attempts. `
          + "The code is here so you can see what went wrong, but it is not fit to point at a "
          + "real tenant."
        : `${Object.keys(data.files).length} files, nothing to install. Two of them matter: `
          + "the keys file you fill in, and the connector that does the work.",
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
