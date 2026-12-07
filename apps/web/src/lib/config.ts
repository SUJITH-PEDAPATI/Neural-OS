export const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
export const supabaseConfigured = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && supabaseKey);

export const apiUrl = process.env.NEXT_PUBLIC_API_URL || (
  process.env.NODE_ENV === "production"
    ? "https://neural-os-api.vercel.app"
    : "http://localhost:8000"
);
