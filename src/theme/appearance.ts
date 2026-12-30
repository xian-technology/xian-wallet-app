import { Appearance, useColorScheme } from "react-native";
import type { Theme } from "./index";

/** Every colour in the app, the system's dialogs and the keyboard follow this. */
export function applyTheme(theme: Theme): void {
  Appearance.setColorScheme(theme === "system" ? "unspecified" : theme);
}

export function useScheme(): "light" | "dark" {
  return useColorScheme() === "dark" ? "dark" : "light";
}
