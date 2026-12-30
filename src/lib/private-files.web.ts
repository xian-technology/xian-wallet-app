import { desktopIO, pickFile } from "../desktop/file-dialog";

/** Only Rust sees the path. Recheck the screen after the user chooses it. */
export async function saveFile(name: string, contents: string, current: () => boolean = () => true): Promise<boolean> {
  if (!current()) return false;
  const ticket = await desktopIO<number | null>("choose_wallet_export", { name });
  if (ticket === null) return false;

  const save = current();
  await desktopIO<void>("save_wallet_file", { ticket, contents: save ? contents : null });
  return save;
}

export async function sharePrivateFile(name: string, value: string, _mimeType: string, current: () => boolean) {
  await saveFile(name, value, current);
}

export async function pickPrivateFile(_type: string, current: () => boolean, maxBytes?: number) {
  if (!current()) return null;
  const file = await pickFile(maxBytes === undefined ? "backup" : "invoice");
  if (!file || !current()) return null;
  if (maxBytes !== undefined && (!file.contents || new TextEncoder().encode(file.contents).length > maxBytes)) {
    throw new Error("Choose a one-time XIAN invoice file of at most 32 KiB.");
  }
  return file.contents;
}
