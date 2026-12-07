import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: ["class"],
  content: ["./src/**/*.{ts,tsx}"],
  theme: { extend: {
    colors: Object.fromEntries(Object.entries({
      background: "background", foreground: "foreground", surface: "surface", elevated: "surface-elevated",
      muted: "surface-muted", border: "border", "border-strong": "border-strong", subtle: "text-secondary",
      quiet: "text-muted", primary: "primary", brand: "brand-text", "on-primary": "on-primary",
      secondary: "secondary", accent: "accent", success: "success", warning: "warning", danger: "danger", scrim: "scrim",
    }).map(([key, value]) => [key, `hsl(var(--${value}) / <alpha-value>)`])),
    borderRadius: { xl: "var(--radius)" },
    fontFamily: { sans: ["Inter Variable", "Inter", "system-ui", "sans-serif"], mono: ["ui-monospace", "Consolas", "monospace"] }
  } },
  plugins: []
};
export default config;
