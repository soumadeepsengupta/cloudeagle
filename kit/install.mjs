/**
 * The stand-in. Loaded before the connector, it answers every request the
 * connector makes, so nothing leaves this machine.
 *
 * It is built from spec.json -- the reading of the vendor's documentation that
 * was approved on the review screen -- not written by hand for one vendor.
 */
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { MockVendor } from "./mockVendor.mjs";

const read = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), "utf8"));
const spec = read("./spec.json"), rows = read("./rows.json");
const base = new URL(spec.base_url);
const prefix = base.pathname.replace(/\/+$/, "");
const mock = new MockVendor(spec, { rows, plan: process.env.STANDIN_PLAN || null, pageSize: 2 });

// Trouble to cause, once, on the first request for people: "429,500".
let trouble = (process.env.STANDIN_TROUBLE ?? "").split(",").map(Number).filter(Boolean);
const people = spec.endpoints.find((e) => e.purpose === "users") ?? spec.endpoints[0];
const isPeople = new RegExp("^" + (people?.path ?? "/").replace(/[.*+?^$()|[\]\\]/g, "\\$&")
  .replace(/\{[^}]+\}/g, "[^/]+") + "$");

const blocked = [];
const refuse = (what) => {
  blocked.push(what);
  const e = new Error(`stand-in: refused a connection to ${what}. Nothing real is reachable from a practice run.`);
  e.code = "ESTANDIN";
  return e;
};

globalThis.fetch = async (input, init) => {
  const req = new Request(input, init);
  if (process.env.STANDIN_REFUSE) {        // the vendor will not accept the key
    mock.calls.push({ method: req.method, path: new URL(req.url).pathname, status: 401 });
    return new Response('{"message":"unauthenticated"}', { status: 401, headers: { "content-type": "application/json" } });
  }
  const url = new URL(req.url);
  const headers = Object.fromEntries(req.headers);
  let out;
  if (spec.auth.token_url && url.href.split("?")[0] === spec.auth.token_url && req.method === "POST") {
    out = await mock.postForm(url.href, Object.fromEntries(new URLSearchParams(await req.text())));
  } else {
    if (url.host !== base.host) throw refuse(url.host);
    // base_url may carry a version folder that the endpoint paths leave out.
    if (prefix && url.pathname.startsWith(prefix + "/") &&
        !spec.endpoints.some((e) => e.path.startsWith(prefix + "/"))) {
      url.pathname = url.pathname.slice(prefix.length);
    }
    if (req.method !== "GET") out = { status: 405, body: { message: "read only" }, headers: {} };
    else {
      if (trouble.length && isPeople.test(url.pathname)) {
        mock.failures[url.pathname] = trouble;
        trouble = [];
      }
      out = await mock.request(req.method, url.href, headers);
    }
  }
  return new Response(JSON.stringify(out.body),
    { status: out.status, headers: { "content-type": "application/json", ...out.headers } });
};

// The connector is meant to use fetch. If it reaches for anything else the
// practice run has to stop, not quietly go out to the real vendor.
for (const mod of [http, https]) {
  mod.request = mod.get = (o) => { throw refuse(typeof o === "string" ? o : o?.hostname ?? o?.host ?? "the network"); };
}
syncBuiltinESMExports();

if (process.env.STANDIN_REPORT) {
  process.on("exit", () => {
    try {
      writeFileSync(process.env.STANDIN_REPORT, JSON.stringify({
        blocked, calls: mock.calls.map(({ method, path, status }) => ({ method, path, status })),
      }));
    } catch { /* the caller treats a missing report as a failed run */ }
  });
}
