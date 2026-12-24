/**
 * Talking to the builder API.
 *
 * Both wizard calls stream server-sent events: generation makes several model
 * calls and takes tens of seconds, and a spinner that might equally mean
 * "working" or "hung" is not an acceptable thing to show someone who has just
 * handed over an API key. EventSource cannot issue a POST, so the frames are
 * parsed by hand off the fetch body.
 */

/**
 * The server sends something at least every ten seconds while it works, so this
 * much silence means it is gone and not that it is thinking.
 */
const SILENCE_MS = 45_000;

const CUT_OFF = ["The connection was lost before this finished.",
                 "Nothing you entered has been lost. Check your internet connection, then try again."];

export async function streamPost(url, body, { onLog, onDone, onError, signal }) {
  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (signal?.aborted) return;
    return onError("Could not reach the server.",
      `Check your internet connection, then try again.\n\nTechnical detail: ${e.message}`);
  }

  if (!res.ok || !res.body) {
    let detail = "";
    try { detail = (await res.json()).error ?? ""; } catch { /* not JSON: the platform answered, not the app */ }
    if (res.status === 413) {
      return onError("That is too much text to send at once.",
        "Paste just the parts on signing in, users and activity, or give the address of one page.");
    }
    if (res.status === 504) return onError(...CUT_OFF);
    return onError("Something went wrong on the server.",
      `Try again in a minute.\n\nTechnical detail: ${res.status} ${detail}`.trim());
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  // Whether the run said how it ended. A stream that simply stops used to leave
  // the page saying "working" for ever, which is what happened every time the
  // host cut the server off.
  let settled = false;

  while (!settled) {
    let chunk, timer;
    try {
      chunk = await Promise.race([
        reader.read(),
        new Promise((_, no) => { timer = setTimeout(() => no(new Error("silent")), SILENCE_MS); }),
      ]);
    } catch {
      if (signal?.aborted) return;
      reader.cancel().catch(() => {});
      return onError(...CUT_OFF);
    } finally { clearTimeout(timer); }
    if (chunk.done) break;

    buffer += decoder.decode(chunk.value, { stream: true });
    const frames = buffer.split("\n\n");
    buffer = frames.pop() ?? "";

    for (const frame of frames) {
      const event = /^event: (.+)$/m.exec(frame)?.[1];
      const data = frame.split("\n")
        .filter((l) => l.startsWith("data: "))
        .map((l) => l.slice(6)).join("\n");
      if (!event || !data) continue;

      let parsed;
      try { parsed = JSON.parse(data); } catch { continue; }
      if (event === "log") onLog?.(parsed);
      else if (event === "done") { settled = true; onDone?.(parsed); }
      else if (event === "error") { settled = true; onError?.(parsed.message, parsed.detail); }
    }
  }
  if (!settled && !signal?.aborted) onError(...CUT_OFF);
}

/** Render a pipeline event as a sentence someone non-technical can follow. */
export function describe(e) {
  const k = `${e.stage}:${e.event}`;
  switch (k) {
    case "docs:start":   return { text: "Fetching the documentation…" };
    case "docs:done":    return { tone: "hi", text:
      `Read ${e.files.length} file(s), ${e.chars.toLocaleString()} characters ` +
      `(~${e.tokensEstimate.toLocaleString()} tokens) — sent in a single prompt, not chunked.` };
    case "docs:entry_skipped": return { text:
      `The page you gave could not be used (${e.reason}), so the site's own index was read instead.` };
    case "spec:retry":   return { text: "The reply came back garbled, so it is being asked again…" };
    case "repair:unavailable": return { tone: "er", text: "The model could not be reached to correct it." };
    case "docs:trimmed": return { tone: "er", text:
      e.from && e.to
        ? `No available model accepts ${e.from.toLocaleString()} tokens in one request, so only ` +
          `the first ${e.to.toLocaleString()} tokens of documentation were read. The result will ` +
          `be less complete — a provider with a larger allowance is worth adding.`
        : "The documentation was trimmed to fit the provider's request limit, so the reading is partial." };
    case "spec:start":   return { text: "Asking the model to map the API…" };
    case "spec:done":    return { tone: "hi", text:
      `Mapped ${e.endpoints} endpoint(s) from the documentation (${e.model}).` };
    case "spec:unparseable": return { tone: "er", text: `Model reply was not valid JSON: ${e.message}` };
    case "codegen:start": return { text: "Writing the connector…" };
    case "codegen:done":  return { tone: "hi", text: `Wrote ${e.files.length} file(s) (${e.model}).` };
    case "codegen:reformatting": return {
      text: "Its reply was not in the expected shape — asking it to re-emit the same code, labelled." };
    case "codegen:recovered": return { tone: "hi", text:
      `Recovered ${e.files.length} file(s) from the reformatted reply.` };
    case "codegen:unparseable": return { tone: "er", text: "The model returned nothing parseable." };
    case "gates:checked": return e.blocking
      ? { tone: "er", text: `Safety checks: ${e.blocking} blocking issue(s) found.` }
      : { tone: "hi", text: `Safety checks passed (${e.coverage.parse.length} file(s) compiled).` };
    case "repair:start":  return { text: `Sending ${e.blocking} issue(s) back to the model to fix…` +
      (e.findings?.[0] ? ` First: ${e.findings[0].file} ${e.findings[0].message}` : "") };
    case "repair:done":   return { tone: "hi", text: `Rewrote ${e.rewrote.join(", ")}.` };
    case "repair:unparseable": return { tone: "er", text: "The repair attempt produced nothing usable." };
    default:              return { text: `${e.stage}: ${e.event}` };
  }
}
