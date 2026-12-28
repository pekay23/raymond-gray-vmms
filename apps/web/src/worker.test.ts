import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { once } from "node:events";
import { after, before, test } from "node:test";
import apiProxyWorker from "./api-proxy.js";
import worker, { proxyApi, proxyPrivateApi } from "./worker.js";
import { proxyVercelApi, vercelProductionApiOrigin } from './vercel-proxy.js';

let apiOrigin = "";
let server: ReturnType<typeof createServer>;
let lastRequest: { url: string; method: string; headers: IncomingMessage["headers"]; body: string } | undefined;

function capturedRequest() {
  return lastRequest as { url: string; method: string; headers: IncomingMessage["headers"]; body: string } | undefined;
}

function respond(_request: IncomingMessage, response: ServerResponse, status: number, headers: Record<string, string | string[]>, body: string) {
  response.writeHead(status, headers);
  response.end(body);
}

before(async () => {
  server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    lastRequest = {
      url: request.url ?? "",
      method: request.method ?? "",
      headers: request.headers,
      body: Buffer.concat(chunks).toString("utf8"),
    };

    if (request.url?.startsWith("/api/v1/auth/oidc/start")) {
      respond(request, response, 302, {
        location: "https://accounts.google.com/o/oauth2/v2/auth",
        "set-cookie": ["vmms_csrf=signed; Path=/; SameSite=Strict", "vmms_session=session; Path=/; HttpOnly; SameSite=Strict"],
      }, "");
      return;
    }
    if (request.url?.startsWith("/api/v1/failure")) {
      response.destroy(new Error("synthetic upstream disconnect"));
      return;
    }
    respond(request, response, 409, { "content-type": "application/json", "cache-control": "public, max-age=3600" }, JSON.stringify({ ok: true }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  apiOrigin = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  server.close();
  await once(server, "close");
});

test("API requests use the fixed origin and preserve path, query, auth and body", async () => {
  lastRequest = undefined;
  const response = await worker.fetch(new Request("https://vmms.example/api/v1/session?view=current", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: "vmms_session=session-token",
      origin: "https://vmms.example",
      "x-csrftoken": "signed-token",
      authorization: "Bearer synthetic-token",
      "x-vercel-protection-bypass": "spoofed-client-value",
      connection: "x-internal-user",
      "x-internal-user": "spoofed",
      "x-forwarded-for": "203.0.113.99",
      "x-real-ip": "203.0.113.99",
      forwarded: "for=203.0.113.99;proto=https",
      "cf-connecting-ip": "203.0.113.99",
    },
    body: JSON.stringify({ action: "refresh" }),
  }), {
    VMMS_API_ORIGIN: apiOrigin,
    VMMS_API_PROTECTION_BYPASS: "server-only-preview-secret",
    ASSETS: { fetch: async () => new Response() },
  });

  assert.equal(response.status, 409);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(await response.json(), { ok: true });
  const captured = capturedRequest();
  assert.equal(captured?.url, "/api/v1/session?view=current");
  assert.equal(captured?.method, "POST");
  assert.equal(captured?.headers.cookie, "vmms_session=session-token");
  assert.equal(captured?.headers.origin, "https://vmms.example");
  assert.equal(captured?.headers["x-csrftoken"], "signed-token");
  assert.equal(captured?.headers.authorization, "Bearer synthetic-token");
  assert.equal(captured?.headers["x-vercel-protection-bypass"], "server-only-preview-secret");
  assert.equal(captured?.headers["x-forwarded-for"], undefined);
  assert.equal(captured?.headers["x-real-ip"], undefined);
  assert.equal(captured?.headers.forwarded, undefined);
  assert.equal(captured?.headers["cf-connecting-ip"], undefined);
  assert.equal(captured?.headers["x-internal-user"], undefined);
  assert.deepEqual(JSON.parse(captured?.body ?? "{}"), { action: "refresh" });
});

test("client-supplied Vercel bypass values are never forwarded without a server secret", async () => {
  lastRequest = undefined;
  await worker.fetch(new Request("https://vmms.example/api/v1/session", {
    headers: { "x-vercel-protection-bypass": "spoofed-client-value" },
  }), { VMMS_API_ORIGIN: apiOrigin, ASSETS: { fetch: async () => new Response() } });

  assert.equal(capturedRequest()?.headers["x-vercel-protection-bypass"], undefined);
});

test("production proxy only forwards to the canonical API origin and never sends a Preview bypass", async () => {
  lastRequest = undefined;
  const response = await worker.fetch(new Request("https://vmms.example/api/v1/session"), {
    VMMS_API_ORIGIN: apiOrigin,
    VMMS_API_PROTECTION_BYPASS: "preview-only-secret",
    VMMS_DEPLOYMENT_STAGE: "production",
    ASSETS: { fetch: async () => new Response() },
  });
  assert.equal(response.status, 503);
  assert.equal(lastRequest, undefined);

  const originalFetch = globalThis.fetch;
  let forwardedBypass: string | null = null;
  globalThis.fetch = async (input) => {
    forwardedBypass = new Request(input).headers.get("x-vercel-protection-bypass");
    return new Response("{}", { status: 200 });
  };
  try {
    const canonicalResponse = await proxyApi(new Request("https://vmms.example/api/v1/session"),
      "https://api.raymond-gray.org", "preview-only-secret", "production");
    assert.equal(canonicalResponse.status, 200);
    assert.equal(forwardedBypass, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Vercel production requires its stable API and never forwards a preview bypass', async () => {
  const request = new Request('https://vmms.raymond-gray.org/api/v1/health');
  for (const origin of [undefined, 'https://api.raymond-gray.org', 'https://preview.vercel.app']) {
    assert.equal((await proxyVercelApi(request, origin, 'synthetic', 'production')).status, 503);
  }
  const originalFetch = globalThis.fetch;
  let captured: Request | undefined;
  globalThis.fetch = async input => {
    captured = new Request(input);
    return Response.json({status:'ready'});
  };
  try {
    assert.equal((await proxyVercelApi(request, vercelProductionApiOrigin, 'synthetic', 'production')).status, 200);
    assert.equal(captured?.url, vercelProductionApiOrigin + '/api/v1/health');
    assert.equal(captured?.headers.get('x-vercel-protection-bypass'), null);
  } finally { globalThis.fetch = originalFetch; }
});

test("production uses the private API binding and signs verified ingress", async () => {
  let captured: Request | undefined;
  const binding = { fetch: async (request: Request) => {
    captured = request;
    return new Response(JSON.stringify({ status: "ready" }), { status: 200, headers: { "content-type": "application/json" } });
  } };
  const response = await worker.fetch(new Request("https://vmms.example/api/v1/health", {
    headers: {
      "cf-connecting-ip": "198.51.100.24",
      "x-vmms-edge-to-api": "spoofed-client-value",
      authorization: "Bearer synthetic",
    },
  }), {
    VMMS_API: binding,
    VMMS_EDGE_TOKEN: "e".repeat(64),
    VMMS_DEPLOYMENT_STAGE: "production",
    VMMS_API_ORIGIN: "https://api.raymond-gray.org",
    ASSETS: { fetch: async () => new Response() },
  });
  assert.equal(response.status, 200);
  assert.equal(captured?.url, "https://vmms-production-api.internal/api/v1/health");
  assert.equal(captured?.headers.get("x-vmms-edge-to-api"), "e".repeat(64));
  assert.equal(captured?.headers.get("x-vmms-verified-client-ip"), "198.51.100.24");
  assert.equal(captured?.headers.get("authorization"), "Bearer synthetic");
  assert.equal(captured?.headers.get("cf-connecting-ip"), null);
});

test("private API binding fails closed when its edge secret or client provenance is absent", async () => {
  const binding = { fetch: async () => new Response("unexpected") };
  const noSecret = await proxyPrivateApi(new Request("https://vmms.example/api/v1/health", {
    headers: { "cf-connecting-ip": "198.51.100.24" },
  }), binding, undefined);
  assert.equal(noSecret.status, 503);
  const noIp = await proxyPrivateApi(new Request("https://vmms.example/api/v1/health"), binding, "e".repeat(64));
  assert.equal(noIp.status, 503);
});

test("production never falls back to the public API when the binding is missing", async () => {
  lastRequest = undefined;
  const response = await worker.fetch(new Request("https://vmms.example/api/v1/health", {
    headers: { "cf-connecting-ip": "198.51.100.24" },
  }), {
    VMMS_API_ORIGIN: apiOrigin,
    VMMS_DEPLOYMENT_STAGE: "production",
    VMMS_EDGE_TOKEN: "e".repeat(64),
    ASSETS: { fetch: async () => new Response() },
  });
  assert.equal(response.status, 503);
  assert.equal((await response.json() as { error: { code: string } }).error.code, "API_BINDING_UNAVAILABLE");
  assert.equal(lastRequest, undefined);
});

test("OIDC redirects and cookies return to the browser without following the provider redirect", async () => {
  const response = await worker.fetch(new Request("https://vmms.example/api/v1/auth/oidc/start", { method: "POST" }), {
    VMMS_API_ORIGIN: apiOrigin,
    ASSETS: { fetch: async () => new Response() },
  });

  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), "https://accounts.google.com/o/oauth2/v2/auth");
  const setCookies = (response.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.().join("\n") ?? response.headers.get("set-cookie") ?? "";
  assert.match(setCookies, /vmms_csrf=signed/);
  assert.match(setCookies, /vmms_session=session/);
  assert.equal(capturedRequest()?.url, "/api/v1/auth/oidc/start");
});

test("request parameters cannot change the upstream destination", async () => {
  lastRequest = undefined;
  await worker.fetch(new Request("https://vmms.example/api/v1/session?url=https%3A%2F%2Fevil.example"), {
    VMMS_API_ORIGIN: apiOrigin,
    ASSETS: { fetch: async () => new Response() },
  });

  assert.equal(capturedRequest()?.url, "/api/v1/session?url=https%3A%2F%2Fevil.example");
  assert.equal(capturedRequest()?.headers.host, `127.0.0.1:${new URL(apiOrigin).port}`);
});

test("unset or unsafe API origins fail closed without calling an upstream", async () => {
  lastRequest = undefined;
  for (const value of [undefined, "http://api.example", "https://user:pass@api.example", "https://api.example/proxy", "https://vmms.example"]) {
    const response = await worker.fetch(new Request("https://vmms.example/api/v1/session"), {
      ...(value === undefined ? {} : { VMMS_API_ORIGIN: value }),
      ASSETS: { fetch: async () => new Response() },
    });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal((await response.json() as { error: { code: string } }).error.code, "API_UNAVAILABLE");
  }
  assert.equal(lastRequest, undefined);
});

test("upstream network errors return a non-cacheable service response", async () => {
  const response = await worker.fetch(new Request("https://vmms.example/api/v1/failure"), {
    VMMS_API_ORIGIN: apiOrigin,
    ASSETS: { fetch: async () => new Response() },
  });

  assert.equal(response.status, 502);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal((await response.json() as { error: { code: string } }).error.code, "API_UPSTREAM_UNAVAILABLE");
});

test("non-API paths continue to use static assets", async () => {
  const assetRequest = new Request("https://vmms.example/sites/site-a/overview");
  const expected = new Response("spa");
  const response = await worker.fetch(assetRequest, {
    VMMS_API_ORIGIN: apiOrigin,
    ASSETS: { fetch: async (request) => {
      assert.equal(request, assetRequest);
      return expected;
    } },
  });

  assert.equal(response, expected);
});

test("dedicated API-only Worker uses the shared safe proxy and rejects non-API paths", async () => {
  lastRequest = undefined;
  const response = await apiProxyWorker.fetch(new Request("https://api.example/api/v1/session"), { VMMS_API_ORIGIN: apiOrigin });
  assert.equal(response.status, 409);
  assert.equal(capturedRequest()?.url, "/api/v1/session");

  const notFound = await apiProxyWorker.fetch(new Request("https://api.example/"), { VMMS_API_ORIGIN: apiOrigin });
  assert.equal(notFound.status, 404);
  assert.equal(notFound.headers.get("cache-control"), "no-store");
  assert.equal(capturedRequest()?.url, "/api/v1/session", "Non-API paths must not reach the upstream service.");
});
