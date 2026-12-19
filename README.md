# AI-Generated Integration Builder

Point it at a SaaS vendor's API documentation; get back a working, gated
connector that pulls users and usage data.

Worked end-to-end against the **Calendly v2 API**. The documentation in
`docs/calendly/` is the real thing — ten pages scraped from
`developer.calendly.com`, ~25k tokens — and it is what the generator reads.

**Node 20+. Zero dependencies.** Every file is `.mjs`, so Node parses each as a
module regardless of the nearest `package.json`.

---

## Quickstart

```bash
node verify.mjs                        # gates + sandbox + 13 tests, no key needed
node generated/calendly/run-sync.mjs   # the connector against a mock tenant
node demo.mjs                          # narrated walkthrough of the pipeline
node generate.mjs --plan               # what a live run would do, calls nothing

# generate for real
export GEMINI_API_KEY=...              # aistudio.google.com/apikey — free
node generate.mjs --vendor calendly --lang node
node verify.mjs out/calendly-node
```

**Do you need a second provider?** No. Gemini alone is enough. `GROQ_API_KEY`,
`OPENROUTER_API_KEY` and `CEREBRAS_API_KEY` are optional failover for when a
free-tier quota runs out mid-run.

---

## What is generated and what is shipped

| Path | What it is |
|---|---|
| `docs/calendly/` | Real scraped vendor documentation. The generator's input. |
| `generate.mjs` | The generator. Docs → Gemini → spec → Gemini → connector → gates → repair loop. |
| `out/` | Where a live run writes. Empty until you run `generate.mjs`. |
| `generated/calendly/` | **A reference connector of the same shape.** Checked in so the tests, sandbox and `verify.mjs` run without an API key. |

`generated/calendly/` was authored against the same documentation and passes
the same gates, but it is a *reference*, not the artefact of a live model call.

---

## Commands

| Command | Does |
|---|---|
| `node verify.mjs [dir]` | Static gates + sandbox run + acceptance tests. Exits non-zero if not promotable. |
| `node generate.mjs --lang python` | Generates a Python connector instead. Also `--lang go`. |
| `node generated/calendly/run-sync.mjs --sandbox` | Mock vendor. No credential required. |
| `node generated/calendly/run-sync.mjs --production` | Real tenant. Needs a token. |
| `npm run doctor` | Check the build and every provider, and say what is wrong. |
| `npm start` | Serve the web app and the API on :4000. |
| `npm test` | 70 acceptance tests, no key or network needed. |

`run-sync.mjs` exit codes are meant for a scheduler: `0` synced, `1` a human
must fix something, `2` the vendor was unreachable — safe to retry.

---

## Working with any API

The generator core is vendor-neutral. Calendly is the worked example, not a
special case.

```bash
# a vendor the builder has never seen
node generate.mjs --vendor stripe --url https://docs.stripe.com/api --lang node
node verify.mjs
```

`--url` probes the well-known machine-readable paths first (`/openapi.json`,
`/llms.txt`, `/.well-known/api-catalog`) and falls back to the page you gave
it, then writes everything into `docs/<vendor>/` so every later run is offline
and reproducible.

**The sandbox is spec-driven, not hand-written per vendor.** `builder/mockVendor.mjs`
reads the response envelope, pagination mechanics, rate-limit header names,
auth scheme and plan gating off the IntegrationSpec. Adding an endpoint to the
spec widens the sandbox automatically — which is what stops a customer
generating code for an endpoint with no sandbox coverage.

### When the model does not answer in the expected shape

A real run failed with "the model returned nothing parseable". The model had
written perfectly good code; it had simply labelled the files a way the parser
did not recognise. The parser accepts several conventions now, but enumerating
every shape a model might invent is a losing game.

So when a codegen reply cannot be parsed, the pipeline sends the model its own
reply back and asks it to re-emit exactly that code, labelled, changing
nothing. One cheap call, and it costs nothing when the first reply was already
fine. If the relabelled reply parses, the run continues; the run record shows
`codegen_reformat` so the recovery is visible rather than silent.

Two related cases are now told apart from "unparseable", because the fix for
each is different: a reply **cut off** at the output cap, and a reasoning model
that returned only `reasoning_content` and no answer.

### Providers

The chain is ordered by how much documentation each will take in **one**
request, because that decides whether the whole reference survives the trip:

| | free tier | context | one request | notes |
|---|---|---|---|---|
| Gemini | AI Studio | 1,048,576 | generous | the whole reference in one prompt |
| NVIDIA | build.nvidia.com credits | ~131,072 | generous | Nemotron, OpenAI-compatible |
| OpenRouter | `:free` model pool | ~131,072 | varies | |
| Cerebras | free tier | ~131,072 | varies | |
| Groq | free developer tier | 131,072 | **8,000** | large context, small per-request cap |

Groq is last for that reason: its models hold 131k but its free tier refuses a
32k request. NVIDIA is a good second key — Gemini's quota resets slowly, and a
second large-context provider is what keeps the single-prompt design intact
rather than falling back to a trimmed reading.

Every provider here speaks the OpenAI API, so adding one is a row in
`PROVIDERS` plus a key in `.env`. Model IDs are starting points: a retired name
costs one round trip, because the client asks `/models` and substitutes.

### A request limit is not a context window

A free tier commonly serves a large-context model behind a small per-minute
cap. Groq's serves 131,072-context models and refuses a 32,000-token request:

```
413 Request too large ... tokens per minute (TPM): Limit 8000, Requested 32175
```

The chain checked the model's context window, which said the prompt fitted,
and spent the request anyway. Three things changed:

- **The cap is checked before the request.** `<PROVIDER>_TPM` in `.env` sets
  it; Groq's free-tier 8,000 is assumed as a default. A provider that cannot
  take the payload is skipped rather than called.
- **A refusal teaches the chain.** The provider names its limit in the error;
  that number is remembered for the rest of the run.
- **The documentation is trimmed to fit rather than the run dying.** Sending
  the whole reference in one prompt is the preferred path, not a requirement:
  an excerpt read by a model that will accept it beats no integration at all.
  When this happens the UI says so plainly, because the reading is then
  partial and the spec should be read with that in mind.

### Surviving a free tier

Two failures showed up in real runs, and neither was the user's fault:

```
gemini/gemini-3.8-flash: 503 "This model is currently experiencing high demand"
groq/llama-3.3-70b-versatile: 404 "The model does not exist"
```

The first is transient and clears in seconds. The second is a model ID the
vendor retired. The chain handled both the same way - give up and move on -
so one busy minute at Google plus one stale constant ended a build that should
have completed.

Now:

- **Transient statuses are retried on the same provider** (408, 409, 425, 429,
  500, 502, 503, 504) with exponential backoff and jitter, honouring
  `Retry-After` when the vendor sends it. `AI_MAX_ATTEMPTS` sets the budget,
  default 3. Dropping to a weaker fallback because the preferred model was
  briefly busy is a worse answer than waiting two seconds.
- **A retired model ID is looked up, not guessed.** Every provider here speaks
  the OpenAI API, so every one exposes `/models`. On a model-shaped 404 the
  client asks what is actually served, picks the closest match by family
  (skipping whisper, embedding and guard models, which answer but cannot
  converse), and retries. A stale default now costs one round trip instead of
  the run.

**A substitution must be chat-capable.** An early version picked
`canopylabs/orpheus-arabic-saudi` -- a text-to-speech model -- to write a
connector, because the key in question served only guard, speech and whisper
models and the chooser fell back to "the first usable id". A denylist alone
cannot work here: it only excludes what someone thought of. A model now needs
a positive signal of a conversational family, and short family names match on
token boundaries (`holographic` contains `phi`). When nothing qualifies the
run stops and says the key is scoped to the wrong product.

**A spent quota is not a rate limit.** Both arrive as 429. Backing off and
retrying a per-day quota burns the attempt budget and delays an answer the
user has to act on, so they are told apart and reported separately.

**Failures are explained, not dumped.** The aggregate error names every
provider and status, which is right to keep and wrong to show someone who just
wants their integration. The UI gets one sentence and one action - a spent
quota, a busy model, a key that cannot chat, a retired model name, a refused
key, a reply cut short, an unreachable provider - with the original error kept
underneath as technical detail.

The matcher is deliberately narrow: `404 organization not found` is not a
model problem, and `503 the model is experiencing high demand` is transient,
not missing. `test/resilience.test.mjs` pins all of it.

### When a model name is retired

Vendors retire model names on their own schedule. Google withdrew
`gemini-2.5-pro` from new API keys and pointed new projects at
`gemini-3.8-flash`, which is GA with the same 1,048,576-token window - so the
single-prompt design is unaffected, but the default had to move.

Two things make that survivable without a code change:

- `<PROVIDER>_MODEL` in `.env` overrides the routed model for any provider
  (`GEMINI_MODEL`, `GROQ_MODEL`, ...). Follow the vendor's rename there.
- The chain now fails over on **any** provider error, not only rate limits and
  5xx. The earlier version threw on anything else, reasoning a bad request
  would fail the same way everywhere. That is wrong for the two most likely
  failures: model names and API keys are both per-provider. A retired model on
  Gemini now simply moves the call to Groq.

When every provider is exhausted the error names the override that fixes it.
`test/failover.test.mjs` pins all of this.

## The web app

### Visual system

Built to the CloudEagle.ai design system, not to a generic UI kit: Plus Jakarta
Sans, cobalt `#0B5CFF` on crisp light surfaces with slate ink, a two-blue
ambient glow (`#DCE7FF` deep, `#EEF3FF` soft) behind the head of each page,
drifting on a 44-second eased loop, module
cards at 16px over a 1px `#E2E8F0` border with `0 4px 20px -2px rgba(15,23,42,.04)`,
pills at 9999, controls at 10, and the hero readout at 20px with the floating
elevation the system reserves for hero widgets. Semantic colour is the
system's: `#EF4444` risk, `#F59E0B` warning, `#10B981` secure. Every metric
carries `tabular-nums`.

Two places the system is applied with judgement rather than by rote:

- **Data tables stay square and hairline.** The system names "generic
  consumer-app roundedness on data tables" as a thing to avoid, and a seat list
  is a data table.
- **Surfaces are differentiated by what they hold.** A claim the model made, a
  decision the user has taken and generated code are three kinds of object:
  claims are module cards with a tinted icon well and a cited source, decisions
  are selectable rows that fill with brand tint when chosen, and code sits on
  the system's dark `#0A0F1C` surface. The safeguard depends on a reader
  telling provisional from settled at a glance, so they do not share one
  treatment.

Icons are 1.75px stroke with rounded caps inside `#EEF4FF` rounded-square
wells, as the system specifies. The one bold moment is the understanding
readout: the figure set large in cobalt with the model's own sentence beside
it.

`node app/test/shots.mjs` drives the whole wizard in headless Chrome against a
stub model and writes `shots/*.png` for every screen in both themes, which is
how the build gets looked at rather than assumed.

### When the model does not answer in the expected shape

A real run failed with "the model returned nothing parseable". The model had
written perfectly good code; it had simply labelled the files a way the parser
did not recognise. The parser accepts several conventions now, but enumerating
every shape a model might invent is a losing game.

So when a codegen reply cannot be parsed, the pipeline sends the model its own
reply back and asks it to re-emit exactly that code, labelled, changing
nothing. One cheap call, and it costs nothing when the first reply was already
fine. If the relabelled reply parses, the run continues; the run record shows
`codegen_reformat` so the recovery is visible rather than silent.

Two related cases are now told apart from "unparseable", because the fix for
each is different: a reply **cut off** at the output cap, and a reasoning model
that returned only `reasoning_content` and no answer.

### Providers

The chain is ordered by how much documentation each will take in **one**
request, because that decides whether the whole reference survives the trip:

| | free tier | context | one request | notes |
|---|---|---|---|---|
| Gemini | AI Studio | 1,048,576 | generous | the whole reference in one prompt |
| NVIDIA | build.nvidia.com credits | ~131,072 | generous | Nemotron, OpenAI-compatible |
| OpenRouter | `:free` model pool | ~131,072 | varies | |
| Cerebras | free tier | ~131,072 | varies | |
| Groq | free developer tier | 131,072 | **8,000** | large context, small per-request cap |

Groq is last for that reason: its models hold 131k but its free tier refuses a
32k request. NVIDIA is a good second key — Gemini's quota resets slowly, and a
second large-context provider is what keeps the single-prompt design intact
rather than falling back to a trimmed reading.

Every provider here speaks the OpenAI API, so adding one is a row in
`PROVIDERS` plus a key in `.env`. Model IDs are starting points: a retired name
costs one round trip, because the client asks `/models` and substitutes.

### A request limit is not a context window

A free tier commonly serves a large-context model behind a small per-minute
cap. Groq's serves 131,072-context models and refuses a 32,000-token request:

```
413 Request too large ... tokens per minute (TPM): Limit 8000, Requested 32175
```

The chain checked the model's context window, which said the prompt fitted,
and spent the request anyway. Three things changed:

- **The cap is checked before the request.** `<PROVIDER>_TPM` in `.env` sets
  it; Groq's free-tier 8,000 is assumed as a default. A provider that cannot
  take the payload is skipped rather than called.
- **A refusal teaches the chain.** The provider names its limit in the error;
  that number is remembered for the rest of the run.
- **The documentation is trimmed to fit rather than the run dying.** Sending
  the whole reference in one prompt is the preferred path, not a requirement:
  an excerpt read by a model that will accept it beats no integration at all.
  When this happens the UI says so plainly, because the reading is then
  partial and the spec should be read with that in mind.

### Surviving a free tier

Two failures showed up in real runs, and neither was the user's fault:

```
gemini/gemini-3.8-flash: 503 "This model is currently experiencing high demand"
groq/llama-3.3-70b-versatile: 404 "The model does not exist"
```

The first is transient and clears in seconds. The second is a model ID the
vendor retired. The chain handled both the same way - give up and move on -
so one busy minute at Google plus one stale constant ended a build that should
have completed.

Now:

- **Transient statuses are retried on the same provider** (408, 409, 425, 429,
  500, 502, 503, 504) with exponential backoff and jitter, honouring
  `Retry-After` when the vendor sends it. `AI_MAX_ATTEMPTS` sets the budget,
  default 3. Dropping to a weaker fallback because the preferred model was
  briefly busy is a worse answer than waiting two seconds.
- **A retired model ID is looked up, not guessed.** Every provider here speaks
  the OpenAI API, so every one exposes `/models`. On a model-shaped 404 the
  client asks what is actually served, picks the closest match by family
  (skipping whisper, embedding and guard models, which answer but cannot
  converse), and retries. A stale default now costs one round trip instead of
  the run.

**A substitution must be chat-capable.** An early version picked
`canopylabs/orpheus-arabic-saudi` -- a text-to-speech model -- to write a
connector, because the key in question served only guard, speech and whisper
models and the chooser fell back to "the first usable id". A denylist alone
cannot work here: it only excludes what someone thought of. A model now needs
a positive signal of a conversational family, and short family names match on
token boundaries (`holographic` contains `phi`). When nothing qualifies the
run stops and says the key is scoped to the wrong product.

**A spent quota is not a rate limit.** Both arrive as 429. Backing off and
retrying a per-day quota burns the attempt budget and delays an answer the
user has to act on, so they are told apart and reported separately.

**Failures are explained, not dumped.** The aggregate error names every
provider and status, which is right to keep and wrong to show someone who just
wants their integration. The UI gets one sentence and one action - a spent
quota, a busy model, a key that cannot chat, a retired model name, a refused
key, a reply cut short, an unreachable provider - with the original error kept
underneath as technical detail.

The matcher is deliberately narrow: `404 organization not found` is not a
model problem, and `503 the model is experiencing high demand` is transient,
not missing. `test/resilience.test.mjs` pins all of it.

### When a model name is retired

Vendors retire model names on their own schedule. Google withdrew
`gemini-2.5-pro` from new API keys and pointed new projects at
`gemini-3.8-flash`, which is GA with the same 1,048,576-token window - so the
single-prompt design is unaffected, but the default had to move.

Two things make that survivable without a code change:

- `<PROVIDER>_MODEL` in `.env` overrides the routed model for any provider
  (`GEMINI_MODEL`, `GROQ_MODEL`, ...). Follow the vendor's rename there.
- The chain now fails over on **any** provider error, not only rate limits and
  5xx. The earlier version threw on anything else, reasoning a bad request
  would fail the same way everywhere. That is wrong for the two most likely
  failures: model names and API keys are both per-provider. A retired model on
  Gemini now simply moves the call to Groq.

When every provider is exhausted the error names the override that fixes it.
`test/failover.test.mjs` pins all of this.

## The web app

### Visual system

An earlier pass of this UI was built in the Tailwind/shadcn register, and that
was the mistake: identical rounded cards, one radius on everything, an
all-caps tracked label above every heading, meta strings joined with middle
dots, monospace for every small label. Those are defaults, not decisions, and
they appear whatever the product is.

This version is built from what the product actually does. Its thesis is that
a machine's reading of an API is **provisional** until a person commits to it,
so the interface makes that distinction visible:

- **Claims** the model made sit on paper behind a left rule, in lighter ink,
  attributed to the documentation page they came from. They are quotations,
  not facts.
- **Decisions** the user makes are flush rows that go solid when chosen.
- **Machine output** - code - is dark. It is a different material from the
  page and is not styled to blend into it.

Consequently surfaces do not share one radius or one shadow, there are no
all-caps labels, and monospace appears only where the content really is a
machine artifact: endpoints, paths, counts, code.

The layout is a top bar, a progress rule and one working column, which is the
shape the approved frames use. Progress is drawn as a single rule divided into
four, filled as far as the build has got: the shape carries the information,
so the steps need no numbered badges on top of it. What the build has
established - the API, its endpoints, how it signs in, what you chose to
collect - sits on one line beneath it, values carrying the weight and labels
staying quiet. Body text stays inside a measure of under 70 characters.

Type is IBM Plex Sans with Plex Mono, chosen because Plex was drawn for
technical documentation, which is this product's input. The one bold moment is
the understanding figure on the review screen, set at 72px as type rather than
as a progress meter; everything around it stays quiet.

`node app/test/shots.mjs` drives the whole wizard in headless Chrome against a
stub model and writes `shots/*.png` for every screen in both themes, which is
how the build gets looked at rather than assumed.

### Two worked examples

`test/examples.test.mjs` runs Calendly and GitHub side by side, offline and
without a key. They were picked because they disagree about nearly everything
an integration has to get right:

|                | Calendly                  | GitHub                        |
|----------------|---------------------------|-------------------------------|
| paging         | cursor token in the body  | offset in a `Link` **header** |
| envelope       | `{ collection: [...] }`   | a bare JSON array             |
| over-rate      | `429`                     | `403` with remaining at 0     |
| addressing     | query parameters          | `{org}` in the path           |
| gated feature  | Activity Log (Enterprise) | Audit Log (Enterprise Cloud)  |

Writing the GitHub example found three real gaps, all of which were fixed:

- **The sandbox only paged cursors.** `page_number`, `offset_limit` and
  `link_header` are all declarable in a spec, but `#page` read
  `params[token_param]` and expected `cur_N`. A page_number request for page 2
  sent `2`, which did not parse, so the mock re-served page one. A connector
  looping until the rows ran out would spin to its page cap and still be
  called green, because every response was a valid 200.
- **Templated paths 404'd.** Routing matched literal paths only, so
  `/orgs/{org}/members` could not be sandboxed at all - which rules out most
  enterprise APIs.
- **Bare arrays came back empty.** The mock always built an object envelope,
  so an endpoint with no `items_path` silently returned no rows.

Each was invisible while Calendly was the only vendor, which is the point of
keeping a second shape in the suite.

To try them live, with a key in `.env`:

```bash
node generate.mjs --url https://developer.calendly.com/api-docs --vendor calendly --lang node
node generate.mjs --url https://docs.github.com/en/rest/users/users --vendor github --lang node
```

### Proving the generate path without a key

The one claim the rest of the suite cannot support is the headline one: point it
at documentation, get a connector. A live Gemini call needs a key and a network,
so no reviewer could run that test.

`test/pipeline.e2e.test.mjs` closes the gap. It stands up a local
OpenAI-compatible server, points `GEMINI_BASE_URL` at it (see `baseUrlFor()` in
`builder/models.mjs`, which also lets a corporate gateway sit in front of the
model), and runs the real `generate.mjs` as a subprocess. Everything except the
model's judgement is exercised for real: request shape, the API key reaching the
provider, response parsing, fence stripping, spec validation, the confidence
gate, the `### FILE:` splitter, the static gates, the repair loop, and the files
landing on disk.

Two things it pins down in particular:

- **The whole doc set goes in one prompt.** The test asserts the request carried
  more than 50,000 characters; the real figure is 99,608. No chunking, no
  retrieval step to tune or get wrong - that is what the 1M-token context buys.
- **The repair loop actually repairs.** The stub deliberately returns unsafe
  code on its first codegen reply. The test asserts the file on disk ends up
  with a page cap and a request timeout, no off-allowlist host and no logged
  credential, and that `run.json` records the repair. A test where the model is
  perfect first time would prove nothing about the part most likely to break.

The second test asserts a 0.41-confidence spec exits non-zero and writes no code
at all - the gate refuses rather than guessing.

`test/mockVendor.test.mjs` proves this with **AcmeDesk**, a second vendor that
differs on every axis the engine touches:

| | Calendly | AcmeDesk |
|---|---|---|
| rows under | `collection` | `results` |
| cursor at | `pagination.next_page_token` | `next_cursor` (top level) |
| page params | `page_token` / `count` | `cursor` / `limit` |
| auth | `Authorization: Bearer …` | `X-Api-Key: …` raw |
| reset header | `X-RateLimit-Reset` | `RateLimit-Reset` |
| gated plan | Enterprise | Business |

Same engine, no vendor-aware branches. Per vendor you supply a spec and
fixture rows; the protocol behaviour is free.

What is *not* generic, stated plainly: the fixture **content** in
`builder/sandbox.mjs` (`calendlyRows`) is Calendly-shaped, and the generated
connector's business logic — "a seat is dormant if it has no meetings and no
sign-ins" — is a SaaS-management opinion, not a universal one. Both are the
parts a human should own.

---

## Deploying to Vercel

There is no build step. `public/` is served exactly as it sits in the
repository -- the browser loads the ES modules itself -- so a deploy is a file
copy, and what you test locally is byte-for-byte what ships.

```bash
npm i -g vercel
vercel                      # preview
vercel --prod               # production
```

Set `GEMINI_API_KEY` in **Project > Settings > Environment Variables**. Add
`GEMINI_API_KEY_2` for a second key on the same provider, and
`NVIDIA_API_KEY`, `OPENROUTER_API_KEY`, `CEREBRAS_API_KEY` or `GROQ_API_KEY`
for the cross-provider chain. `.env` is for local runs only and is never
deployed.

`vercel.json` routes every path to `api/index.mjs`, which mounts the same
`handler` that `server.mjs` uses locally. Vercel serves `public/` from its CDN
first and the function picks up everything else, so there is one request
handler in both places and nothing can drift between them.

**The limit worth knowing before you demo it.** A Vercel function is killed at
`maxDuration`, set here to 60 seconds, which is the Hobby ceiling. Reading the
documentation (step 1 to step 2) takes around 20 seconds and finishes
comfortably. Writing the integration takes 40-60 seconds and can be cut off
mid-stream. On Pro, raise it:

```json
"functions": { "api/index.mjs": { "maxDuration": 300, "memory": 1024 } }
```

Serverless is a poor shape for this workload in general: every request is a
cold process, nothing is shared between them, and the wizard streams progress
for the length of a model call. `SESSIONS` lives in memory, so on Vercel the
process that reads the documentation in step 1 is usually not the one that
generates in step 3. The browser therefore carries the reviewed documentation
back with the generate call, which keeps the original guarantee -- code is
written against the text you approved, never a fresh fetch of the vendor's
site -- without depending on server memory. A direct API caller that sends a
stale `sessionId` and no reviewed text is still refused.

For a live demo in front of someone, run it locally with `npm start`; deploy
for the link.

---

## The gate engines

Two, and the report always says which one ran:

- **parse** — Node's own parser compiles the file, so a syntax error is a real
  parse failure, not a regex guess. JavaScript only.
- **text** — pattern rules. Language-independent, deliberately conservative.

`verify.mjs` prints the split rather than implying parity. A Go connector does
not get the same depth as a JavaScript one, and saying so is cheaper than
having someone discover it.

One rule worth calling out, because it is the difference between a gate that
works and a gate people switch off: `secret_in_log` strips string literals
before looking for a credential-shaped identifier. A log message that mentions
"token" is prose; only an identifier can carry the actual secret.

---

## Which model, and why

**Gemini 3.8 Flash**, with NVIDIA, OpenRouter, Cerebras and Groq behind it.

The expensive part is reading documentation, not writing code. The usual
workaround — chunk the docs and retrieve the relevant parts — is exactly where
integrations break: the rate-limit rule is on one page, the pagination
convention on another, the endpoint on a third. Miss one and you ship code that
looks right and is wrong.

Gemini's 1M-token input window takes the whole specification in one prompt. No
chunking, no retrieval, no missed section — and free on AI Studio, which is what
makes a per-customer, per-vendor generator economically sane.

`fits()` enforces this: the spec stage refuses a provider whose window cannot
hold the full doc set rather than truncating and producing a confidently
incomplete spec. All four stages route to the same model; the chain is ordered
by how much documentation each provider takes in one request, which is why Groq
is last — its free tier caps a single request at 8,000 tokens whatever the
model's window.

### Two levels of fallback

They answer different failures, and the order matters:

1. **Another key, same provider.** `GEMINI_API_KEY_2` (through `_9`, or several
   in one variable separated by commas). Used when a key is out of quota or is
   rejected. Same model, same window, a fresh allowance — the run continues at
   full quality. Make the second key on a different Google account: two keys on
   one account share one quota.
2. **Another provider.** Only once every key for the current provider is spent.
   This keeps the run alive but on a smaller window, so the reading can be
   thinner — which is why it is second, not first.

`npm run doctor` prints how many keys each provider has and whether each one is
accepted.

---

## Layout

```
docs/calendly/          real vendor documentation (generator input)
generate.mjs            the generator — docs in, connector out
verify.mjs              the promotion gate
demo.mjs                narrated pipeline walkthrough

builder/
  models.mjs            provider chain, per-stage routing, context-fit guard
  codegen.mjs           language targets + the codegen contract
  docIngest.mjs         prefers OpenAPI / llms.txt over prose
  spec.mjs              IntegrationSpec — the reviewable contract
  pipeline.mjs          stage orchestration, fetch-based failover client
  gates.mjs             static checks (Node parser for JS, patterns elsewhere)
  sandbox.mjs           mock vendor built from the spec
  env.mjs               dependency-free .env loader

generated/calendly/     reference connector (see table above)
  manifest.json         the extracted spec
  client.mjs            pagination, 429 backoff, runtime egress allowlist
  auth.mjs              PAT + OAuth with single-use refresh rotation
  connector.mjs         seats + usage, graceful degradation
  errors.mjs            retryable vs configuration taxonomy
  run-sync.mjs          the entry point

server.mjs              HTTP server: hosts the API and the UI; exports handler
api/index.mjs           serverless entry point; mounts the same handler
public/                 the UI, served as written -- no build step
  index.html              the shell
  styles.css              the whole design system
  fonts/                  Plus Jakarta Sans + IBM Plex Mono, self-hosted
  app/                    ES modules the browser loads directly
    main.mjs                wizard state, step switching
    chrome.mjs              top bar, stepper, sections, icons, live log
    screens/                one module per step
vercel.json             routes every path to the function
doctor.mjs              checks the build and every provider, and says what is wrong
test/                   acceptance tests the sandbox gate runs
  connector.test.mjs      13 - the generated connector, against the mock vendor
  mockVendor.test.mjs     8  - the mock engine is spec-driven, not Calendly-shaped
  pipeline.e2e.test.mjs   2  - generate.mjs end to end against a stub model
  server.test.mjs         4  - the whole wizard, driven over HTTP
  examples.test.mjs       8  - Calendly and GitHub side by side
  parseFiles.test.mjs    10  - the codegen reply parser, every shape models emit
  resilience.test.mjs    11  - retries, model discovery, quota, chat-capability
  failover.test.mjs       4  - provider failover
SAFEGUARDS.md           deliverable 2
```

## The one thing to know

A connector cannot receive a production credential until `verify.mjs` passes.
That is enforced in code — it exits non-zero — not recommended in a help
article. See `SAFEGUARDS.md`.
