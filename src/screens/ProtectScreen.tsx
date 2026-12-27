import React, { useState } from "react";
import { View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { upgradeNotice } from "@xian-tech/client";
import { AddressBlock, shortAddress } from "../components/Address";
import { Banner } from "../components/Banner";
import { Button } from "../components/Button";
import { Card, Fact } from "../components/Card";
import { Disclosure } from "../components/Disclosure";
import { Input } from "../components/Input";
import { Screen, Working } from "../components/Screen";
import { Step } from "../components/Step";
import { Txt } from "../components/Txt";
import { MIN_PASSWORD_LENGTH, newPasswordProblem } from "../lib/new-password";
import { pickWalletBackup } from "../lib/pick-wallet-backup";
import { saveFile } from "../lib/private-files";
import { useTask } from "../lib/use-task";
import { parseWalletBackupJson } from "../lib/wallet-backup";
import { useWallet } from "../lib/wallet-context";
import type { WalletUpgrade } from "../lib/wallet-controller";
import type { RootStackScreenProps } from "../navigation/types";

type Open = Extract<WalletUpgrade, { state: "open" }>;

/** An account from the old network gets its new keys: save the backup, open it again, send. */
export function ProtectScreen({ navigation }: RootStackScreenProps<"Protect">) {
  const { upgrade } = useWallet();
  if (!upgrade) return <Working label="Checking your account…" />;
  switch (upgrade.state) {
    case "open":
      return upgrade.missing === null ? <Steps upgrade={upgrade} /> : <TooLittle upgrade={upgrade} />;
    case "sent":
      return <Working label="Your account gets its new keys…" note="You can close the wallet and look again later: nothing gets lost." />;
    case "none":
    case "done":
      return (
        <Screen footer={<Button title="Done" onPress={() => navigation.popToTop()} />}>
          <Txt kind="heading">{upgrade.state === "done" ? "Your account is protected" : "There is nothing to do"}</Txt>
          <Txt tone="muted">
            {upgrade.state === "done"
              ? "Your wallet uses the new keys from now on. You can send, swap and use sites again."
              : "Accounts on this network keep their keys."}
          </Txt>
          <Account upgrade={upgrade} />
          {upgrade.state === "done" && (
            <Banner tone="muted">
              Keep the backup file and its password. Older backups, your old private key and your recovery phrase don’t open this account anymore.
            </Banner>
          )}
          <Others upgrade={upgrade} />
        </Screen>
      );
    default: {
      const notice = upgradeNotice(upgrade)!;
      return (
        <Screen
          footer={upgrade.state === "elsewhere" && <Button title="Open a backup file" onPress={() => navigation.navigate("Backup")} />}
        >
          <Txt kind="heading">{notice.title}</Txt>
          <Txt tone="muted">{notice.text}</Txt>
          <Account upgrade={upgrade} />
          <Others upgrade={upgrade} />
        </Screen>
      );
    }
  }
}

function Account({ upgrade, children }: { upgrade: WalletUpgrade; children?: React.ReactNode }) {
  const { state } = useWallet();
  const name = state.accounts.find(({ publicKey }) => publicKey === upgrade.publicKey)?.name ?? "Account";
  return (
    <Card>
      <Fact label={name} value={shortAddress(upgrade.publicKey)} mono />
      {children}
    </Card>
  );
}

function Others({ upgrade: { others } }: { upgrade: WalletUpgrade }) {
  if (others.length === 0) return null;
  return (
    <Banner tone="warning">
      {`You have more accounts from the old network: ${others.join(", ")}. Each needs this step of its own. Choose the next one on the home page, then come back here.`}
    </Banner>
  );
}

function TooLittle({ upgrade }: { upgrade: Open }) {
  const { showToast } = useWallet();
  const copy = async () => {
    await Clipboard.setStringAsync(upgrade.publicKey);
    showToast("Address copied.", "success");
  };
  return (
    <Screen footer={<Button title="Copy address" icon="copy" onPress={() => void copy()} />}>
      <Txt tone="muted">
        {`Your account needs new keys before it can send. This costs ${upgrade.cost} XIAN, and the account has too little.`}
      </Txt>
      <Account upgrade={upgrade}>
        <Fact label="Balance" value={`${upgrade.balance} XIAN`} />
        <Fact label="Cost" value={`${upgrade.cost} XIAN`} />
        <Fact label="Missing" value={`${upgrade.missing} XIAN`} tone="warning" />
      </Account>
      <Card title={`Get ${upgrade.missing} XIAN`}>
        <Txt>Ask somebody to send at least this much to your address. This page goes on as soon as it arrives.</Txt>
        <AddressBlock address={upgrade.publicKey} onPress={() => void copy()} />
      </Card>
      <Others upgrade={upgrade} />
    </Screen>
  );
}

function Steps({ upgrade }: { upgrade: Open }) {
  const { controller, checkUpgrade, showToast } = useWallet();
  const saving = useTask(), checking = useTask(), sending = useTask();
  const [password, setPassword] = useState("");
  const [repeated, setRepeated] = useState("");
  const [filePassword, setFilePassword] = useState("");
  const busy = saving.busy || checking.busy || sending.busy;
  const saved = upgrade.keys === "saved";

  const save = () => saving.run(async () => {
    const problem = newPasswordProblem(password, repeated);
    if (problem) throw new Error(problem);
    const file = JSON.stringify(await controller!.saveUpgradeBackup(password), null, 2);
    await checkUpgrade();
    const stored = await saveFile(`xian-wallet-new-keys-${new Date().toISOString().slice(0, 10)}.json`, file);
    // The next step is about knowing it, not about copying it from above.
    setPassword("");
    setRepeated("");
    showToast(stored ? "File saved. Now check that it opens." : "Once the file is saved, check that it opens.", stored ? "success" : "info");
  });
  const check = () => checking.run(async () => {
    const file = await pickWalletBackup();
    if (!file) return;
    await controller!.confirmUpgradeBackup(parseWalletBackupJson(file.contents.trim()), filePassword);
    setFilePassword("");
    await checkUpgrade();
    showToast("The file opens and has your new keys.", "success");
  });
  const send = () => sending.run(async () => {
    try {
      await controller!.sendUpgrade(upgrade.cost);
    } finally {
      await checkUpgrade().catch(() => undefined);
    }
  });

  const saveStep = (
    <>
      <Txt>
        The file holds your new keys. Afterwards it is <Txt kind="title">the only way back</Txt> to this account: your old private key or recovery phrase no longer opens it, and nobody can reset the password.
      </Txt>
      <Input label="Password for the file" value={password} onChangeText={setPassword} secureTextEntry placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`} />
      <Input label="Repeat it" value={repeated} onChangeText={setRepeated} secureTextEntry />
      <Button title={upgrade.keys === "none" ? "Save backup file" : "Save the file again"} variant={upgrade.keys === "none" ? "primary" : "secondary"} loading={saving.busy} disabled={busy || !password} onPress={() => void save()} />
      <Txt kind="note" tone="muted">Keep it outside this phone too, for example in your cloud storage or on a computer, and write the password down somewhere else.</Txt>
    </>
  );
  const checkStep = (
    <>
      <Txt>Choose the file you just saved. The wallet opens it with your password, so you know that both are right.</Txt>
      <Input label="Password of the file" value={filePassword} onChangeText={setFilePassword} secureTextEntry editable={upgrade.keys !== "none"} />
      <Button title="Choose the saved file" icon="folder" variant={upgrade.keys === "created" ? "primary" : "secondary"} loading={checking.busy} disabled={busy || upgrade.keys === "none" || !filePassword} onPress={() => void check()} />
    </>
  );

  return (
    <Screen>
      <Txt tone="muted">
        Your account comes from the old network and needs new keys before it can send. You do this once. It takes a few minutes, and you can stop at any time and go on later.
      </Txt>
      <Account upgrade={upgrade}>
        <Fact label="Balance" value={`${upgrade.balance} XIAN`} />
      </Account>
      <Others upgrade={upgrade} />
      <Step number={1} title="Save your backup" done={saved}>{saved ? <Disclosure title="Save it again">{saveStep}</Disclosure> : saveStep}</Step>
      <Step number={2} title="Check that it opens" done={saved}>{!saved && checkStep}</Step>
      <Step number={3} title="Protect your account">
        <View style={{ gap: 9 }}>
          <Txt>It costs <Txt kind="title">{`${upgrade.cost} XIAN`}</Txt>. {`${upgrade.left} XIAN stay in your account.`}</Txt>
          <Txt><Txt kind="title">It can’t be undone.</Txt> Afterwards your old key or recovery phrase can do nothing with this account.</Txt>
          <Txt>Whoever has your old key could do this before you, and the account would be theirs. So don’t wait.</Txt>
        </View>
        {upgrade.error && <Banner tone="danger">{upgrade.error}</Banner>}
        <Button title={`Protect account for ${upgrade.cost} XIAN`} variant="sign" loading={sending.busy} disabled={busy || !saved} onPress={() => void send()} />
      </Step>
    </Screen>
  );
}
