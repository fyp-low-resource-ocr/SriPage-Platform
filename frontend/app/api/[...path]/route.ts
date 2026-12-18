import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

async function forward(request: NextRequest, context: RouteContext<"/api/[...path]">) {
  const { path } = await context.params;
  const endpoint = path.join("/");
  if (!/^(?:methods|uploads\/presign|jobs(?:\/[\da-f-]+(?:\/result|\/pages\/\d+)?)?)$/i.test(endpoint)) {
    return new Response(null, { status: 404 });
  }

  const api = process.env.API_INTERNAL_URL;
  if (!api) return new Response("API is not configured", { status: 503 });

  const headers = new Headers();
  for (const name of ["content-type", "cookie", "origin"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  try {
    const url = new URL(endpoint, api.replace(/\/?$/, "/"));
    url.search = request.nextUrl.search;
    const upstream = await fetch(url, {
      method: request.method,
      headers,
      body: request.method === "POST" ? await request.text() : undefined,
      cache: "no-store",
      redirect: "manual",
      signal: request.signal,
    });

    const responseHeaders = new Headers({ "Cache-Control": "private, no-store" });
    for (const name of ["content-type", "x-content-type-options"]) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    for (const cookie of upstream.headers.getSetCookie()) {
      responseHeaders.append("Set-Cookie", cookie);
    }
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch {
    return new Response("API unavailable", { status: 502 });
  }
}

export { forward as GET, forward as POST, forward as DELETE };
