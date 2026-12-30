import { useSyncExternalStore } from "react";

// A failed initial load must never be treated as an empty wallet. Keep the
// wallet closed until the next launch, even if a pending operation finishes.
let failed = false;
const listeners = new Set<() => void>();

export function reportStorageFailure() {
  if (failed) return;
  failed = true;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const hasStorageFailed = () => failed;

export function useStorageFailure() {
  return useSyncExternalStore(subscribe, hasStorageFailed);
}
