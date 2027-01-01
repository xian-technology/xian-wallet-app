import { invoke } from "@tauri-apps/api/core";
import { requireHealthyStorage, storageFailed } from "./secure-store";

// Only the wallet's own AsyncStorage imports use this adapter. In particular,
// encrypted wallet state must never silently fall back to browser storage.
async function vault<T>(operation: string, key: string, value?: string): Promise<T> {
  requireHealthyStorage();
  try {
    return await invoke<T>(operation, value === undefined ? { key } : { key, value });
  } catch {
    // Site payments require this journal and block on its errors. Keep the
    // session usable for retry and for transfers that don't use the journal.
    if (key !== "xian_sent_for_sites" || operation === "vault_remove") storageFailed();
    throw new Error("Cannot access the wallet data on this computer.");
  }
}

export default {
  getItem: (key: string) => vault<string | null>("vault_read", key),
  setItem: (key: string, value: string) => vault<void>("vault_write", key, value),
  removeItem: (key: string) => vault<void>("vault_remove", key)
};
