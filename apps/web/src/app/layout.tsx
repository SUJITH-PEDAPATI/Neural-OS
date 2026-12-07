import type { Metadata } from "next";
import "@fontsource-variable/inter/wght.css";
import { ThemeProvider } from "@/components/theme-provider";
import { themeBootstrap } from "@/lib/theme";
import "./globals.css";

export const metadata: Metadata = {
  title: "NEURALOS — Intelligent Workspace",
  description: "One intelligence. Multiple agents. Infinite possibilities.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" suppressHydrationWarning>
    <head><script dangerouslySetInnerHTML={{ __html: themeBootstrap }} /></head>
    <body><ThemeProvider>{children}</ThemeProvider></body>
  </html>;
}
