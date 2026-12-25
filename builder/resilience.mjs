/**
 * Two things that keep a free-tier model chain working in the real world.
 *
 * Both exist because of observed failures, not theory:
 *
 *  - "This model is currently experiencing high demand" (503) from the primary
 *    provider. That is transient and clears in seconds. Failing straight over
 *    to a weaker fallback -- or off the end of the chain -- throws away the
 *    model the user actually wants for a condition that fixes itself.
 *
 *  - "The model `llama-3.3-70b-versatile` does not exist" (404) from the
 *    fallback. Vendors retire model IDs on their own schedule, and a hardcoded
 *    name is a time bomb in every one of these projects. Every provider here
 *    speaks the OpenAI API, which means every one of them exposes /models.
 *    So ask, rather than guess.
 */

/** Transient: the same request is likely to succeed shortly. */
export const RETRYABLE = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

/** The vendor is telling us the model ID is wrong, not that the request was. */
export function isModelMissing(status, body = "") {
  if (status !== 404 && status !== 400) return false;
  // "not found" alone is far too broad: an unknown organisation or endpoint
  // also 404s, and looking up models would be the wrong response to either.
  // The body has to be about a MODEL.
  if (/model_not_found|unknown_model|model_decommissioned/i.test(body)) return true;
  if (!/\bmodels?\b/i.test(body)) return false;
  return /does not exist|not exist|not found|unavailable|no longer|decommission|deprecat|retired|invalid/i
    .test(body);
}

/** Honour Retry-After when given, otherwise exponential backoff with jitter. */
export function backoffMs(attempt, retryAfterHeader) {
  const header = Number(retryAfterHeader);
  if (Number.isFinite(header) && header > 0) return Math.min(header * 1000, 30_000);
  const base = Math.min(1000 * 2 ** attempt, 16_000);
  return base + Math.floor(Math.random() * 400);   // jitter, so retries disperse
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Ask a provider what it actually serves, and choose the closest thing to what
 * was asked for.
 *
 * Preference order: the configured ID if it is still there, then an ID sharing
 * the configured family (llama, gemini, qwen...), then the first chat-capable
 * ID. Audio, embedding, guard and whisper models are filtered out -- they
 * answer /models but cannot hold a conversation.
 */
/**
 * Models that answer /models but cannot hold a conversation.
 *
 * This list grew after a substitution picked canopylabs/orpheus-arabic-saudi
 * -- a text-to-speech model -- to write a connector. A denylist alone was the
 * wrong shape for the problem: it can only exclude what someone thought of.
 */
const NOT_CHAT =
  /whisper|parakeet|orpheus|canopylabs|tts|text-to-speech|speech|voice|audio|transcri/i;
const NOT_CHAT_2 =
  /embed|rerank|guard|moderation|safety|classifier|ocr|image|vision-only|diffusion|dall|flux|sora|video/i;

/**
 * Families that actually converse. Requiring a positive signal, rather than
 * only excluding known-bad names, is what stops the next unfamiliar model
 * type from being handed a code-generation prompt.
 */
// Long, distinctive names can match anywhere in the id.
const CHAT_FAMILY_LONG =
  /llama|gemini|gemma|claude|qwen|mistral|mixtral|magistral|deepseek|command|compound|kimi|sonar|olmo|granite|instruct|chat|coder|reason|think|turbo-preview/i;
// Short ones must sit on a token boundary: "holographic" contains "phi", and
// matching it would hand a renderer a code-generation prompt.
const CHAT_FAMILY_SHORT =
  /(^|[^a-z0-9])(gpt|phi|glm|grok|nova|yi|r1|o[1-9])([^a-z0-9]|$)/i;

export function isChatModel(id) {
  if (!id || NOT_CHAT.test(id) || NOT_CHAT_2.test(id)) return false;
  return CHAT_FAMILY_LONG.test(id) || CHAT_FAMILY_SHORT.test(id);
}

export async function listModels(baseUrl, apiKey, { timeoutMs = 20_000 } = {}) {
  const res = await fetch(`${baseUrl}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`models listing returned ${res.status}`);
  const data = await res.json();
  const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
  return rows.map((m) => (typeof m === "string" ? m : m.id)).filter(Boolean);
}

export function chooseModel(available, wanted) {
  const usable = available.filter(isChatModel);
  // No chat-capable model means no substitution. Returning "the first thing
  // on the list" is how a speech model ends up being asked for JavaScript.
  if (!usable.length) return null;
  if (usable.includes(wanted)) return wanted;

  // Longest shared prefix of the family name, e.g. "llama-3.3-70b-versatile"
  // should prefer another llama over an unrelated model.
  const family = String(wanted).toLowerCase().split(/[-/.]/).filter(Boolean);
  let best = null, bestScore = 0;
  for (const id of usable) {
    const lower = id.toLowerCase();
    let score = 0;
    for (const part of family) {
      if (part.length > 1 && lower.includes(part)) score += part.length;
    }
    if (score > bestScore) { best = id; bestScore = score; }
  }
  return best ?? usable[0];
}

/**
 * The payload is larger than the provider will accept in one request.
 *
 * This is NOT the context window. Groq's free tier serves models with a
 * 131,072-token context but caps requests at 8,000 tokens per minute, so a
 * prompt can fit the model and still be refused by the account. Retrying at
 * the same size can never succeed, so it is told apart from a rate limit.
 */
export function isTooLarge(status, body = "") {
  if (status !== 413 && status !== 400 && status !== 429) return false;
  return /request too large|too many tokens|tokens per minute|reduce your message size|context_length_exceeded|maximum context/i
    .test(body);
}

/** The accepted size the provider named in its refusal, in tokens. */
export function parseTokenLimit(body = "") {
  const m = /limit\s+(\d[\d,_]*)/i.exec(body) ?? /maximum(?:\s+of)?\s+(\d[\d,_]*)\s*tokens/i.exec(body);
  if (!m) return null;
  const n = Number(m[1].replace(/[,_]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * A spent quota is not a transient rate limit.
 *
 * Both arrive as 429. Backing off and retrying a per-day quota just burns the
 * attempt budget and delays an answer the user needs to act on, so they are
 * told apart and reported differently.
 */
export function isQuotaExhausted(status, body = "") {
  if (status !== 429) return false;
  return /exceeded your current quota|insufficient_quota|billing|quota_exceeded|out of credits|free tier/i
    .test(body);
}

/**
 * A key the provider will not accept at all: revoked, mistyped, or scoped to
 * something else. Distinct from a spent quota, but the remedy is the same —
 * try the next key for this provider before failing over to a weaker one.
 */
export function isBadKey(status, body = "") {
  if (status !== 401 && status !== 403) return false;
  // A 403 that names the model is a permission problem with the model, not
  // the key, and swapping keys will not help.
  return !/\bmodel\b/i.test(body);
}

/**
 * Seconds a provider asks us to wait, when the limit is a PER-MINUTE one.
 *
 * Gemini words a per-minute cap and a spent daily allowance identically
 * ("You exceeded your current quota") and only the structured part of the body
 * tells them apart. Treating the first as the second told people to come back
 * tomorrow for something that clears in half a minute.
 */
export function perMinuteWaitMs(body = "") {
  if (!/PerMinute/i.test(body) || /PerDay/i.test(body)) return null;
  const m = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(body) ?? /retry in (\d+(?:\.\d+)?)\s*s/i.exec(body);
  const s = m ? Number(m[1]) : 30;
  return Number.isFinite(s) && s <= 70 ? Math.ceil(s * 1000) + 500 : null;
}

/**
 * The per-minute allowance itself, when it is an input-token cap this prompt
 * can never fit under. Waiting will not help: the request is simply too big.
 */
export function tokenAllowance(body = "") {
  if (!/input_token|InputTokens/i.test(body)) return null;
  const m = /(?:limit|quotaValue)"?\s*:\s*"?(\d+)/i.exec(body);
  return m ? Number(m[1]) : null;
}
