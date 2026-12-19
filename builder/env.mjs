// .env loading, no dependency.
//
// Deliberately not dotenv: the generated connector ships with zero runtime
// dependencies, and a customer who has to `npm install` before their first
// sandbox run is a customer who does not get to a first sandbox run.
import { readFileSync, existsSync } from "node:fs";

export function load(path = ".env", { override = false } = {}) {
  const found = {};
  if (!existsSync(path)) return found;
  for (const raw of readFileSync(path, "utf8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const eq = line.indexOf("=");
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1);
    const hash = value.indexOf("#");
    if (hash > -1) value = value.slice(0, hash);
    value = value.trim();
    if (value.length >= 2 && value[0] === value.at(-1) && (value[0] === '"' || value[0] === "'")) {
      value = value.slice(1, -1);
    }
    if (!key) continue;
    found[key] = value;
    if (override || process.env[key] === undefined) process.env[key] = value;
  }
  return found;
}

// Returns the keys that are missing or blank, for an upfront check.
export const require_ = (...keys) => keys.filter((k) => !(process.env[k] ?? "").trim());
