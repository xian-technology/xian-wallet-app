import { useSyncExternalStore } from "react";
import { useColorScheme } from "react-native";
import type { Theme } from "./index";

const listeners = new Set<() => void>();
let preference: Theme = "system";

export const currentTheme = () => preference;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function applyTheme(theme: Theme): void {
  preference = theme;
  if (typeof document !== "undefined") {
    document.documentElement.style.colorScheme = theme === "system" ? "light dark" : theme;
  }
  listeners.forEach(listener => listener());
}

export function useScheme() {
  const theme = useSyncExternalStore(subscribe, currentTheme);
  const system = useColorScheme();
  return theme === "system" ? (system === "dark" ? "dark" : "light") : theme;
}
