/**
 * The codegen reply parser.
 *
 * A run failed in the field with "the model returned nothing parseable". The
 * model had written perfectly good files; it had simply labelled them a way
 * the parser did not recognise, because the parser accepted exactly one
 * convention. These are the shapes models actually emit.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFiles } from "../builder/pipeline.mjs";

const BODY = 'const MAX_PAGES = 500;\nexport const ping = () => "ok";';

test("the canonical ### FILE: form still works", () => {
  const files = parseFiles(`### FILE: src/connector.mjs\n\`\`\`js\n${BODY}\n\`\`\``);
  assert.deepEqual(Object.keys(files), ["src/connector.mjs"]);
  assert.match(files["src/connector.mjs"], /MAX_PAGES/);
});

test("other heading levels and no heading at all", () => {
  for (const header of ["## FILE: src/a.mjs", "# FILE: src/a.mjs",
                        "FILE: src/a.mjs", "**FILE: src/a.mjs**"]) {
    const files = parseFiles(`${header}\n\`\`\`js\n${BODY}\n\`\`\``);
    assert.ok(files["src/a.mjs"], `${header} should parse`);
  }
});

test("a comment marker instead of a heading", () => {
  const files = parseFiles(`// FILE: src/client.mjs\n\`\`\`js\n${BODY}\n\`\`\``);
  assert.ok(files["src/client.mjs"]);
});

test("the path in bold or ticks on its own line", () => {
  assert.ok(parseFiles(`**src/auth.mjs**\n\`\`\`js\n${BODY}\n\`\`\``)["src/auth.mjs"]);
  assert.ok(parseFiles("`src/auth.mjs`\n```js\n" + BODY + "\n```")["src/auth.mjs"]);
});

test("the path on the fence line", () => {
  assert.ok(parseFiles("```js src/errors.mjs\n" + BODY + "\n```")["src/errors.mjs"]);
  assert.ok(parseFiles("```mjs:src/errors.mjs\n" + BODY + "\n```")["src/errors.mjs"]);
});

test("a JSON envelope, which some models return despite the instruction", () => {
  const files = parseFiles(JSON.stringify({ files: { "src/a.mjs": BODY, "src/b.mjs": BODY } }));
  assert.deepEqual(Object.keys(files).sort(), ["src/a.mjs", "src/b.mjs"]);
  assert.match(files["src/a.mjs"], /MAX_PAGES/);
});

test("several files in one reply, with prose around them", () => {
  const blob = [
    "Here is the connector you asked for.",
    "### FILE: src/connector.mjs", "```js", BODY, "```",
    "And the client it depends on:",
    "### FILE: src/client.mjs", "```js", BODY, "```",
    "Let me know if you want tests.",
  ].join("\n");
  const files = parseFiles(blob);
  assert.deepEqual(Object.keys(files).sort(), ["src/client.mjs", "src/connector.mjs"]);
  assert.ok(!files["src/connector.mjs"].includes("And the client"),
    "prose between files does not leak into the previous one");
});

test("things that are not files are rejected", () => {
  assert.deepEqual(parseFiles(""), {});
  assert.deepEqual(parseFiles("   "), {});
  assert.deepEqual(parseFiles("I cannot help with that."), {});
  // A label with no filename in it must not become a file.
  assert.deepEqual(parseFiles("### FILE: here you go\n```\nx\n```"), {});
  // An empty body is not a file either.
  assert.deepEqual(parseFiles("### FILE: src/a.mjs\n```\n\n```"), {});
});

test("paths are normalised rather than trusted verbatim", () => {
  const files = parseFiles(`### FILE: ./src/a.mjs\n\`\`\`js\n${BODY}\n\`\`\``);
  assert.ok(files["src/a.mjs"], "a leading ./ is dropped");
  const quoted = parseFiles("### FILE: `src/b.mjs`\n```js\n" + BODY + "\n```");
  assert.ok(quoted["src/b.mjs"], "surrounding ticks are stripped");
});

test("every file ends with exactly one newline", () => {
  const files = parseFiles(`### FILE: src/a.mjs\n\`\`\`js\n${BODY}\n\n\n\`\`\``);
  assert.ok(files["src/a.mjs"].endsWith("\n"));
  assert.ok(!files["src/a.mjs"].endsWith("\n\n"));
});

test("a path in a comment inside the block is enough", () => {
  // What models produce when they drop the requested header entirely.
  const files = parseFiles("```js\n// src/connector.mjs\n" + BODY + "\n```");
  assert.ok(files["src/connector.mjs"], "a // path comment names the file");
  const py = parseFiles("```python\n# calendly/client.py\nMAX = 1\n```");
  assert.ok(py["calendly/client.py"], "a # path comment works too");
});

test("an unlabelled block is still refused rather than given a made-up name", () => {
  assert.deepEqual(parseFiles("```js\nconst x = 1;\n```"), {},
    "no path anywhere means no file; inventing one would break its imports");
});
