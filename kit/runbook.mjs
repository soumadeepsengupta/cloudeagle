/**
 * What to do with the folder, once. The last screen and START-HERE.md are both
 * written from this, because the screen is gone when the tab closes and the
 * folder is what someone opens a week later.
 */
export const SCHEDULES = {
  nightly: { label: "Every night at 02:00", cron: "0 2 * * *" },
  six_hourly: { label: "Every six hours", cron: "0 */6 * * *" },
  manual: { label: "Only when someone runs it", cron: null },
};

const NEEDS = {
  node: "Node.js 20 or newer (nodejs.org)",
  python: "Python 3.11 or newer (python.org), and Node.js 20 for the check in step 3",
  go: "Go 1.22 or newer (go.dev), and Node.js 20 for the check in step 3",
};

export function runbook({ vendor, language, label, schedule = "nightly", tokenNames = [] }) {
  const folder = `${vendor}-${language}`;
  const plan = SCHEDULES[schedule] ?? SCHEDULES.nightly;
  const run = { node: "npm start", python: "python run_sync.py", go: "go run ./cmd/sync" }[language];
  const names = tokenNames.join(", ") || "the credential lines";
  const hidden = "On a Mac, files that start with a dot are hidden: press Cmd + Shift + . to see them.";
  const open = { title: "Open the folder",
    body: `Unzip the download, then open a terminal in the ${folder} folder. This computer needs ${NEEDS[language]}.`,
    cmd: `cd ${folder}` };
  const when = plan.cron
    ? { title: "Put it on a schedule",
        body: `You chose: ${plan.label.toLowerCase()}. Give this line to whoever runs your scheduler. It exits with 1 when a person needs to fix something and 2 when ${label} was unreachable, so the scheduler can tell someone.`,
        cmd: `${plan.cron}  cd /path/to/${folder} && ${run}` }
    : { title: "Run it when you need it",
        body: "You chose to run it by hand, so there is nothing to schedule. Run the same command whenever you want a fresh list.", cmd: run };
  const vault = { title: "Move the key somewhere safe",
    body: "Hand it to whoever looks after secrets and have them store it in your vault. Then clear it from the .env file on this computer." };

  if (language === "node") return [
    { id: "standin", tone: "safe", title: "First, prove it against a stand-in", lead: "Nothing here can touch real data or real people.", steps: [
      open,
      { title: "Let it check itself",
        body: `Reads the code for unsafe patterns, runs it against a pretend ${label}, then runs it again while the pretend ${label} misbehaves. If this does not say PASSED, stop here.`,
        cmd: "npm run verify" },
      { title: "Run it and read the result", body: "You should see a short list of made-up people. This shows you the shape of the result before any real data is involved.", cmd: "npm start" },
      { title: "If it looks wrong, go back a step", body: "Change what you chose on the review screen and generate it again. Do not edit the code by hand: any change cancels the check above." },
    ] },
    { id: "tenant", tone: "warn", title: "Then point it at your real account", lead: "It will not run here until the check above has passed on this exact code.", steps: [
      { title: "Fill in the settings file", body: `Open the file called .env in a text editor. Fill in ${names}, and change RUN_MODE to production. ${hidden}`, cmd: "RUN_MODE=production" },
      { title: "Run it by hand first and watch", body: "Do not schedule it yet. Compare the number of people with what you expect.", cmd: run },
      vault, when,
    ] },
  ];

  const lang = language === "python" ? "Python" : "Go";
  return [
    { id: "check", tone: "warn", title: "First, check it",
      lead: `There is no practice run for ${lang}. The code is scanned and compiled, not proven. If that matters to you, choose Node.js.`, steps: [
      open,
      { title: "Fill in the settings file", body: `Open the file called .env in a text editor and fill in ${names}. Use a test account if you have one. ${hidden}` },
      { title: "Let it check itself", body: "Reads the code for unsafe patterns and confirms it compiles. If it says NOT PASSED, stop here.", cmd: "node verify.mjs" },
    ] },
    { id: "tenant", tone: "warn", title: "Then run it, watching", lead: "This contacts the real account. It only reads.", steps: [
      { title: "Run it by hand", body: "Compare the number of people with what you expect before you rely on it.", cmd: run },
      vault, when,
    ] },
  ];
}

export function runbookText(phases, { label, blocked }) {
  const out = [`# ${label} integration`, ""];
  if (blocked) out.push("**This code did not pass its safety checks. Do not run it against a real account.** Generate it again.", "");
  let n = 0;
  for (const p of phases) {
    out.push(`## ${p.title}`, "", p.lead, "");
    for (const s of p.steps) {
      out.push(`${++n}. **${s.title}.** ${s.body}`, "");
      if (s.cmd) out.push("   ```", `   ${s.cmd}`, "   ```", "");
    }
  }
  return out.join("\n");
}
