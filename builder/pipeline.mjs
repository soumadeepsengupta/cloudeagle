/**
 * The generation pipeline.
 *
 *   docs -> spec -> [human gate] -> code -> static gates -> sandbox -> [human gate] -> prod
 *
 * The two human gates are not UX decoration. They are the reason this is
 * sellable to a security team: a customer approves a *spec* (readable) and a
 * *sandbox result* (evidence), never raw generated code they will not read.
 */
import { PROVIDERS, Stage, chain, fits, keysFor, pick, availableProviders, requestLimitFor } from "./models.mjs";
import { RETRYABLE, backoffMs, chooseModel, isBadKey, isModelMissing, isQuotaExhausted, isTooLarge, listModels, parseTokenLimit, sleep } from "./resilience.mjs";

/**
 * Request-size limits a provider told us about at runtime, by provider name.
 *
 * A free tier does not advertise its per-minute cap anywhere readable in
 * advance, but it names the number when it refuses. Remembering it stops the
 * rest of the run sending that provider payloads it cannot take.
 */
const LEARNED_LIMITS = new Map();

/**
 * Attempts per provider before failing over.
 *
 * Read per call, not at module load: a constant captured at import time cannot
 * be configured by anything that sets the variable afterwards, which makes it
 * both untestable and unsettable from a .env the server loads later.
 */
const maxAttempts = () => {
  const n = Number(process.env.AI_MAX_ATTEMPTS);
  return Number.isFinite(n) && n >= 0 ? n : 3;
};

export const SPEC_EXTRACT_SYSTEM = `You convert SaaS API documentation into a strict JSON IntegrationSpec.

Rules:
1. Extract only what the documentation states. Never infer an endpoint path,
   field name, or parameter that does not appear in the source.
2. If something is not stated, add it to \`open_questions\`. An honest unknown is
   worth more than a plausible guess, because a guess ships silently.
3. Prefer an OpenAPI contract over prose when both are present and disagree.
4. Record vendor conventions that would trip up a naive client in
   \`conventions\` - resource identifiers that are URIs rather than IDs,
   single-use refresh tokens, plan-gated endpoints, non-obvious filter
   semantics.
5. Classify every endpoint's \`purpose\` as one of: users, usage, metadata.
6. \`confidence\` is REQUIRED and must be a bare JSON number between 0 and 1
   (0.93, not "93%", not "high"). It reflects how completely the docs
   specified the integration; below 0.7 the UI requires manual review.
   Omitting it does not pass the review - it stops the build.
7. A human reads this spec before any code is written, so write for them:
   give every endpoint a short \`description\` (what it is, in a licence
   manager's words, e.g. "People who hold a seat") and a one-sentence
   \`summary\` of what it returns. Each one must be specific to that endpoint;
   never repeat the same sentence across two of them.
8. Where the documentation states a fact you relied on, record where it came
   from in \`source\` as the doc path or heading - on each endpoint, on
   \`auth\` (and \`auth.rotation_source\` when tokens rotate), and on
   \`rate_limit\`. Omit \`source\` rather than inventing a path.

Return a single JSON object and nothing else.`;

export class BuildRun {
  constructor(vendor) { this.vendor = vendor; this.results = []; }
  add(r) {
    this.results.push(r);
    return r;
  }
  get ok() { return this.results.every((r) => r.ok); }
  /**
   * Token usage per provider. Cost is zero on the free tiers, so what matters
   * operationally is quota burn — that is what runs out and stalls a customer
   * mid-generation.
   */
  usage() {
    const byProvider = {};
    for (const r of this.results) {
      const key = r.model?.includes("/") ? r.model.split("/")[0] : (r.model ?? "unknown");
      byProvider[key] ??= { calls: 0, tokensIn: 0, tokensOut: 0 };
      byProvider[key].calls += 1;
      byProvider[key].tokensIn += r.tokensIn ?? 0;
      byProvider[key].tokensOut += r.tokensOut ?? 0;
    }
    return {
      byProvider,
      tokensIn: this.results.reduce((a, r) => a + (r.tokensIn ?? 0), 0),
      tokensOut: this.results.reduce((a, r) => a + (r.tokensOut ?? 0), 0),
      usd: 0,
    };
  }
}

export const stageResult = (stage, ok, detail = "", tokensIn = 0, tokensOut = 0, seconds = 0, model = "") =>
  ({ stage, ok, detail, tokensIn, tokensOut, seconds, model });

/**
 * One OpenAI-compatible client over the whole free-tier provider chain,
 * on native fetch. No SDK dependency.
 *
 * Failover is the point. Free tiers rate-limit, and a generation that dies
 * half way through because Gemini hit a per-minute cap is worse than one that
 * quietly finishes on Groq. On a 429 or a 5xx we move to the next provider;
 * the run record says which provider produced each stage, so the output is
 * never anonymous.
 *
 * The spec stage additionally refuses any provider that cannot hold the whole
 * documentation set, rather than truncating it. A spec built from truncated
 * docs is confidently wrong, which is the failure this system exists to stop.
 */
export class Client {
  constructor({ dryRun = false, preferred = null } = {}) {
    this.preferred = preferred;
    this.chain = chain(preferred).filter((p) => availableProviders().includes(p));
    this.dryRun = dryRun || this.chain.length === 0;
  }

  async complete(stage, system, user, docContext = "", { trimmed = false } = {}) {
    if (this.dryRun) return { text: "", tokensIn: 0, tokensOut: 0, model: "dry-run (no provider key set)" };

    const docTokens = Math.round(docContext.length / 4);
    const errors = [];
    let sizeRefusals = 0, attempted = 0;

    for (const name of this.chain) {
      attempted++;
      const choice = pick(stage, name);

      // A per-request cap is not the context window. A free tier often serves
      // a 131k-context model behind an 8k-per-minute cap, and the cap is what
      // actually refuses the call — so check it before spending the request.
      const promptTokens = Math.round(
        (system.length + user.length + docContext.length) / 4);
      const limit = LEARNED_LIMITS.get(name) ?? requestLimitFor(name);
      if (limit && promptTokens > limit) {
        errors.push(`${name}: this request is ~${promptTokens.toLocaleString()} tokens but ` +
                    `this key accepts ${limit.toLocaleString()} per request`);
        sizeRefusals++;
        continue;
      }

      if (choice.needsFullDocs && docContext && !fits(name, docTokens)) {
        errors.push(`${name}: doc needs ~${docTokens.toLocaleString()} tokens, window is ${choice.provider.contextTokens.toLocaleString()}`);
        continue;
      }
      const messages = [{ role: "system", content: system }];
      if (docContext) messages.push({ role: "system", content: docContext });
      messages.push({ role: "user", content: user });

      // Per provider: retry what is transient, re-point what is merely renamed,
      // and only then give up on this provider and try the next.
      let res = null, model = choice.model, gaveUp = false;

      // Several keys for one provider are tried before the chain drops to the
      // next provider: a second key of the same model is a far better answer
      // to a spent quota than a weaker model elsewhere.
      const keys = keysFor(name);
      let keyIndex = 0;
      const nextKey = (why) => {
        if (keyIndex + 1 >= keys.length) return false;
        keyIndex++;
        errors.push(`${name}: key ${keyIndex} ${why}, trying key ${keyIndex + 1} of ${keys.length}`);
        console.warn(`[pipeline] ${name}: key ${keyIndex} ${why}; switching to key ${keyIndex + 1}`);
        return true;
      };

      const attempts = maxAttempts();
      for (let attempt = 0; attempt <= attempts && !gaveUp; attempt++) {
        try {
          res = await fetch(`${choice.provider.baseUrl}/chat/completions`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${keys[keyIndex]}`,
            },
            body: JSON.stringify({
              model, max_tokens: choice.maxTokens,
              temperature: choice.temperature, messages,
            }),
            signal: AbortSignal.timeout(300_000),
          });
        } catch (e) {
          errors.push(`${choice.provider.name}/${model}: ${e.message}`);
          res = null;
          break;
        }

        if (res.ok) break;

        const body = (await res.text()).slice(0, 300);

        // A renamed or retired model. Ask the provider what it serves now
        // rather than making the user edit a config to follow a vendor.
        if (isModelMissing(res.status, body)) {
          try {
            const available = await listModels(choice.provider.baseUrl, keys[keyIndex]);
            const replacement = chooseModel(available, model);
            if (replacement && replacement !== model) {
              console.warn(`[pipeline] ${choice.provider.name}: ${model} is gone, using ${replacement}`);
              errors.push(`${choice.provider.name}: ${model} no longer exists, substituted ${replacement}`);
              model = replacement;
              continue;                     // retry immediately with the new ID
            }
            errors.push(
              `${choice.provider.name}: ${model} is gone, and none of the ` +
              `${available.length} model(s) this key serves are chat-capable ` +
              `(they are speech, guard or embedding models). ` +
              "Run `npm run doctor` to see the full list.");
          } catch (e) {
            errors.push(`${choice.provider.name}: ${model} is gone and listing models failed (${e.message})`);
          }
          gaveUp = true;
          break;
        }

        // The provider refused the SIZE. Retrying unchanged can never work, so
        // record what it will take and move on.
        if (isTooLarge(res.status, body)) {
          const named = parseTokenLimit(body);
          if (named) LEARNED_LIMITS.set(name, named);
          errors.push(`${choice.provider.name}: refused a ~${Math.round((system.length + user.length + docContext.length) / 4).toLocaleString()}-token request` +
                      (named ? `; it accepts ${named.toLocaleString()}` : ""));
          sizeRefusals++;
          gaveUp = true;
          break;
        }

        // A spent quota will not clear by waiting a few seconds, so it skips
        // the retry budget entirely and is reported as the distinct thing it is.
        if (isQuotaExhausted(res.status, body)) {
          // A fresh key has its own allowance, so this is not a retry of the
          // same request -- it costs nothing from the attempt budget.
          if (nextKey("is out of quota")) { attempt--; continue; }
          errors.push(`${choice.provider.name}: quota exhausted for ` +
                      (keys.length > 1 ? `all ${keys.length} keys` : "this key") +
                      " — wait for the window to reset or use another provider");
          gaveUp = true;
          break;
        }

        // A key the provider rejects outright. Same remedy as a spent quota.
        if (isBadKey(res.status, body)) {
          if (nextKey("was rejected")) { attempt--; continue; }
          errors.push(`${choice.provider.name}: ${res.status} — ` +
                      (keys.length > 1 ? `none of the ${keys.length} keys were accepted` : "the key was not accepted") +
                      ". Check it with `npm run doctor`.");
          gaveUp = true;
          break;
        }

        // Transient: the same request is likely to work shortly. Overloaded
        // primaries are the common case and they clear in seconds.
        if (RETRYABLE.has(res.status) && attempt < attempts) {
          const wait = backoffMs(attempt, res.headers.get("retry-after"));
          console.warn(`[pipeline] ${choice.provider.name} returned ${res.status}; ` +
                       `retrying in ${Math.round(wait / 1000)}s ` +
                       `(attempt ${attempt + 1} of ${attempts})`);
          await sleep(wait);
          continue;
        }

        errors.push(`${choice.provider.name}/${model}: ${res.status} ${body}`);
        gaveUp = true;
      }

      if (!res || !res.ok) {
        console.warn(`[pipeline] ${choice.provider.name} unavailable, failing over`);
        continue;
      }

      const data = await res.json();
      const top = data.choices?.[0] ?? {};
      const msg = top.message ?? {};
      // Reasoning models on OpenAI-compatible endpoints sometimes return their
      // working in reasoning_content and leave content empty or thin. Treating
      // that as "nothing parseable" sends the user to debug the wrong thing.
      const text = msg.content ?? "";
      const reasoning = msg.reasoning_content ?? msg.reasoning ?? "";
      if (!text.trim() && reasoning.trim()) {
        errors.push(`${choice.label}: the model returned only reasoning ` +
                    `(${reasoning.length} chars) and no answer`);
        console.warn(`[pipeline] ${choice.label}: reasoning only, failing over`);
        continue;
      }
      // finish_reason was previously ignored, which made a truncated reply
      // indistinguishable from a badly formatted one: both surfaced as
      // "nothing parseable". A reasoning model spends output tokens on
      // thinking before it writes a line of code, so hitting the cap is the
      // most likely way codegen fails -- and the fix for it (raise the cap)
      // is nothing like the fix for bad formatting.
      const finish = top.finish_reason ?? top.finishReason ?? null;
      const truncated = finish === "length" || finish === "MAX_TOKENS";
      if (truncated || !text.trim()) {
        const why = truncated
          ? `the reply hit the ${choice.maxTokens.toLocaleString()}-token output cap and was cut off`
          : "the reply came back empty";
        errors.push(`${choice.label}: ${why}`);
        console.warn(`[pipeline] ${choice.label}: ${why}, failing over`);
        continue;
      }
      return {
        text,
        trimmedDocs: trimmed ? (this.lastTrim ?? true) : null,
        tokensIn: data.usage?.prompt_tokens ?? 0,
        tokensOut: data.usage?.completion_tokens ?? 0,
        finish,
        model: choice.label,
      };
    }
    // Every provider refused purely on size, and there is documentation to
    // trim. Sending the whole reference in one prompt is the preferred path,
    // not a requirement: a smaller excerpt read by a model that will actually
    // accept it beats no integration at all. The caller is told, so the
    // review screen can say the reading was partial.
    const budgets = this.chain
      .map((n) => LEARNED_LIMITS.get(n) ?? requestLimitFor(n))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (sizeRefusals === attempted && attempted > 0 && docContext && !trimmed && budgets.length) {
      const budget = Math.max(...budgets);
      const overhead = Math.round((system.length + user.length) / 4) + 600;
      const room = Math.max(1000, budget - overhead);
      const trimmedDocs = docContext.slice(0, room * 4);
      console.warn(`[pipeline] no provider accepts ${docTokens.toLocaleString()} tokens; ` +
                   `retrying with the first ${room.toLocaleString()} tokens of documentation`);
      this.lastTrim = { from: docTokens, to: room, budget };
      return this.complete(stage, system, user, trimmedDocs, { trimmed: true });
    }

    // Every provider is exhausted. The message has to be actionable, because
    // the most common cause is a model name the vendor has since retired.
    throw new Error(
      "every provider failed:\n  " + errors.join("\n  ") +
      "\n\nIf a provider reports that the model is unavailable, the model name has " +
      "moved on. Set the override in .env (for example GEMINI_MODEL=gemini-3.8-flash) " +
      "or add a second provider key so the chain has somewhere to fall back to." +
      "\nIf a reply was cut off, the connector is longer than the output cap: " +
      "narrow the scopes on the review screen, or raise the cap for that stage." +
      "\nIf a provider refused the request size, that is its per-minute cap, not " +
      "the model's context window. Set <PROVIDER>_TPM in .env to the number it " +
      "quotes, or use a provider with a larger allowance.");
  }
}

export function stripFence(s) {
  let t = s.trim();
  if (t.startsWith("```")) {
    t = t.includes("\n") ? t.slice(t.indexOf("\n") + 1) : t;
    const close = t.lastIndexOf("```");
    if (close > -1) t = t.slice(0, close);
  }
  return t.trim();
}

/** Split a codegen response on its `### FILE:` markers. */
/**
 * Pull a set of files out of a model's reply.
 *
 * This used to accept exactly one convention -- a line beginning "### FILE:".
 * Any model that labelled its files another way produced {} and the run died
 * with "the model returned nothing parseable", which reads like the model
 * failed when in fact the parser did. The instruction asks for the canonical
 * form; this accepts the handful of shapes models actually emit, in order of
 * how unambiguous they are, and stops at the first that yields files.
 */
export function parseFiles(blob) {
  if (!blob || !blob.trim()) return {};
  for (const strategy of [fromJson, fromHeaders, fromFences, fromPathComments]) {
    const files = strategy(blob);
    if (Object.keys(files).length) return clean(files);
  }
  return {};
}

/** Drop empty files and normalise paths. */
function clean(files) {
  const out = {};
  for (const [rawPath, body] of Object.entries(files)) {
    const path = rawPath.replace(/^[`'"*\s]+|[`'"*\s:]+$/g, "").replace(/^\.\//, "");
    if (!path || !/[./]/.test(path)) continue;        // not a filename
    if (!body || !body.trim()) continue;
    out[path] = body.replace(/\s+$/, "") + "\n";
  }
  return out;
}

/** Some models answer with {"files": {path: contents}} despite the instruction. */
function fromJson(blob) {
  const text = stripFence(blob).trim();
  if (!text.startsWith("{")) return {};
  let data;
  try { data = JSON.parse(text); } catch { return {}; }
  const candidate = data.files ?? data;
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return {};
  const out = {};
  for (const [path, body] of Object.entries(candidate)) {
    if (typeof body === "string") out[path] = body;
    else if (body && typeof body.content === "string") out[path] = body.content;
  }
  return out;
}

/**
 * A labelled header followed by the file body. Covers the canonical
 * "### FILE: path" plus the variants models reach for: any heading level,
 * no heading at all, a comment marker, or the path alone in bold or ticks.
 */
const HEADER = new RegExp(
  "^(?:" +
    "(?:#{1,6}\\s*)?\\*{0,2}(?:FILE|File|file)\\s*[:\\-]\\s*(.+?)\\*{0,2}" +   // ### FILE: path, **FILE: path**
    "|(?://|#)\\s*(?:FILE|File|file)\\s*[:\\-]\\s*(.+)" +        // // FILE: path
    "|\\*\\*\\s*([\\w./-]+\\.[A-Za-z0-9]+)\\s*\\*\\*" +  // **path/file.mjs**
    "|`([\\w./-]+\\.[A-Za-z0-9]+)`" +                               // `path/file.mjs`
    "|(?:#{1,6}\\s*)([\\w./-]+\\.[A-Za-z0-9]+)" +                 // ## path/file.mjs
  ")\\s*$");

function fromHeaders(blob) {
  const files = {};
  let current = null, buf = [];
  for (const line of blob.split("\n")) {
    const m = HEADER.exec(line.trim());
    if (m) {
      if (current) files[current] = stripFence(buf.join("\n"));
      current = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? "").trim();
      buf = [];
    } else if (current !== null) buf.push(line);
  }
  if (current) files[current] = stripFence(buf.join("\n"));
  return files;
}

/**
 * Fenced blocks with no label on the fence, but a path in a comment on one of
 * the first lines of the block itself:  // src/connector.mjs
 *
 * This is the shape models fall into when they drop the requested header, and
 * it is the last thing tried because it guesses least: a block with no path
 * anywhere is still refused rather than given an invented name.
 */
function fromPathComments(blob) {
  const files = {};
  const re = /^```[^\n`]*\n([\s\S]*?)^```/gm;
  let m;
  while ((m = re.exec(blob)) !== null) {
    const body = m[1];
    for (const line of body.split("\n").slice(0, 3)) {
      const p = /^\s*(?:\/\/|#|\/\*|--)\s*([\w.-]+(?:\/[\w.-]+)*\.[A-Za-z0-9]+)/.exec(line);
      if (p) { files[p[1]] = body; break; }
    }
  }
  return files;
}

/**
 * Fenced blocks that carry their path on the fence line, e.g.
 * ```js src/connector.mjs   or   ```mjs:src/connector.mjs
 */
function fromFences(blob) {
  const files = {};
  const re = /^```([^\n`]*)\n([\s\S]*?)^```/gm;
  let m;
  while ((m = re.exec(blob)) !== null) {
    const info = m[1].trim();
    const body = m[2];
    // Take the last whitespace- or colon-separated token that looks like a path.
    const token = info.split(/[\s:]+/).filter(Boolean)
      .reverse().find((t) => /[\w-]+\.[A-Za-z0-9]+$/.test(t) || t.includes("/"));
    if (token) files[token] = body;
  }
  return files;
}
