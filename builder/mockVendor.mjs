/**
 * A mock vendor built FROM an IntegrationSpec — not hand-written per API.
 *
 * This is what makes the sandbox gate work for any vendor. The response
 * envelope, the pagination mechanics, the rate-limit headers, the auth check
 * and the plan gating are all read off the spec, so a spec for Stripe or
 * HubSpot produces a Stripe- or HubSpot-shaped mock with no new code.
 *
 * The property that matters: adding an endpoint to the spec widens the
 * sandbox automatically, so a customer cannot generate code for an endpoint
 * that has no sandbox coverage.
 *
 * What it deliberately does NOT do is invent realistic business data. Rows
 * come from fixtures the caller supplies, keyed by endpoint name. The mock
 * owns protocol behaviour; the fixtures own content. Conflating the two is
 * how you end up with a mock that only fits one vendor.
 */

/* ---------- dotted-path helpers: the envelope shape lives in the spec ---------- */

export function getPath(obj, path) {
  if (!path) return undefined;
  return path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

export function setPath(obj, path, value) {
  const keys = path.split(".");
  const last = keys.pop();
  let cur = obj;
  for (const k of keys) {
    cur[k] ??= {};
    cur = cur[k];
  }
  cur[last] = value;
  return obj;
}

/* ---------------------------- the mock itself ---------------------------- */

export class MockVendor {
  /**
   * @param spec     an IntegrationSpec
   * @param rows     { endpointName: [...] } fixture rows per endpoint
   * @param plan     the tenant's plan, compared against endpoint.requires_plan
   * @param pageSize forces real pagination regardless of what the client asks
   */
  constructor(spec, { rows = {}, plan = null, pageSize = 2 } = {}) {
    this.spec = spec;
    this.rows = rows;
    this.plan = plan;
    this.pageSize = pageSize;
    this.failures = {};   // { path: [status, ...] } consumed in order
    this.calls = [];
    this.slept = [];
    this.byPath = new Map(spec.endpoints.map((e) => [e.path, e]));
    // Templated paths such as /orgs/{org}/members are the norm outside
    // Calendly, which addresses everything by query string. Matching only
    // literal paths meant any such endpoint 404'd and could not be sandboxed
    // at all -- the connector would look untestable rather than untested.
    this.routes = spec.endpoints.map((e) => ({
      endpoint: e,
      names: [...e.path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]),
      re: new RegExp("^" + e.path
        .replace(/[.*+?^$()|[\]\\]/g, "\\$&")
        .replace(/\{[^}]+\}/g, "([^/]+)") + "$"),
    }));
  }

  /** Injected in place of a real sleep, so retries are instant but observable. */
  sleep = async (ms) => { this.slept.push(Math.round(ms) / 1000); };

  get baseHost() { return new URL(this.spec.base_url).host; }

  async request(method, url, headers = {}) {
    const parsed = new URL(url);
    const path = parsed.pathname;
    const params = Object.fromEntries(parsed.searchParams);

    if (!this.#authOk(headers)) {
      return this.#log(method, path, params, 401,
        { title: "Unauthenticated", message: "The access token is invalid" }, {});
    }

    // scripted transient failures, for proving backoff
    const scripted = this.failures[path];
    if (scripted?.length) {
      const status = scripted.shift();
      const rl = this.spec.rate_limit;
      if (status === rl.retry_status) {
        const h = {};
        if (rl.limit_header) h[rl.limit_header.toLowerCase()] = String(rl.requests ?? 500);
        if (rl.remaining_header) h[rl.remaining_header.toLowerCase()] = "0";
        if (rl.reset_header) h[rl.reset_header.toLowerCase()] = "3";
        return this.#log(method, path, params, status,
          { title: "Too Many Requests", message: "rate limit exceeded" }, h);
      }
      if (status >= 500) {
        return this.#log(method, path, params, status,
          { title: "Internal Server Error",
            message: "The server encountered an unexpected condition." }, {});
      }
    }

    let endpoint = this.byPath.get(path);
    if (!endpoint) {
      for (const route of this.routes) {
        const m = route.re.exec(path);
        if (!m) continue;
        endpoint = route.endpoint;
        // Path parameters read like query parameters to everything downstream,
        // so required-parameter checks and filters keep working unchanged.
        route.names.forEach((name, i) => { params[name] ??= decodeURIComponent(m[i + 1]); });
        break;
      }
    }
    if (!endpoint) {
      return this.#log(method, path, params, 404,
        { title: "Resource Not Found", message: "The server could not find the requested resource." }, {});
    }

    // plan gating, straight off the spec
    if (endpoint.requires_plan && this.plan && this.plan.toLowerCase() !== endpoint.requires_plan.toLowerCase()) {
      return this.#log(method, path, params, 403, {
        title: "Permission Denied",
        message: `Please upgrade your ${this.spec.vendor} account to ${endpoint.requires_plan}.`,
      }, {});
    }

    // required params, straight off the spec
    for (const name of Object.keys(endpoint.required_params ?? {})) {
      if (!params[name]) {
        return this.#log(method, path, params, 400, {
          title: "Invalid Argument", message: "The supplied parameters are invalid.",
          details: [{ parameter: name, message: "required" }],
        }, {});
      }
    }

    const rows = this.rows[endpoint.name] ?? [];

    // a single-resource endpoint: no pagination envelope
    if (!this.#isCollection(endpoint)) {
      const body = {};
      setPath(body, endpoint.items_path, Array.isArray(rows) ? rows[0] ?? {} : rows);
      return this.#log(method, path, params, 200, body, this.#rateHeaders());
    }

    return this.#page(method, path, params, endpoint, this.#applyFilters(rows, params));
  }

  async postForm(url, form) {
    if (form.grant_type !== "refresh_token") {
      return { status: 400, body: { title: "Invalid Argument", message: "unsupported grant" }, headers: {} };
    }
    return {
      status: 200,
      headers: {},
      body: {
        access_token: "at_rotated",
        // Rotation, when the spec says the vendor rotates.
        refresh_token: this.spec.auth.refresh_token_rotates
          ? `rt_${this.calls.length + 1}` : form.refresh_token,
        expires_in: 7200,
      },
    };
  }

  /* ------------------------------ internals ------------------------------ */

  #authOk(headers) {
    const { header, scheme } = this.spec.auth;
    const value = headers[header] ?? headers[header?.toLowerCase()] ?? "";
    return scheme ? String(value).startsWith(scheme + " ") : Boolean(value);
  }

  // A collection endpoint is one whose items_path matches the spec's
  // pagination items_path — that is how the spec distinguishes the two shapes.
  #isCollection(endpoint) {
    return endpoint.items_path === this.spec.pagination.items_path;
  }

  #applyFilters(rows, params) {
    // Generic time-window filtering: any param pair named min_*/max_* is
    // applied against the field it names. Works for Calendly's
    // min_start_time as well as anyone else's min_created_at.
    let out = rows;
    for (const [key, value] of Object.entries(params)) {
      const m = /^(min|max)_(.+)$/.exec(key);
      if (!m) continue;
      const [, bound, field] = m;
      out = out.filter((r) => {
        const v = r[field];
        if (v === undefined) return true;
        return bound === "min" ? v >= value : v <= value;
      });
    }
    return out;
  }

  /**
   * Paging, by the kind the spec declares.
   *
   * This used to assume cursor semantics for every spec, reading
   * `params[token_param]` and expecting a `cur_N` value. For the other four
   * declared kinds that silently mis-paged: a page_number request for page 2
   * sent "2", which did not parse as a cursor, so the mock returned the FIRST
   * window again. A connector looping until the rows ran out would spin to its
   * page cap against the sandbox and still be called green, because every
   * response was a valid 200. A sandbox that cannot page the way the real
   * vendor pages is not testing the part most likely to break.
   */
  #page(method, path, params, endpoint, rows) {
    const p = this.spec.pagination;
    const asked = Number(params[p.size_param] ?? this.pageSize);
    const size = Math.max(1, Math.min(asked || this.pageSize, this.pageSize));
    const token = params[p.token_param];

    let offset = 0;
    switch (p.kind) {
      case "page_number": {
        const page = Math.max(1, Number(token ?? 1) || 1);
        offset = (page - 1) * size;
        break;
      }
      case "offset_limit":
      case "link_header":
        offset = Math.max(0, Number(token ?? 0) || 0);
        break;
      case "none":
        offset = 0;
        break;
      case "cursor":
      default:
        offset = token?.startsWith?.("cur_") ? Number(token.split("_").at(-1)) || 0 : 0;
    }

    const window = p.kind === "none" ? rows : rows.slice(offset, offset + size);
    const nextOffset = offset + size;
    const more = p.kind !== "none" && nextOffset < rows.length;

    // What the client sends back to ask for the next page, in this kind's terms.
    const nextToken = !more ? null
      : p.kind === "page_number" ? String(Math.floor(offset / size) + 2)
      : p.kind === "cursor" ? `cur_${nextOffset}`
      : String(nextOffset);

    // Not every API wraps its rows. GitHub and many others return a bare JSON
    // array, which an envelope-only mock cannot express: setPath() with an
    // empty items_path silently wrote nothing and the connector saw no rows.
    const itemsPath = endpoint.items_path || p.items_path || "";
    const bare = itemsPath === "";
    const body = bare ? window : {};
    if (!bare) {
      setPath(body, itemsPath, window);
      if (p.next_token_path) setPath(body, p.next_token_path, nextToken);
    }

    const nextUrl = more
      ? `${this.spec.base_url}${path}?${p.token_param}=${nextToken}&${p.size_param}=${size}`
      : null;
    if (p.next_url_path) setPath(body, p.next_url_path, nextUrl);

    // sibling count/previous fields, where the envelope has a container
    const containerPath = !bare && p.next_token_path?.includes(".")
      ? p.next_token_path.split(".").slice(0, -1).join(".") : null;
    if (containerPath) {
      const container = getPath(body, containerPath);
      if (container && typeof container === "object") {
        container.count = window.length;
        container.previous_page = null;
        container.previous_page_token = null;
      }
    }

    const headers = { ...this.#rateHeaders(), "x-request-id": `req_${this.calls.length}` };
    // GitHub-style APIs carry the next page in a Link header and nothing in the
    // body, so a connector for one has to read headers to page at all.
    if (p.kind === "link_header") {
      const links = [];
      if (nextUrl) links.push(`<${nextUrl}>; rel="next"`);
      const lastOffset = Math.max(0, (Math.ceil(rows.length / size) - 1) * size);
      links.push(`<${this.spec.base_url}${path}?${p.token_param}=${lastOffset}` +
                 `&${p.size_param}=${size}>; rel="last"`);
      headers.link = links.join(", ");
    }

    return this.#log(method, path, params, 200, body, headers);
  }

  #rateHeaders() {
    const rl = this.spec.rate_limit;
    const h = {};
    if (rl.limit_header) h[rl.limit_header.toLowerCase()] = String(rl.requests ?? 500);
    if (rl.remaining_header) h[rl.remaining_header.toLowerCase()] = "498";
    return h;
  }

  #log(method, path, params, status, body, headers) {
    this.calls.push({ method, path, params, status });
    return { status, body, headers };
  }
}
