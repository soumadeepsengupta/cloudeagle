/**
 * Stage 0 — document ingestion. No LLM.
 *
 * The cheapest accuracy win in the whole system: before asking a model to read
 * prose, look for a machine-readable contract. Ranked by trust:
 *
 *   1. OpenAPI / Swagger spec  -> typed, authoritative, zero hallucination risk
 *   2. llms.txt                -> curated page index, publisher-maintained
 *   3. Rendered HTML docs      -> last resort, needs an LLM to interpret
 *
 * Calendly publishes all three, which is why the generator never has to guess
 * an endpoint path or a field name for this vendor.
 */
import { readdirSync, readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const Trust = Object.freeze({ OPENAPI: "openapi", INDEX: "llms_txt", PROSE: "html" });

// Probed in order; first hit wins.
export const WELL_KNOWN = [
  "/openapi.json", "/openapi.yaml", "/.well-known/api-catalog",
  "/llms.txt", "/swagger.json", "/api-docs/openapi.json",
];

/** Read a bundled corpus from docs/<vendor>/. */
export function loadBundled(root, vendor) {
  const dir = join(root, "docs", vendor);
  if (!existsSync(dir)) {
    throw new Error(`no documentation bundled at ${dir}. Add .md files there first.`);
  }
  const names = readdirSync(dir).filter((f) => f.endsWith(".md")).sort();
  if (!names.length) throw new Error(`${dir} contains no .md files`);
  const text = names
    .map((n) => `\n\n===== DOCUMENT: ${n} =====\n\n${readFileSync(join(dir, n), "utf8")}`)
    .join("");
  return { text, names };
}

/** Flatten an OpenAPI paths object into endpoint records. No LLM involved. */
export function openapiEndpoints(spec) {
  const out = [];
  for (const [path, ops] of Object.entries(spec.paths ?? {})) {
    for (const [method, op] of Object.entries(ops)) {
      if (!["get", "post", "put", "patch", "delete"].includes(method.toLowerCase())) continue;
      out.push({
        path, method: method.toUpperCase(),
        operationId: op.operationId ?? null,
        summary: op.summary ?? (op.description ?? "").slice(0, 200),
        parameters: (op.parameters ?? []).map((p) => ({ name: p.name, in: p.in, required: Boolean(p.required) })),
        scopes: [...new Set((op.security ?? []).flatMap((req) => Object.values(req).flat()))].sort(),
      });
    }
  }
  return out;
}


/* ------------------------- fetching from a live URL ------------------------- */

const UA = "CloudEagle-IntegrationBuilder/0.1";

async function get(url, timeoutMs = 20_000) {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "text/plain, application/json, text/markdown, */*" },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "follow",
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

/**
 * Point the builder at any vendor's documentation.
 *
 * Probes the well-known machine-readable paths first, because a typed
 * contract removes the guesswork entirely; falls back to the page the user
 * gave us. Writes everything into docs/<vendor>/ so a later run is offline
 * and reproducible — the generator should not depend on a vendor's site
 * being up, and a spec built from a page that has since changed should be
 * re-derivable from exactly the bytes that produced it.
 *
 * Returns { written, trust, origin }.
 */
export async function fetchDocs(entryUrl, vendor, root) {
  const origin = new URL(entryUrl).origin;
  const dir = join(root, "docs", vendor);
  mkdirSync(dir, { recursive: true });

  const written = [];
  let trust = Trust.PROSE;

  for (const path of WELL_KNOWN) {
    const text = await get(origin + path);
    if (!text) continue;
    if (path.endsWith(".json")) {
      let spec;
      try { spec = JSON.parse(text); } catch { continue; }
      if (!spec.openapi && !spec.swagger) continue;
      writeFileSync(join(dir, "openapi.md"),
        `<!-- source: ${origin}${path} -->\n\n# OpenAPI contract\n\n\`\`\`json\n${text}\n\`\`\`\n`);
      written.push("openapi.md");
      trust = Trust.OPENAPI;
      break;
    }
    if (path.endsWith("llms.txt")) {
      writeFileSync(join(dir, "llms.md"), `<!-- source: ${origin}${path} -->\n\n${text}`);
      written.push("llms.md");
      trust = Trust.INDEX;
      break;
    }
  }

  // Always keep the human entry point: it carries auth guidance and the
  // conventions pages an OpenAPI file usually omits.
  const entry = await get(entryUrl);
  if (entry) {
    writeFileSync(join(dir, "entry.md"), `<!-- source: ${entryUrl} -->\n\n${entry}`);
    written.push("entry.md");
  }

  if (!written.length) {
    throw new Error(
      `could not read any documentation from ${entryUrl}. ` +
      `Save the pages as .md files under docs/${vendor}/ and re-run without --url.`);
  }
  return { written, trust, origin };
}
