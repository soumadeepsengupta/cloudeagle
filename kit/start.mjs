#!/usr/bin/env node
/**
 * npm start
 *
 * Reads RUN_MODE from .env. "sandbox" runs the connector against the stand-in
 * in this folder. "production" runs it against the real account, and only if
 * `npm run verify` has passed on exactly the code that is here now.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fingerprint, loadEnv } from "./standin/common.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
process.chdir(HERE);
loadEnv(join(HERE, ".env"));
const kit = JSON.parse(readFileSync(join(HERE, "standin", "kit.json"), "utf8"));
const mode = (process.env.RUN_MODE || "sandbox").trim().toLowerCase();

const stop = (...lines) => { console.error("\n  " + lines.join("\n  ") + "\n"); process.exit(1); };

if (mode === "sandbox") {
  for (const [k, v] of Object.entries(kit.placeholders)) if (!process.env[k]?.trim()) process.env[k] = v;
  if (!process.env.STANDIN_REPORT) console.log(`\n  Practice run. The people below are made up and ${kit.label} is not contacted.\n`);
  await import("./standin/install.mjs");
} else if (mode === "production") {
  let proof = null;
  try { proof = JSON.parse(readFileSync(join(HERE, ".verified.json"), "utf8")); } catch { /* never verified */ }
  if (!proof) stop("Not run: this code has not been checked yet.", "Run   npm run verify   first, then try again.");
  if (proof.fingerprint !== fingerprint(HERE)) {
    stop("Not run: the code has changed since it was checked.", "Run   npm run verify   again, then try again.");
  }
  const blank = kit.required.filter((k) => !process.env[k]?.trim());
  if (blank.length) stop(`Not run: ${blank.join(" and ")} ${blank.length > 1 ? "are" : "is"} empty in the .env file.`);
  console.log(`\n  Real run against ${kit.label}. It only reads; it cannot change anything there.\n`);
} else stop(`RUN_MODE is "${mode}" in .env. It has to be sandbox or production.`);

const entry = join(HERE, kit.entry);
if (!existsSync(entry)) stop(`${kit.entry} is missing from this folder. Generate the integration again.`);
process.argv[1] = entry;                 // so "am I the main module" checks hold
await import(pathToFileURL(entry).href);
