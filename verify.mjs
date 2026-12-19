#!/usr/bin/env node
/**
 * Gate any generated connector, then prove it in the sandbox.
 *
 *   node verify.js                    # the shipped reference output
 *   node verify.js out/calendly-node  # a fresh generate.js run
 *
 * This is the promotion gate. It exits non-zero if the connector is not
 * eligible for a production credential, which is what makes "sandbox first"
 * enforceable rather than advisory — CI or a scheduler can depend on it.
 */
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join, relative, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

import * as gates from "./builder/gates.mjs";

const ROOT = dirname(fileURLToPath(import.meta.url));
const RULE = "─".repeat(74);
const CODE_EXT = new Set([".mjs", ".js", ".cjs", ".ts", ".go", ".py"]);

/** The newest generated connector, if the caller named none. */
function defaultTarget() {
  for (const base of [join(ROOT, "out"), join(ROOT, "generated")]) {
    if (!existsSync(base)) continue;
    const dirs = readdirSync(base)
      .map((n) => join(base, n))
      .filter((d) => statSync(d).isDirectory() &&
        (existsSync(join(d, "manifest.json")) || existsSync(join(d, "spec.json"))));
    if (dirs.length) return dirs.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  }
  return null;
}

/** Any file that looks like the connector's entry point, in any language. */
function findRunner(dir) {
  const names = ["run-sync.mjs", "run-sync.js", "run_sync.py", "cmd/sync/main.go"];
  for (const n of names) {
    const full = join(dir, n);
    if (existsSync(full)) return full;
  }
  return null;
}

function walk(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, acc);
    else if (CODE_EXT.has(extname(full))) acc.push(full);
  }
  return acc;
}

function main() {
  const target = process.argv[2] ? resolve(process.cwd(), process.argv[2]) : defaultTarget();
  if (!target || !existsSync(target)) {
    console.log(`not a directory: ${target ?? "(nothing generated yet)"}`);
    console.log("  generate one first:  node generate.mjs --vendor <name> --url <docs url>");
    return 2;
  }

  const manifestPath = join(target, "manifest.json");
  const specPath = join(target, "spec.json");
  let allowed = new Set(), writeExempt = new Set(), confidence = null, origin = "unknown";

  const hostsFrom = (obj) => {
    const hosts = new Set();
    for (const u of [obj.base_url, obj.auth?.token_url, obj.doc_url]) {
      if (u) { try { hosts.add(new URL(u).hostname); } catch { /* ignore */ } }
    }
    return hosts;
  };

  if (existsSync(manifestPath)) {
    const m = JSON.parse(readFileSync(manifestPath, "utf8"));
    allowed = hostsFrom(m);
    writeExempt = new Set(Object.keys(m.write_exempt_files ?? {}));
    confidence = m.confidence ?? null;
    origin = "manifest.json";
  } else if (existsSync(specPath)) {
    const s = JSON.parse(readFileSync(specPath, "utf8"));
    allowed = hostsFrom(s);
    confidence = s.confidence ?? null;
    origin = "spec.json";
  } else {
    console.log(`no manifest.json or spec.json in ${target} — cannot know the egress allowlist`);
    return 2;
  }

  const files = {};
  for (const full of walk(target)) files[relative(target, full)] = readFileSync(full, "utf8");
  if (!Object.keys(files).length) { console.log(`no source files found in ${target}`); return 2; }
  if (!writeExempt.size) {
    writeExempt = new Set(Object.keys(files).filter((p) => /auth|client/i.test(p)));
  }

  console.log(`\n${RULE}\n  VERIFY  ${target}\n${RULE}`);
  console.log(`  spec source     ${origin}`);
  console.log(`  confidence      ${confidence}`);
  const lines = Object.values(files).reduce((a, s) => a + s.split("\n").length, 0);
  console.log(`  files           ${Object.keys(files).length}  (${lines} lines)`);

  const cov = gates.coverage(files);
  console.log(`  analysis        ${cov.parse.length} parsed by Node, ${cov.text.length} by text rules`);
  if (cov.text.length) {
    console.log(`                  NOTE: ${cov.text.join(", ")} received textual rules only,`);
    console.log(`                        not the parser pass JavaScript files get.`);
  }
  console.log(`  allowlist       ${[...allowed].sort().join(", ")}`);

  console.log(`\n${RULE}\n  STATIC GATES\n${RULE}`);
  const findings = gates.check(files, { allowedHosts: allowed, readOnly: true, writeExempt });
  console.log("  " + gates.summarise(findings).split("\n").join("\n  "));
  const blockers = gates.blocking(findings);

  let sandboxOk = null, testsOk = null;
  // Discover the entry point rather than assuming a vendor.
  const runner = findRunner(target);
  if (runner) {
    console.log(`\n${RULE}\n  SANDBOX RUN\n${RULE}`);
    try {
      const out = execFileSync(process.execPath, [runner, "--sandbox"], { cwd: ROOT, encoding: "utf8" });
      sandboxOk = true;
      for (const line of out.split("\n")) {
        if (/seats |verdicts|api |NOTE|reclaimable/.test(line)) console.log("  " + line.trim());
      }
    } catch (e) {
      sandboxOk = false;
      console.log(`  sandbox exited ${e.status}`);
    }

    console.log(`\n${RULE}\n  ACCEPTANCE TESTS\n${RULE}`);
    try {
      // Node's --test rejects a bare directory here, so enumerate the files.
      const testFiles = existsSync(join(ROOT, "test"))
        ? readdirSync(join(ROOT, "test")).filter((f) => f.endsWith(".test.mjs")).map((f) => join("test", f))
        : [];
      const out = execFileSync(process.execPath, ["--test", ...testFiles],
        { cwd: ROOT, encoding: "utf8" });
      testsOk = true;
      for (const line of out.split("\n")) {
        if (/^# (tests|pass|fail)/.test(line)) console.log("  " + line.replace(/^# /, "").trim());
      }
    } catch (e) {
      testsOk = false;
      const out = String(e.stdout ?? "");
      for (const line of out.split("\n")) {
        if (/^(not ok|# (tests|pass|fail))/.test(line)) console.log("  " + line.trim());
      }
    }
  }

  console.log(`\n${RULE}\n  PROMOTION DECISION\n${RULE}`);
  const checks = [
    ["static gates: no blocking findings", blockers.length === 0],
    ["spec confidence >= 0.70", confidence !== null && confidence >= 0.7],
  ];
  if (sandboxOk !== null) checks.push(["sandbox run completed", sandboxOk]);
  if (testsOk !== null) checks.push(["acceptance tests green", testsOk]);
  for (const [name, ok] of checks) console.log(`  [${ok ? "x" : " "}] ${name}`);

  const ready = checks.every(([, ok]) => ok);
  console.log(`\n  → ${ready ? "ELIGIBLE FOR A PRODUCTION CREDENTIAL  (a human still approves)" : "BLOCKED"}`);
  console.log(`${RULE}\n`);
  return ready ? 0 : 1;
}

process.exitCode = main();
