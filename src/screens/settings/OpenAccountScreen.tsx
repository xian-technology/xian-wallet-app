import React, { useState } from "react";
import { Banner } from "../../components/Banner";
import { Button } from "../../components/Button";
import { ChosenFile, NO_FILE } from "../../components/ChosenFile";
import { CODE_INPUT, Input } from "../../components/Input";
import { KeyedAccount } from "../../components/NewKeys";
import { Screen } from "../../components/Screen";
import { Txt } from "../../components/Txt";
import { useTask } from "../../lib/use-task";
import { isAccountFile } from "../../lib/wallet-backup";
import { useWallet } from "../../lib/wallet-context";
import type { RootStackScreenProps } from "../../navigation/types";

/** An account that no recovery phrase brings back joins this wallet: its keys are in a file. */
export function OpenAccountScreen({ navigation }: RootStackScreenProps<"OpenAccount">) {
  const { controller, refresh, updatePrefs } = useWallet();
  const { busy, run } = useTask();
  const [file, setFile] = useState(NO_FILE);
  const [several, setSeveral] = useState(false);
  const [address, setAddress] = useState("");
  const [opened, setOpened] = useState<string | null>(null);

  const open = () => run(async () => {
    try {
      const { publicKey } = await controller!.openAccountFile(file.contents, file.password, address.trim());
      await updatePrefs({ accountFileWaits: false });
      await refresh();
      setOpened(publicKey);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "";
      if (reason.includes("several accounts")) setSeveral(true);
      if (reason.includes("no keys for this network") && !isAccountFile(file.contents))
        throw new Error("This is the backup of a whole wallet, and none of its accounts here needs a file. Import it under Settings, Encrypted backup.");
      throw error;
    }
  });

  if (opened) {
    return (
      <Screen footer={<Button title="Done" onPress={() => navigation.popToTop()} />}>
        <Txt kind="heading">Your account is here</Txt>
        <Txt tone="muted">You can use it now.</Txt>
        <KeyedAccount publicKey={opened} />
        <Banner tone="muted">Keep the file and its password. The recovery phrase of this wallet doesn’t bring this account back.</Banner>
      </Screen>
    );
  }
  return (
    <Screen
      footer={<Button title="Open the account" loading={busy} disabled={!file.contents || !file.password || (several && !address.trim())} onPress={() => void open()} />}
    >
      <Txt tone="muted">The account joins the others in this wallet. You can choose the backup file of one account, or the one you saved when you protected it.</Txt>
      <ChosenFile title="Choose backup file" file={file} onChange={setFile} disabled={busy} />
      {several && <Input {...CODE_INPUT} mono label="Address of the account you mean" value={address} onChangeText={setAddress} />}
    </Screen>
  );
}
