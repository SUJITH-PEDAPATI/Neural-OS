"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { systemThemeQuery, themeKey, type ResolvedTheme, type ThemePreference } from "@/lib/theme";

const ThemeContext = createContext({
  preference: "dark" as ThemePreference,
  theme: "dark" as ResolvedTheme,
  setPreference: (_preference: ThemePreference) => {},
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setMode] = useState<ThemePreference>("dark");
  const [theme, setTheme] = useState<ResolvedTheme>("dark");
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const apply = useCallback((mode: ThemePreference, animate: boolean) => {
    const systemDark = window.matchMedia?.(systemThemeQuery).matches;
    const next = mode === "system" ? (systemDark ? "dark" : "light") : mode;
    const root = document.documentElement;
    if (animate && root.dataset.theme !== next) {
      root.classList.add("theme-changing");
      clearTimeout(timer.current);
      timer.current = setTimeout(() => root.classList.remove("theme-changing"), 260);
    }
    root.dataset.theme = next;
    setMode(mode);
    setTheme(next);
  }, []);

  useEffect(() => {
    const read = (): ThemePreference => {
      try {
        const saved = localStorage.getItem(themeKey);
        return saved === "light" || saved === "system" ? saved : "dark";
      } catch {
        return "dark";
      }
    };
    apply(read(), false);
    const sync = () => apply(read(), true);
    const storage = (event: StorageEvent) => {
      if (event.key === themeKey || event.key === null) sync();
    };
    window.addEventListener("storage", storage);
    return () => {
      window.removeEventListener("storage", storage);
      clearTimeout(timer.current);
    };
  }, [apply]);

  useEffect(() => {
    if (preference !== "system") return;
    const query = window.matchMedia?.(systemThemeQuery);
    const sync = () => apply("system", true);
    query?.addEventListener("change", sync);
    return () => query?.removeEventListener("change", sync);
  }, [apply, preference]);

  const setPreference = useCallback((mode: ThemePreference) => {
    try { localStorage.setItem(themeKey, mode); } catch {}
    apply(mode, true);
  }, [apply]);

  return <ThemeContext.Provider value={{ preference, theme, setPreference }}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
