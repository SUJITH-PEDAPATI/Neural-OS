import { createServerClient, type SetAllCookies } from "@supabase/ssr";
import { isAuthRetryableFetchError, isAuthSessionMissingError } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { supabaseKey } from "@/lib/config";

export async function middleware(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = supabaseKey;
  if (!url || !key) return NextResponse.next();
  let response = NextResponse.next({ request });
  const setAll: SetAllCookies = (cookies) => { cookies.forEach(({ name, value }) => request.cookies.set(name, value)); response = NextResponse.next({ request }); cookies.forEach(({ name, value, options }) => response.cookies.set(name, value, options)); };
  const supabase = createServerClient(url, key, { cookies: { getAll: () => request.cookies.getAll(), setAll } });
  const { data: { user }, error } = await supabase.auth.getUser();
  const pathname = request.nextUrl.pathname;
  const isAuthPage = pathname === "/login" || pathname === "/register";
  const isAuthCallback = pathname === "/auth/callback" || pathname.startsWith("/auth/callback/");
  if ((!user && !isAuthPage && !isAuthCallback) || (user && isAuthPage)) {
    const destination = new URL(user ? "/dashboard" : "/login", request.url);
    if (!user && error && !isAuthSessionMissingError(error)) {
      const unavailable = isAuthRetryableFetchError(error) || (error.status ?? 0) >= 500;
      destination.searchParams.set("error", unavailable ? "auth_unavailable" : "session_invalid");
    }
    const redirected = NextResponse.redirect(destination);
    for (const cookie of response.cookies.getAll()) redirected.cookies.set(cookie);
    return redirected;
  }
  return response;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"] };
