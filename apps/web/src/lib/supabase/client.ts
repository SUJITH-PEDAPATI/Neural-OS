import { createBrowserClient } from "@supabase/ssr";
import { supabaseKey } from "@/lib/config";

export function createClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = supabaseKey;
  if (!url || !key) return null;
  return createBrowserClient(url, key);
}
