import { AppState, Platform } from "react-native";
import type { Preferences } from "./preferences";

/** When the unlocked wallet locks itself. Not part of the wallet's state: pages must not start over when it moves. */
export type SessionDeadline = { current: number };

/** When a wallet used at `now` locks itself. */
export function sessionExpiry({ autoLockMinutes }: Pick<Preferences, "autoLockMinutes">, now: number): number {
  return autoLockMinutes === null ? Number.MAX_SAFE_INTEGER : now + autoLockMinutes * 60_000;
}

/** A timer set for longer fires at once. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

/** Timers can pause in the background, and using the wallet moves the deadline. Check it when due and on return. */
export function observeSessionExpiry(deadline: SessionDeadline, expire: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const check = () => {
    clearTimeout(timer);
    const left = deadline.current - Date.now();
    if (left <= 0) expire();
    else timer = setTimeout(check, Math.min(left, LONGEST_TIMER_MS));
  };
  check();
  const active = AppState.addEventListener("change", value => { if (value === "active") check(); });
  return () => { clearTimeout(timer); active.remove(); };
}

const USE_INTERVAL_MS = 10_000;

/** Calls `extend` for a touch, but not for each one: a deadline is a write to the phone's keychain. */
export function onUse(extend: () => void): () => void {
  let last = -Infinity;
  return () => {
    if (Date.now() - last < USE_INTERVAL_MS) return;
    last = Date.now();
    extend();
  };
}

/** Capture activity in the whole window, including sheets that render outside the page. */
function observeDesktopSession(deadline: SessionDeadline, use: () => void, lock: () => void): () => void {
  const check = () => {
    if (Date.now() >= deadline.current) lock();
  };
  const input = (event: Event) => {
    if (Date.now() >= deadline.current || isLockShortcut(event)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      lock();
    } else if (event.isTrusted) use();
  };
  const events = ["pointerdown", "keydown", "wheel"];
  for (const type of events) window.addEventListener(type, input, true);
  window.addEventListener("focus", check);
  window.addEventListener("xian-lock", lock);
  return () => {
    for (const type of events) window.removeEventListener(type, input, true);
    window.removeEventListener("focus", check);
    window.removeEventListener("xian-lock", lock);
  };
}

function isLockShortcut(event: Event): boolean {
  if (event.type !== "keydown") return false;
  const key = event as KeyboardEvent;
  return (key.ctrlKey || key.metaKey) && key.key.toLowerCase() === "l";
}

/**
 * Setup can already show a recovery phrase before the session reaches the UI.
 * Reloading clears all entry fields and pending unlocks. An untouched welcome
 * or lock page has no idle timer, so it will not continually reload itself.
 */
function observeDesktopEntry(autoLockMinutes: Preferences["autoLockMinutes"]): () => void {
  const deadline = { current: Number.MAX_SAFE_INTEGER };
  const reset = () => window.location.reload();
  let stopTimer: (() => void) | undefined;
  const stopInput = observeDesktopSession(deadline, () => {
    deadline.current = sessionExpiry({ autoLockMinutes }, Date.now());
    stopTimer ??= observeSessionExpiry(deadline, reset);
  }, reset);
  return () => {
    stopTimer?.();
    stopInput();
  };
}

/** Keep the same countdown on every platform and watch the desktop window between sessions. */
export function observeWalletSession(
  unlocked: boolean,
  autoLockMinutes: Preferences["autoLockMinutes"],
  deadline: SessionDeadline,
  noteUse: () => void,
  lock: () => void
): (() => void) | undefined {
  if (!unlocked) return Platform.OS === "web" ? observeDesktopEntry(autoLockMinutes) : undefined;
  const stopExpiry = observeSessionExpiry(deadline, lock);
  if (Platform.OS !== "web") return stopExpiry;
  const stopInput = observeDesktopSession(deadline, noteUse, lock);
  return () => {
    stopExpiry();
    stopInput();
  };
}
