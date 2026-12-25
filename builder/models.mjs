/**
 * Model routing — free-tier providers.
 *
 * Why Gemini is primary, and not a token-cheaper model:
 *
 *   The expensive part of this problem is reading documentation, not writing
 *   code. Calendly's OpenAPI contract alone is ~180K tokens. The usual
 *   workaround is to chunk the docs and retrieve the "relevant" parts, but
 *   that is exactly where integrations silently break — the rate-limit rule
 *   lives on one page, the pagination convention on another, and the endpoint
 *   you are generating for on a third. A retriever that misses one produces
 *   code that looks right and is wrong.
 *
 *   Gemini 2.5 Pro's 1M-token window means the whole specification goes in one
 *   prompt. No chunking, no retrieval, no missed section. On the free AI Studio
 *   tier that costs nothing, which is what makes a per-customer, per-vendor
 *   generator economically sane in the first place.
 *
 * All four providers speak an OpenAI-compatible chat API (Gemini via its
 * compatibility endpoint), so failover is a base-URL swap.
 */

export const Stage = Object.freeze({
  SPEC_EXTRACT: "spec_extract",
  CODEGEN: "codegen",
  REPAIR: "repair",
  REVIEW: "review",
});

export const PROVIDERS = {
  gemini: {
    name: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    apiKeyEnv: "GEMINI_API_KEY",
    contextTokens: 1_048_576,
    maxOutputTokens: 60_000,
    freeTier: "AI Studio free tier",
  },
  nvidia: {
    name: "nvidia",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    apiKeyEnv: "NVIDIA_API_KEY",
    maxOutputTokens: 16_384,
    // Nemotron's published context is not stated on the model card page, so
    // this is a conservative figure rather than a verified one. It self-
    // corrects: if a request is refused for size the provider names its real
    // limit, which is remembered for the rest of the run.
    contextTokens: 131_072,
    freeTier: "build.nvidia.com free credits",
  },
  groq: {
    name: "groq",
    baseUrl: "https://api.groq.com/openai/v1",
    apiKeyEnv: "GROQ_API_KEY",
    maxOutputTokens: 16_384,
    // Groq's free tier caps a single request at 8,000 tokens per minute even
    // though the models it serves have a 131k context. Override with GROQ_TPM.
    requestTokenLimit: 8_000,
    contextTokens: 131_072,
    freeTier: "free developer tier",
  },
  openrouter: {
    name: "openrouter",
    baseUrl: "https://openrouter.ai/api/v1",
    apiKeyEnv: "OPENROUTER_API_KEY",
    maxOutputTokens: 16_384,
    contextTokens: 131_072,
    freeTier: "free model pool (:free suffix)",
  },
  cerebras: {
    name: "cerebras",
    baseUrl: "https://api.cerebras.ai/v1",
    apiKeyEnv: "CEREBRAS_API_KEY",
    maxOutputTokens: 16_384,
    contextTokens: 131_072,
    freeTier: "free tier",
  },
};

const MODELS = {
  // gemini-2.5-pro was retired for new API keys; Google now points new projects
  // at gemini-3.8-flash, which is GA with the same 1,048,576-token window. The
  // single-prompt design depends on that window, not on the model generation,
  // so it survives the swap. Override any of these with GEMINI_MODEL.
  gemini: {
    [Stage.SPEC_EXTRACT]: "gemini-3.8-flash",
    [Stage.CODEGEN]: "gemini-3.8-flash",
    [Stage.REPAIR]: "gemini-3.8-flash",
    [Stage.REVIEW]: "gemini-3.8-flash",
  },
  // These are starting points, not guarantees. Providers retire model IDs on
  // their own schedule; when one 404s the client asks the provider's /models
  // endpoint and substitutes the closest thing it actually serves, so a stale
  // name here costs one extra round trip rather than the whole run.
  // Model IDs from docs.api.nvidia.com. A retired name costs one round trip:
  // the client asks /models and substitutes the closest thing actually served.
  nvidia: {
    [Stage.SPEC_EXTRACT]: "nvidia/nemotron-3-super-120b-a12b",
    [Stage.CODEGEN]: "nvidia/nemotron-3-super-120b-a12b",
    [Stage.REPAIR]: "nvidia/nemotron-3.5-lightning-30b-a3b",
    [Stage.REVIEW]: "nvidia/nemotron-3-super-120b-a12b",
  },
  groq: {
    [Stage.SPEC_EXTRACT]: "groq/compound",
    [Stage.CODEGEN]: "groq/compound",
    [Stage.REPAIR]: "groq/compound-mini",
    [Stage.REVIEW]: "groq/compound",
  },
  openrouter: {
    [Stage.SPEC_EXTRACT]: "deepseek/deepseek-chat-v3-0324:free",
    [Stage.CODEGEN]: "deepseek/deepseek-chat-v3-0324:free",
    [Stage.REPAIR]: "meta-llama/llama-3.3-70b-instruct:free",
    [Stage.REVIEW]: "deepseek/deepseek-chat-v3-0324:free",
  },
  cerebras: {
    [Stage.SPEC_EXTRACT]: "llama-3.3-70b",
    [Stage.CODEGEN]: "qwen-3-coder-480b",
    [Stage.REPAIR]: "llama3.1-8b",
    [Stage.REVIEW]: "llama-3.3-70b",
  },
};

//                           maxTokens, temperature, needsFullDocs
const STAGE_SETTINGS = {
  // Caps sit under the 65,536-token output limit of the current primary model.
  // Reasoning models spend output tokens thinking before they write a line, so
  // a cap sized only for the finished file truncates mid-reply -- which used to
  // surface as "nothing parseable" rather than "cut off".
  [Stage.SPEC_EXTRACT]: [32_000, 0.0, true],
  [Stage.CODEGEN]: [60_000, 0.2, true],
  [Stage.REPAIR]: [60_000, 0.0, false],
  [Stage.REVIEW]: [8_000, 0.0, false],
};

// Ordered by how much documentation each will take in ONE request, because
// that is what decides whether the whole reference survives the trip. Groq is
// last: its free tier caps a request at 8,000 tokens whatever the model.
export const DEFAULT_CHAIN = ["gemini", "nvidia", "openrouter", "cerebras", "groq"];

/** Provider order: the configured preference first, then the rest. */
export function chain(preferred) {
  const pref = (preferred || process.env.AI_PROVIDER || "gemini").toLowerCase();
  const rest = DEFAULT_CHAIN.filter((p) => p !== pref);
  return (PROVIDERS[pref] ? [pref] : []).concat(rest);
}

export function pick(stage, providerName) {
  const provider = PROVIDERS[providerName];
  const [maxTokens, temperature, needsFullDocs] = STAGE_SETTINGS[stage];
  // <NAME>_MODEL overrides the routed model for any provider, matching
  // <NAME>_BASE_URL. Vendors retire model names on their own schedule, and a
  // user should be able to follow that without editing the source.
  const override = modelOverride(providerName);
  const model = override || MODELS[providerName][stage];
  // Never ask for more output than the provider will issue.
  const capped = Math.min(maxTokens, provider.maxOutputTokens ?? maxTokens);
  // Model IDs that already carry their vendor ("nvidia/nemotron-…") would
  // otherwise read as "nvidia/nvidia/nemotron-…" in every log line.
  const label = model.startsWith(`${provider.name}/`) ? model : `${provider.name}/${model}`;
  return { provider: { ...provider, baseUrl: baseUrlFor(providerName) },
           model, maxTokens: capped, temperature, needsFullDocs, label,
           timeoutMs: timeoutFor(stage) };
}

/**
 * <NAME>_MODEL, cleaned up.
 *
 * The deployed app had this value pasted into the dashboard box several times
 * over, one per line. The whole block was sent as the model name, every call
 * was refused, and every call then spent an extra round trip looking for a
 * replacement. A model ID never contains whitespace, so the first one in the
 * box is what was meant.
 */
function modelOverride(name) {
  const raw = process.env[`${name.toUpperCase()}_MODEL`] ?? "";
  return raw.split(/\s+/).filter(Boolean)[0]?.replace(/^["']|["']$/g, "") || null;
}

/**
 * How hard a thinking model should think, or null for its own default.
 *
 * Nothing is sent while it thinks, and on its default setting Gemini could
 * spend minutes on that before the first line of nine files. The rules it has
 * to follow are spelled out in the prompt and checked afterwards, so writing
 * asks for less. Reading keeps the default: a misread page is not caught later.
 */
export function effortFor(stage, name) {
  const set = process.env[`${name.toUpperCase()}_REASONING_EFFORT`]?.trim();
  if (set) return set;
  return name === "gemini" && (stage === Stage.CODEGEN || stage === Stage.REPAIR) ? "low" : null;
}

/**
 * How long a model may stay silent before it is treated as hung.
 *
 * This is the wait for the first word, not for the whole reply. Replies are
 * streamed, so one that is still arriving is never cut off for being long.
 *
 * This was a flat 300 seconds, longer than the whole request is allowed to
 * live once deployed -- so a stalled call was never given up on, the chain
 * never moved, and the platform killed the function with nothing said to the
 * person waiting. Reading is quick; writing nine files genuinely is not.
 */
const STAGE_TIMEOUT_MS = {
  [Stage.SPEC_EXTRACT]: 90_000,
  [Stage.CODEGEN]: 120_000,
  [Stage.REPAIR]: 100_000,
  [Stage.REVIEW]: 60_000,
};
function timeoutFor(stage) {
  const env = Number(process.env.AI_TIMEOUT_MS);
  return Number.isFinite(env) && env > 0 ? env : STAGE_TIMEOUT_MS[stage];
}

/**
 * Base URL for a provider, overridable per provider via <NAME>_BASE_URL.
 *
 * Two real uses: pointing at a corporate LLM gateway or a self-hosted
 * OpenAI-compatible endpoint, and standing a stub in front of the pipeline so
 * the orchestration can be tested without burning a live quota. The second is
 * how this repo proves generate.mjs works end to end — see
 * test/pipeline.e2e.test.mjs.
 */
export function baseUrlFor(name) {
  const override = process.env[`${name.toUpperCase()}_BASE_URL`];
  return (override ?? PROVIDERS[name].baseUrl).replace(/\/+$/, "");
}

/**
 * Every key this provider has, in the order they should be tried.
 *
 * A free Gemini key is generous until the daily quota goes, and then the whole
 * chain drops to a weaker model for the rest of the day. A second key of the
 * same provider is the cheapest fix available: same model, same limits, a
 * fresh allowance. Read from GEMINI_API_KEY, then GEMINI_API_KEY_2, _3 and so
 * on; a single variable may also hold several keys separated by commas.
 */
export function keysFor(name) {
  const base = PROVIDERS[name]?.apiKeyEnv;
  if (!base) return [];
  const raw = [process.env[base]];
  for (let i = 2; i <= 9; i++) raw.push(process.env[`${base}_${i}`]);
  const keys = raw
    .flatMap((v) => (v ?? "").split(","))
    .map((k) => k.trim())
    .filter(Boolean);
  return [...new Set(keys)];               // a pasted duplicate is not a fallback
}

export const isAvailable = (name) => keysFor(name).length > 0;
export const availableProviders = () => DEFAULT_CHAIN.filter(isAvailable);

/**
 * Whether this provider can hold the whole documentation set.
 * The spec stage refuses a provider that cannot, rather than silently
 * truncating and producing a confident, incomplete spec.
 */
export const fits = (name, docTokens) => docTokens < PROVIDERS[name].contextTokens * 0.8;

/**
 * The most tokens this provider will accept in ONE request.
 *
 * Separate from the context window on purpose: a free tier commonly serves a
 * large-context model behind a small per-minute cap, and the cap is what
 * actually refuses the request. Unknown by default; set <NAME>_TPM in .env to
 * the number the provider quotes, and the chain will stop sending that
 * provider anything it cannot take.
 */
export function requestLimitFor(name) {
  const env = Number(process.env[`${name.toUpperCase()}_TPM`]);
  if (Number.isFinite(env) && env > 0) return env;
  return PROVIDERS[name]?.requestTokenLimit ?? null;
}
