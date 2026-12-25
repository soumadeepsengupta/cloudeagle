/**
 * The eight safety checks, in the words of someone who does not read code, and
 * how each one came out. The rules themselves live in builder/gates.mjs.
 */
import { h } from "./ui.mjs";
import { Glyph, Icon } from "./chrome.mjs";

const CHECKS = [
  ["syntax", "The code compiles", "A syntax error cannot reach you"],
  ["forbidden_call", "Runs no hidden commands", "Nothing that could run other programs"],
  ["secret_in_log", "Keeps keys out of the logs", "No password or token is ever written down"],
  ["write_in_readonly", "Only reads, never changes anything", "No create, edit or delete calls"],
  ["no_timeout", "Gives up on a call that hangs", "Every request has a deadline"],
  ["egress", (v) => `Contacts ${v} and nowhere else`, (v, hosts) => hosts.length ? `Only ${hosts.join(" and ")}` : "Only the vendor's own address"],
  ["no_rate_limit_handling", (v) => `Slows down when ${v} asks`, "Waits when told it is going too fast"],
  ["unbounded_pagination", "Stops paging at a limit", "Cannot loop forever"],
];
export const SECURITY = new Set(["forbidden_call", "secret_in_log", "write_in_readonly", "egress"]);

const base = (p) => p.split("/").pop();
export const where = (f) => !f.file ? "" : base(f.file) + (f.line ? `, line ${f.line}` : "");
export const says = (f) => (where(f) ? `${where(f)}: ` : "") + f.message;

/** The blocking findings, read back out of the one-line-each summary the server streams. */
export const fromSummary = (text = "") => text.split("\n").flatMap((line) => {
  const m = /^\s+\[BLOCK\s*\]\s+(\S+)\s+(.*)$/.exec(line);
  if (!m) return [];
  const at = /^(\S+\.\w+)(?::(\d+))?\s+(.*)$/.exec(m[2]);
  return [{ rule: m[1], file: at?.[1] ?? "", line: Number(at?.[2] ?? 0), message: at?.[3] ?? m[2] }];
});

/**
 * phase: "waiting", "never" (nothing arrived to check), "rewriting" or "final".
 * A file that does not compile is not looked at any further, so when that is
 * the failure the other seven are not called passed.
 */
export function outcomes({ phase, findings = [], compiled = true, vendor, hosts = [], detail = false }) {
  const by = new Map(findings.map((f) => [f.rule, f]));
  const cutShort = by.has("syntax");
  return CHECKS.map(([rule, title, about]) => {
    const text = (t) => typeof t === "function" ? t(vendor, hosts) : t;
    const f = by.get(rule);
    const [state, word] = phase === "waiting" ? ["waiting", "waiting"]
      : phase === "never" ? ["waiting", "did not run"]
      : f ? (phase === "rewriting" ? ["rewriting", "being rewritten"] : ["failed", "failed"])
      : rule === "syntax" && !compiled ? ["skipped", "not compiled"]
      : cutShort ? ["skipped", "not finished"]
      : ["passed", "passed"];
    return { rule, title: text(title), detail: f ? says(f) : detail ? text(about) : "", state, word };
  });
}

const LOOK = { passed: ["check", "t-secure"], failed: ["cross", "t-risk"], rewriting: ["repeat", "t-warn"],
               waiting: ["circle", "t-3"], skipped: ["minus", "t-3"] };
const WORD = { passed: "t-secure", failed: "t-risk", rewriting: "t-warn" };

export const Gates = (list) => h("div", { class: "gates" }, list.map((c) =>
  h("div", { class: "gate", "data-state": c.state },
    LOOK[c.state] ? Icon(LOOK[c.state][0], 18, LOOK[c.state][1]) : Glyph(18),
    h("div", { class: "words" }, h("h4", null, c.title), c.detail ? h("p", { class: "small" }, c.detail) : null),
    h("span", { class: `micro ${WORD[c.state] ?? "t-2"}` }, c.word))));
