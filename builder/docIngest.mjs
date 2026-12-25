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
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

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
const MAX_FILE_BYTES = 6 * 1024 * 1024;
const PAGE_TIMEOUT_MS = 20_000;
const PROBE_TIMEOUT_MS = 8_000;
// Enough for sign-in, limits, paging and the people and usage endpoints, and
// still one prompt that a free tier's per-minute allowance will take.
const MAX_INDEX_PAGES = 14;
const MAX_INDEX_CHARS = 240_000;

/**
 * The documentation could not be read, and which of the ordinary reasons it
 * was. `kind` is what the interface explains; the message is the detail.
 */
export class DocError extends Error {
  constructor(kind, message) { super(message); this.name = "DocError"; this.kind = kind; }
}

const PRIVATE = [/^0\./, /^10\./, /^127\./, /^169\.254\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./,
                 /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^::1?$/, /^f[cd]/i, /^fe80/i, /^::ffff:/i];

/**
 * On a public deployment this server fetches whatever address a stranger types,
 * so it must not be usable to reach the inside of the host it runs on. Run on
 * your own machine, an internal documentation site is a fair thing to read.
 */
async function assertPublic(url) {
  if (!process.env.VERCEL) return;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  let ips = [host];
  if (!isIP(host)) {
    try { ips = (await lookup(host, { all: true })).map((a) => a.address); }
    catch { throw new DocError("unreachable", `${host} does not exist`); }
  }
  if (host === "localhost" || ips.some((ip) => PRIVATE.some((re) => re.test(ip)))) {
    throw new DocError("private", `${host} is not a public address`);
  }
}

/** Read a body without letting one enormous file take the process with it. */
async function readCapped(res) {
  const chunks = [];
  let size = 0;
  for await (const c of res.body ?? []) {
    size += c.length;
    if (size > MAX_FILE_BYTES) throw new DocError("too_big", "that page is over 6 MB");
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** GET a page, following redirects by hand so each hop is checked. */
async function getPage(address, timeoutMs, signal) {
  let url = new URL(address);
  const signals = [AbortSignal.timeout(timeoutMs)];
  if (signal) signals.push(signal);
  try {
    for (let hop = 0; hop < 6; hop++) {
      await assertPublic(url);
      const res = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "text/markdown, text/plain, application/json, text/html;q=0.8, */*;q=0.5" },
        signal: AbortSignal.any(signals), redirect: "manual",
      });
      const to = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && to) {
        await res.body?.cancel();
        url = new URL(to, url);
        if (!/^https?:$/.test(url.protocol)) throw new DocError("unreachable", "it redirects somewhere that is not a web page");
        continue;
      }
      if (res.status === 401 || res.status === 403) throw new DocError("login", `${url.host} answered ${res.status}`);
      if (res.status === 404 || res.status === 410) throw new DocError("not_found", `${url.host} answered ${res.status}`);
      if (!res.ok) throw new DocError("unreachable", `${url.host} answered ${res.status}`);
      return { text: await readCapped(res), url: url.href };
    }
    throw new DocError("unreachable", "it redirects in a loop");
  } catch (e) {
    if (e instanceof DocError) throw e;
    if (e.name === "TimeoutError") throw new DocError("timeout", `${url.host} did not answer in ${timeoutMs / 1000}s`);
    throw new DocError("unreachable", `could not connect to ${url.host}` + (e.cause?.code ? ` (${e.cause.code})` : ""));
  }
}

const isHtml = (t) => /^\s*(?:<!--[\s\S]*?-->\s*)*<(?:!doctype html|html|head|body)\b/i.test(t.slice(0, 2000));

/** The words on a page, without the machinery. Scripts alone can outweigh a reference ten to one. */
export function htmlToText(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|svg|noscript|template|head)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/pre|\/section|\/table)\b[^>]*>/gi, "\n")
    .replace(/<h([1-6])\b[^>]*>/gi, (_, n) => "\n" + "#".repeat(Number(n)) + " ")
    .replace(/<\/t[dh]\s*>/gi, " | ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** A login page answers 200 like any other, so it has to be recognised by what is on it. */
function looksLikeLogin(html, finalUrl) {
  if (/\/(?:login|log-in|signin|sign-in|sso|oauth\/authorize)\b/i.test(new URL(finalUrl).pathname)) return true;
  return /<input[^>]+type=["']?password/i.test(html) && htmlToText(html).length < 3000;
}

/**
 * What a licence integration has to know, and how many pages of an index to
 * spend on each. A single ranking filled every slot with whichever topic had
 * the most pages and left out the one that mattered.
 */
const TOPICS = [
  [/rate.?limit|request.?limit|throttl/, 1],
  [/paginat|conventions/, 2],
  [/current.user|who.?am.?i|get.self\b|token.info/, 1],
  // Before the general sign-in pages: missing this one locks a customer out.
  [/token.rotat|rotat\w*.token|single.use.(?:refresh.)?token/, 1],
  [/personal.access.token|refresh.token|api.?keys?\b|authenticat|authoriz/, 3],
  [/\b(?:organi[sz]ation|workspace|team|account|group)?.?(?:users?|members?|memberships?|people|seats?)\b/, 3],
  [/activity|audit|usage|last.?(?:seen|active)|sign.?ins?|(?:scheduled|meeting)?.?events\b|sessions?\b/, 3],
];
const IRRELEVANT =
  /creat|delet|remov|updat|revok|invit|webhook|embed|\bmcp\b|changelog|release.notes|migrat|billing|\bsdk|\bssh|two.factor|2fa|sudo|signature|deploy.keys?|availab|holiday|busy|limits?.*meeting|meeting.limits|locations?\b|no.show|contact|introspect|authori[sz]e\b|authorization.code/;

/** Which pages of an index matter for "who has a seat, and do they use it". */
export function pickPages(index, entryUrl, limit = MAX_INDEX_PAGES) {
  const entry = new URL(entryUrl);
  const seen = new Set(), pages = [];
  for (const m of index.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)) {
    let url;
    try { url = new URL(m[2], entry.origin); } catch { continue; }
    // Same site only: an index is a stranger's text and does not get to choose
    // which other hosts this server talks to.
    if (url.origin !== entry.origin || seen.has(url.pathname + url.search)) continue;
    if (/\.(?:png|jpe?g|svg|gif|pdf|zip|ya?ml|json|txt)$/i.test(url.pathname)) continue;
    seen.add(url.pathname + url.search);
    // The title and the page's own name. The folders above it are shared by
    // every page in the section and say nothing about this one.
    const own = `${m[1]} ${url.pathname.replace(/\.md$/, "").split("/").pop()}`.toLowerCase();
    if (IRRELEVANT.test(own)) continue;
    let score = 0;
    if (/\b(?:list|get)\b|rest.api|\bapi\b/.test(own)) score += 2;
    if (/organi[sz]ation|workspace|log|current/.test(own)) score += 2;
    if (/\/(?:api|rest|reference|api-docs)\b/.test(url.pathname)) score += 2;
    pages.push({ url: url.href, own, score });
  }
  const chosen = new Set();
  for (const [re, n] of TOPICS) {
    pages.filter((p) => re.test(p.own) && !chosen.has(p.url))
      .sort((x, y) => y.score - x.score).slice(0, n).forEach((p) => chosen.add(p.url));
  }
  return [...chosen].slice(0, limit);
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
 * An llms.txt is a table of contents, not documentation. Handing the model
 * only the index left it to fill in rate limits and field names from memory,
 * which is the failure this whole design is meant to prevent, so the pages
 * that matter are fetched too.
 *
 * Returns { written, trust, origin, entryProblem }.
 */
export async function fetchDocs(entryUrl, vendor, root, { signal = null } = {}) {
  let entryAt;
  try { entryAt = new URL(entryUrl); } catch { throw new DocError("bad_url", "that is not a web address"); }
  if (!/^https?:$/.test(entryAt.protocol)) throw new DocError("bad_url", "the address has to start with https://");
  const origin = entryAt.origin;

  // All at once: tried one after another, a site that hangs used up two
  // minutes on guesses before the page the person actually gave was opened.
  const quiet = (p) => p.catch((e) => ({ error: e }));
  const [entry, ...probes] = await Promise.all([
    quiet(getPage(entryUrl, PAGE_TIMEOUT_MS, signal)),
    ...WELL_KNOWN.map((path) => quiet(getPage(origin + path, PROBE_TIMEOUT_MS, signal))),
  ]);
  if (entry.error?.kind === "private") throw entry.error;

  const files = {};
  let trust = Trust.PROSE, index = null;
  for (const [i, path] of WELL_KNOWN.entries()) {
    const text = probes[i].text;
    // Plenty of sites answer 200 with their home page for any path at all.
    if (!text || isHtml(text)) continue;
    if (/\.(json|ya?ml)$/.test(path)) {
      const json = path.endsWith(".json");
      if (json) {
        let spec;
        try { spec = JSON.parse(text); } catch { continue; }
        if (!spec.openapi && !spec.swagger) continue;
      } else if (!/^(?:openapi|swagger)\s*:/m.test(text)) continue;
      files["openapi.md"] = `<!-- source: ${origin}${path} -->\n\n# OpenAPI contract\n\n\`\`\`${json ? "json" : "yaml"}\n${text}\n\`\`\`\n`;
      trust = Trust.OPENAPI;
      break;
    }
    if (path.endsWith("llms.txt")) {
      index = text;
      files["llms.md"] = `<!-- source: ${origin}${path} -->\n\n${text}`;
      trust = Trust.INDEX;
      break;
    }
  }

  // Always keep the human entry point: it carries auth guidance and the
  // conventions pages an OpenAPI file usually omits.
  let problem = entry.error ?? null;
  if (entry.text) {
    let body = entry.text;
    if (isHtml(body)) {
      if (looksLikeLogin(body, entry.url)) problem = new DocError("login", `${entryAt.host} shows a login page`);
      else {
        // Many documentation sites serve the same page as clean text beside it.
        const md = await quiet(getPage(origin + entryAt.pathname.replace(/\/$/, "") + ".md", PROBE_TIMEOUT_MS, signal));
        body = md.text && !isHtml(md.text) ? md.text : htmlToText(body);
        if (body.length < 200) problem = new DocError("empty", "the page is assembled in the browser and holds no text of its own");
      }
    }
    if (!problem) files["entry.md"] = `<!-- source: ${entryUrl} -->\n\n${body}`;
  }

  if (index) {
    const pages = await Promise.all(pickPages(index, entryUrl).filter((u) => u !== entry.url)
      .map(async (u) => ({ u, ...(await quiet(getPage(u, PROBE_TIMEOUT_MS + 4000, signal))) })));
    let total = 0;
    for (const p of pages) {
      if (!p.text) continue;
      const text = isHtml(p.text) ? htmlToText(p.text) : p.text;
      if (text.length < 200 || total + text.length > MAX_INDEX_CHARS) continue;
      total += text.length;
      const at = new URL(p.u);
      const stem = (at.pathname + at.search).replace(/\.md$/, "").split(/[/?=&]/).filter(Boolean).slice(-2).join("-")
        .replace(/[^\w.-]/g, "_").slice(0, 80) || "page";
      let name = `${stem}.md`;
      for (let n = 2; files[name]; n++) name = `${stem}-${n}.md`;
      files[name] = `<!-- source: ${p.u} -->\n\n${text}`;
    }
  }

  // An index with none of its pages is a list of titles. Saying "read" of that
  // would be the confident, incomplete reading this system exists to refuse.
  const names = Object.keys(files);
  if (!names.length || (names.length === 1 && names[0] === "llms.md" && problem)) {
    throw problem ?? new DocError("empty", `there was nothing to read at ${entryUrl}`);
  }

  const dir = join(root, "docs", vendor);
  mkdirSync(dir, { recursive: true });
  for (const n of names) writeFileSync(join(dir, n), files[n]);
  return { written: names, trust, origin, entryProblem: problem?.message ?? null };
}
