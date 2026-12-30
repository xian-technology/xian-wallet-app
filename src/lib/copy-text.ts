import * as Clipboard from "expo-clipboard";
import type { WalletContextValue } from "./wallet-context";

/** Secret copies need a warning. A failed operation never echoes the value. */
export async function copyText(value: string, showToast: WalletContextValue["showToast"], confirmation?: string) {
  try {
    if (await Clipboard.setStringAsync(value) === false) throw new Error();
  } catch {
    showToast("Could not copy to the clipboard.", "danger");
    return;
  }
  if (confirmation) showToast(confirmation, "success");
  else showToast("Copied. Other apps can read the clipboard.", "warning");
}
