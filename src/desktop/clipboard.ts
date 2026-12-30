import { desktopIO } from "./file-dialog";

export async function setStringAsync(text: string): Promise<boolean> {
  await desktopIO<void>("copy_wallet_text", { text });
  return true;
}

export function getStringAsync(): Promise<string> {
  return desktopIO<string>("paste_wallet_text");
}
