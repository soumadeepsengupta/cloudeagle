import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";

const CODE = new Set([".mjs", ".js", ".cjs", ".py", ".go"]);
const OURS = new Set(["standin", "node_modules", "start.mjs", "verify.mjs", "__pycache__"]);

/** The connector's own code: { "src/client.mjs": "..." }, without this kit. */
export function codeFiles(root, dir = root, out = {}) {
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith(".") || (dir === root && OURS.has(name)) || name === "node_modules") continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) codeFiles(root, full, out);
    else if (CODE.has(extname(name))) out[relative(root, full).replaceAll("\\", "/")] = readFileSync(full, "utf8");
  }
  return out;
}

/** Changes when any line of the connector changes, and not when .env does. */
export function fingerprint(root) {
  const h = createHash("sha256");
  for (const [p, s] of Object.entries(codeFiles(root))) h.update(p).update("\0").update(s).update("\0");
  return h.digest("hex");
}

export function loadEnv(path) {
  if (!existsSync(path)) return;
  for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(raw);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/\s+#.*$/, "").trim().replace(/^(["'])(.*)\1$/, "$2");
  }
}
