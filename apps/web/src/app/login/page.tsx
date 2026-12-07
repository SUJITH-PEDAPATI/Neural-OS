import { AuthForm } from "@/components/auth-form";

const messages: Record<string, string> = {
  auth_unavailable: "The NEURALOS server could not reach Supabase to verify your session. Try opening the dashboard again once the connection is restored.",
  session_invalid: "Supabase could not verify this session. Sign in again to continue.",
  auth: "The confirmation link could not sign you in. Open the latest confirmation email and try again.",
};

export default function LoginPage({ searchParams }: { searchParams: { error?: string | string[] } }) {
  const code = searchParams.error;
  const message = typeof code === "string" && Object.hasOwn(messages, code) ? messages[code] : undefined;
  return <AuthForm mode="login" initialMessage={message}/>;
}
