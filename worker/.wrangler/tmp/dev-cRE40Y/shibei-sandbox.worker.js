var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// shibei-sandbox.worker.ts
var SESSION_RE = /^\/v1\/session(\/[A-Za-z0-9-]+)?(\/(run|files))?$/;
var CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers": "authorization, content-type"
};
var shibei_sandbox_worker_default = {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === "/health") return new Response("ok", { headers: CORS });
    if (!SESSION_RE.test(url.pathname)) return err(404, "\u672A\u77E5\u8DEF\u5F84");
    const auth = req.headers.get("authorization") ?? "";
    if (auth !== `Bearer ${env.SHIBEI_WORKER_TOKEN}`) return err(401, "unauthorized");
    const headers = new Headers({ authorization: `Bearer ${env.UPSTREAM_TOKEN}`, "content-type": "application/json" });
    let body = null;
    if (req.method !== "GET" && req.method !== "DELETE") {
      const payload = await req.json().catch(() => null);
      const refs = Object.values(payload?.opts?.secretRefs ?? {});
      if (refs.length > 0) {
        const allowed = new Set((env.ALLOWED_SECRET_REFS ?? "").split(",").map((s) => s.trim()).filter(Boolean));
        for (const r of refs) {
          if (!allowed.has(r)) return err(403, `\u5BC6\u94A5\u5F15\u7528\u4E0D\u5728\u767D\u540D\u5355\uFF1A${r}`);
        }
      }
      body = JSON.stringify(payload ?? {});
    }
    try {
      const upHost = new URL(env.UPSTREAM_URL).hostname;
      if (env.ALLOW_PRIVATE_UPSTREAM !== "1" && (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[?::1)/i.test(upHost) || upHost.endsWith(".local"))) {
        return err(502, `\u4E0A\u6E38\u5730\u5740\u662F\u5185\u7F51\u4FDD\u7559\u6BB5\uFF0C\u516C\u7F51 Worker \u5230\u4E0D\u4E86\uFF1A${upHost}\u3002sandboxd \u9700\u8981\u516C\u7F51\u5165\u53E3\uFF08\u96A7\u9053\u6216\u516C\u7F51\u4E3B\u673A\uFF09\u3002`);
      }
      const up = await fetch(env.UPSTREAM_URL.replace(/\/+$/, "") + url.pathname, {
        method: req.method,
        headers,
        body
      });
      const out = new Response(up.body, { status: up.status, headers: up.headers });
      for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v);
      return out;
    } catch (e) {
      return err(502, `\u4E0A\u6E38 sandboxd \u4E0D\u53EF\u8FBE\uFF1A${String(e?.message ?? e)}`);
    }
  }
};
function err(code, message) {
  return new Response(JSON.stringify({ error: message }), { status: code, headers: { "content-type": "application/json", ...CORS } });
}
__name(err, "err");

// ../../../Library/pnpm/store/v11/links/@/wrangler/4.158.0/d572ad99989a905abd67bb4bd3dcb0bee3a2163047d7822e01ba726a6259bf85/node_modules/wrangler/templates/middleware/middleware-ensure-req-body-drained.ts
var drainBody = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } finally {
    try {
      if (request.body !== null && !request.bodyUsed) {
        const reader = request.body.getReader();
        while (!(await reader.read()).done) {
        }
      }
    } catch (e) {
      console.error("Failed to drain the unused request body.", e);
    }
  }
}, "drainBody");
var middleware_ensure_req_body_drained_default = drainBody;

// ../../../Library/pnpm/store/v11/links/@/wrangler/4.158.0/d572ad99989a905abd67bb4bd3dcb0bee3a2163047d7822e01ba726a6259bf85/node_modules/wrangler/templates/middleware/middleware-miniflare3-json-error.ts
function reduceError(e) {
  return {
    name: e?.name,
    message: e?.message ?? String(e),
    stack: e?.stack,
    cause: e?.cause === void 0 ? void 0 : reduceError(e.cause)
  };
}
__name(reduceError, "reduceError");
var jsonError = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } catch (e) {
    const error = reduceError(e);
    const body = JSON.stringify(error);
    const headers = {
      "Content-Type": "application/json",
      "MF-Experimental-Error-Stack": "true"
    };
    const encoded = encodeURIComponent(body);
    if (encoded.length <= 8192) {
      headers["MF-Experimental-Error-Stack-Payload"] = encoded;
    }
    return new Response(body, { status: 500, headers });
  }
}, "jsonError");
var middleware_miniflare3_json_error_default = jsonError;

// .wrangler/tmp/bundle-upagV0/middleware-insertion-facade.js
var __INTERNAL_WRANGLER_MIDDLEWARE__ = [
  middleware_ensure_req_body_drained_default,
  middleware_miniflare3_json_error_default
];
var middleware_insertion_facade_default = shibei_sandbox_worker_default;

// ../../../Library/pnpm/store/v11/links/@/wrangler/4.158.0/d572ad99989a905abd67bb4bd3dcb0bee3a2163047d7822e01ba726a6259bf85/node_modules/wrangler/templates/middleware/common.ts
var __facade_middleware__ = [];
function __facade_register__(...args) {
  __facade_middleware__.push(...args.flat());
}
__name(__facade_register__, "__facade_register__");
function __facade_invokeChain__(request, env, ctx, dispatch, middlewareChain) {
  const [head, ...tail] = middlewareChain;
  const middlewareCtx = {
    dispatch,
    next(newRequest, newEnv) {
      return __facade_invokeChain__(newRequest, newEnv, ctx, dispatch, tail);
    }
  };
  return head(request, env, ctx, middlewareCtx);
}
__name(__facade_invokeChain__, "__facade_invokeChain__");
function __facade_invoke__(request, env, ctx, dispatch, finalMiddleware) {
  return __facade_invokeChain__(request, env, ctx, dispatch, [
    ...__facade_middleware__,
    finalMiddleware
  ]);
}
__name(__facade_invoke__, "__facade_invoke__");

// .wrangler/tmp/bundle-upagV0/middleware-loader.entry.ts
var __Facade_ScheduledController__ = class ___Facade_ScheduledController__ {
  constructor(scheduledTime, cron, noRetry) {
    this.scheduledTime = scheduledTime;
    this.cron = cron;
    this.#noRetry = noRetry;
  }
  scheduledTime;
  cron;
  static {
    __name(this, "__Facade_ScheduledController__");
  }
  #noRetry;
  noRetry() {
    if (!(this instanceof ___Facade_ScheduledController__)) {
      throw new TypeError("Illegal invocation");
    }
    this.#noRetry();
  }
};
function wrapExportedHandler(worker) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return worker;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  const fetchDispatcher = /* @__PURE__ */ __name(function(request, env, ctx) {
    if (worker.fetch === void 0) {
      throw new Error("Handler does not export a fetch() function.");
    }
    return worker.fetch(request, env, ctx);
  }, "fetchDispatcher");
  return {
    ...worker,
    fetch(request, env, ctx) {
      const dispatcher = /* @__PURE__ */ __name(function(type, init) {
        if (type === "scheduled" && worker.scheduled !== void 0) {
          const controller = new __Facade_ScheduledController__(
            Date.now(),
            init.cron ?? "",
            () => {
            }
          );
          return worker.scheduled(controller, env, ctx);
        }
      }, "dispatcher");
      return __facade_invoke__(request, env, ctx, dispatcher, fetchDispatcher);
    }
  };
}
__name(wrapExportedHandler, "wrapExportedHandler");
function wrapWorkerEntrypoint(klass) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return klass;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  return class extends klass {
    #fetchDispatcher = /* @__PURE__ */ __name((request, env, ctx) => {
      this.env = env;
      this.ctx = ctx;
      if (super.fetch === void 0) {
        throw new Error("Entrypoint class does not define a fetch() function.");
      }
      return super.fetch(request);
    }, "#fetchDispatcher");
    #dispatcher = /* @__PURE__ */ __name((type, init) => {
      if (type === "scheduled" && super.scheduled !== void 0) {
        const controller = new __Facade_ScheduledController__(
          Date.now(),
          init.cron ?? "",
          () => {
          }
        );
        return super.scheduled(controller);
      }
    }, "#dispatcher");
    fetch(request) {
      return __facade_invoke__(
        request,
        this.env,
        this.ctx,
        this.#dispatcher,
        this.#fetchDispatcher
      );
    }
  };
}
__name(wrapWorkerEntrypoint, "wrapWorkerEntrypoint");
var WRAPPED_ENTRY;
if (typeof middleware_insertion_facade_default === "object") {
  WRAPPED_ENTRY = wrapExportedHandler(middleware_insertion_facade_default);
} else if (typeof middleware_insertion_facade_default === "function") {
  WRAPPED_ENTRY = wrapWorkerEntrypoint(middleware_insertion_facade_default);
}
var middleware_loader_entry_default = WRAPPED_ENTRY;
export {
  __INTERNAL_WRANGLER_MIDDLEWARE__,
  middleware_loader_entry_default as default
};
//# sourceMappingURL=shibei-sandbox.worker.js.map
