import { invoke } from "@tauri-apps/api/core";

// Rust returns short user-facing errors. Tauri rejects with strings, while
// useTask and setup expect Error objects. Never include a path or clipboard text.
export async function desktopIO<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (reason) {
    throw new Error(typeof reason === "string" ? reason : "The desktop operation failed.");
  }
}

interface Selection { name: string; contents: string }

export function pickFile(kind: "invoice" | "backup") {
  return desktopIO<Selection | null>("pick_wallet_file", { kind });
}
