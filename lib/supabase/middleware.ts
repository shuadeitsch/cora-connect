import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function updateSupabaseSession(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return NextResponse.next();

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  const { data } = await supabase.auth.getUser();
  const path = request.nextUrl.pathname;
  const open =
    path === "/login" ||
    path === "/signup" ||
    path === "/forgot-password" ||
    path === "/offline" ||
    path === "/about" ||
    path === "/privacy" ||
    path === "/terms" ||
    path === "/debug" ||
    path === "/health" ||
    path === "/api/version" ||
    path === "/api/ai-status" ||
    path === "/api/gmail/callback" ||
    path.startsWith("/api/webhooks/") ||
    path.startsWith("/api/cron/") ||
    // Checks its own admin session or bearer token.
    path === "/api/admin/reoptimize-routes" ||
    path.startsWith("/auth/");
  if (!data.user && !open) {
    // Do not carry OAuth codes or other callback query params onto /login.
    const redirect = NextResponse.redirect(new URL("/login", request.url));
    redirect.headers.set("Cache-Control", "no-store");
    return redirect;
  }
  return response;
}
