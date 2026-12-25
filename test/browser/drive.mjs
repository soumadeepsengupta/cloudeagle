/**
 * Drives the real page in a real browser. Not part of `npm test`, because the
 * app has no dependencies and this needs Playwright:
 *
 *   node test/browser/drive.mjs [chromium|firefox|webkit] [screenshot folder]
 */
import { createRequire } from "node:module";
import { createServer, request as httpRequest } from "node:http";
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pw = createRequire(import.meta.url)("playwright");
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const [engine = "chromium", shots = null] = process.argv.slice(2);
if (shots) mkdirSync(shots, { recursive: true });

const SPEC = {
  vendor: "Calendly", base_url: "https://api.calendly.com",
  auth: { kind: "bearer_token", header: "Authorization", refresh_token_rotates: true, scopes: ["organizations:read"], source: "/docs/authentication/overview", rotation_source: "/docs/authentication/refresh-token-rotation-guide" },
  pagination: { kind: "cursor", next_token_path: "pagination.next_page_token", token_param: "page_token", size_param: "count", items_path: "collection" },
  rate_limit: { requests: 500, window_seconds: 60, scope: "user", source: "/api-docs/overview/rate-limits" },
  endpoints: [
    { name: "memberships", path: "/organization_memberships", purpose: "users", description: "People who hold a seat", summary: "Everyone in the account.", required_params: ["organization"] },
    { name: "events", path: "/scheduled_events", purpose: "usage", description: "Meetings they booked", summary: "Meetings each person hosted." },
    { name: "activity", path: "/activity_log_entries", purpose: "usage", description: "Sign-in and admin activity", summary: "When each person last signed in.", requires_plan: "Enterprise" }],
  open_questions: ["Is 100 the largest page size?"], confidence: 0.93,
};
const f = (p, s = "export const ok = true;") => `### FILE: ${p}\n\`\`\`js\n${s}\n\`\`\``;
const CODE = ["src/errors.mjs", "src/auth.mjs", "src/client.mjs", "src/connector.mjs", "test/connector.test.mjs"].map((p) => f(p)).join("\n")
  + "\n" + f("run-sync.mjs", `const MAX_PAGES = 20;
let token = "", total = 0;
for (let page = 0; page < MAX_PAGES; page++) {
  let r;
  for (let retry = 0; retry < 4; retry++) {
    r = await fetch("https://api.calendly.com/organization_memberships?organization=" + process.env.CALENDLY_ORGANIZATION + "&page_token=" + token,
      { headers: { Authorization: "Bearer " + process.env.CALENDLY_TOKEN }, signal: AbortSignal.timeout(9000) });
    if (r.status !== 429 && r.status < 500) break;
  }
  const body = await r.json();
  for (const m of body.collection) console.log(m.user.email);
  total += body.collection.length;
  token = body.pagination.next_page_token;
  if (!token) break;
}
console.log(total + " people");`);

/* A provider that waits when told to, so things can be done mid-run. */
const PY = ["calendly/__init__.py", "calendly/errors.py", "calendly/auth.py", "calendly/client.py", "calendly/connector.py", "tests/test_connector.py", "run_sync.py"]
  .map((p) => "### FILE: " + p + "\n```python\n" + (/client/.test(p) ? "import logging\nlogger = logging.getLogger()\nMAX_PAGES = 50\n# retry on 429, always with timeout=30\nRETRY = {429, 503}" : "OK = True") + "\n```").join("\n");
let delay = 300, badCode = false, asked = 0, python = false;
const stub = createServer((req, res) => {
  asked++;
  let b = ""; req.on("data", (c) => { b += c; });
  req.on("end", () => setTimeout(() => {
    const spec = b.includes("convert SaaS API");
    const text = spec ? JSON.stringify(SPEC) : python ? PY : badCode ? CODE.replace("let token =", "let let token =") : CODE;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: text }, finish_reason: "stop" }], usage: { prompt_tokens: 24902, completion_tokens: 900 } }));
  }, delay));
});
await new Promise((r) => stub.listen(0, "127.0.0.1", r));
const appPort = 30000 + Math.floor(Math.random() * 9000);
const app = spawn(process.execPath, ["server.mjs"], { cwd: ROOT, stdio: "ignore", env: { ...process.env, PORT: appPort, GEMINI_API_KEY: "stubstub", GROQ_API_KEY: "", GEMINI_BASE_URL: `http://127.0.0.1:${stub.address().port}/v1` } });

/* A proxy in front, able to cut a stream the way the host does. */
let cutNext = false, forgotten = false, posts = 0;
const proxy = createServer((req, res) => {
  if (forgotten && req.url === "/api/resume") { res.writeHead(410); return res.end("{}"); }
  const cut = cutNext && req.method === "POST"; if (cut) cutNext = false;
  if (req.method === "POST") posts++;
  const up = httpRequest({ port: appPort, host: "127.0.0.1", path: req.url, method: req.method, headers: req.headers }, (r) => {
    res.writeHead(r.statusCode, r.headers); r.pipe(res);
    if (cut) setTimeout(() => { r.unpipe(res); res.end(); up.destroy(); }, 500);
  });
  up.on("error", () => { if (!res.writableEnded) res.destroy(); });
  res.on("close", () => up.destroy());
  req.pipe(up);
});
await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${proxy.address().port}/`;
for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/providers")).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 50)); }

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) failed++; };
const browser = await pw[engine].launch();

async function open(theme = "light", viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ colorScheme: theme, viewport, acceptDownloads: true });
  const page = await ctx.newPage();
  page.problems = [];
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) page.problems.push(m.text()); });
  page.on("pageerror", (e) => page.problems.push(String(e)));
  page.on("requestfailed", (r) => { if (!/ABORTED|abort|cancel/i.test(r.failure()?.errorText ?? "")) page.problems.push(`${r.url()} ${r.failure()?.errorText}`); });
  await page.goto(base);
  return page;
}
const title = (p) => p.locator("h1").innerText();
// The sign-off card and the bar at the foot of the window carry the same buttons.
const btn = (p, name) => p.getByRole("button", { name }).first();
const start = async (p) => { await p.locator("input").first().fill(""); await btn(p, /Paste it instead/).click(); await p.locator("textarea").fill("GET /organization_memberships lists people. ".repeat(20)); await p.locator("input").first().fill("calendly"); await btn(p, "Read the documentation").click(); };
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const [theme, vp] of [["light"], ["dark"], ["light", { width: 390, height: 844 }], ["dark", { width: 390, height: 844 }]]) {
  const where = `${theme}${vp ? " phone" : ""}`, p = await open(theme, vp);
  const shot = async (n) => { check(await overflow(p) <= 0, `${where}: screen ${n} does not scroll sideways`); if (shots) await p.screenshot({ path: join(shots, `${where.replace(" ", "-")}-${n}.png`), fullPage: true }); };
  await shot(1);
  await start(p); await p.waitForFunction(() => /What the model found/.test(document.querySelector("h1").textContent)); await shot(2);
  await btn(p, /Confirm and choose/).click(); await p.getByRole("button", { name: /Node\.js 20/ }).click(); await shot(3);
  await btn(p, /Generate the integration/).click(); await p.waitForFunction(() => /is ready/.test(document.querySelector("h1").textContent)); await shot(4);
  check(p.problems.length === 0, `${where}: all four screens, nothing in the console ${p.problems.slice(0, 2).join(" | ")}`);
  if (theme === "light" && !vp) {
    const [d] = await Promise.all([p.waitForEvent("download"), btn(p, "Download the folder").click()]);
    const dir = mkdtempSync(join(tmpdir(), "zip-")), zip = join(dir, d.suggestedFilename());
    await d.saveAs(zip);
    execFileSync("unzip", ["-q", zip, "-d", dir]);
    const names = readdirSync(join(dir, "calendly-node"));
    check([".env", "START-HERE.md", "start.mjs", "verify.mjs", "run-sync.mjs", "src", "standin"].every((n) => names.includes(n)), `download: ${d.suggestedFilename()} unzips to calendly-node/`);
    const v = execFileSync("npm", ["run", "-s", "verify"], { cwd: join(dir, "calendly-node"), encoding: "utf8" });
    check(/PASSED/.test(v) && !/NOT PASSED/.test(v), "download: npm run verify passes on what the browser saved");
  }
  await p.context().close();
}

{ // empty, then a double click
  const p = await open();
  check(await btn(p, "Read the documentation").isDisabled(), "empty: the button cannot be pressed");
  posts = 0; delay = 900;
  await p.locator("input").first().fill("developer.calendly.com/api-docs");
  check(await btn(p, "Read the documentation").isEnabled(), "an address typed without https:// is accepted");
  await btn(p, /Paste it instead/).click(); await p.locator("textarea").fill("GET /x lists people. ".repeat(20));
  await btn(p, "Read the documentation").dblclick();
  await p.locator("textarea").focus(); await p.waitForTimeout(200);
  check(posts === 1, `double click: ${posts} request`);
  check(/^0:0\d$/.test(await p.locator(".elapsed").innerText()), "the wait shows elapsed time");
  await p.context().close();
}
{ // the line drops, and the run is still there
  const p = await open(); delay = 5000; cutNext = true; const before = asked;
  await start(p);
  await p.getByText("The connection dropped. Reconnecting").first().waitFor({ timeout: 8000 });
  await p.waitForFunction(() => /What the model found/.test(document.querySelector("h1").textContent), null, { timeout: 15000 });
  check(asked - before === 1, `dropped line: finishes by itself, with ${asked - before} request to the AI`);
  await p.context().close();
}
{ // the line drops, and the server that had the run is gone too
  const p = await open(); delay = 5000; cutNext = true; forgotten = true;
  await start(p);
  await p.getByText("The connection was lost before this finished").waitFor({ timeout: 8000 });
  check(await btn(p, "Read the documentation").isEnabled(), "cut stream: says so, and the button works again");
  forgotten = false; delay = 200; await btn(p, "Read the documentation").click();
  await p.waitForFunction(() => /What the model found/.test(document.querySelector("h1").textContent));
  check(true, "cut stream: pressing it again succeeds");
  await p.context().close();
}
{ // refresh and Back
  const p = await open(); delay = 200;
  await start(p); await p.waitForFunction(() => /What the model found/.test(document.querySelector("h1").textContent));
  const row = p.locator(".choice").filter({ hasText: "Meetings they booked" });
  await row.click(); check(await row.getAttribute("aria-pressed") === "false", "a source can be switched off");
  await p.reload();
  check(/What the model found/.test(await title(p)), "refresh on step 2 stays on step 2");
  check(await row.getAttribute("aria-pressed") === "false", "refresh keeps the choices");
  await btn(p, /Confirm and choose/).click(); await btn(p, /Node\.js 20/).click();
  await p.goBack(); check(/What the model found/.test(await title(p)), "Back goes to the previous step, not off the site");
  check(await row.getAttribute("aria-pressed") === "false", "Back keeps the choices");
  await p.goForward(); check(/Which language/.test(await title(p)), "Forward works");
  delay = 6000; await btn(p, /Generate the integration/).click(); await p.waitForTimeout(400);
  await p.reload(); await p.getByText("so that run was stopped").waitFor({ timeout: 4000 });
  check(await btn(p, /Generate the integration/).isEnabled(), "refresh mid-run says so and can be restarted");
  await btn(p, /Generate the integration/).click(); await p.waitForTimeout(300);
  check(/^Writing your/.test(await title(p)), "generating shows the result page filling in");
  await p.goBack(); delay = 100; await p.waitForTimeout(6500);
  check(/Which language/.test(await title(p)), "Back mid-run returns to the language and stays there when the old run would have finished");
  check(p.problems.length === 0, `no console errors in any of that ${p.problems.slice(0, 2).join(" | ")}`);
  await p.context().close();
}
{ // what is at fault is said where it is
  const p = await open();
  await p.locator("input").first().fill("http://127.0.0.1:9/nothing-here");
  await btn(p, "Read the documentation").click();
  await p.locator(".field[data-error] .err").waitFor({ timeout: 8000 });
  check(await btn(p, "Read the documentation").isEnabled(), "a bad address is reported beside the address, and can be tried again");
  check(p.problems.length === 0, `nothing in the console ${p.problems.slice(0, 2).join(" | ")}`);
  await p.context().close();
}
{ // the bar at the foot of the window, and a language that is not compiled here
  const p = await open(); delay = 100;
  await start(p); await p.waitForFunction(() => /What the model found/.test(document.querySelector("h1").textContent));
  check(await p.locator(".dock").isHidden(), "the bottom bar stays away while the card's own button is in view");
  await p.mouse.wheel(0, 1500); await p.locator(".dock").waitFor({ timeout: 3000 });
  await p.locator(".dock").getByRole("button", { name: /Confirm and choose/ }).click();
  check(/Which language/.test(await title(p)), "and carries the same button when it is not");
  python = true;
  await btn(p, /Python/).click(); await btn(p, /Generate the integration/).click();
  await p.waitForFunction(() => /is ready/.test(document.querySelector("h1").textContent));
  const said = await p.locator("main").innerText();
  check(/not compiled/.test(said) && /Seven safety checks passed/.test(said) && !/Eight safety checks passed/.test(said), "python: seven checks are claimed, not eight");
  check(/No stand-in run/.test(said), "python: says there is no practice run");
  if (shots) await p.screenshot({ path: join(shots, "python.png"), fullPage: true });
  python = false;
  await p.context().close();
}
{ // blocked code
  const p = await open(); badCode = true; delay = 100;
  await start(p); await p.waitForFunction(() => /What the model found/.test(document.querySelector("h1").textContent));
  await btn(p, /Confirm and choose/).click(); await btn(p, /Node\.js 20/).click(); await btn(p, /Generate the integration/).click();
  await p.waitForFunction(() => /did not pass its own checks/.test(document.querySelector("h1").textContent));
  check(await p.getByText("not fit to run").count() > 0 && await btn(p, "Build it again").isEnabled(), "blocked code is labelled as not fit to run");
  if (shots) await p.screenshot({ path: join(shots, "blocked.png"), fullPage: true });
  await p.context().close();
}
await browser.close(); proxy.closeAllConnections(); proxy.close(); stub.closeAllConnections(); stub.close(); app.kill();
console.log(failed ? `\n${failed} FAILED` : `\nall passed in ${engine}`);
process.exitCode = failed ? 1 : 0;
