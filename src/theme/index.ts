import { StyleSheet } from "react-native";
import { useScheme } from "./appearance";
export { applyTheme, useScheme } from "./appearance";
import { palettes, type Colors } from "./palette";

export { INK, PAPER, type Colors } from "./palette";
export { fonts, type as textStyles } from "./typography";

export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];
type Scheme = keyof typeof palettes;

export const RADIUS = 14;
export const GUTTER = 18;

export function useColors(): Colors {
  return palettes[useScheme()];
}

/** Styles written once against the palette, and made at most once per theme. */
export function themed<T extends StyleSheet.NamedStyles<T>>(create: (colors: Colors) => T & StyleSheet.NamedStyles<T>): () => T {
  const made: Partial<Record<Scheme, T>> = {};
  return () => {
    const scheme = useScheme();
    return (made[scheme] ??= StyleSheet.create(create(palettes[scheme])));
  };
}
