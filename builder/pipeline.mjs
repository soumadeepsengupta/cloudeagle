/**
 * The generation pipeline.
 *
 *   docs -> spec -> [human gate] -> code -> static gates -> sandbox -> [human gate] -> prod
 *
 * The two human gates are not UX decoration. They are the reason this is
 * sellable to a security team: a customer approves a *spec* (readable) and a
 * *sandbox result* (evidence), never raw generated code they will not read.
 */
import { PROVIDERS, Stage, chain, fits, keysFor, effortFor, pick, availableProviders, requestLimitFor } from "./models.mjs";
import { RETRYABLE, backoffMs, chooseModel, isBadKey, isModelMissing, isQuotaExhausted, isTooLarge, listModels, parseTokenLimit, perMinuteWaitMs, sleep, tokenAllowance } from "./resilience.mjs";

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
const maxAttempts = (lastResort) => {
  const set = process.env.AI_MAX_ATTEMPTS?.trim();
  if (set && Number(set) >= 0) return Number(set);
  // Three retries are over in seven seconds, which is right when another
  // provider is waiting and hopeless when none is: a real overload lasts
  // longer than that. With nobody to fail over to, wait about a minute.
  return lastResort ? 7 : 3;
};

/** Once a reply has started, this much silence means it has died. */
const STALL_MS = 45_000;

/**
 * Read a streamed reply into the shape an unstreamed one has.
 *
 * Asking for the reply in one piece meant hearing nothing until the last of
 * nine files was finished, and "still writing" looked exactly like "hung": the
 * first live runs were cut off at 200 seconds, twice each, for no better reason.
 */
async function readStream(res, { alive, onText }) {
  let text = "", reasoning = "", finish = null, usage = null, ended = false, buffer = "";
  const decoder = new TextDecoder();
  const line = (l) => {
    if (!l.startsWith("data:")) return;
    const payload = l.slice(5).trim();
    if (payload === "[DONE]") { ended = true; return; }
    let d;
    try { d = JSON.parse(payload); } catch { return; }
    if (d.error) throw new Error(`stopped part way: ${String(d.error.message ?? "provider error").slice(0, 200)}`);
    if (d.usage) usage = d.usage;
    const c = d.choices?.[0];
    if (!c) return;
    if (c.finish_reason) finish = c.finish_reason;
    reasoning += c.delta?.reasoning_content ?? c.delta?.reasoning ?? "";
    if (c.delta?.content) { text += c.delta.content; onText(text); }
  };
  for await (const chunk of res.body) {
    alive();
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    lines.forEach(line);
  }
  line(buffer);
  if (!ended && !finish) throw new Error("the reply stopped part way");
  return { choices: [{ message: { content: text, reasoning_content: reasoning }, finish_reason: finish }], usage };
}

/** Less than this left on the clock and a model call cannot usefully finish. */
const MIN_CALL_MS = 8_000;

/**
 * Every provider failed, and why, in a form code can act on.
 *
 * `message` stays the long technical account. `causes` holds one entry per
 * provider in the order they were tried, so the caller can explain what
 * happened without pattern-matching English -- which is how a rejected API key
 * came to be reported as "the model is busy": the advice printed at the end of
 * every message contained the word "unavailable".
 */
export class ProviderFailure extends Error {
  constructor(message, causes = []) {
    super(message);
    this.name = "ProviderFailure";
    this.causes = causes;
    this.kind = causes[0]?.kind ?? "unknown";
  }
}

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
9. Include only the GET endpoints needed to answer "who has an account, and do
   they use it": the one that lists people, those that show activity, and any
   that must be called first to find an identifier. Normally two to six. Sign-in
   endpoints are not endpoints here; they belong in \`auth\`.
10. When an administrator can create a token or key and paste it in, describe
   that in \`auth\`, even if OAuth is offered as well. Use "oauth2" only when it
   is the only way in.

Return a single JSON object and nothing else, with EXACTLY these keys. This is
not OpenAPI; do not use its layout or your own. Use null for what the
documentation does not state.

{
  "vendor": "the product's name",
  "base_url": "https://api.example.com/v1",
  "doc_url": "https://...",
  "auth": {
    "kind": "bearer_token" | "api_key_header" | "basic" | "oauth2",
    "header": "Authorization",
    "scheme": "the word before the credential, such as Bearer, or an empty string",
    "scopes": ["permissions these endpoints need"],
    "token_url": null, "authorize_url": null,
    "refresh_token_rotates": false,
    "notes": "", "source": null, "rotation_source": null
  },
  "pagination": {
    "kind": "cursor" | "page_number" | "offset_limit" | "link_header" | "none",
    "items_path": "dotted path to the list of rows in a response, or an empty string when the response is itself a list",
    "next_token_path": "dotted path to the next cursor, or null",
    "next_url_path": "dotted path to the next page's address, or null",
    "token_param": "query parameter that carries the cursor, page number or offset",
    "size_param": "query parameter for the page size",
    "default_size": 20, "max_size": 100
  },
  "rate_limit": {
    "requests": 500, "window_seconds": 60, "scope": "user",
    "limit_header": null, "remaining_header": null, "reset_header": null,
    "retry_after_header": null, "retry_status": 429, "source": null
  },
  "endpoints": [{
    "name": "short_snake_case_name",
    "path": "/path/from/base_url/{with_placeholders}",
    "method": "GET",
    "purpose": "users" | "usage" | "metadata",
    "description": "...", "summary": "...", "source": null,
    "items_path": "as in pagination, or the path to the object when it returns one thing",
    "required_params": { "name": "type" }, "optional_params": ["name"],
    "scopes": [], "requires_plan": "plan name, or null",
    "field_map": { "email": "dotted.path", "name": "dotted.path", "role": "dotted.path", "last_active_at": "dotted.path" }
  }],
  "conventions": ["..."],
  "open_questions": ["..."],
  "confidence": 0.0
}`;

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
  /**
   * @param deadline epoch ms after which no new work may start. A deployed
   *                 function is killed at a fixed age with nothing sent to the
   *                 browser, so the client has to stop first and say so.
   * @param signal   aborts everything when the person has gone away, so an
   *                 abandoned tab does not keep spending the quota.
   */
  constructor({ dryRun = false, preferred = null, deadline = null, signal = null, onWait = null } = {}) {
    this.onWait = onWait;                       // told whenever a call has to be made again
    this.preferred = preferred;
    this.deadline = deadline;
    this.signal = signal;
    this.chain = chain(preferred).filter((p) => availableProviders().includes(p));
    this.dryRun = dryRun || this.chain.length === 0;
  }

  /** Milliseconds left before the deadline. */
  get left() { return this.deadline ? this.deadline - Date.now() : Infinity; }

  #checkpoint(errors, causes) {
    if (this.signal?.aborted) {
      throw new ProviderFailure("cancelled: the browser closed the connection", [{ kind: "cancelled" }]);
    }
    if (this.left < MIN_CALL_MS) {
      throw new ProviderFailure(
        "out of time: the run reached its time limit before a model finished\n  " + errors.join("\n  "),
        [{ kind: "deadline" }, ...causes]);
    }
  }

  async complete(stage, system, user, docContext = "", { trimmed = false } = {}) {
    if (this.dryRun) return { text: "", tokensIn: 0, tokensOut: 0, model: "dry-run (no provider key set)" };

    const docTokens = Math.round(docContext.length / 4);
    const errors = [];
    const causes = [];
    let sizeRefusals = 0, attempted = 0;

    for (const [at, name] of this.chain.entries()) {
      attempted++;
      this.#checkpoint(errors, causes);
      const choice = pick(stage, name);
      const blame = (kind) => causes.push({ provider: name, kind });

      // A per-request cap is not the context window. A free tier often serves
      // a 131k-context model behind an 8k-per-minute cap, and the cap is what
      // actually refuses the call — so check it before spending the request.
      const promptTokens = Math.round(
        (system.length + user.length + docContext.length) / 4);
      const limit = LEARNED_LIMITS.get(name) ?? requestLimitFor(name);
      if (limit && promptTokens > limit) {
        errors.push(`${name}: this request is ~${promptTokens.toLocaleString()} tokens but ` +
                    `this key accepts ${limit.toLocaleString()} per request`);
        blame("too_large");
        sizeRefusals++;
        continue;
      }

      if (choice.needsFullDocs && docContext && !fits(name, docTokens)) {
        errors.push(`${name}: doc needs ~${docTokens.toLocaleString()} tokens, window is ${choice.provider.contextTokens.toLocaleString()}`);
        blame("too_large");
        continue;
      }
      // One system message, never two. Gemini's OpenAI-compatible endpoint keeps
      // only the last, so with the documentation sent as a second one the
      // instructions were dropped without a word: the model was handed the
      // reference and asked for "the IntegrationSpec" with no idea what that is.
      // It is also where documentation belongs. A page off the internet is
      // material to read, and should not speak with the authority of a rule.
      const messages = [{ role: "system", content: system }];
      if (docContext) messages.push({ role: "user", content: docContext });
      messages.push({ role: "user", content: user });

      // Per provider: retry what is transient, re-point what is merely renamed,
      // and only then give up on this provider and try the next.
      let res = null, raw = "", model = choice.model, gaveUp = false, kind = "http";
      let dropped = 0, waitedForMinute = false, plain = false;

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

      // Whoever is left has to be able to take this request to count as a spare.
      const spare = this.chain.slice(at + 1).some((other) => {
        const cap = LEARNED_LIMITS.get(other) ?? requestLimitFor(other);
        return !(cap && promptTokens > cap) && !(choice.needsFullDocs && docContext && !fits(other, docTokens));
      });
      const attempts = maxAttempts(!spare);
      for (let attempt = 0; attempt <= attempts && !gaveUp; attempt++) {
        this.#checkpoint(errors, causes);
        let callMs = Math.min(choice.timeoutMs, this.left);
        const quiet = new AbortController();
        const began = Date.now();
        let firstAt = 0, shown = 0;
        let timer = setTimeout(() => quiet.abort(), callMs);
        const alive = () => {
          clearTimeout(timer);
          callMs = Math.max(1, Math.min(choice.timeoutMs, STALL_MS, this.left));
          timer = setTimeout(() => quiet.abort(), callMs);
        };
        const signals = [quiet.signal];
        if (this.signal) signals.push(this.signal);
        const effort = plain ? null : effortFor(stage, name);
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
              ...(plain ? {} : { stream: true, stream_options: { include_usage: true } }),
              ...(effort ? { reasoning_effort: effort } : {}),
            }),
            signal: AbortSignal.any(signals),
          });
          // Read the body inside the same try: a connection that drops half way
          // through the reply is the same failure as one that never opened.
          if (res.ok && /event-stream/.test(res.headers.get("content-type") ?? "")) {
            raw = JSON.stringify(await readStream(res, { alive, onText: (text) => {
              firstAt ||= Date.now();
              if (Date.now() - shown < 1000) return;
              shown = Date.now();
              this.onWait?.({ stage: "model", event: "writing", chars: text.length,
                file: [...text.matchAll(/^### FILE: *(\S+)/gm)].at(-1)?.[1] ?? null });
            } }));
            console.log(`[pipeline] ${name} ${stage}: first words after ${((firstAt - began) / 1000).toFixed(1)}s, ` +
                        `finished in ${((Date.now() - began) / 1000).toFixed(1)}s`);
          } else raw = await res.text();
        } catch (e) {
          res = null;
          this.#checkpoint(errors, causes);          // cancelled, or out of time
          const timedOut = e.name === "TimeoutError" || e.name === "AbortError";
          kind = timedOut ? "timeout" : /part way/.test(e.message) ? "busy" : "network";
          errors.push(`${choice.provider.name}/${model}: ` + (timedOut
            ? `no answer after ${Math.round(callMs / 1000)}s` : e.message));
          console.warn(`[pipeline] ${name}: ${timedOut ? `no answer after ${Math.round(callMs / 1000)}s` : "connection failed"}`);
          // One more go if there is room for a full attempt. A second hang in a
          // row is the provider's state, not bad luck, so it is not repeated.
          if (dropped++ < 1 && this.left > (timedOut ? choice.timeoutMs : MIN_CALL_MS)) {
            if (timedOut) this.onWait?.({ stage: "model", event: "slow", seconds: Math.round(callMs / 1000) });
            else await sleep(500);
            continue;
          }
          break;
        } finally { clearTimeout(timer); }

        if (res.ok) break;

        const body = raw.slice(0, 300);

        // Not every provider or model takes the optional settings. The reply is
        // worth more than they are, so ask again without them.
        if (res.status === 400 && !plain && /reasoning|thinking|stream/i.test(body)) {
          plain = true;
          attempt--;
          continue;
        }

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
              // The run record names what really answered, not what was asked for.
              choice.label = `${name}/${model.replace(/^models\//, "")}`;
              continue;                     // retry immediately with the new ID
            }
            errors.push(
              `${choice.provider.name}: ${model} is gone, and none of the ` +
              `${available.length} model(s) this key serves are chat-capable ` +
              `(they are speech, guard or embedding models). ` +
              "Run `npm run doctor` to see the full list.");
            kind = "not_chat";
          } catch (e) {
            kind = "model_missing";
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
          kind = "too_large";
          gaveUp = true;
          break;
        }

        // A free tier's per-minute token allowance, reported as a spent quota.
        // If this prompt is bigger than the whole allowance no wait will help.
        const allowance = res.status === 429 ? tokenAllowance(raw) : null;
        if (allowance && promptTokens > allowance) {
          LEARNED_LIMITS.set(name, allowance);
          errors.push(`${choice.provider.name}: refused a ~${promptTokens.toLocaleString()}-token request; ` +
                      `it accepts ${allowance.toLocaleString()}`);
          sizeRefusals++;
          kind = "too_large";
          gaveUp = true;
          break;
        }

        // A spent quota will not clear by waiting a few seconds, so it skips
        // the retry budget entirely and is reported as the distinct thing it is.
        if (isQuotaExhausted(res.status, body)) {
          // A fresh key has its own allowance, so this is not a retry of the
          // same request -- it costs nothing from the attempt budget.
          if (nextKey("is out of quota")) { attempt--; continue; }
          // Same wording as a spent day, but it clears within the minute.
          const minute = perMinuteWaitMs(raw);
          if (minute && !waitedForMinute && this.left > minute + choice.timeoutMs / 2) {
            waitedForMinute = true;
            console.warn(`[pipeline] ${name}: per-minute limit, waiting ${Math.round(minute / 1000)}s`);
            await sleep(minute);
            attempt--;
            continue;
          }
          kind = minute ? "rate_limited" : "quota";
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
          kind = "bad_key";
          gaveUp = true;
          break;
        }

        // Being told to slow down applies to the key, not the model. Another key
        // answers now; waiting on this one does not.
        if (res.status === 429 && nextKey("is rate-limited")) { attempt--; continue; }

        kind = res.status === 429 ? "rate_limited"
             : RETRYABLE.has(res.status) ? "busy" : "http";

        // Transient: the same request is likely to work shortly. Overloaded
        // primaries are the common case and they clear in seconds.
        if (RETRYABLE.has(res.status) && attempt < attempts) {
          const wait = backoffMs(attempt, res.headers.get("retry-after"));
          if (wait + MIN_CALL_MS > this.left) {
            errors.push(`${choice.provider.name}/${model}: ${res.status}, and no time left to retry`);
            gaveUp = true;
            break;
          }
          console.warn(`[pipeline] ${choice.provider.name} returned ${res.status}; ` +
                       `retrying in ${Math.round(wait / 1000)}s ` +
                       `(attempt ${attempt + 1} of ${attempts})`);
          this.onWait?.({ stage: "model", event: "busy", seconds: Math.round(wait / 1000) });
          await sleep(wait);
          continue;
        }

        errors.push(`${choice.provider.name}/${model}: ${res.status} ${body}`);
        gaveUp = true;
      }

      if (!res || !res.ok) {
        console.warn(`[pipeline] ${choice.provider.name} unavailable (${kind}), failing over`);
        blame(kind);
        continue;
      }

      // A 200 is not a promise of JSON: gateways answer 200 with an HTML error
      // page, and that used to escape as a raw SyntaxError.
      let data;
      try { data = JSON.parse(raw); }
      catch {
        errors.push(`${choice.label}: answered 200 with something that is not JSON`);
        blame("bad_response");
        continue;
      }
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
        blame("empty");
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
        blame(truncated ? "truncated" : "empty");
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
    throw new ProviderFailure(
      "every provider failed:\n  " + errors.join("\n  ") +
      "\n\nIf a provider reports that the model is unavailable, the model name has " +
      "moved on. Set the override in .env (for example GEMINI_MODEL=gemini-3.8-flash) " +
      "or add a second provider key so the chain has somewhere to fall back to." +
      "\nIf a reply was cut off, the connector is longer than the output cap: " +
      "narrow the scopes on the review screen, or raise the cap for that stage." +
      "\nIf a provider refused the request size, that is its per-minute cap, not " +
      "the model's context window. Set <PROVIDER>_TPM in .env to the number it " +
      "quotes, or use a provider with a larger allowance.", causes);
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

/**
 * Read a JSON object out of a reply that may have prose or a fence around it.
 * Throws the parser's own error when there is no complete object to read.
 */
export function readJsonReply(text) {
  const t = stripFence(text);
  try { return JSON.parse(t); } catch (e) {
    const a = t.indexOf("{"), b = t.lastIndexOf("}");
    if (a > -1 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch { /* report the first error */ } }
    throw e;
  }
}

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
    // The path is model output that becomes a location on disk, here and on the
    // customer's machine when they unzip. "../../server.mjs" is not a file in
    // this connector, whatever the reply says.
    if (/^([a-zA-Z]:)?[\\/]/.test(path) || path.split(/[\\/]/).includes("..") || path.includes("\0")) continue;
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
