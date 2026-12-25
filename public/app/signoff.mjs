/** The five lines a person approves, worked out from the state of the wizard. */
import { count } from "./chrome.mjs";

const host = (url) => { try { return new URL(/^[a-z]+:\/\//i.test(url) ? url : `https://${url}`).hostname; } catch { return null; } };

/** `settled` is how many of the five have been decided so far. */
export function approval(state, settled) {
  const { review, choices, source, result } = state;
  const r = review?.review;
  const asked = r?.questions.length ?? 0;
  const answered = r?.questions.filter((q) => choices.answers?.[q.id]).length ?? 0;
  const lang = (state.info?.languages ?? []).find((l) => l.id === state.lang)?.label ?? result?.label;
  const from = source.text ? "Text you pasted" : /\.[a-z]{2,}/i.test(source.url ?? "") ? host(source.url) : null;
  return [
    ["Read from", from],
    ["Collects", r && `${choices.scopes.length} of ${count(r.scopes.length, "source")}`],
    ["Keeps", r && `${choices.fields.length} of ${count(r.fields.length, "field")}`],
    ["Questions", r && (asked ? `${answered} of ${asked} answered` : "None to answer")],
    ["Written in", lang],
  ].map(([label, value], i) => ({ label, value, done: i < settled }));
}
