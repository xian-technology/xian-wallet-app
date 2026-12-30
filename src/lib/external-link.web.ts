import { invoke } from "@tauri-apps/api/core";

/** A separate browser opens external content. The wallet window stays local. */
export async function openExternal(url: string): Promise<void> {
  try {
    await invoke("open_external", { url });
  } catch {
    throw new Error("Could not open this link in your browser.");
  }
}
