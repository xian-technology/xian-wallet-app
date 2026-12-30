import { pickFile } from "../desktop/file-dialog";

export function pickWalletBackup() {
  return pickFile("backup");
}
