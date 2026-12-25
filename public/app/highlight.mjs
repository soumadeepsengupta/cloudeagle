/** Colour for the code viewer: comments, names, values. Enough to read by, and no library. */
import { h } from "./ui.mjs";

const KEYWORDS = {
  js: "import|export|from|default|const|let|var|function|return|async|await|for|of|in|while|if|else|try|catch|finally|throw|new|class|extends|static|yield|break|continue|switch|case|typeof|instanceof|null|undefined|true|false|this",
  py: "import|from|as|def|class|return|yield|for|in|while|if|elif|else|try|except|finally|raise|with|pass|break|continue|and|or|not|is|None|True|False|lambda|async|await|global|nonlocal",
  go: "package|import|func|return|for|range|if|else|switch|case|default|var|const|type|struct|interface|map|chan|go|defer|select|break|continue|nil|true|false|error|string|int|bool",
};
const rule = {
  js: new RegExp(String.raw`(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(\x60(?:\\[\s\S]|[^\\\x60])*\x60|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|\b(${KEYWORDS.js})\b`, "g"),
  py: new RegExp(String.raw`(#[^\n]*)|("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|\b(${KEYWORDS.py})\b`, "g"),
  go: new RegExp(String.raw`(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(\x60[^\x60]*\x60|"(?:\\.|[^"\\\n])*")|\b(${KEYWORDS.go})\b`, "g"),
};
const kind = (name) => /\.env/.test(name) ? "env" : /\.[mc]?js(on)?$/.test(name) ? "js" : /\.py$/.test(name) ? "py" : /\.go$/.test(name) ? "go" : null;
const span = (cls, text) => h("span", { class: cls }, text);

export function paint(name, text) {
  const k = kind(name), out = [];
  if (!k) return [text];
  if (k === "env") {
    text.split("\n").forEach((line, i, all) => {
      const m = /^([A-Z_0-9a-z]+)(=)([^#]*)(#.*)?$/.exec(line);
      if (/^\s*#/.test(line)) out.push(span("k-c", line));
      else if (m) out.push(span("k-k", m[1]), span("k-p", m[2]), span("k-v", m[3]), m[4] ? span("k-c", m[4]) : "");
      else out.push(line);
      if (i < all.length - 1) out.push("\n");
    });
    return out;
  }
  let at = 0;
  for (const m of text.matchAll(rule[k])) {
    out.push(text.slice(at, m.index), span(m[1] ? "k-c" : m[2] ? "k-v" : "k-k", m[0]));
    at = m.index + m[0].length;
  }
  out.push(text.slice(at));
  return out;
}
