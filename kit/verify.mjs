#!/usr/bin/env node
/**
 * npm run verify     (or: node verify.mjs)
 *
 * Decides whether this connector may be given a real key. Exits 0 only if it
 * may, so a scheduler or CI can depend on it. Never contacts the vendor.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as gates from "./standin/gates.mjs";
import { codeFiles, fingerprint } from "./standin/common.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const kit = JSON.parse(readFileSync(join(HERE, "standin", "kit.json"), "utf8"));
const RECORD = join(HERE, ".verified.json");
rmSync(RECORD, { force: true });              // an old pass never outlives a new check

let ok = true;
const line = (good, text, why) => {
  if (good === false) ok = false;
  console.log(`  ${good === null ? "[-]" : good ? "[x]" : "[ ]"} ${text}`);
  if (why) for (const l of String(why).trim().split("\n").slice(0, 6)) console.log(`        ${l}`);
};

console.log(`\n  Checking the ${kit.label} integration\n`);

/* 1. The eight rules, on the code as it is now. */
const files = codeFiles(HERE);
const found = gates.blocking(gates.check(files, {
  allowedHosts: new Set(kit.hosts), readOnly: true,
  writeExempt: new Set(Object.keys(files).filter((p) => /auth|client/i.test(p))),
}));
line(Object.keys(files).length > 0 && !found.length, "Safety rules: nothing unsafe in the code",
  found.map((f) => `${f.file}${f.line ? `:${f.line}` : ""} ${f.message}`).join("\n"));
line(existsSync(join(HERE, kit.entry)), "The connector is complete enough to run",
  existsSync(join(HERE, kit.entry)) ? "" : `${kit.entry} is missing`);

const tail = (r) => `${r.stderr || ""}\n${r.stdout || ""}`.trim().split("\n").filter(Boolean).slice(-4).join("\n");

if (kit.language === "node" && ok) {
  /* 2. A practice run, then the same run with things going wrong. */
  const tmp = mkdtempSync(join(tmpdir(), "verify-"));
  const practise = (env) => {
    const report = join(tmp, `${Math.random().toString(36).slice(2)}.json`);
    const r = spawnSync(process.execPath, ["start.mjs"], {
      cwd: HERE, encoding: "utf8", timeout: 120_000,
      env: { ...process.env, ...env, RUN_MODE: "sandbox", STANDIN_REPORT: report },
    });
    let seen = { calls: [], blocked: [] };
    try { seen = JSON.parse(readFileSync(report, "utf8")); } catch { /* it died before finishing */ }
    return { r, seen, answered: seen.calls.filter((c) => c.status === 200).length };
  };
  // "It ran" is not "it is right". The first live connector passed while leaving
  // out everyone without recent activity, which is who it exists to find.
  const spec = JSON.parse(readFileSync(join(HERE, "standin", "spec.json"), "utf8"));
  const rows = JSON.parse(readFileSync(join(HERE, "standin", "rows.json"), "utf8"));
  const listing = spec.endpoints.find((e) => e.purpose === "users");
  const names = (listing ? rows[listing.name] ?? [] : []).map((p) =>
    [p, p.user, p.member, p.person].filter(Boolean).flatMap((x) => [x.email, x.name, x.login, x.id, x.uri]).filter((x) => typeof x === "string"));
  const escape = (s) => s.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");
  const missing = (out) => names.filter((ids) => !ids.some((id) => new RegExp(`(?<![\\w-])${escape(id)}(?![\\w-])`).test(out)));
  const everyone = (run, when) => {
    const lost = missing(run.r.stdout);
    line(!lost.length, `${when}: all ${names.length} people were reported`,
      lost.length ? `${lost.length} of ${names.length} left out: ${lost.map((ids) => ids[0]).join(", ")}` : "");
  };
  const plain = practise({ STANDIN_TROUBLE: "" });
  line(plain.r.status === 0 && plain.answered > 0 && !plain.seen.blocked.length,
    `Practice run: ${plain.seen.calls.length} requests to the stand-in, none to ${kit.label}`,
    plain.r.status !== 0 ? tail(plain.r)
      : plain.seen.blocked.length ? `it tried to contact ${plain.seen.blocked.join(", ")}`
      : plain.answered ? "" : "it finished without asking the stand-in for anything");
  if (ok) everyone(plain, "Practice run");
  if (ok) {
    const rough = practise({ STANDIN_TROUBLE: "429,500", STANDIN_PLAN: "a lower plan" });
    line(rough.r.status === 0 && rough.answered > 0,
      "Bad day: told to slow down, then a vendor error, then a feature refused. It recovered",
      rough.r.status === 0 ? "" : tail(rough.r));
    if (ok) everyone(rough, "Bad day");
    const refused = practise({ STANDIN_TROUBLE: "", STANDIN_REFUSE: "1" });
    line(refused.r.status === 1, "Refused key: it stopped and asked for a person",
      refused.r.status === 1 ? "" : `it ended with code ${refused.r.status} instead of 1\n${tail(refused.r)}`);
  }
  rmSync(tmp, { recursive: true, force: true });
} else if (kit.language !== "node") {
  /* Python and Go: does it compile. There is no stand-in for these. */
  const tools = kit.language === "python" ? ["python3", "python", "py"] : ["go"];
  const tool = tools.find((t) => spawnSync(t, [t === "go" ? "version" : "--version"]).status === 0);
  if (!tool) line(false, `${kit.language === "go" ? "Go" : "Python"} is not installed here, so the code could not be compiled`);
  else {
    const r = kit.language === "python"
      ? spawnSync(tool, ["-c", "import ast,sys\nfor p in sys.argv[1:]: ast.parse(open(p,encoding='utf-8').read(),p)", ...Object.keys(files)], { cwd: HERE, encoding: "utf8" })
      : spawnSync(tool, ["vet", "./..."], { cwd: HERE, encoding: "utf8" });
    line(r.status === 0, "The code compiles", r.status ? tail(r) : "");
  }
  line(null, `No practice run: the stand-in only works for Node.js. Try this on a test account first`);
}

/* 3. The tests the model wrote for itself. Reported, never decisive: it is
      marking its own homework, and a wrong test should not block right code. */
const own = kit.language === "node" && existsSync(join(HERE, "test"))
  ? readdirSync(join(HERE, "test")).filter((f) => f.endsWith(".test.mjs")).map((f) => join("test", f)) : [];
if (own.length) {
  let out = "";
  try { out = execFileSync(process.execPath, ["--test", "--test-reporter=tap", ...own], { cwd: HERE, encoding: "utf8", timeout: 120_000, stdio: ["ignore", "pipe", "ignore"] }); }
  catch (e) { out = String(e.stdout ?? ""); }
  const n = (k) => Number(new RegExp(`^# ${k} (\\d+)`, "m").exec(out)?.[1] ?? 0);
  line(null, `For information: ${n("pass")} of ${n("tests")} of its own tests pass`);
}

if (ok && kit.language === "node") {
  writeFileSync(RECORD, JSON.stringify({ fingerprint: fingerprint(HERE), at: new Date().toISOString() }, null, 2));
}
console.log(ok
  ? kit.language === "node"
    ? "\n  PASSED. This exact code may now be given a real key.\n"
    : "\n  The code is sound as far as it can be checked here. It has not been run.\n"
  : "\n  NOT PASSED. Do not give this a real key. Generate it again.\n");
process.exitCode = ok ? 0 : 1;
