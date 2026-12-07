import { NextResponse, type NextRequest } from "next/server";
import { createServerClient, type SetAllCookies } from "@supabase/ssr";
import { supabaseKey } from "@/lib/config";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = supabaseKey;
  const rawNext = request.nextUrl.searchParams.get("next") ?? "/dashboard";
  const next = rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/dashboard";
  if (!code || !url || !key) return NextResponse.redirect(new URL("/login", request.url));
  let response = NextResponse.redirect(new URL(next, request.url));
  const setAll: SetAllCookies = (cookies) => cookies.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
  const supabase = createServerClient(url, key, { cookies: { getAll: () => request.cookies.getAll(), setAll } });
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return NextResponse.redirect(new URL("/login?error=auth", request.url));
  return response;
}
