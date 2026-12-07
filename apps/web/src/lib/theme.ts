export type ThemePreference = "dark" | "light" | "system";
export type ResolvedTheme = Exclude<ThemePreference, "system">;

export const themeKey = "neuralos:theme";
export const systemThemeQuery = "(prefers-color-scheme: dark)";

// Runs before the body is painted. Keep the default and storage key in sync with the provider.
export const themeBootstrap = `(() => {
  let mode = "dark";
  try {
    const stored = localStorage.getItem(${JSON.stringify(themeKey)});
    if (stored === "dark" || stored === "light" || stored === "system") mode = stored;
  } catch {}
  document.documentElement.dataset.theme = mode === "system"
    ? (matchMedia(${JSON.stringify(systemThemeQuery)}).matches ? "dark" : "light")
    : mode;
})();`;
