import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PROTECTED_PREFIXES = [
  "/dashboard",
  "/subjects",
  "/exams",
  "/settings",
  "/upgrade",
];
const AUTH_ROUTES = ["/login", "/register"];
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function matchesPrefix(pathname: string, prefixes: string[]): boolean {
  return prefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

function isSameOriginMutation(request: NextRequest): boolean {
  const expectedOrigin = request.nextUrl.origin;

  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return false;
  }

  const origin = request.headers.get("origin");
  if (origin) {
    return origin === expectedOrigin;
  }

  const referer = request.headers.get("referer");
  if (referer) {
    try {
      return new URL(referer).origin === expectedOrigin;
    } catch {
      return false;
    }
  }

  return false;
}

function hasDisallowedMutationContentType(request: NextRequest): boolean {
  if (!["POST", "PUT", "PATCH"].includes(request.method)) {
    return false;
  }
  const contentType = request.headers.get("content-type")?.toLowerCase().trim();
  const contentLength = Number(request.headers.get("content-length") || "0");

  // Allow bodyless POSTs (such as POST /api/upgrade) when Origin/Sec-Fetch-Site already matched.
  if (!contentType) {
    return contentLength > 0;
  }

  return !contentType.startsWith("application/json");
}

function copyResponseCookies(source: NextResponse, target: NextResponse) {
  for (const cookie of source.cookies.getAll()) {
    target.cookies.set(cookie);
  }
}

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const isProtected = matchesPrefix(pathname, PROTECTED_PREFIXES);
  const isAuthRoute = matchesPrefix(pathname, AUTH_ROUTES);
  const isApiRoute = pathname === "/api" || pathname.startsWith("/api/");

  if (isApiRoute && MUTATING_METHODS.has(request.method)) {
    if (!isSameOriginMutation(request)) {
      return NextResponse.json(
        { error: "Permintaan lintas asal ditolak." },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      );
    }
    if (hasDisallowedMutationContentType(request)) {
      return NextResponse.json(
        { error: "Content-Type wajib application/json." },
        { status: 415, headers: { "Cache-Control": "no-store" } }
      );
    }
  }

  if (pathname === "/api/health") {
    return NextResponse.next({ request });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !key) {
    if (isProtected || isApiRoute) {
      return NextResponse.json(
        { error: "Konfigurasi autentikasi server belum siap." },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });
  const isProd = process.env.NODE_ENV === "production";

  const supabase = createServerClient(url, key, {
    cookieOptions: {
      sameSite: "lax",
      secure: isProd,
      path: "/",
    },
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value)
        );
        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, {
            ...options,
            sameSite: "lax",
            secure: isProd,
            path: "/",
          })
        );
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user && isProtected) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    loginUrl.searchParams.set("next", pathname);
    const redirectRes = NextResponse.redirect(loginUrl);
    copyResponseCookies(supabaseResponse, redirectRes);
    return redirectRes;
  }

  if (user && isAuthRoute) {
    const dashboardUrl = request.nextUrl.clone();
    dashboardUrl.pathname = "/dashboard";
    dashboardUrl.search = "";
    const redirectRes = NextResponse.redirect(dashboardUrl);
    copyResponseCookies(supabaseResponse, redirectRes);
    return redirectRes;
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|pdf\\.worker\\.min\\.mjs|mcp(?:/|$)).*)",
  ],
};
