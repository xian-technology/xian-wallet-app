import React from "react";
import { upgradeNotice } from "@xian-tech/client";
import { Banner } from "../components/Banner";
import { Button } from "../components/Button";
import { KeyedAccount, KeysSent, NewKeys, OpenChangedKeys, type NewKeysWay } from "../components/NewKeys";
import { Screen, Working } from "../components/Screen";
import { Txt } from "../components/Txt";
import { parseWalletBackupJson } from "../lib/wallet-backup";
import { useWallet } from "../lib/wallet-context";
import type { WalletUpgrade } from "../lib/wallet-controller";
import type { RootStackScreenProps } from "../navigation/types";

const WORDS: NewKeysWay["words"] = {
  why: "Your account needs new keys before it can send.",
  lead: "Your account comes from the old network and needs new keys before it can send. You do this once. It takes a few minutes, and you can stop at any time and go on later.",
  afterwards: "your old private key or recovery phrase no longer opens it",
  final: "Afterwards your old key or recovery phrase can do nothing with this account.",
  hurry: "Whoever has your old key could do this before you, and the account would be theirs. So don’t wait.",
  title: "Protect your account",
  button: "Protect account"
};

/** An account from the old network gets its new keys: save the backup, open it again, send. */
export function ProtectScreen({ navigation }: RootStackScreenProps<"Protect">) {
  const { upgrade, controller, checkUpgrade } = useWallet();
  if (!upgrade) return <Working label="Checking your account…" />;
  switch (upgrade.state) {
    case "open":
      return (
        <NewKeys
          open={upgrade}
          way={{
            words: WORDS,
            makeFile: async (password) => JSON.stringify(await controller!.saveUpgradeBackup(password), null, 2),
            checkFile: (file, password) => controller!.confirmUpgradeBackup(parseWalletBackupJson(file.trim()), password),
            send: (cost) => controller!.sendUpgrade(cost),
            look: checkUpgrade
          }}
        >
          <Others upgrade={upgrade} />
        </NewKeys>
      );
    case "sent":
      return <KeysSent />;
    case "replaced":
      return <OpenChangedKeys publicKey={upgrade.publicKey} look={checkUpgrade}><Others upgrade={upgrade} /></OpenChangedKeys>;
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
          <KeyedAccount publicKey={upgrade.publicKey} />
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
          <KeyedAccount publicKey={upgrade.publicKey} />
          <Others upgrade={upgrade} />
        </Screen>
      );
    }
  }
}

function Others({ upgrade: { others } }: { upgrade: WalletUpgrade }) {
  if (others.length === 0) return null;
  return (
    <Banner tone="warning">
      {`You have more accounts from the old network: ${others.join(", ")}. Each needs this step of its own. Choose the next one on the home page, then come back here.`}
    </Banner>
  );
}
