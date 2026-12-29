import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { Platform } from "react-native";

/**
 * iOS shows one sheet at a time, and React Native never shows one that came up beside another.
 * So the newest open sheet has the turn, and appears once the one before is off the screen.
 */
const LEAVES_WITHIN_MS = 1000;

const open: symbol[] = [];
const listeners = new Set<() => void>();
let onScreen: symbol | undefined;
let leaving: ReturnType<typeof setTimeout> | undefined;

function settle(): void {
  // iOS does not report every sheet that has left, for example none of a page that is gone.
  if (onScreen && !leaving && onScreen !== open.at(-1)) leaving = setTimeout(left, LEAVES_WITHIN_MS);
  onScreen ??= open.at(-1);
  listeners.forEach((listener) => listener());
}

function left(): void {
  clearTimeout(leaving);
  leaving = undefined;
  onScreen = undefined;
  settle();
}

function join(sheet: symbol): () => void {
  open.push(sheet);
  settle();
  return () => {
    open.splice(open.indexOf(sheet), 1);
    settle();
  };
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/** Whether an open sheet may be on the screen now, and what to call when it has left. */
export function useSheetTurn(visible: boolean): { shown: boolean; onDismiss: () => void } {
  const [sheet] = useState(() => Symbol("sheet"));
  const queued = visible && Platform.OS === "ios";
  useLayoutEffect(() => queued ? join(sheet) : undefined, [queued, sheet]);
  const hasTurn = useSyncExternalStore(subscribe, () => onScreen === sheet && !leaving);
  return { shown: visible && (hasTurn || !queued), onDismiss: () => { if (onScreen === sheet) left(); } };
}
