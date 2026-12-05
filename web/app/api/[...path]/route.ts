import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ path: string[] }> };

async function proxy(req: NextRequest, ctx: Context) {
  const origin = process.env.RADAR_WEB_ORIGIN;
  const api = process.env.RADAR_API_URL;
  if (!origin || !api)
    return NextResponse.json(
      { detail: "Workspace backend is unavailable" },
      { status: 503 },
    );
  if (
    req.headers.get("host") !== new URL(origin).host ||
    (req.headers.get("origin") && req.headers.get("origin") !== origin) ||
    req.headers.get("sec-fetch-site") === "cross-site"
  ) {
    return NextResponse.json(
      { detail: "This workspace accepts same-origin requests" },
      { status: 403 },
    );
  }
  const { path } = await ctx.params;
  if (path.some((segment) => !/^[a-zA-Z0-9_-]+$/.test(segment)))
    return new Response(null, { status: 404 });
  const session = path.join("/") === "session";
  if (session && req.method === "DELETE") {
    const res = new NextResponse(null, { status: 204 });
    res.cookies.delete("radar-profile");
    return res;
  }
  const privateProfiles =
    process.env.RADAR_PROFILE_REQUIRED === "1" ||
    Object.keys(JSON.parse(process.env.RADAR_USER_KEYS || "{}")).length > 0;
  let token =
    req.cookies.get("radar-profile")?.value ||
    (privateProfiles ? undefined : process.env.RADAR_ADMIN_TOKEN);
  if (session) {
    if (req.method !== "POST") return new Response(null, { status: 405 });
    const data = await req.json().catch(() => null);
    if (
      typeof data?.token !== "string" ||
      data.token.length < 32 ||
      data.token.length > 256
    )
      return NextResponse.json(
        { detail: "Enter a valid profile token" },
        { status: 422 },
      );
    token = data.token;
  }
  if (!token)
    return NextResponse.json(
      { detail: "Sign in with your profile token under Settings." },
      { status: 401 },
    );
  const method = session ? "GET" : req.method;
  try {
    const upstream = await fetch(
      api +
        "/api/" +
        (session ? "settings" : path.join("/")) +
        req.nextUrl.search,
      {
        method,
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: ["GET", "HEAD"].includes(method) ? undefined : await req.text(),
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(40000),
      },
    );
    const res = new NextResponse(upstream.body, {
      status: upstream.status,
      headers: {
        "content-type":
          upstream.headers.get("content-type") || "application/json",
        "cache-control": "no-store",
      },
    });
    if (session && upstream.ok && token)
      res.cookies.set("radar-profile", token, {
        httpOnly: true,
        sameSite: "strict",
        path: "/",
        secure: origin.startsWith("https:"),
      });
    return res;
  } catch {
    return NextResponse.json(
      {
        detail: "Cannot reach the workspace API. Check the terminal and retry.",
      },
      { status: 503 },
    );
  }
}
export { proxy as GET, proxy as POST, proxy as DELETE, proxy as PATCH };
