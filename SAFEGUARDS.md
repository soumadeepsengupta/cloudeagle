# Safeguards

**The problem:** we hand non-developers generated code that will hold a
production API credential.

**The answer on sandbox-vs-prod:** yes — but a sandbox the *customer opts into*
is theatre. Most skip it, and the ones who need it most skip it fastest. It has
to be a gate the product enforces.

Diagram of this flow: Figma → page `Screens` → frame `05 — Safeguards`.

---

## The promotion path

```mermaid
flowchart LR
    A[Vendor docs<br/><i>10 files</i>] --> B[Gemini reads all of it<br/><i>one prompt, no chunking</i>]
    B --> C{{"GATE 1 · structural<br/>Spec, in plain English"}}
    C --> D{{"GATE 2 · human<br/>A person approves"}}
    D --> E[Gemini writes the code<br/><i>from the spec, not the docs</i>]
    E --> F{{"GATE 3 · automatic<br/>Static gates, 8 rules"}}
    F --> G{{"GATE 4 · behavioural<br/>Sandbox run, mock vendor"}}
    G --> H{{"GATE 5 · human<br/>A person promotes"}}
    H --> I[Production credential issued]

    F -. blocking finding .-> E
```

The repair loop is the only edge that goes backwards. Gate 4 runs on the
customer's machine: `verify.mjs` ships in every download and exits non-zero at
gates 3 and 4, and `npm start` will not touch a real account until it has
passed. That is Node.js only. Python and Go stop at gate 3 plus a compile check.

---

## What each gate stops

| Gate | Type | Rejects | Why a model produces this |
|---|---|---|---|
| 1 | structural | Command line: confidence < 0.70, cursor paging with no cursor path, zero user endpoints. Web app: no endpoints at all stops; the others are shown as a warning the reviewer can continue past | Docs were ambiguous and the model filled the gap |
| 2 | human | A guess presented as fact | 3 open questions are shown *as questions*, not resolved silently |
| 3 | automatic | Off-allowlist host, credential in a log line, write verb in a read-only connector, missing timeout, no 429 handling, unbounded paging | All produce code that looks correct and passes a happy-path test |
| 4 | behavioural | Backoff that doesn't wait, retry on a 401, cursor loop that never ends, 403 that kills the sync | Only observable by running it against adversarial conditions |
| 5 | human | Everything above passing but the numbers looking wrong | The first real-data check is a person's |

---

## Why a spec, not code

```mermaid
flowchart TD
    X[800 lines of generated code] -->|"nobody reads this carefully"| Y[Rubber-stamped]
    Z[40 lines of structured spec] -->|"readable in 60 seconds"| W[Actually reviewed]
```

A hallucinated field name is obvious in a spec and nearly invisible inside
working-looking code. The spec is also the audit record — when a sync returns
wrong numbers six months later, `spec.json` says what the generator believed.

---

## Vendor-neutrality of the gates

| Layer | Generic? |
|---|---|
| Spec extraction, codegen, repair loop | yes — vendor is a parameter |
| Static gates | yes — allowlist and read-only flag are inputs |
| Sandbox protocol (envelope, paging, limits, auth, plan gating) | yes — read off the spec |
| Sandbox fixture *content* | no — per vendor, by design |
| Connector business logic (what "dormant" means) | no — a product opinion |

The first three are what make the gate meaningful for an API nobody has seen
before. The last two are where a human should be making the call anyway.

---

## Blast radius

| Control | Enforced where |
|---|---|
| Read-only by default | Write verb = blocking finding, `gates.mjs` |
| Egress allowlist | Runtime, in `client.mjs` — refuses even if a response body redirects it |
| Follows cursor *token*, not vendor's `next_page` URL | `client.mjs` — a malicious next-page link cannot redirect the sync |
| Bounded paging + repeated-cursor detection | `client.mjs` |
| Scope minimisation | Screen 2 — PII fields off by default and flagged |
| Credential never stored by us | `.env` is local and git-ignored; runbook's last step deletes it |
| OAuth rotation | `OAuth2Auth` refuses to construct without an `onRotate` callback |

---

## Degradation, not failure

Calendly's activity log is Enterprise-only. A naive connector aborts on that 403.

```mermaid
flowchart LR
    A[Sync starts] --> B{activity_log available?}
    B -->|yes| C[last_activity_at populated]
    B -->|403 plan| D[capability_gap recorded<br/>sync continues]
    C --> E{usage signal collected?}
    D --> E
    E -->|yes, and empty| F[inactive]
    E -->|no signal| G[unknown — never 'inactive']
```

`inactive` is only returned when a signal was genuinely collected and came back
empty — never when it was merely unavailable. Taking a licence off a real
person because an endpoint 403'd is the worst outcome this system can produce.

---

## What we are accepting

| Risk | Mitigation | Residual |
|---|---|---|
| Model wrong in ways gates can't catch (valid but incorrect field mapping) | Spec review + sandbox report | Neither is a proof |
| Docs wrong about the real API | Mock inherits the error | First production run is manual and supervised |
| Free-tier rate limits | Provider chain fails over | Run record names which provider produced each stage |
| Python/Go analysed by pattern, not parsed | Same rule set, shallower engine | `verify.mjs` prints which engine each file received |
