interface Env {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
  /** Fixed server-side origin. Never read this value from a request parameter or header. */
  VMMS_API_ORIGIN?: string;
  /** Private Cloudflare service binding to the VMMS API Worker. */
  VMMS_API?: {
    fetch(request: Request): Promise<Response>;
  };
  /** Shared secret used only on the private Worker-to-Worker hop. */
  VMMS_EDGE_TOKEN?: string;
  /** Server-only Vercel deployment-protection bypass for the upstream Preview API. */
  VMMS_API_PROTECTION_BYPASS?: string;
  VMMS_DEPLOYMENT_STAGE?: string;
  NODE_ENV?: string;
}

const productionApiOrigin = "https://api.raymond-gray.org";
const productionApiInternalOrigin = "https://vmms-production-api.internal";

const jsonHeaders = {
  "Cache-Control": "no-store",
  "Content-Type": "application/json; charset=utf-8",
  "X-Content-Type-Options": "nosniff",
};

const forwardedRequestHeaders = [
  "accept",
  "authorization",
  "content-type",
  "cookie",
  "idempotency-key",
  "origin",
  "x-csrftoken",
];

function apiOrigin(value: string | undefined): URL | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    const localHttp = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((!localHttp && url.protocol !== "https:") || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
      return undefined;
    }
    return url;
  } catch {
    return undefined;
  }
}

function unavailable(status: 502 | 503, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status, headers: jsonHeaders });
}

export async function proxyApi(
  request: Request,
  originValue: string | undefined,
  protectionBypass?: string,
  deploymentStage?: string,
): Promise<Response> {
  const origin = apiOrigin(originValue);
  const incomingUrl = new URL(request.url);
  const isProduction = deploymentStage === "production";
  if (!origin || origin.origin === incomingUrl.origin || (isProduction && origin.origin !== productionApiOrigin)) {
    return unavailable(503, "API_UNAVAILABLE", "The VMMS API is not connected in this preview.");
  }

  const target = new URL(`${incomingUrl.pathname}${incomingUrl.search}`, origin);
  const headers = new Headers();
  for (const name of forwardedRequestHeaders) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  if (protectionBypass && !isProduction) headers.set("x-vercel-protection-bypass", protectionBypass);

  const bodyAllowed = request.method !== "GET" && request.method !== "HEAD";
  const init: RequestInit & { duplex?: "half" } = {
    method: request.method,
    headers,
    redirect: "manual",
    signal: request.signal,
    ...(bodyAllowed && request.body ? { body: request.body, duplex: "half" } : {}),
  };

  try {
    const upstream = await fetch(new Request(target, init), { redirect: "manual" });
    const responseHeaders = new Headers(upstream.headers);
    responseHeaders.set("Cache-Control", "no-store");
    responseHeaders.set("X-Content-Type-Options", "nosniff");
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  } catch {
    return unavailable(502, "API_UPSTREAM_UNAVAILABLE", "The VMMS service could not be reached. Try again shortly.");
  }
}

/**
 * Production API path. The API Worker is private and will reject a public
 * origin request. Cloudflare supplies cf-connecting-ip at the edge; we copy
 * that trusted value into the API-only header and never accept a browser
 * supplied equivalent. The service binding keeps the API origin private.
 */
export async function proxyPrivateApi(
  request: Request,
  binding: Env["VMMS_API"],
  edgeToken: string | undefined,
): Promise<Response> {
  if (!binding || !edgeToken || edgeToken.length < 48) {
    return unavailable(503, "API_BINDING_UNAVAILABLE", "The VMMS API is not connected.");
  }
  const incomingUrl = new URL(request.url);
  if (incomingUrl.protocol !== "https:" || !incomingUrl.pathname.startsWith("/api/")) {
    return unavailable(503, "API_BINDING_UNAVAILABLE", "The VMMS API is not connected.");
  }
  const clientIp = request.headers.get("cf-connecting-ip");
  if (!clientIp) return unavailable(503, "API_BINDING_UNAVAILABLE", "The VMMS API is not connected.");

  const target = new URL(`${incomingUrl.pathname}${incomingUrl.search}`, productionApiInternalOrigin);
  const headers = new Headers();
  for (const name of forwardedRequestHeaders) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  headers.set("x-vmms-edge-to-api", edgeToken);
  headers.set("x-vmms-verified-client-ip", clientIp);
  const bodyAllowed = request.method !== "GET" && request.method !== "HEAD";
  const init: RequestInit & { duplex?: "half" } = {
    method: request.method,
    headers,
    redirect: "manual",
    signal: request.signal,
    ...(bodyAllowed && request.body ? { body: request.body, duplex: "half" } : {}),
  };
  try {
    const upstream = await binding.fetch(new Request(target, init));
    const responseHeaders = new Headers(upstream.headers);
    responseHeaders.set("Cache-Control", "no-store");
    responseHeaders.set("X-Content-Type-Options", "nosniff");
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  } catch {
    return unavailable(502, "API_BINDING_FAILURE", "The VMMS API could not be reached.");
  }
}

async function serveAssets(request: Request, assets: Env["ASSETS"]): Promise<Response> {
  const response = await assets.fetch(request);
  if (!response.headers.get("content-type")?.toLowerCase().includes("text/html")) return response;
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

const worker = {
  fetch(request: Request, env: Env): Promise<Response> | Response {
    const url = new URL(request.url);

    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      if (env.VMMS_DEPLOYMENT_STAGE === "production") {
        return proxyPrivateApi(request, env.VMMS_API, env.VMMS_EDGE_TOKEN);
      }
      return proxyApi(request, env.VMMS_API_ORIGIN, env.VMMS_API_PROTECTION_BYPASS,
        env.VMMS_DEPLOYMENT_STAGE ?? env.NODE_ENV);
    }

    return serveAssets(request, env.ASSETS);
  },
};

export default worker;
