import React from "react";
import { pickWalletBackup } from "../lib/pick-wallet-backup";
import { useTask } from "../lib/use-task";
import { Button } from "./Button";
import { Input } from "./Input";

export interface BackupFile {
  name: string;
  contents: string;
  password: string;
}
export const NO_FILE: BackupFile = { name: "", contents: "", password: "" };

/** A backup file and the password that opens it. */
export function ChosenFile({ title, file, onChange, disabled }: { title: string; file: BackupFile; onChange: (file: BackupFile) => void; disabled?: boolean }) {
  const { busy, run } = useTask();
  const choose = () => run(async () => {
    const picked = await pickWalletBackup();
    if (picked) onChange({ ...file, ...picked });
  });
  return (
    <>
      <Button title={file.name || title} icon={file.contents ? "check" : "folder"} variant="secondary" disabled={disabled || busy} onPress={() => void choose()} />
      <Input label="Its password" value={file.password} onChangeText={(password) => onChange({ ...file, password })} secureTextEntry editable={!disabled} />
    </>
  );
}
