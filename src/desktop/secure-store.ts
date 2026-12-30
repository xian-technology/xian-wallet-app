import { hasStorageFailed, reportStorageFailure } from "../lib/storage-health";

// Password-only desktop unlock. Keep the one session in this page's memory.
// The shared wallet checks its version and expiry before every use.
// The shared adapter passes this Expo option. Desktop never persists this session.
export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = undefined;
const SESSION_KEY = "xian_unlocked_session";
let session: string | null = null;

// Revoke even an unlock still deriving its key when the disk failed.
export function storageFailed(): void {
  session = null;
  reportStorageFailure();
}

export function requireHealthyStorage(): void {
  if (hasStorageFailed()) throw new Error("Cannot access the wallet data on this computer.");
}

export async function getItemAsync(key: string): Promise<string | null> {
  return key === SESSION_KEY && !hasStorageFailed() ? session : null;
}

export async function setItemAsync(key: string, value: string): Promise<void> {
  requireHealthyStorage();
  if (key !== SESSION_KEY) throw new Error("Desktop unlock requires the wallet password.");
  session = value;
}

export async function deleteItemAsync(key: string): Promise<void> {
  if (key === SESSION_KEY) session = null;
}
